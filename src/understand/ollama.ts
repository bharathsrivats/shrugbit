/**
 * The model endpoint and the one rule about where text may go.
 *
 * Default endpoint: Ollama on this Mac. A remote endpoint (your own VPS) is
 * allowed only when SHRUGBIT_REMOTE_MODEL_OK=1, and even then private notes are
 * never sent to it: a server you rent is still "the cloud". Fail closed.
 * On this Mac's server, a model that forwards to a cloud service (a "cloud" tag, or a listing
 * with a remote field) is not on this device and is never used.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import os from 'node:os';
import { modelFetch } from './direct.js';
import type { Share } from '../context/doc.js';

export interface Endpoint {
  url: string;
  local: boolean;
  remoteAllowed: boolean;
}

export function endpoint(env: NodeJS.ProcessEnv = process.env): Endpoint {
  const url = (env.SHRUGBIT_OLLAMA_URL ?? 'http://127.0.0.1:11434').replace(/\/+$/, '');
  let host = '';
  try { host = new URL(url).hostname; } catch { host = ''; }
  const local = host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
  return { url, local, remoteAllowed: env.SHRUGBIT_REMOTE_MODEL_OK === '1' };
}

/** Whether a note with this sharing level may be processed by this endpoint. */
export function mayProcess(share: Share, ep: Endpoint): boolean {
  if (ep.local) return true;
  return share !== 'private' && ep.remoteAllowed;
}

// Measured 2026-09-28: mxbai-embed-large refuses unrelated questions best;
// EmbeddingGemma finds as well at half the size and twice the speed; the 22-30M models suit a small server.
const EMBED_PREFERENCE = ['mxbai-embed-large', 'embeddinggemma:300m-qat-q8_0', 'embeddinggemma', 'nomic-embed-text', 'bge-m3', 'snowflake-arctic-embed', 'all-minilm', 'all-minilm:22m', 'granite-embedding:30m'];
// Larger first; the small ones at the end are what a cheap cloud server (2 to 4 cores, no GPU) can run.
// qwen3:4b is not listed: on the Ollama measured it returns its reasoning in place of an answer, so a Mac with it and no
// granite would have given empty answers (a working note kept outside this repository). A person may still name it with SHRUGBIT_NOTES_MODEL.
const NOTES_PREFERENCE = ['granite4:tiny-h', 'qwen3:8b', 'llama3.2:3b', 'gemma3:4b', 'granite4:micro-h', 'qwen3:1.7b', 'granite4:1b-h', 'gemma3:1b', 'llama3.2:1b'];
// For sorting sentences, measured across the two used sets: EmbeddingGemma locked 94.9% of sensitive sentences
// with 28% false locks; mxbai-embed-large 94.3% with 41%; the 22-30M models 82-86% with 32-40% at best.
const SORT_EMBED_PREFERENCE = ['embeddinggemma:300m-qat-q8_0', 'embeddinggemma', 'mxbai-embed-large', 'nomic-embed-text', 'bge-m3', 'snowflake-arctic-embed', 'all-minilm', 'all-minilm:22m', 'granite-embedding:30m'];

/** Retrieval prefixes documented by the embedding model authors. */
const PREFIX: Record<string, { query: string; doc: string }> = {
  'mxbai-embed-large': { query: 'Represent this sentence for searching relevant passages: ', doc: '' },
  'nomic-embed-text': { query: 'search_query: ', doc: 'search_document: ' },
  // Prompts from the EmbeddingGemma model card.
  embeddinggemma: { query: 'task: search result | query: ', doc: 'title: none | text: ' },
};

export function prefixes(model: string): { query: string; doc: string } {
  const base = model.split(':')[0];
  return PREFIX[base] ?? { query: '', doc: '' };
}

