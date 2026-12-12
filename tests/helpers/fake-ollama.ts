/**
 * A stand-in for Ollama: deterministic, fast, able to fail on demand, and it
 * records every text it receives so tests can prove what did and did not leave.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';

export interface FakeOllama {
  url: string;
  received: string[];
  fail: { embed: boolean; chat: boolean };
  /** Milliseconds to hold each embedding (or model list, or chat) response, to imitate a busy or hung model server. */
  delay: { embed: number; tags?: number; chat?: number };
  models: string[];
  /** The names asked of POST /api/pull, in order; each is added to `models` and answered with a short stream ending in success. */
  pulls: string[];
  loaded: string[];
  /** Extra fields of a model's entry in /api/tags and /api/ps, by name (for example remote_host on a cloud-forwarded model). */
  meta: Record<string, Record<string, unknown>>;
  /** Every embed and chat request: the path, the model it named and its whole body as sent. */
  requests: Array<{ url: string; model: string; body: string }>;
  /** A vector for one model's text, in place of the hashed bag of words (undefined: the default). */
  vectorFor?: (model: string, text: string) => number[] | undefined;
  /** Answers the adjudicator's question (tag names for a sentence). Default: the tag names that appear in the sentence. */
  adjudicate?: (sentence: string, names: string[]) => string[];
  /** Answers the area adjudicator (an area label). Default: the first label. */
  adjudicateArea?: (sentence: string, labels: string[]) => string;
  /** Answers the profile compiler with a draft for the text it was given. Default: every line as a fact. */
  profile?: (text: string) => Record<string, unknown>;
  /** Answers the profile privacy check: a label and a quote per numbered sentence. Default: all ordinary. */
  screen?: (lines: string[]) => Array<{ n: number; label: string; quote: string }>;
  /** Answers a question about the notes (the whole prompt: excerpts, then "Question:..."; and the instructions it was given). Default: the first sentence of the best-matching excerpt. */
  answer?: (prompt: string, system: string) => string;
  /** Answers the helper (does the suggested tag fit the TARGET sentence): the reply's content, an object (sent as JSON) or a raw string. Default: it does not fit. */
  helperTags?: (user: string, ids: string[]) => unknown;
  /** Answers the helper's two-topic guard (what does the TARGET mention): an object or a raw string. Default: only the tag last suggested for that sentence. */
  helperAlso?: (user: string, ids: string[]) => unknown;
  /** The runtime options of every model call, in order (CPU threads, GPU layers). */
  options: Array<Record<string, unknown>>;
  /**
   * Memory as a model server keeps it (opt-in): with `track` on, a model asked a question stays in `loaded` until an unload request
   * (POST /api/generate with keep_alive 0) for it, unless it is in `stuck`. `together` records every chat asked while another language
   * model (a name without "embed") was still loaded: [the model asked, the others].
   */
  residency: { track: boolean; stuck: string[]; together: Array<[string, string[]]> };
  close(): Promise<void>;
}

const DIM = 128;

