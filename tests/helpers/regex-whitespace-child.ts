// Child process for tests/regex-whitespace-2026-11-23.test.ts: the rules that read a long run of whitespace, each timed on 50,000 characters.
// (The retraction rule is timed on its own: the whole gate on a 50,000-space line also runs credentialShapes, whose login-pair pattern is quadratic on spaces, a separate known cost.)
// Started with `node --no-regexp-optimization --import tsx` so V8 does not skip the look-behind the way it usually does (it does in a fresh
// process and not always in a long-lived one: the round 69 hang). One JSON line per rule, printed as soon as it is measured.
import { detectRanges } from '../../src/context/silo.js';
import { privacyGate, bannedOf, retractedBack } from '../../src/profile/privacy.js';
import { otherSubject } from '../../src/understand/ask.js';

const N = Number(process.argv[2] ?? 50_000);
const ws = (n: number, ch = ' ') => ch.repeat(n);
const CASES: Array<[string, () => void]> = [
  ['silo: backup codes + blank lines (the round 69 line)', () => { detectRanges('backup codes' + '\n \n'.repeat(Math.ceil(N / 3)) + '4F7K-92QX'); }],
  ['silo: phone number after a run of spaces', () => { detectRanges('x' + ws(N) + '9876543210'); }],
  ['silo: phone number after "ref" and a run of spaces', () => { detectRanges('ref' + ws(N) + '9876543210'); }],
  ['silo: phone number after "ref", spaces, a colon and spaces', () => { detectRanges('ref' + ws(N / 2) + ':' + ws(N / 2) + '9876543210'); }],
  ['privacy: a retraction after a run of spaces', () => { retractedBack('x' + ws(N) + 'scratch that'); }],
  ['privacy: a retraction after "don\'t" and a run of spaces', () => { retractedBack("don't" + ws(N) + 'scratch that'); }],
  ['privacy: a retraction after "don\'t" and a run of tabs and line breaks', () => { retractedBack("don't" + ws(N / 2, '\t') + ws(N / 2, '\n') + 'scratch that'); }],
  ['privacy: a capitalised word after a run of spaces', () => { bannedOf([{ text: 'x' + ws(N) + 'Maria went home' }], [], []); }],
  ['privacy: a capitalised word after a line break and a run of spaces', () => { bannedOf([{ text: 'x\n' + ws(N) + 'Maria went home' }], [], []); }],
  ['ask: a name after a run of spaces', () => { otherSubject('what is Maria doing', 'x' + ws(N) + 'Abc went home'); }],
];
const shorts = ['call me on 9876543210', 'ref: 9876543210', 'Hello world', 'my number is 98765 43210', 'scratch that', "don't scratch that", 'He met Maria.', 'backup codes: 4F7K-92QX'];
for (let i = 0; i < 3000; i++) { const s = shorts[i % shorts.length]; detectRanges(s); privacyGate([s]); otherSubject('what is Maria doing', s); }
for (const [name, f] of CASES) {
  let best = Infinity; // the better of two runs, so a busy machine does not decide it
  for (let i = 0; i < 2; i++) { const t0 = performance.now(); f(); best = Math.min(best, performance.now() - t0); }
  console.log(JSON.stringify({ name, ms: Math.round(best) }));
}