/**
 * A model that runs in a cloud service although the address is this Mac. Ollama can serve "cloud"
 * tags through the same local server, which forwards what it is given to the service. Shrugbit used to judge where text goes by
 * the address alone, so such a model counted as on this Mac and private notes were allowed to it. By its name: any part of the
 * tag (split at ":", "-", "_", ".", "/", "@") that is "cloud", in any case, as in gemma3:4b-cloud or gpt-oss:120b-cloud.
 * The name rule holds on its own: it does not wait for the model server to say the model is remote.
 */
export function cloudTag(name: string): boolean {
  return name.toLowerCase().split(/[:\-_./@\s]+/).includes('cloud');
}

/** A field in a model's listing that says it runs elsewhere (Ollama's remote_host and remote_model, or any field named like them). */
function remoteField(o: unknown): boolean {
  if (!o || typeof o !== 'object') return false;
  for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
    if (/remote/i.test(k) && v !== null && v !== undefined && v !== false && v !== '') return true;
  }
  return false;
}

/**
 * The model's name if its listing from the model server shows it runs on this machine, else null: a listing that cannot be
 * read (not an object, no name), a cloud name (in `name` or `model`), or a remote field at the top or in `details` all mean
 * "not on this device". Fail closed.
 */
export function onDeviceName(entry: unknown): string | null {
  if (!entry || typeof entry !== 'object') return null;
  const e = entry as { name?: unknown; model?: unknown; details?: unknown };
  if (typeof e.name !== 'string' || !e.name.trim()) return null;
  if (cloudTag(e.name) || (typeof e.model === 'string' && cloudTag(e.model))) return null;
  if (remoteField(e) || remoteField(e.details)) return null;
  return e.name;
}

/** What a person is told when a setting names a model that sends text to a cloud service. */
export function cloudRefusal(name: string, setting: string): string {
  return `${name} sends what it reads to a cloud service, so Shrugbit will not use it here and your private notes stay off it. `
    + `Remove ${setting} (or name a model that runs on this Mac). To use a model on another computer for notes that are not private, `
    + 'set SHRUGBIT_OLLAMA_URL to that server and SHRUGBIT_REMOTE_MODEL_OK=1; private notes are never sent there.';
}

/** A cloud model named for a call to the model server on this Mac: refused before anything is sent (the last check, after discovery). */
function refuseCloud(model: string, ep: Endpoint): void {
  if (ep.local && cloudTag(model)) throw new Error(cloudRefusal(model, 'the model setting'));
}

export interface Models {
  reachable: boolean;
  embed: string | null;
  /** The embedder the sentence sorter prefers; it can differ from the one search uses. */
  sortEmbed: string | null;
  notes: string | null;
  installed: string[];
  /** Models already in memory (possibly loaded by another app). */
  loaded: string[];
  error?: string;
  /** It did not answer in time (as opposed to not running at all). */
  busy?: boolean;
  /** A setting named a model that sends text to a cloud service; it was not used. Plain words for the person, per role. */
  refused?: { embed?: string; sortEmbed?: string; notes?: string };
}

/**
 * A connection the server closed before answering: a reused idle connection it had just shut (its keep-alive ran out
 * while this side's had not yet). Browsers send such a request again on a new connection, and so does Shrugbit, once.
 * Thirteen apps asking at once on a loaded machine met it on three questions, and were told "could not answer right now". A refused connection or a timeout is not tried again.
 */
export function connectionClosed(e: unknown): boolean {
  if ((e as Error)?.name !== 'TypeError') return false;
  const cause = (e as { cause?: { code?: string; message?: string } }).cause;
  return /ECONNRESET|EPIPE|UND_ERR_SOCKET|other side closed|socket hang up/i.test(`${cause?.code ?? ''} ${cause?.message ?? ''}`);
}

/** The model server did not answer in time. */
export class ModelTimeout extends Error {}
/**
 * The model is listed as installed but the model server cannot load it: Homebrew's Ollama 0.40.21 answers
 * HTTP 500 "wrong number of tensors; expected 316, got 314" to every embedding call for embeddinggemma:300m-qat-q8_0. The message is plain words for the person; nothing was sorted or sent on.
 */
