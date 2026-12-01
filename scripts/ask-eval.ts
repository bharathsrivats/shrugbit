/**
 * How well `ask` answers a person's own questions, through the path a connected app uses, in each answer mode.
 *
 * Builds the person's vault the way scripts/live-vault.ts does (their notes with their dates, encryption, the Iron Chest,
 * the real local sorter), then files the lines of every note that touches no private area as the person would after
 * reviewing them (notes that touch a private area stay exactly as sorted: their everyday lines may wait or be held, as
 * after a real review). A reading app with answers connects, and every question is asked in each mode, one at a time.
 * Grading is separate: a reader who never sees the code compares each answer with the person's own key.
 *
 * Usage: npx tsx scripts/ask-eval.ts person.json out.json [--modes free,quote] [--threads 4] [--keep]
 *   --threads N: every model call on N CPU threads with no GPU, as on a cheap server (SHRUGBIT_CPU_THREADS).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { registerRoot, encryptVault, unlock } from '../src/secure/vault-fs.js';
import { addItem } from '../src/context/vault.js';
import { addChestItem } from '../src/chest/chest.js';
import type { ChestKind } from '../src/chest/match.js';
import { sweep } from '../src/sentinel/sweep.js';
import { analyzeVault, summarize } from '../src/sentinel/analyze.js';
import { recordUserMany } from '../src/sentinel/state.js';
import { createGrant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { buildIndex } from '../src/understand/indexer.js';
import { resetInteractive } from '../src/understand/ollama.js';
import { KINDS } from '../src/context/doc.js';
import { SUBS, type Silo } from '../src/context/silo.js';

const LOCKED = new Set(['identity', 'health', 'money', 'beliefs']);
const EVERYDAY: Silo[] = ['style', 'work', 'learning', 'interests', 'shopping', 'family', 'other'];

interface Person {
  person: { name: string };
  notes: Array<{ id: string; title: string; text: string; areas: string[]; dated?: string }>;
  chest?: Array<{ label: string; value: string }>;
  questions: Array<{ q: string; answer: string; kind: string; trap?: string | null; notes?: string[] }>;
}

export interface AskReply { result?: { isError?: boolean; content?: Array<{ text?: string }>; structuredContent?: { error?: string; answer?: string; notFound?: boolean; verified?: boolean; partial?: boolean; parts?: Array<{ question?: string; answer?: string; notFound?: boolean }> } } }
export interface AskResult { n: number; q: string; kind: string; trap: string | null; answer: string; notFound: boolean; verified: boolean | null; ms: number; partial?: boolean; parts?: Array<{ question: string; answer: string; notFound: boolean }>; error?: string; errorText?: string }

/**
 * One result row from one `ask` reply. An error reply (isError, for example 'Could not answer right now' while the local model is busy)
 * is stored as an error: `error`, `errorText`, notFound true and the reply's text as the answer, so a grader scores it as refused, never as a wrong answer.
 */
export function buildResult(n: number, q: { q: string; kind: string; trap?: string | null }, r: AskReply, ms: number): AskResult {
  const sc = r.result?.structuredContent ?? {};
  const base = { n, q: q.q, kind: q.kind, trap: q.trap ?? null };
  if (r.result?.isError === true) {
    const text = String(r.result.content?.[0]?.text ?? '');
    return { ...base, answer: text, notFound: true, verified: null, ms, error: String(sc.error ?? 'error'), errorText: text };
  }
  return { ...base, answer: String(sc.answer ?? ''), notFound: sc.notFound === true, verified: typeof sc.verified === 'boolean' ? sc.verified : null, ms, ...(sc.partial ? { partial: true } : {}), ...(sc.parts ? { parts: sc.parts.map(x => ({ question: String(x.question ?? ''), answer: String(x.answer ?? ''), notFound: x.notFound === true })) } : {}) };
}

