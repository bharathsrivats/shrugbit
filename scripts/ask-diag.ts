/**
 * Why a development question was answered, refused or got wrong: for each question (and each part of a two-part one), where the
 * passage that holds the answer ranks in the search an app's question gets, whether it was among the passages the model saw, and
 * what the answer path did (answered, the model said NOT IN MY NOTES, or a named check held it). DEVELOPMENT persons only.
 *
 *   npx tsx scripts/ask-diag.ts <person.json> <letter> <kept-vault-dir> <out.json>
 *
 * The vault must be one scripts/ask-eval.ts built and kept (--vault); it is opened with the same passphrase and the same grant.
 * Output holds note text: keep it beside the run records of the development persons, never in the repository.
 */
import fs from 'node:fs';
import path from 'node:path';
import { registerRoot, unlock } from '../src/secure/vault-fs.js';
import { createGrant, grantReadsNotes, type Grant } from '../src/connect/grants.js';
import { splitQuestion } from '../src/connect/mcp.js';
import { fileGate, spanGate } from '../src/sentinel/policy.js';
import { profileSections } from '../src/profile/store.js';
import { notesForGrant } from '../src/profile/app-notes.js';
import { askNotes } from '../src/understand/ask.js';
import { retrieve, snapshotVault, DEFAULT_FLOOR } from '../src/understand/retrieve.js';
import { buildIndex } from '../src/understand/indexer.js';
import { resetInteractive } from '../src/understand/ollama.js';
import { KINDS } from '../src/context/doc.js';
import type { Silo } from '../src/context/silo.js';
import type { SpanView } from '../src/sentinel/analyze.js';
import { ANSWERABLE, FRESH, FRESH3 } from './ask-grade-dev.js';

const EVERYDAY: Silo[] = ['style', 'work', 'learning', 'interests', 'shopping', 'family', 'other'];
const PAIRS: Record<string, Array<[number, number]>> = {
  f: [[1, 8], [3, 6], [9, 14], [5, 11], [2, 21], [7, 24]],
  g: [[1, 3], [6, 13], [9, 10], [4, 8], [2, 22], [12, 23]],
  h: [[1, 3], [4, 7], [8, 11], [10, 14], [9, 20], [13, 24]],
};
const norm = (t: string) => t.normalize('NFKC').toLowerCase().replace(/(?<=\d),(?=\d)/g, '').replace(/\s+/g, ' ');

async function main() {
  const [file, letter, vault, out] = process.argv.slice(2);
  const p = JSON.parse(fs.readFileSync(file, 'utf8')) as { notes: Array<{ id: string; title: string; text: string }>; questions: Array<{ q: string; kind: string; notes?: string[] }> };
  const root = path.resolve(vault);
  registerRoot(root);
  if (!unlock(root, 'ask evaluation passphrase, long enough')) throw new Error('could not unlock');
  await buildIndex(root, {});
  const { grant } = createGrant({ vendor: 'Diagnosis', kinds: [...KINDS], shares: ['personal', 'public'], silos: EVERYDAY, mode: 'read', allowAnswers: true }, root) as { grant: Grant };
  const allow = (_s: unknown, _k: unknown, _i: unknown, _si: unknown, _se: unknown, x?: { file: Parameters<typeof fileGate>[1]; spans: SpanView[] }) =>
    !!x && fileGate(grant, x.file, false) === null && x.spans.length > 0 && x.spans.every(s => spanGate(grant, s) === null);
  const extra = grantReadsNotes(grant) ? [...profileSections(root), ...notesForGrant(grant, root)].map(s => ({ id: s.id, title: s.title, text: s.body })) : [];
  const snap = snapshotVault(root);
  // The person's note id for each vault file: by its text.
  const byText = new Map(p.notes.map(n => [n.text.trim(), n.id]));
  const noteOf = new Map(snap.files.map(f => [f.id, byText.get(f.body.trim()) ?? p.notes.find(n => n.title === f.title)?.id ?? '?']));
  const keyOf = (n: number): string[] | null => (letter === 'x' ? FRESH[n] : ANSWERABLE[letter]?.[n]) ?? null;
  const rows: unknown[] = [];
  for (const [i, q] of p.questions.entries()) {
    const n = i + 1;
    // The questions behind each part: a made pair has two keyed questions; anything else is one question (its key and notes).
    const pair = n > 24 && PAIRS[letter] ? PAIRS[letter][n - 25] : null;
    const parts = splitQuestion(q.q);
    const out: unknown[] = [];
    for (const [j, part] of parts.entries()) {
      const src = pair ? (pair[Math.min(j, 1)] ? p.questions[pair[Math.min(j, 1)] - 1].notes ?? [] : []) : q.notes ?? [];
      const key = letter === 'i' ? (FRESH3[n] ? (parts.length === FRESH3[n].length ? FRESH3[n][j] : FRESH3[n].flat()) : null) : pair ? keyOf(pair[Math.min(j, 1)]) : keyOf(n);
      const searched = part.replace(/\s*\(Asked together with:[^)]*\)\s*$/, '');
      resetInteractive();
      const r = await retrieve(root, searched, { allow, forApp: true, k: 60, floor: DEFAULT_FLOOR, snapshot: snap });
      const hits = r.hits.map((h, rank) => ({ rank: rank + 1, note: noteOf.get(h.chunk.fileId), kw: h.keywordRank, mr: h.meaningRank, keyed: !!key && key.every(k => new RegExp(k, 'iu').test(norm(h.chunk.text))), text: h.chunk.text }));
      const fromSource = hits.filter(h => src.includes(h.note ?? ''));
      const answerRank = (fromSource.find(h => h.keyed) ?? hits.find(h => h.keyed) ?? fromSource[0])?.rank ?? null;
      resetInteractive();
      let a: Awaited<ReturnType<typeof askNotes>> | null = null;
      let err = '';
      if (!process.argv.includes('--ranks')) try { a = await askNotes(root, part, { allow, audience: 'app', extra, snapshot: snap }); } catch (e) { err = (e as Error).message; }
      out.push({
        part, src, key, answerRank, sourceRanks: fromSource.map(h => h.rank), keyedRanks: hits.filter(h => h.keyed).map(h => h.rank),
        top: hits.slice(0, 8).map(h => ({ rank: h.rank, note: h.note, kw: h.kw, mr: h.mr, keyed: h.keyed, text: h.text.slice(0, 160) })),
        answerPassage: hits.find(h => h.rank === answerRank)?.text ?? null,
        answer: a?.answer ?? err, notFound: a?.notFound ?? true, withheld: a?.withheld ?? null, shown: a?.hits.length ?? 0,
        right: !!key && !!a && !a.notFound && key.every(k => new RegExp(k, 'iu').test(norm(a!.answer))),
      });
    }
    rows.push({ n, q: q.q, kind: q.kind, parts: out });
    process.stderr.write(`diag ${letter} ${n}/${p.questions.length}\n`);
  }
  fs.writeFileSync(out, JSON.stringify(rows, null, 1));
}
main().catch(e => { console.error(e); process.exit(1); });