export class EmbedWillNotLoad extends Error {}
/** Said wherever a person is sent to get Ollama: one sentence, one place. */
export const OLLAMA_WHICH = "Use the download from ollama.com: Homebrew's Ollama 0.40.21 failed to load the sorting model in testing.";
/** The fix a person is told when a listed model will not load. */
export const WILL_NOT_LOAD_FIX = 'Use the Ollama app from ollama.com instead: its 0.40.21 loaded this model in testing, and so did Ollama 0.21. Homebrew\'s Ollama 0.40.21 failed to load it. This is not a fault of your Mac.';
export const willNotLoadMessage = (model: string) => `${model} is installed but will not load on this Ollama version, so Shrugbit could not use it. ${WILL_NOT_LOAD_FIX}`;
/** What Ollama says when it cannot load a model (an error body, any status of 500 or more). */
const LOAD_FAILURE = /wrong number of tensors|unable to load model|failed to load model|error loading model/i;
/** The model server answered with a redirect, which is never followed. */
export class ModelRedirect extends Error {}
/** The model server's reply was larger than any real answer. */
export class ModelReplyTooLarge extends Error {}

/**
 * The largest reply read from the model server: the body used to be read whole, so a process on the
 * model port that streamed gigabytes inside the time limit could exhaust this server's memory. The largest real reply is an
 * embedding batch (256 texts of 1,024 numbers is about 6 MB of JSON); a chat answer is a few kilobytes. Beyond the cap the
 * call fails closed and the rest is not read.
 */
export const MAX_MODEL_REPLY_BYTES = 16 * 1024 * 1024;

async function readCapped(r: Response, cap = MAX_MODEL_REPLY_BYTES): Promise<string> {
  const declared = Number(r.headers.get('content-length'));
  const tooLarge = () => new ModelReplyTooLarge(`the model server's reply was larger than ${Math.round(cap / (1024 * 1024))} MB; nothing of it was used`);
  if (Number.isFinite(declared) && declared > cap) { try { await r.body?.cancel(); } catch { /* not read */ } throw tooLarge(); }
  if (!r.body) return '';
  const reader = r.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > cap) { try { await reader.cancel(); } catch { /* stop reading */ } throw tooLarge(); }
    parts.push(value);
  }
  return Buffer.concat(parts, total).toString('utf8');
}

/**
 * The time a question has for the model, all its calls together. A hung model server left an app's question
 * waiting 140 s (two discoveries at 10 s, then the question's embedding at 120 s) while most AI apps give up on a tool
 * call after about 60 s. Background work (sorting, indexing, the profile) keeps its own 120 s per call.
 */
export const ASK_BUDGET_MS = 40_000;
const budget = new AsyncLocalStorage<{ deadline: number; ms: number }>();

/**
 * A server that does not answer even its cheapest call is hung, not slow: a slow model still lists its models while it
 * thinks. So when that call times out inside a question, what is left of the budget shrinks to one more such call, and the
 * app hears "could not answer right now" at about 20 s instead of after the whole budget (45 s left too little
 * margin before AI apps give up at about 60 s, and 53 s under load). A server that answers keeps the whole budget.
 */
function hungShrink(limitMs: number): void {
  const b = budget.getStore();
  if (b) b.deadline = Math.min(b.deadline, performance.now() + limitMs);
}

/** The time one call may take: its own limit, or what is left of the question's budget when it is asked inside one. */
function timeFor(timeoutMs: number): number {
  const b = budget.getStore();
  if (!b) return timeoutMs;
  const left = b.deadline - performance.now();
  if (left <= 0) throw new ModelTimeout(`the local model did not answer within the ${Math.round(b.ms / 1000)} seconds a question is given`);
  return Math.min(timeoutMs, left);
}

