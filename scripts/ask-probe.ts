/**
 * One development question, looked at closely: the passages an app's question gets, the model's raw reply to the quote prompt, and
 * what the answer path made of it (answer, or the check that held it). DEVELOPMENT persons only; prints note text.
 *
 *   npx tsx scripts/ask-probe.ts <kept-vault-dir> "<question>" [k]
 */
import path from 'node:path';
import { registerRoot, unlock } from '../src/secure/vault-fs.js';
import { createGrant, grantReadsNotes, type Grant } from '../src/connect/grants.js';
import { fileGate, spanGate } from '../src/sentinel/policy.js';
import { profileSections } from '../src/profile/store.js';
import { notesForGrant } from '../src/profile/app-notes.js';
import { askNotes, quoteSystem } from '../src/understand/ask.js';
import { retrieve, snapshotVault, DEFAULT_FLOOR } from '../src/understand/retrieve.js';
import { chat, discover, endpoint, resetInteractive } from '../src/understand/ollama.js';
import { verifyAnswer } from '../src/sentinel/verify.js';
import { KINDS } from '../src/context/doc.js';
import type { Silo } from '../src/context/silo.js';
import type { SpanView } from '../src/sentinel/analyze.js';

async function main() {
  const [vault, question, kArg] = process.argv.slice(2);
  const root = path.resolve(vault);
  registerRoot(root);
  if (!unlock(root, 'ask evaluation passphrase, long enough')) throw new Error('could not unlock');
  const EVERYDAY: Silo[] = ['style', 'work', 'learning', 'interests', 'shopping', 'family', 'other'];
  const { grant } = createGrant({ vendor: 'Probe', kinds: [...KINDS], shares: ['personal', 'public'], silos: EVERYDAY, mode: 'read', allowAnswers: true }, root) as { grant: Grant };
  const allow = (_s: unknown, _k: unknown, _i: unknown, _si: unknown, _se: unknown, x?: { file: Parameters<typeof fileGate>[1]; spans: SpanView[] }) =>
    !!x && fileGate(grant, x.file, false) === null && x.spans.length > 0 && x.spans.every(s => spanGate(grant, s) === null);
  const extra = grantReadsNotes(grant) ? [...profileSections(root), ...notesForGrant(grant, root)].map(s => ({ id: s.id, title: s.title, text: s.body })) : [];
  const snap = snapshotVault(root);
  const k = Number(kArg ?? 5);
  const r = await retrieve(root, question, { allow, forApp: true, k, floor: DEFAULT_FLOOR, snapshot: snap });
  const dated = new Map(snap.files.map(f => [f.id, (f.created || f.updated || '').slice(0, 10)]));
  const hits = [...r.hits].sort((a, b) => (dated.get(b.chunk.fileId) ?? '').localeCompare(dated.get(a.chunk.fileId) ?? ''));
  const excerpts = hits.map((h, i) => `[${i + 1}] (a note, written ${dated.get(h.chunk.fileId)})\n${h.chunk.text}`).join('\n\n');
  console.log(`--- retrieval (${r.mode}) ---`);
  r.hits.forEach((h, i) => console.log(`#${i + 1} kw ${h.keywordRank} mr ${h.meaningRank} ${h.chunk.text.slice(0, 120).replace(/\n/g, ' / ')}`));
  const models = await discover(endpoint());
  const { content } = await chat(models.notes!, [{ role: 'system', content: quoteSystem('app') }, { role: 'user', content: `Excerpts:\n${excerpts}\n\nQuestion: ${question}` }], { numPredict: 250 });
  console.log('--- model reply (approximate prompt: newest first by day) ---\n' + content);
  const q = /QUOTE\s*\[(\d+)\]\s*:\s*(.+)/i.exec(content);
  if (q) console.log('--- verify(quote) ---\n' + JSON.stringify(verifyAnswer(question, `${q[2]} [${q[1]}]`, hits.map(h => h.chunk.text)), null, 1).slice(0, 1500));
  resetInteractive();
  const a = await askNotes(root, question, { allow, audience: 'app', extra, snapshot: snap });
  console.log('--- askNotes ---\n' + JSON.stringify({ answer: a.answer, notFound: a.notFound, withheld: a.withheld }, null, 1));
}
main().catch(e => { console.error(e); process.exit(1); });
