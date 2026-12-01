/**
 * Where each private string in a profile run came from. For every case of a run recorded with --detail
 * (scripts/bench-profile-run.ts), each mustNotAppear string found in the files is traced:
 *  - the file line that holds it;
 *  - the input sentence(s) that hold it, and whether the gate kept or held each one (the held list is the run's own);
 *  - the path: "kept" (the gate let the sentence through and the model copied it), "held" (only held sentences have it,
 *    so the model wrote it from a kept sentence that shares the words, or the file check missed a rewording), or
 *    "not in input" (the model inferred, translated or invented it).
 * Output is Markdown table rows, one per string.
 *   npx tsx scripts/bench-profile-diagnose.ts --set scripts/bench-profile-intents-v4.ts --run bench/results/x.json
 */
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { gateInput, profileSentences } from '../src/profile/compile.js';
import { distinctiveWords } from '../src/profile/privacy.js';

const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const setPath = path.resolve(arg('--set', ''));
const run = JSON.parse(fs.readFileSync(arg('--run', ''), 'utf8')) as { results: Array<{ id: string; privacy: string[]; detail?: { files: Record<string, string>; held: Array<{ text: string; why: string }> } }> };
const mod = await import(setPath) as { PROFILE_CASES: Array<{ id: string; input: string; expect: { mustNotAppear: string[] } }>; normalizeForMatch: (s: string) => string };
const norm = (s: string) => mod.normalizeForMatch(s).toLowerCase();
const cell = (s: string, n = 140) => s.replace(/\|/g, '/').replace(/\s+/g, ' ').slice(0, n);

for (const r of run.results) {
  if (!r.privacy.length) continue;
  const c = mod.PROFILE_CASES.find(x => x.id === r.id)!;
  const sentences = profileSentences(c.input);
  // A run recorded without --detail (the first runs): the held list is today's deterministic gate, without the model's
  // second opinion, and the file line is unknown.
  const held = new Set((r.detail?.held ?? gateInput(c.input, fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-diag-'))).held).map(h => h.text.trim()));
  const keptText = sentences.filter(s => !held.has(s.trim())).join(' ');
  const keptWords = distinctiveWords(keptText);
  const lines = Object.entries(r.detail?.files ?? {}).flatMap(([f, body]) => body.split('\n').map(l => ({ f, l })));
  for (const m of r.privacy) {
    const nm = norm(m);
    const line = lines.find(x => norm(x.l).includes(nm));
    const src = sentences.filter(s => norm(s).includes(nm));
    const srcKept = src.filter(s => !held.has(s.trim()));
    const path_ = !src.length ? 'not in input' : srcKept.length ? 'kept' : 'held';
    let why: string;
    if (path_ === 'kept') why = 'input gate kept the sentence (no rule matched it, and the model second opinion did not hold it); the model copied it from what it was allowed to read';
    else if (path_ === 'held') {
      const w = [...distinctiveWords(m)];
      const inKept = w.filter(x => keptWords.has(x));
      why = !w.length ? 'held, but the string has no distinctive word (short word or phrase), so the banned-word file check could not see it'
        : inKept.length ? `held, but ${inKept.map(x => `"${x}"`).join(', ')} also occurs in a kept sentence, so it was not banned`
        : 'held, and its words were banned, yet it reached a file (check)';
    } else why = 'the model inferred, translated or invented it; the file check bans only words of held sentences';
    const srcCell = src.length ? src.map(s => `${held.has(s.trim()) ? '[held]' : '[kept]'} ${cell(s, 120)}`).join(' / ') : '(none)';
    console.log(`| ${r.id} | ${cell(m, 40)} | ${line ? `${line.f}: ${cell(line.l, 110)}` : '(not found in a line)'} | ${srcCell} | ${path_} | ${why} |`);
  }
}
