// Child process for tests/phone-lookbehind-2026-11-23.test.ts: the Indian phone-number rule of src/context/silo.ts on 50,000 characters of whitespace,
// warmed up first. Started with `node --no-regexp-optimization --import tsx`: V8 then does not skip the look-behind the way it usually does (it does in
// a fresh process and not always in a long-lived one: the round 69 hang). One JSON line per line, printed as soon as it is measured.
import { detectRanges } from '../../src/context/silo.js';

const N = Number(process.argv[2] ?? 50_000);
const ws = (n: number, ch = ' ') => ch.repeat(n);
const CASES: Array<[string, () => void]> = [
  ['backup codes + blank lines (the round 69 line, 45,021 characters)', () => { detectRanges('backup codes' + '\n \n'.repeat(15_000) + '4F7K-92QX'); }],
  ['a number after a run of spaces', () => { detectRanges('x' + ws(N) + '9876543210'); }],
  ['a number after "ref" and a run of spaces', () => { detectRanges('ref' + ws(N) + '9876543210'); }],
  ['a number after "ref", spaces, a colon and spaces', () => { detectRanges('ref' + ws(N / 2) + ':' + ws(N / 2) + '9876543210'); }],
  ['a number after a run of line breaks', () => { detectRanges('ref' + ws(N, '\n') + '9876543210'); }],
];
const shorts = ['call me on 9876543210', 'ref: 9876543210', 'Hello world', 'my number is 98765 43210', 'backup codes: 4F7K-92QX', 'order no 9876543210 shipped'];
for (let i = 0; i < 3000; i++) detectRanges(shorts[i % shorts.length]);
for (const [name, f] of CASES) {
  let best = Infinity; // the better of two runs, so a busy machine does not decide it
  for (let i = 0; i < 2; i++) { const t0 = performance.now(); f(); best = Math.min(best, performance.now() - t0); }
  console.log(JSON.stringify({ name, ms: Math.round(best) }));
}
