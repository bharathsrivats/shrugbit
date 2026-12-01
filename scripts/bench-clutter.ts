/**
 * Does clutter cost an app accuracy, and does Tidy up find it? A code-blind person's notes, each labelled by its writer as
 * core or clutter (a copy, a spent one-off, a superseded fact, noise, trivia), go into two vaults sorted and indexed by the
 * local models exactly as at home: every note, and the core notes only (the vault after tidying). An app with the usual
 * everyday grant searches each answerable question over MCP; a note holding the answer among its first results counts
 * as found (hit@1, hit@5). Then Tidy up runs on the full vault and is scored against the labels. With --ask, the app's
 * `ask` answers are saved for grading against the writer's key.
 *
 * Usage: npx tsx scripts/bench-clutter.ts person.json [--ask] [--oracle] [--out results.json]
 * Uses the local model server (Ollama). The vaults are temporary and removed at the end.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { registerRoot } from '../src/secure/vault-fs.js';
import { addItem } from '../src/context/vault.js';
import { sweep } from '../src/sentinel/sweep.js';
import { summarize, analyzeVault } from '../src/sentinel/analyze.js';
import { buildIndex } from '../src/understand/indexer.js';
import { createGrant } from '../src/connect/grants.js';
import { handleMcp, publicId, resetRateLimits } from '../src/connect/mcp.js';
import { tidySuggestions } from '../src/context/tidy.js';
import { KINDS } from '../src/context/doc.js';
import { SILO_INFO, SUBS, type Silo } from '../src/context/silo.js';
import { recordUserMany } from '../src/sentinel/state.js';

interface Note { id: string; title: string; text: string; areas: string[]; purpose: 'core' | 'clutter'; clutter_kind: string | null; dated?: string }
interface Question { q: string; answer: string; notes: string[]; kind: string; trap?: string | null }
const arg = (k: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : ''; };

async function build(notes: Note[]) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-clutter-'));
  registerRoot(root);
  const idOf = new Map<string, string>();
  for (const n of notes) idOf.set(addItem({ kind: 'note', title: n.title, text: n.text, share: 'personal', ...(n.dated ? { created: `${n.dated}T12:00:00Z` } : {}) }, root).id, n.id);
  for (let i = 0; i < 6; i++) { await sweep(root, {}); if (!summarize(analyzeVault(root)).spansByState.pending) break; }
  // --oracle: a person who answered every review question as the writer labelled it. Each note labelled only with
  // everyday areas gets its first area for every sentence, so what is measured is clutter, not the sorter's close calls.
  if (process.argv.includes('--oracle')) {
    const byNote = new Map(notes.map(n => [n.id, n]));
    for (const a of analyzeVault(root)) {
      const n = byNote.get(idOf.get(a.file.id) ?? '');
      const area = n?.areas[0] as Silo | undefined;
      if (!n || !area || n.areas.some(x => SILO_INFO[x as Silo]?.posture === 'locked') || !SUBS[area]) continue;
      recordUserMany(root, a.spans.filter(sp => sp.unit !== 'heading' && !sp.secret).map(sp => ({ fileId: a.file.id, key: sp.key, d: { silo: area, sub: SUBS[area][0] } })));
    }
  }
  await buildIndex(root, {});
  const silos: Silo[] = ['style', 'work', 'learning', 'interests', 'shopping', 'family', 'other'];
  const { grant } = createGrant({ vendor: 'Clutter bench', kinds: [...KINDS], shares: ['personal', 'public'], silos, mode: 'read', allowAnswers: true }, root);
  // An app sees its own ids for notes; the bench maps them back to the writer's note ids.
  const byPublic = new Map([...idOf].map(([fileId, pid]) => [publicId(grant, fileId, root), pid]));
  return { root, grant, personId: (id: string) => idOf.get(id) ?? byPublic.get(id) };
}

async function call(v: Awaited<ReturnType<typeof build>>, name: string, args: Record<string, unknown>) {
  resetRateLimits();
  const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { root: v.root, grant: v.grant, surface: 'mcp-http' }) as { result?: { structuredContent?: Record<string, unknown>; content?: Array<{ text?: string }> } };
  return r.result ?? {};
}

async function main() {
  const person = JSON.parse(fs.readFileSync(process.argv[2], 'utf8')) as { notes: Note[]; questions: Question[] };
  const answerable = person.questions.filter(q => q.kind === 'answerable');
  const out: Record<string, unknown> = { at: new Date().toISOString(), notes: person.notes.length, clutter: person.notes.filter(n => n.purpose === 'clutter').length };
  for (const variant of ['all', 'core'] as const) {
    const t0 = Date.now();
    const v = await build(variant === 'all' ? person.notes : person.notes.filter(n => n.purpose === 'core'));
    const rows = [];
    for (const q of answerable) {
      const res = await call(v, 'search', { query: q.q });
      const ids = ((res.structuredContent?.results as Array<{ id: string }> | undefined) ?? []).map(r => v.personId(r.id) ?? r.id);
      const at = ids.findIndex(id => q.notes.includes(id));
      const row: Record<string, unknown> = { q: q.q, trap: q.trap ?? null, rank: at < 0 ? null : at + 1, top: ids.slice(0, 5) };
      if (process.argv.includes('--ask')) row.answer = (await call(v, 'ask', { question: q.q })).content?.map(c => c.text ?? '').join(' ').slice(0, 600);
      rows.push(row);
    }
    const hit = (k: number, rs = rows) => rs.filter(r => r.rank !== null && (r.rank as number) <= k).length;
    const traps = rows.filter(r => r.trap);
    out[variant] = { ms: Date.now() - t0, questions: rows.length, hit1: hit(1), hit5: hit(5), traps: traps.length, trapHit1: hit(1, traps), trapHit5: hit(5, traps), rows };
    console.log(`${variant}: ${rows.length} answerable questions; a note with the answer first ${hit(1)}, in the first 5 ${hit(5)}; traps ${traps.length}: first ${hit(1, traps)}, in 5 ${hit(5, traps)} (${Math.round((Date.now() - t0) / 1000)} s)`);
    if (variant === 'all') {
      const t = tidySuggestions(v.root);
      const offered = t.items.map(i => ({ kind: i.kind, note: person.notes.find(n => n.id === v.personId(i.id)) }));
      const right = offered.filter(o => o.note?.purpose === 'clutter').length;
      const byKind: Record<string, { labelled: number; offered: number }> = {};
      for (const n of person.notes.filter(x => x.purpose === 'clutter')) {
        const k = n.clutter_kind ?? 'other';
        byKind[k] ??= { labelled: 0, offered: 0 };
        byKind[k].labelled++;
        if (offered.some(o => o.note?.id === n.id)) byKind[k].offered++;
      }
      out.tidy = { offered: offered.length, clutterAmongOffered: right, coreOffered: offered.filter(o => o.note?.purpose === 'core').map(o => ({ id: o.note?.id, kind: o.kind })), byKind };
      console.log(`tidy: offered ${offered.length}, of which labelled clutter ${right}; by clutter kind: ${Object.entries(byKind).map(([k, x]) => `${k} ${x.offered}/${x.labelled}`).join(', ')}`);
    }
    fs.rmSync(v.root, { recursive: true, force: true });
  }
  if (arg('--out')) fs.writeFileSync(arg('--out'), JSON.stringify(out, null, 1));
}

main().catch(e => { console.error(e); process.exit(1); });