async function call(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const limit = timeFor(timeoutMs);
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), limit);
    try {
      // The whole answer is read inside the same time limit (the timer was cleared once the headers came,
      // so a server that sent a 200 and part of a body, then stalled, held the question for ever). The body comes back already read.
      // Never follow a redirect: a model server that answered 307 or 308 made fetch send the whole
      // prompt (question and excerpts) again to whatever address it named, one the person never configured (rule 6). Any 3xx
      // is an error; nothing is sent anywhere else.
      // A model server on this computer is reached directly, never through a proxy named in the environment (direct.ts).
      const r = await modelFetch(url, { ...init, redirect: 'manual', signal: ctl.signal });
      if (r.type === 'opaqueredirect' || (r.status >= 300 && r.status < 400)) {
        try { await r.body?.cancel(); } catch { /* the body is not read */ }
        throw new ModelRedirect(`the model server answered with a redirect (${r.status}); Shrugbit sends nothing to another address`);
      }
      const body = await readCapped(r);
      return new Response([101, 204, 205, 304].includes(r.status) ? null : body, { status: r.status, statusText: r.statusText, headers: r.headers });
    } catch (e) {
      if ((e as Error).name === 'AbortError') {
        throw new ModelTimeout(limit >= 60_000
          ? `the local model took longer than ${Math.round(limit / 60_000)} minutes; this Mac may be short on memory, so close other AI apps or try a smaller model`
          : `the local model did not answer within ${Math.round(limit / 1000)} seconds`);
      }
      if (e instanceof ModelRedirect || e instanceof ModelReplyTooLarge) throw e;
      if (attempt === 0 && connectionClosed(e)) continue;
      throw e;
    } finally {
      clearTimeout(t);
    }
  }
}

function pick(installed: string[], preference: string[], override?: string, loaded: string[] = [], onThisMac = true): string | null {
  // `installed` and `loaded` hold only models on this device (discoverNow), so neither a warm cloud variant nor a named cloud tag is picked.
  if (override) return !(onThisMac && cloudTag(override)) && installed.some(n => n === override || n === `${override}:latest`) ? override : null;
  for (const want of preference) {
    // A variant of the same model already in memory (e.g. granite4:tiny-h-64k loaded by another app)
    // avoids loading a second copy of the same weights.
    const warm = loaded.find(n => n === want || n === `${want}:latest` || n.startsWith(`${want}-`));
    if (warm) return warm.replace(/:latest$/, '');
    const hit = installed.find(n => n === want || n === `${want}:latest`);
    if (hit) return want;
  }
  return null;
}

/**
 * Discovery calls in flight, one per server. Thirteen apps asking at the same moment made thirteen pairs of calls to the
 * model server, and on a loaded machine some hit the 10 s limit and were told "could not answer right now" (seen in the
 * connection simulator). Now they share one call. Nothing is kept once it answers, so a model installed or
 * removed a moment later is seen by the next call.
 */
const inFlight = new Map<string, Promise<{ models: Models; hung: boolean }>>();
/**
 * The last answer the model server gave, used for two minutes when it is too busy to answer again: with 13 apps asking the
 * real local models at once, one search found the server busy, took it for "not running" and used keywords only, missing
 * a passage it found when alone. A server that is not running at all still means keywords only.
 */
const lastGood = new Map<string, { at: number; models: Models }>();
const LAST_GOOD_MS = 120_000;

