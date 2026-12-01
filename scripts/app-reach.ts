/**
 * Can a connected app reach each answer? For a kept evaluation vault and its person, through the real app connection (handleMcp, the
 * grant scripts/app-call.ts keeps), for every keyed everyday question: is the answer in the document get_context gives, at what rank does
 * `search` with the question's own words return a note holding it, and is it among the notes an `ask` would carry (the word search's top
 * three, D-ACC-9). A note "holds the answer" when its text, as the app may read it, matches every pattern of the question's key
 * (scripts/ask-grade-dev.ts). No model answers anything here; the search may use the embedder (meaning) or not (words, with
 * SHRUGBIT_OLLAMA_URL pointed at nothing). Development numbers, never results.
 *
 * Usage: npx tsx scripts/app-reach.ts <vault> <person.json> <letter f|g|h|x|i> [--out file.json]
 */
import fs from 'node:fs';
import path from 'node:path';
import { registerRoot, unlock } from '../src/secure/vault-fs.js';
import { createGrant, loadGrants } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { resetInteractive } from '../src/understand/ollama.js';
import { KINDS } from '../src/context/doc.js';
import type { Silo } from '../src/context/silo.js';
import { ANSWERABLE, FRESH, FRESH3 } from './ask-grade-dev.js';

const EVERYDAY: Silo[] = ['style', 'work', 'learning', 'interests', 'shopping', 'family', 'other'];
const norm = (t: string) => t.normalize('NFKC').toLowerCase().replace(/(?<=\d),(?=\d)/g, '').replace(/\s+/g, ' ');
const holds = (text: string, key: string[]) => key.every(p => new RegExp(p, 'iu').test(norm(text)));

async function main() {
  const [dir, file, letter] = process.argv.slice(2);
  const outAt = process.argv.indexOf('--out');
  const root = path.resolve(dir);
  registerRoot(root);
  if (!unlock(root, 'ask evaluation passphrase, long enough')) throw new Error('could not unlock');
  const kept = path.join(root, 'APP-CALL-GRANT');
  const id = fs.existsSync(kept) ? fs.readFileSync(kept, 'utf8').trim() : '';
  let grant = loadGrants(root).find(g => g.id === id);
  if (!grant) {
    grant = createGrant({ vendor: 'App stand-in', kinds: [...KINDS], shares: ['personal', 'public'], silos: EVERYDAY, mode: 'read', allowAnswers: true }, root).grant;
    fs.writeFileSync(kept, `${grant.id}\n`);
  }
  const call = async (name: string, args: Record<string, unknown>) => {
    resetRateLimits(); resetInteractive();
    const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { root, grant: grant!, surface: 'mcp-http' }) as { result?: { content?: Array<{ text?: string }>; structuredContent?: Record<string, unknown> } };
    return r.result ?? {};
  };
  const p = JSON.parse(fs.readFileSync(file, 'utf8')) as { questions: Array<{ q: string; kind: string }> };
  const keys: Record<number, string[]> = letter === 'x' ? FRESH : letter === 'i' ? Object.fromEntries(Object.entries(FRESH3).map(([n, k]) => [n, k.flat()])) : ANSWERABLE[letter];
  const doc = String((await call('get_context', { max_tokens: 50000 })).content?.[0]?.text ?? '');
  const docItems = doc.split('\n').filter(l => /^- |^### /.test(l)).length;
  const cache = new Map<string, string>();
  const text = async (nid: string) => { if (!cache.has(nid)) cache.set(nid, String((await call('fetch', { id: nid })).structuredContent?.text ?? '')); return cache.get(nid)!; };
  const rows: Array<{ n: number; q: string; inDoc: boolean; rank: number | null; mode: string; inTop3: boolean }> = [];
  for (const [i, q] of p.questions.entries()) {
    const key = keys[i + 1];
    if (!key) continue;
    const s = await call('search', { query: q.q });
    const results = ((s.structuredContent?.results ?? []) as Array<{ id: string }>).filter(r => !r.id.startsWith('profile/'));
    let rank: number | null = null;
    for (const [j, r] of results.entries()) if (holds(await text(r.id), key)) { rank = j + 1; break; }
    rows.push({ n: i + 1, q: q.q, inDoc: holds(doc, key), rank, mode: String(s.structuredContent?.mode ?? ''), inTop3: rank !== null && rank <= 3 });
  }
  const sum = { questions: rows.length, docItems, inDoc: rows.filter(r => r.inDoc).length, inSearch: rows.filter(r => r.rank !== null).length, inTop3: rows.filter(r => r.inTop3).length, inDocOrSearch: rows.filter(r => r.inDoc || r.rank !== null).length, modes: [...new Set(rows.map(r => r.mode))] };
  console.log(JSON.stringify(sum));
  for (const r of rows) if (!r.inDoc || r.rank === null || r.rank > 3) console.log(`  #${r.n} doc ${r.inDoc ? 'yes' : 'no '} search ${r.rank ?? '-'}: ${r.q}`);
  if (outAt > 0) fs.writeFileSync(process.argv[outAt + 1], JSON.stringify({ sum, rows }, null, 1));
}

main().catch(e => { console.error(e); process.exit(1); });