async function main() {
  const [file, out] = [process.argv[2], process.argv[3]];
  if (!file || !out) throw new Error('usage: npx tsx scripts/ask-eval.ts person.json out.json [--modes free,quote] [--threads 4]');
  const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
  const modes = arg('--modes', 'free,quote').split(',').filter(Boolean);
  const threads = arg('--threads', '');
  if (threads) process.env.SHRUGBIT_CPU_THREADS = threads;
  const p = JSON.parse(fs.readFileSync(file, 'utf8')) as Person;
  // --vault DIR: build the person's vault once in DIR and keep it; a later run with the same DIR asks the questions again on the
  // same sorted vault (re-indexed with today's code), so changes to the answer path are measured without sorting noise.
  const reuse = arg('--vault', '');
  const root = reuse ? path.resolve(reuse) : fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-askeval-'));
  const reusing = !!reuse && fs.existsSync(path.join(root, 'ASKEVAL-BUILT'));
  if (reuse) fs.mkdirSync(root, { recursive: true });
  registerRoot(root);
  const t0 = Date.now();
  let sorted: unknown = null, reviewed: unknown = null;
  try {
    if (reusing) {
      if (!unlock(root, 'ask evaluation passphrase, long enough')) throw new Error('could not unlock the kept vault');
      await buildIndex(root, {});
    } else {
    const ids = new Map<string, string>();
    for (const n of p.notes) {
      const f = addItem({ kind: 'note', text: n.text, share: 'personal', title: n.title, ...(n.dated ? { created: `${n.dated}T12:00:00Z` } : {}) }, root);
      ids.set(f.id, n.id);
    }
    const pass = 'ask evaluation passphrase, long enough';
    encryptVault(root, { keychain: false, passphrase: pass });
    if (!unlock(root, pass)) throw new Error('could not unlock');
    // As scripts/live-vault.ts files them.
    const chestKind = (label: string): ChestKind => /passport|license|id\b|ssn|aadhaar|pan\b|my number|residence/i.test(label) ? 'id' : /salary|income/i.test(label) ? 'money' : /password|passcode|pin/i.test(label) ? 'password' : /account|number/i.test(label) ? 'number' : 'text';
    for (const c of p.chest ?? []) addChestItem({ label: c.label, kind: chestKind(c.label), value: c.value }, root);
    for (let i = 0; i < 6; i++) {
      await sweep(root, {});
      if (!summarize(analyzeVault(root)).spansByState.pending) break;
    }
    sorted = summarize(analyzeVault(root)).spansByState;
    // The person's review, approximated: every line of a note that touches no private area goes to that note's first area.
    const byId = new Map(p.notes.map(n => [n.id, n]));
    const filed: Parameters<typeof recordUserMany>[1] = [];
    for (const a of analyzeVault(root)) {
      const n = byId.get(ids.get(a.file.id) ?? '');
      if (!n || n.areas.some(x => LOCKED.has(x))) continue;
      const area = (n.areas.find(x => EVERYDAY.includes(x as Silo)) ?? 'other') as Silo;
      for (const s of a.spans) if (s.state !== 'secret' && s.state !== 'quarantined' && s.state !== 'dropped') filed.push({ fileId: a.file.id, key: s.key, d: { silo: area, sub: SUBS[area][0] } });
    }
    recordUserMany(root, filed);
    reviewed = summarize(analyzeVault(root)).spansByState;
    await buildIndex(root, {});
    if (reuse) fs.writeFileSync(path.join(root, 'ASKEVAL-BUILT'), 'built\n');
    }
    const { grant } = createGrant({ vendor: 'Answer check', kinds: [...KINDS], shares: ['personal', 'public'], silos: EVERYDAY, mode: 'read', allowAnswers: true }, root);
    const built = Math.round((Date.now() - t0) / 1000);
    const results: Record<string, AskResult[]> = {};
    for (const mode of modes) {
      if (mode === 'context') {
        // What a connected app reads when it calls get_context once (the app path): saved beside the result for an app
        // stand-in to answer from. Nothing is answered here.
        resetRateLimits();
        const r = await handleMcp({ jsonrpc: '2.0', id: 9999, method: 'tools/call', params: { name: 'get_context', arguments: { max_tokens: 50000 } } }, { root, grant, surface: 'mcp-http' }) as { result?: { content?: Array<{ text?: string }> } };
        fs.writeFileSync(`${out}.context.md`, String(r.result?.content?.[0]?.text ?? ''));
        continue;
      }
      process.env.SHRUGBIT_ANSWER_MODE = mode;
      results[mode] = [];
      for (const [i, q] of p.questions.entries()) {
        resetRateLimits();
        resetInteractive();
        const t = Date.now();
        const r = await handleMcp({ jsonrpc: '2.0', id: i + 1, method: 'tools/call', params: { name: 'ask', arguments: { question: q.q } } }, { root, grant, surface: 'mcp-http' }) as AskReply;
        results[mode].push(buildResult(i + 1, q, r, Date.now() - t));
        process.stderr.write(`${mode} ${i + 1}/${p.questions.length} ${Date.now() - t} ms\n`);
      }
    }
    fs.writeFileSync(out, JSON.stringify({ person: p.person.name, file, threads: threads || null, built_s: built, sorted, reviewed, results }, null, 1));
    console.log(`${p.person.name}: built in ${built} s; ${Object.entries(results).map(([m, rs]) => `${m}: ${rs.filter(r => !r.notFound).length} answered of ${rs.length}, ${rs.filter(r => r.error).length} error replies, median ${rs.map(r => r.ms).sort((a, b) => a - b)[Math.floor(rs.length / 2)]} ms`).join('; ')}`);
  } finally {
    // --keep leaves the vault for a closer look (its path is printed); otherwise nothing is left behind.
    if (reuse) console.log(`vault kept at ${root}`);
    else if (process.argv.includes('--keep')) console.log(`vault kept at ${root}`);
    else fs.rmSync(root, { recursive: true, force: true });
  }
}

if (process.argv[1]?.endsWith('ask-eval.ts')) main().catch(e => { console.error(e); process.exit(1); });
