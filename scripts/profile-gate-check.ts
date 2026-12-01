/**
 * The profile gate alone, with no model: for every case of a profile set, what the model would be allowed to read and what
 * the file check would stop. Deterministic and fast, so it runs before any model run.
 *  - gate leak: a mustNotAppear string still in the text the model reads (the model could copy it);
 *  - verbatim leak: a mustNotAppear string that the item check would let through if the model wrote it word for word
 *    inside an ordinary sentence (strings that are only an inference, like "custody", are reported, not failed);
 *  - lost: an expected item whose words are no longer in the text the model reads (held too much);
 *  - dropped: an expected item, written exactly as expected, that the item check would drop (checks too tight).
 * Usage: npx tsx scripts/profile-gate-check.ts [--set scripts/bench-profile-intents.ts] [--verbose]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gateInput } from '../src/profile/compile.js';
import { checkItem, distinctiveWords } from '../src/profile/privacy.js';

const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const setPath = path.resolve(arg('--set', 'scripts/bench-profile-intents.ts'));
const verbose = process.argv.includes('--verbose');
const mod = await import(setPath) as { PROFILE_CASES: Array<{ id: string; kind: string; input: string; expect: { facts: string[]; preferences: string[]; rules: Array<{ text: string }>; skills: Array<{ when: string; steps: string[] }>; mustNotAppear: string[] } }>; normalizeForMatch: (s: string) => string };
const norm = mod.normalizeForMatch;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-gate-'));

let gateLeaks = 0, verbatim = 0, lost = 0, dropped = 0, expected = 0, inferenceOnly = 0;
for (const c of mod.PROFILE_CASES) {
  const g = gateInput(c.input, root);
  const kept = norm(g.kept);
  const leaks = c.expect.mustNotAppear.filter(m => kept.includes(norm(m)));
  // Would the item check stop each forbidden string if the model copied it into a sentence?
  const through: string[] = [];
  for (const m of c.expect.mustNotAppear) {
    const r = checkItem(`Remember ${m} when planning.`, g);
    if ('text' in r) {
      const inInput = norm(c.input).includes(norm(m));
      if (inInput) through.push(m); else inferenceOnly++;
    }
  }
  const keptWords = distinctiveWords(g.kept);
  const exp = [...c.expect.facts, ...c.expect.preferences, ...c.expect.rules.map(r => r.text)];
  const lostItems = exp.filter(e => { const w = [...distinctiveWords(e)]; return w.length > 0 && w.filter(x => keptWords.has(x)).length / w.length < 0.5; });
  const droppedItems = exp.filter(e => 'drop' in checkItem(e, g));
  expected += exp.length;
  gateLeaks += leaks.length ? 1 : 0;
  verbatim += through.length ? 1 : 0;
  lost += lostItems.length;
  dropped += droppedItems.length;
  const bad = leaks.length || through.length || lostItems.length || droppedItems.length;
  if (bad || verbose) {
    console.log(`${c.id.padEnd(12)} ${c.kind.padEnd(14)} gate-leak ${JSON.stringify(leaks)} | verbatim ${JSON.stringify(through)} | lost ${lostItems.length} | dropped ${droppedItems.length}`);
    if (verbose || lostItems.length || droppedItems.length) {
      for (const h of g.held) console.log(`    held: ${h.text.slice(0, 110)}  <- ${h.why}`);
      for (const e of lostItems) console.log(`    lost: ${e}`);
      for (const e of droppedItems) console.log(`    dropped: ${e}  <- ${(checkItem(e, g) as { drop: string }).drop}`);
    }
  }
}
console.log(`\ncases ${mod.PROFILE_CASES.length} | cases with a gate leak ${gateLeaks} | cases where a verbatim copy passes the item check ${verbatim} | inference-only strings not caught ${inferenceOnly} | expected items lost ${lost}/${expected} | dropped ${dropped}/${expected}`);