export function discover(ep = endpoint(), env: NodeJS.ProcessEnv = process.env): Promise<Models> {
  // A model server on another machine that the person has not allowed is sent nothing, not even a request for its model list
  // (without SHRUGBIT_REMOTE_MODEL_OK=1 a remote address processes nothing).
  if (!ep.local && !ep.remoteAllowed) return Promise.resolve({ ...NOT_ALLOWED, installed: [], loaded: [] });
  const key = `${ep.url}\u0000${env.SHRUGBIT_EMBED_MODEL ?? ''}\u0000${env.SHRUGBIT_SORT_EMBED_MODEL ?? ''}\u0000${env.SHRUGBIT_NOTES_MODEL ?? ''}`;
  const limit = discoverLimit(env);
  // Each waiting question sees the verdict in its own context, so each one's budget shrinks when the server is hung.
  const forCaller = (p: Promise<{ models: Models; hung: boolean }>) => p.then(r => { if (r.hung) hungShrink(limit); return r.models; });
  const hit = inFlight.get(key);
  if (hit) return forCaller(hit);
  const p: Promise<{ models: Models; hung: boolean }> = discoverNow(ep, env).then(m => {
    const hung = !m.reachable && !!m.busy;
    if (m.reachable) lastGood.set(key, { at: Date.now(), models: m });
    else if (m.busy) { const g = lastGood.get(key); if (g && Date.now() - g.at < LAST_GOOD_MS) return { models: g.models, hung }; }
    return { models: m, hung };
  }).finally(() => { if (inFlight.get(key) === p) inFlight.delete(key); });
  inFlight.set(key, p);
  return forCaller(p);
}

/** What discover says of a model server on another machine that the person has not allowed: nothing was asked of it. */
const NOT_ALLOWED: Models = { reachable: false, embed: null, sortEmbed: null, notes: null, installed: [], loaded: [], error: 'the model server is not on this Mac and you have not allowed it (SHRUGBIT_REMOTE_MODEL_OK=1 allows it for non-private notes)' };

/** How long the cheapest call may take. A slow server (a cheap VPS loading a model) may need longer: SHRUGBIT_DISCOVER_TIMEOUT_MS. */
const discoverLimit = (env: NodeJS.ProcessEnv) => (Number(env.SHRUGBIT_DISCOVER_TIMEOUT_MS) > 0 ? Number(env.SHRUGBIT_DISCOVER_TIMEOUT_MS) : 10_000);

async function discoverNow(ep: Endpoint, env: NodeJS.ProcessEnv): Promise<Models> {
  try {
    const r = await call(`${ep.url}/api/tags`, {}, discoverLimit(env));
    if (!r.ok) return { reachable: false, embed: null, sortEmbed: null, notes: null, installed: [], loaded: [], error: `model server answered ${r.status}` };
    const j = await r.json() as { models?: unknown };
    const entries: unknown[] = Array.isArray(j.models) ? j.models : [];
    // On this Mac's server a model counts as on this device only when its name and its listing say so: a cloud model is
    // left out of everything below, so nothing picks it. A server on another machine is already "not this device" (mayProcess).
    const listed = entries.map(e => (ep.local ? onDeviceName(e) : (typeof (e as { name?: unknown })?.name === 'string' ? (e as { name: string }).name : null)));
    const installed = listed.filter((n): n is string => !!n).sort();
    const known = new Set(installed);
    let loaded: string[] = [];
    try {
      const ps = await call(`${ep.url}/api/ps`, {}, 2000);
      if (ps.ok) {
        const running = (await ps.json() as { models?: unknown }).models;
        // A loaded model counts only if its own entry passes and it is one of the on-device models listed above.
        loaded = (Array.isArray(running) ? running : []).map(e => (ep.local ? onDeviceName(e) : (e as { name?: string })?.name ?? null))
          .filter((n): n is string => !!n && known.has(n));
      }
    } catch { /* not knowing what is loaded only costs speed */ }
    const refused: NonNullable<Models['refused']> = {};
    const named = (role: keyof NonNullable<Models['refused']>, setting: string, v: string | undefined) => {
      if (ep.local && v && (cloudTag(v) || (!known.has(v) && !known.has(`${v}:latest`) && entries.some(e => {
        const n = (e as { name?: unknown })?.name;
        return (n === v || n === `${v}:latest`) && !onDeviceName(e);
      })))) refused[role] = cloudRefusal(v, setting);
    };
    named('embed', 'SHRUGBIT_EMBED_MODEL', env.SHRUGBIT_EMBED_MODEL);
    named('sortEmbed', 'SHRUGBIT_SORT_EMBED_MODEL', env.SHRUGBIT_SORT_EMBED_MODEL);
    named('notes', 'SHRUGBIT_NOTES_MODEL', env.SHRUGBIT_NOTES_MODEL);
    return {
      reachable: true,
      embed: pick(installed, EMBED_PREFERENCE, env.SHRUGBIT_EMBED_MODEL, loaded, ep.local),
      sortEmbed: pick(installed, SORT_EMBED_PREFERENCE, env.SHRUGBIT_SORT_EMBED_MODEL, loaded, ep.local),
      notes: pick(installed, NOTES_PREFERENCE, env.SHRUGBIT_NOTES_MODEL, loaded, ep.local),
      installed,
      loaded,
      ...(Object.keys(refused).length ? { refused } : {}),
    };
  } catch (e) {
    const busy = e instanceof ModelTimeout;
    return { reachable: false, busy, embed: null, sortEmbed: null, notes: null, installed: [], loaded: [], error: busy ? 'the model server is busy (no answer in time; it may be loading a model into memory)' : 'the model server is not running' };
  }
}