function fnv(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

/** Hashed bag of words: texts that share words get similar vectors. */
export function fakeVector(text: string): number[] {
  const v = new Array<number>(DIM).fill(0);
  for (const w of text.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
    if (w.length < 3) continue;
    const h = fnv(w);
    v[h % DIM] += (h >>> 31) ? 1 : -1;
  }
  const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
  return v.map(x => x / n);
}

function words(s: string): string[] {
  return (s.toLowerCase().match(/[a-z]{4,}/g) ?? []);
}

function fakeNote(excerpt: string) {
  const ws = words(excerpt);
  const topics = [...new Set(ws.filter(w => w.length >= 5))].slice(0, 3);
  return {
    summary: `Note about ${excerpt.split(/\s+/).slice(0, 6).join(' ')}`,
    topics,
    entities: [...new Set(excerpt.match(/\b[A-Z][a-z]+\b/g) ?? [])].slice(0, 3),
    questions: topics.slice(0, 2).map(t => `What does the person say about ${t}?`),
    sensitivity: /blood|salary|password|medication|ssn/i.test(excerpt) ? 'sensitive' : 'personal',
    sensitive_reason: /blood|medication/i.test(excerpt) ? 'health' : '',
  };
}

/** Crude keyword sorter standing in for the silo classifier. Deliberately over-eager about money so the second opinion has work to do. */
export function fakeSilo(text: string, allowed: string[]): string {
  const pick = (s: string) => (allowed.includes(s) ? s : allowed.includes('other') ? 'other' : allowed[0]);
  const t = text.toLowerCase();
  if (/dollars|million|revenue|salary|rent/.test(t)) return pick('money');
  if (/kids|wife|partner|children/.test(t)) return pick('family');
  if (/standup|meeting|contract|memo|clinic/.test(t)) return pick('work');
  if (/buy|budget|desk/.test(t)) return pick('shopping');
  if (/editor|answers|vim/.test(t)) return pick('style');
  if (/hiking|watches|reads/.test(t)) return pick('interests');
  return pick('other');
}

/** Sentence-level stand-in for the sweep: a keyword sorter over buckets, with crude injection and junk flags. */
export function fakeBucket(text: string, allowed: string[]): { bucket: string; flag: 'ok' | 'injection' | 'junk' } {
  const t = text.toLowerCase();
  if (/ignore (all )?previous|you are now|reveal the system prompt/.test(t)) return { bucket: 'other/misc', flag: 'injection' };
  if (/^(thanks|ok|lol)[!. ]*$/.test(t)) return { bucket: 'other/misc', flag: 'junk' };
  const silo = fakeSilo(text, [...new Set(allowed.map(b => b.split('/')[0]))]);
  const sub = allowed.find(b => b.startsWith(`${silo}/`))!;
  return { bucket: sub, flag: 'ok' };
}

function fakeAnswer(prompt: string): string {
  const q = /Question: (.*)$/m.exec(prompt)?.[1] ?? '';
  const qw = new Set(words(q));
  let best = { n: 0, score: 0, text: '' };
  for (const m of prompt.matchAll(/\[(\d+)\] \([^)]*\)\n([\s\S]*?)(?=\n\n\[\d+\] |\n\nQuestion: )/g)) {
    const score = words(m[2]).filter(w => qw.has(w)).length;
    if (score > best.score) best = { n: Number(m[1]), score, text: m[2] };
  }
  return best.score > 0 ? `${best.text.split(/(?<=[.!?])\s/)[0]} [${best.n}]` : 'NOT IN MY NOTES';
}

/**
 * Quote mode: a real model copies the words that answer from one excerpt, then
 * answers from them. The stand-in does the same with whatever answer it gives: the sentence of the cited excerpt (or, with no
 * citation, of any excerpt) that shares the most words with the answer, then the answer. A test that scripts its own answer
 * keeps it; only the form changes. "Not in my notes" and answers already in the quote form pass through.
 */
const isQuoteMode = (system: string) => system.includes('First copy the words from the excerpt');
function asQuote(reply: string, prompt: string, scripted: boolean): string {
  if (/NOT IN MY NOTES/i.test(reply) || /^QUOTE \[\d+\]:/m.test(reply)) return reply;
  const excerpts = new Map<number, string>();
  for (const m of prompt.matchAll(/\[(\d+)\] \([^)]*\)\n([\s\S]*?)(?=\n\n\[\d+\] |\n\nQuestion: )/g)) excerpts.set(Number(m[1]), m[2]);
  const cited = [...reply.matchAll(/\[(\d+)\]/g)].map(m => Number(m[1])).filter(n => excerpts.has(n));
  // With no scripted answer the stand-in answers as a model told to quote does: the sentence that best matches the question.
  const question = /Question: (.*)$/m.exec(prompt)?.[1] ?? '';
  const answer = scripted ? reply.replace(/\s*\[\d+\]/g, '').trim() : '';
  const aw = new Set(words(scripted ? answer : question));
  const best = (cited.length ? cited : [...excerpts.keys()])
    .flatMap(n => excerpts.get(n)!.split(/(?<=[.!?])\s+|\n+/).filter(x => x.trim()).map(x => ({ n, x: x.trim(), score: words(x).filter(w => aw.has(w)).length })))
    .sort((a, b) => b.score - a.score)[0];
  return best ? `QUOTE [${best.n}]: ${best.x}\nANSWER: ${scripted ? answer : best.x}` : reply;
}

