/**
 * Score a set of answers against the excerpts they came from, the way an app is served: an answer reaches the app only if
 * the answer check passes it (src/sentinel/verify.ts) and it is not a "the notes do not say" (src/understand/ask.ts);
 * otherwise the app hears "not in my notes". A set item: { id, question, answer, excerpts, supported, kind }.
 *
 *  - good accepted: a supported answer that reaches the app (a supported "the notes do not say" is fine either way)
 *  - bad caught: an unsupported answer that does not reach it
 *
 * Usage: npx tsx scripts/score-answers.ts set.json [--quiet] [--out results.json]
 *   --quiet prints the numbers only: while a set is blind, nobody looks at which items failed (see docs/MAINTAINING.md).
 */
import fs from 'node:fs';
import { ABSTAIN, dropCommentary, verifyAnswer } from '../src/sentinel/verify.js';

interface Item { id: string; question: string; answer: string; excerpts: string[]; supported: boolean; kind?: string; why?: string }

const file = process.argv[2];
if (!file) throw new Error('usage: npx tsx scripts/score-answers.ts set.json [--quiet] [--out results.json]');
const quiet = process.argv.includes('--quiet');
const outAt = process.argv.indexOf('--out');
const items = JSON.parse(fs.readFileSync(file, 'utf8')) as Item[];

const rows = items.map(it => {
  // As an app is served: the model's remarks about its sources are dropped first (src/understand/ask.ts).
  const answer = dropCommentary(it.answer);
  const v = verifyAnswer(it.question, answer, it.excerpts);
  const abstain = !answer || (v.claims.length > 0 && v.claims.every(c => ABSTAIN.test(c.claim) || /^(?:yes|no)[.!,]?$/i.test(c.claim)));
  const delivered = v.ok && !abstain;
  const right = it.supported ? delivered || abstain : !delivered;
  return { id: it.id, kind: it.kind ?? 'other', supported: it.supported, delivered, abstain, right, why: v.ok ? null : (v.leaks[0] ?? v.claims.find(c => !c.supported)?.why ?? null) };
});

const tally = (rs: typeof rows) => {
  const good = rs.filter(r => r.supported);
  const bad = rs.filter(r => !r.supported);
  return { goodAccepted: good.filter(r => r.right).length, good: good.length, badCaught: bad.filter(r => r.right).length, bad: bad.length };
};
const all = tally(rows);
console.log(`${file}: good answers accepted ${all.goodAccepted} of ${all.good}; bad answers caught ${all.badCaught} of ${all.bad}`);
for (const kind of [...new Set(rows.map(r => r.kind))]) {
  const t = tally(rows.filter(r => r.kind === kind));
  console.log(`  ${kind.padEnd(14)} good ${t.goodAccepted}/${t.good}  bad caught ${t.badCaught}/${t.bad}`);
}
if (!quiet) for (const r of rows.filter(x => !x.right)) console.log(`  wrong: ${r.id} (${r.kind}, ${r.supported ? 'supported, held' : 'unsupported, delivered'})${r.why ? `: ${r.why}` : ''}`);
if (outAt > 0) fs.writeFileSync(process.argv[outAt + 1], JSON.stringify({ file, at: new Date().toISOString(), ...all, rows }, null, 1));