/** Prefer a model the index already uses, if it is still installed. */
export function sticky(preferred: string | null, installed: string[], fallback: string | null): string | null {
  if (preferred && installed.some(n => n === preferred || n === `${preferred}:latest`)) return preferred;
  return fallback;
}

/**
 * When an app or the person is waiting on the local model (an answer, a meaning search, a profile), background work
 * (sorting, indexing, adjudicating) steps aside before its next call: sharing the model would slow both, and two
 * different models taking turns makes the model server reload them (a live test saw 2-minute timeouts from exactly that).
 *
 *
 * `budgetMs` gives the call and every model call made inside it one deadline together (ASK_BUDGET_MS for a question).
 */
let interactiveInFlight = 0;
let interactiveUntil = 0;
export async function interactive<T>(fn: () => Promise<T>, opts: { budgetMs?: number } = {}): Promise<T> {
  interactiveInFlight++;
  try {
    return await (opts.budgetMs ? budget.run({ deadline: performance.now() + opts.budgetMs, ms: opts.budgetMs }, fn) : fn());
  } finally { interactiveInFlight--; interactiveUntil = performance.now() + 5_000; }
}
/** Waits while someone is waiting on the model (at most `maxWaitMs`, so background work is slowed, never starved). */
export async function yieldToInteractive(maxWaitMs = 60_000): Promise<void> {
  const t0 = performance.now();
  while ((interactiveInFlight > 0 || performance.now() < interactiveUntil) && performance.now() - t0 < maxWaitMs) await new Promise(r => setTimeout(r, 250));
}
export const interactiveBusy = () => interactiveInFlight > 0;
/** Forget recent questions (tests: each starts as if nobody had asked anything in the last five seconds). */
export function resetInteractive(): void { interactiveInFlight = 0; interactiveUntil = 0; }

/**
 * On a server with no graphics chip, SHRUGBIT_CPU_THREADS=4 runs every model call on 4 CPU threads (a cheap VPS has 2 to 4
 * cores and no GPU). A Mac set the same way imitates such a server for measurements.
 */
export function serverRun(): RunOptions | undefined {
  const n = Number(process.env.SHRUGBIT_CPU_THREADS);
  return Number.isInteger(n) && n > 0 ? { num_gpu: 0, num_thread: n } : undefined;
}

export async function embed(model: string, inputs: string[], ep = endpoint(), run?: RunOptions): Promise<Float32Array[]> {
  if (inputs.length === 0) return [];
  refuseCloud(model, ep);
  const opts = run ?? serverRun();
  const r = await call(`${ep.url}/api/embed`, { method: 'POST', body: JSON.stringify({ model, input: inputs, truncate: true, ...(opts ? { options: opts } : {}) }) }, 120_000);
  if (!r.ok) {
    if (r.status >= 500) { let why = ''; try { why = await r.text(); } catch { /* the status alone is reported */ } if (LOAD_FAILURE.test(why)) throw new EmbedWillNotLoad(willNotLoadMessage(model)); }
    throw new Error(`embedding failed (${r.status})`);
  }
  const j = await r.json() as { embeddings?: number[][] };
  if (!Array.isArray(j.embeddings) || j.embeddings.length !== inputs.length) throw new Error('embedding returned the wrong number of vectors');
  return j.embeddings.map(v => normalize(Float32Array.from(v)));
}