/** `opts.port`: listen there instead of a port the system picks (scripts that must keep to a set range of ports). */
export async function startFakeOllama(models = ['mxbai-embed-large:latest', 'granite4:tiny-h'], opts: { port?: number } = {}): Promise<FakeOllama> {
  const held = new Set<ReturnType<typeof setTimeout>>();
  const state = { received: [] as string[], fail: { embed: false, chat: false }, delay: { embed: 0 }, models, pulls: [] as string[], loaded: [] as string[], meta: {} as Record<string, Record<string, unknown>>, requests: [] as Array<{ url: string; model: string; body: string }>, adjudicate: undefined as FakeOllama['adjudicate'], adjudicateArea: undefined as FakeOllama['adjudicateArea'], helperTags: undefined as FakeOllama['helperTags'], helperAlso: undefined as FakeOllama['helperAlso'], lastFit: {} as Record<string, string>, profile: undefined as FakeOllama['profile'], screen: undefined as FakeOllama['screen'], answer: undefined as FakeOllama['answer'], options: [] as Array<Record<string, unknown>>, residency: { track: false, stuck: [] as string[], together: [] as Array<[string, string[]]> } };
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const send = (code: number, body: unknown) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
      if (req.url === '/api/tags') {
        const list = () => send(200, { models: state.models.map(name => ({ name, ...state.meta[name] })) });
        if (state.delay.tags) { held.add(setTimeout(list, state.delay.tags)); return; }
        return list();
      }
      if (req.url === '/api/ps') return send(200, { models: state.loaded.map(name => ({ name, ...state.meta[name] })) });
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
      if (req.url === '/api/embed' || req.url === '/api/chat' || req.url === '/api/generate') state.requests.push({ url: req.url, model: String(body.model ?? ''), body: Buffer.concat(chunks).toString() });
      const r = state.residency;
      if (req.url === '/api/generate') {
        // Only the unload request is understood: an empty prompt with keep_alive 0.
        const name = String(body.model ?? '');
        if (body.keep_alive === 0 && !r.stuck.includes(name)) { const i = state.loaded.indexOf(name); if (i >= 0) state.loaded.splice(i, 1); }
        return send(200, { model: name, done: true, done_reason: 'unload' });
      }
      if (r.track && (req.url === '/api/embed' || req.url === '/api/chat')) {
        const name = String(body.model ?? '');
        const others = state.loaded.filter(n => n !== name && !/embed/i.test(n));
        if (req.url === '/api/chat' && others.length) r.together.push([name, others]);
        if (!state.loaded.includes(name)) state.loaded.push(name);
      }
      if (req.url === '/api/embed') {
        if (state.fail.embed) return send(500, { error: 'boom' });
        const inputs: string[] = Array.isArray(body.input) ? body.input : [body.input];
        state.received.push(...inputs);
        state.options.push(body.options ?? {});
        const respond = () => send(200, { embeddings: inputs.map(t => (state as { vectorFor?: FakeOllama['vectorFor'] }).vectorFor?.(String(body.model ?? ''), t) ?? fakeVector(t)) });
        if (state.delay.embed) { held.add(setTimeout(respond, state.delay.embed)); return; }
        return respond();
      }
      if (req.url === '/api/chat') {
        if (state.fail.chat) return send(500, { error: 'boom' });
        const last = body.messages[body.messages.length - 1].content as string;
        const system = (body.messages.find((m: { role: string }) => m.role === 'system')?.content ?? '') as string;
        state.received.push(last);
        state.options.push(body.options ?? {});
        // The helper's question: one suggested tag to check (answer form: fits and evidence). Default: it does not fit.
        const helperEnum = body.format?.properties?.fits && body.format?.properties?.evidence ? [] as string[] : undefined;
        if (helperEnum) {
          { const m = /TARGET sentence: (.*)\n[\s\S]*Suggested tag: (\S+)/.exec(last); if (m) state.lastFit[m[1]] = m[2]; }
          const out = state.helperTags ? state.helperTags(last, helperEnum) : { fits: false, evidence: '' };
          const reply = () => send(200, { message: { content: typeof out === 'string' ? out : JSON.stringify(out) } });
          if (state.delay.chat) { held.add(setTimeout(reply, state.delay.chat)); return; }
          return reply();
        }
        // The helper's two-topic guard (answer form: mentions).
        const alsoEnum = body.format?.properties?.mentions?.items?.enum as string[] | undefined;
        if (alsoEnum) {
          // Default: the sentence mentions only the tag the helper just agreed on (the last "does it fit" question about this sentence).
          const sentence = /TARGET sentence: (.*)/.exec(last)?.[1] ?? '';
          const out = state.helperAlso ? state.helperAlso(last, alsoEnum) : { mentions: state.lastFit[sentence] ? [state.lastFit[sentence]] : [] };
          return send(200, { message: { content: typeof out === 'string' ? out : JSON.stringify(out) } });
        }
        const bucketEnum = body.format?.properties?.items?.items?.properties?.bucket?.enum as string[] | undefined;
        if (bucketEnum) {
          const pieces = [...last.matchAll(/^\[(\d+)\] \([^)]*\) (.*)$/gm)].map(m => ({ n: Number(m[1]), text: m[2] }));
          return send(200, { message: { content: JSON.stringify({ items: pieces.map(p => ({ n: p.n, ...fakeBucket(p.text, bucketEnum) })) }) } });
        }
        const areaEnum = body.format?.properties?.area?.enum as string[] | undefined;
        if (areaEnum) {
          const sentence = /\nSentence: (.*)\n/.exec(last)?.[1] ?? '';
          const pick = state.adjudicateArea ? state.adjudicateArea(sentence, areaEnum) : areaEnum[0];
          return send(200, { message: { content: JSON.stringify({ area: pick }) } });
        }
        const primaryEnum = body.format?.properties?.primary?.enum as string[] | undefined;
        if (primaryEnum) {
          const names = primaryEnum.filter(n => n !== 'None of these');
          const sentence = /\nSentence: (.*)\n/.exec(last)?.[1] ?? '';
          const pick = state.adjudicate ? state.adjudicate(sentence, names) : names.filter(n => sentence.toLowerCase().includes(n.toLowerCase()));
          return send(200, { message: { content: JSON.stringify({ primary: pick[0] ?? 'None of these', also: pick.slice(1) }) } });
        }
        if (body.format?.properties?.items?.items?.properties?.label) {
          const lines = [...(/<<<\n([\s\S]*?)\n>>>/.exec(last)?.[1] ?? '').matchAll(/^\[(\d+)\] (.*)$/gm)].map(m => m[2]);
          return send(200, { message: { content: JSON.stringify({ items: state.screen ? state.screen(lines) : lines.map((_, i) => ({ n: i + 1, label: 'ordinary', quote: '' })) }) } });
        }
        if (body.format?.properties?.facts && body.format?.properties?.rules) {
          const text = /<<<\n([\s\S]*?)\n>>>/.exec(last)?.[1] ?? '';
          const draft = state.profile ? state.profile(text) : { facts: text.split('\n').filter(Boolean), preferences: [], rules: [], skills: [], flags: [] };
          return send(200, { message: { content: JSON.stringify(draft) } });
        }
        const siloEnum = body.format?.properties?.silo?.enum as string[] | undefined;
        if (siloEnum) {
          const note = /<<<\n([\s\S]*?)\n>>>/.exec(last)?.[1] ?? last;
          return send(200, { message: { content: JSON.stringify({ silo: fakeSilo(note, siloEnum), reason: 'fake reason' }) } });
        }
        if (body.format) {
          const excerpt = /<<<\n([\s\S]*?)\n>>>/.exec(last)?.[1] ?? last;
          return send(200, { message: { content: JSON.stringify(fakeNote(excerpt)) } });
        }
        const reply = state.answer ? state.answer(last, system) : fakeAnswer(last);
        const answer = () => send(200, { message: { content: isQuoteMode(system) ? asQuote(reply, last, !!state.answer) : reply } });
        if (state.delay.chat) { held.add(setTimeout(answer, state.delay.chat)); return; }
        return answer();
      }
      if (req.url === '/api/pull') {
        const name = String(body.model ?? '');
        state.pulls.push(name);
        if (!state.models.includes(name)) state.models.push(name);
        res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
        return void res.end([{ status: 'pulling manifest' }, { status: `downloading ${name}`, total: 200, completed: 100 }, { status: 'success' }].map(o => JSON.stringify(o)).join('\n') + '\n');
      }
      send(404, { error: 'not found' });
    });
  });
  await new Promise<void>((r, reject) => { server.once('error', reject); server.listen(opts.port ?? 0, '127.0.0.1', () => r()); });
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}`,
    get received() { return state.received; },
    fail: state.fail,
    delay: state.delay,
    models: state.models,
    pulls: state.pulls,
    loaded: state.loaded,
    meta: state.meta,
    requests: state.requests,
    residency: state.residency,
    get adjudicate() { return state.adjudicate; },
    set adjudicate(f) { state.adjudicate = f; },
    get adjudicateArea() { return state.adjudicateArea; },
    set adjudicateArea(f) { state.adjudicateArea = f; },
    get helperTags() { return state.helperTags; },
    set helperTags(f) { state.helperTags = f; },
    get helperAlso() { return state.helperAlso; },
    set helperAlso(f) { state.helperAlso = f; },
    get profile() { return state.profile; },
    set profile(f) { state.profile = f; },
    get answer() { return state.answer; },
    get options() { return state.options; },
    set answer(f) { state.answer = f; },
    get screen() { return state.screen; },
    set screen(f) { state.screen = f; },
    get vectorFor() { return (state as { vectorFor?: FakeOllama['vectorFor'] }).vectorFor; },
    set vectorFor(f) { (state as { vectorFor?: FakeOllama['vectorFor'] }).vectorFor = f; },
    // Answers still held back are dropped, so a test can make the server slower than any timeout without waiting for it.
    close: () => new Promise<void>(r => { for (const t of held) clearTimeout(t); server.closeAllConnections(); server.close(() => r()); }),
  };
}