export function normalize(v: Float32Array): Float32Array {
  let s = 0;
  for (let i = 0; i < v.length; i++) s += v[i] * v[i];
  const n = Math.sqrt(s);
  if (n === 0) return v;
  for (let i = 0; i < v.length; i++) v[i] /= n;
  return v;
}

export function dot(a: Float32Array, b: Float32Array): number {
  const n = Math.min(a.length, b.length);
  let s = 0;
  for (let i = 0; i < n; i++) s += a[i] * b[i];
  return s;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/** One deterministic chat call. With a schema, Ollama constrains the output to valid JSON. */
/** Extra runtime options, for example { num_gpu: 0, num_thread: 2 } to imitate a small CPU-only server. */
export type RunOptions = Record<string, number>;

export async function chat(model: string, messages: ChatMessage[], opts: { schema?: object; timeoutMs?: number; numPredict?: number; run?: RunOptions; /** Ask any model not to think first (qwen3 is always asked not to). */ noThink?: boolean } = {}, ep = endpoint()): Promise<{ content: string; ms: number }> {
  refuseCloud(model, ep);
  const t0 = performance.now();
  const r = await call(`${ep.url}/api/chat`, {
    method: 'POST',
    body: JSON.stringify({
      model, messages, stream: false,
      // qwen3 "thinks" before answering unless told not to: about 25x slower, same answers on our checks.
      ...(/^qwen3/.test(model) || opts.noThink ? { think: false } : {}),
      ...(opts.schema ? { format: opts.schema } : {}),
      options: { temperature: 0, seed: 7, num_predict: opts.numPredict ?? 400, ...(opts.run ?? serverRun() ?? {}) },
    }),
  }, opts.timeoutMs ?? 120_000);
  if (!r.ok) throw new Error(`the local model failed (${r.status})`);
  const j = await r.json() as { message?: { content?: string } };
  return { content: (j.message?.content ?? '').trim(), ms: Math.round(performance.now() - t0) };
}

/**
 * One language model in memory at a time. A sweep may ask the 8B (practice sentences, zero-question labels, 5.3 GB) and
 * the 14B (second opinion, subject check, 9.1 GB) in the same pass; on a 16 GB Mac the two together crashed it. Before a
 * stage asks `model`, every other model of at least ROOM.bigBytes held by this computer's model server (an embedder is smaller and stays)
 * is told to leave (keep_alive 0) and the server is asked again until it is gone. Fail closed: if the server cannot say what it holds,
 * a model will not leave within ROOM.waitMs, or `model` itself is too large for this Mac (its size over the memory less ROOM.headroomBytes),
 * the answer is false and the caller skips its stage, which is today's behaviour without that stage.
 */
export const ROOM = { bigBytes: 1024 ** 3, headroomBytes: 6 * 1024 ** 3, waitMs: 15_000, pollMs: 200 };

/**
 * Loads `model` once on this computer's model server with the smallest possible request (one token, then told to leave at once), so a model
 * that is installed but will not load is found before a sweep relies on it. Null when it loaded and answered;
 * otherwise the reason in plain words. It never makes another model leave: when another large model is in memory it does not try, and says so.
 */
export async function loadTest(model: string, ep: Endpoint = endpoint(), timeoutMs = 60_000): Promise<{ loaded: true } | { loaded: false; tested: boolean; why: string }> {
  if (!ep.local) return { loaded: false, tested: false, why: 'the model server is not on this computer' };
  try {
    refuseCloud(model, ep);
    const ps = await call(`${ep.url}/api/ps`, {}, 5000);
    const running = ps.ok ? (await ps.json() as { models?: unknown }).models : null;
    if (!Array.isArray(running)) return { loaded: false, tested: false, why: 'the model server would not say which models it holds' };
    const other = running.find(m => { const e = m as { name?: unknown; size?: unknown }; return typeof e?.name === 'string' && !sameModel(e.name, model) && (typeof e.size === 'number' ? e.size >= ROOM.bigBytes : !/embed/i.test(e.name)); }) as { name: string } | undefined;
    if (other) return { loaded: false, tested: false, why: `another large model (${other.name.slice(0, 60)}) is in memory right now, so it was not loaded to test it` };
    const r = await call(`${ep.url}/api/generate`, { method: 'POST', body: JSON.stringify({ model, prompt: 'Say ok.', stream: false, keep_alive: 0, options: { num_predict: 1, temperature: 0 } }) }, timeoutMs);
    if (!r.ok) {
      let said = '';
      try { const e = (await r.json() as { error?: unknown }).error; if (typeof e === 'string') said = e.replace(/[^\x20-\x7e]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140); } catch { /* no reason given */ }
      return { loaded: false, tested: true, why: `${model} is installed but would not load here (the model server answered ${r.status}${said ? `: ${said}` : ''})` };
    }
    return { loaded: true };
  } catch (e) {
    // The limit as it was set: 1.5 s reads "1.5 seconds", not "2 seconds".
    if (e instanceof ModelTimeout) { const sec = Math.round(timeoutMs / 100) / 10; return { loaded: false, tested: true, why: `${model} is installed but did not load and answer within ${sec} second${sec === 1 ? '' : 's'}; this Mac may be short on memory` }; }
    return { loaded: false, tested: true, why: `${model} could not be loaded to test it (${String((e as Error)?.message ?? e).slice(0, 120)})` };
  }
}
const sameModel = (a: string, b: string) => a === b || a === `${b}:latest` || b === `${a}:latest`;

export async function makeRoomFor(model: string, ep: Endpoint = endpoint(), o: { memoryBytes?: number; waitMs?: number } = {}): Promise<boolean> {
  if (!ep.local) return false;
  try {
    const memory = o.memoryBytes ?? os.totalmem();
    const tags = await call(`${ep.url}/api/tags`, {}, 5000);
    if (!tags.ok) return false;
    const entry = ((await tags.json() as { models?: Array<{ name?: unknown; size?: unknown }> }).models ?? []).find(m => typeof m?.name === 'string' && sameModel(m.name, model));
    if (entry && typeof entry.size === 'number' && entry.size > memory - ROOM.headroomBytes) return false;
    const others = async (): Promise<string[] | null> => {
      const ps = await call(`${ep.url}/api/ps`, {}, 5000);
      if (!ps.ok) return null;
      const running = (await ps.json() as { models?: unknown }).models;
      if (!Array.isArray(running)) return null;
      return running.flatMap(m => {
        const e = m as { name?: unknown; size?: unknown };
        if (typeof e?.name !== 'string' || sameModel(e.name, model)) return [];
        const big = typeof e.size === 'number' ? e.size >= ROOM.bigBytes : !/embed/i.test(e.name);
        return big ? [e.name] : [];
      });
    };
    let left = await others();
    if (left === null) return false;
    if (!left.length) return true;
    for (const name of left) {
      try { await call(`${ep.url}/api/generate`, { method: 'POST', body: JSON.stringify({ model: name, keep_alive: 0 }) }, 10_000); } catch { /* checked below */ }
    }
    const until = performance.now() + (o.waitMs ?? ROOM.waitMs);
    for (;;) {
      left = await others();
      if (left === null) return false;
      if (!left.length) return true;
      if (performance.now() >= until) return false;
      await new Promise(r => setTimeout(r, ROOM.pollMs));
    }
  } catch {
    return false;
  }
}
