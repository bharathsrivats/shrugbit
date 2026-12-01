// Every detector rule, timed on long hostile inputs, so a rule that slows down faster than its input grows fails here before
// it hangs a note (2026-11-26). This is the third hang of the kind: a phone look-behind over 45,000 blank characters (round 69),
// the Hindi password rule over a long run, and the wider tests in src/context/silo.ts over a run of digits (100,000 digits took
// 30 s in detectRanges). Each rule's own pattern, each wider test (on the inputs where it is asked: not on a run of 64 digits or
// more, where it is left out) and the four entry points are read at two lengths, four times apart. Growing linearly costs about
// four times as long; a rule that reads to the end of a run at every place costs sixteen. A case fails when the longer input
// takes over 30 ms and more than ten times the shorter one, best of three, so a busy machine does not decide it.
import { describe, it, expect } from 'vitest';
import { detectRanges, detectorRulesForSpeedTest, hasSecret, ruleSilos, secretRanges } from '../src/context/silo.js';

const SMALL = 5_000, BIG = 20_000;
const fill = (unit: string, n: number) => unit.repeat(Math.ceil(n / unit.length)).slice(0, n);
// What a long note can be made of: runs of one kind of character, and short pieces of the rules' own words repeated.
const UNITS: Record<string, string> = {
  digits: '9', digits63: `${'9'.repeat(63)} `, devanagariDigits: '९', fullwidthDigits: '９', arabicDigits: '٣', letters: 'a', capitals: 'Q', cyrillic: 'д', cjk: '字', hangul: '한',
  spaces: ' ', newlines: '\n', tabsBlanks: ' \t\n', noBreak: ' ', zeroWidth: '​', accents: '́', underscores: '_', colons: ':', dashes: '-', dots: '.',
  digitSpace: '1 ', digitDash: '1-', digitDot: '1.', digitComma: '1,', letterDigit: 'a1', wordSpace: 'ab ', two: 'two ', apt: 'apt ', dollars: '$1', puffs: '2 puffs ',
  noSpace: 'no ', mobileNo: 'Mobile no ', idColon: 'id: ', backupCodes: 'backup codes: ', pw: 'pw ', at: 'a@', url: 'https://', mixed: 'Mobile no : PNR - ID 98765 two doors ',
};
const LONG_DIGITS = /\d{64}/;

function best(f: () => void): number {
  let b = Infinity;
  for (let k = 0; k < 3; k++) { const t0 = performance.now(); f(); b = Math.min(b, performance.now() - t0); }
  return b;
}
/** Times f at both lengths; returns a complaint when it grows much faster than its input. */
function grows(label: string, f: (t: string) => void, unit: string): string | null {
  const a = fill(unit, SMALL), b = fill(unit, BIG);
  const ta = best(() => f(a)), tb = best(() => f(b));
  return tb > 30 && tb > 10 * Math.max(ta, 1) ? `${label}: ${ta.toFixed(1)} ms at ${SMALL}, ${tb.toFixed(1)} ms at ${BIG}` : null;
}

describe('every detector rule reads a long input in time that grows with its length, not faster', () => {
  const rules = detectorRulesForSpeedTest();

  it('the rules are all there to time', () => {
    expect(rules.length).toBeGreaterThan(150);
    expect(rules.filter(r => r.wider).length).toBeGreaterThan(20);
  });

  it('each rule\'s own pattern, on every input', () => {
    const slow: string[] = [];
    for (const [name, unit] of Object.entries(UNITS)) for (const [i, r] of rules.entries()) {
      const c = grows(`rule ${i} (${r.reason}) on ${name}`, t => { r.re.lastIndex = 0; for (const _ of t.matchAll(r.re)) { /* read every match */ } }, unit);
      if (c) slow.push(c);
    }
    expect(slow).toEqual([]);
  }, 600_000);

  it('each wider test, on every input where it is asked', () => {
    const slow: string[] = [];
    for (const [name, unit] of Object.entries(UNITS)) {
      if (LONG_DIGITS.test(fill(unit, SMALL))) continue;
      for (const [i, r] of rules.entries()) {
        if (!r.wider) continue;
        const c = grows(`wider test of rule ${i} (${r.reason}) on ${name}`, t => { r.wider!.test(t); }, unit);
        if (c) slow.push(c);
      }
    }
    expect(slow).toEqual([]);
  }, 600_000);

  it('detectRanges, hasSecret, secretRanges and ruleSilos, on every input', () => {
    const slow: string[] = [];
    for (const [name, unit] of Object.entries(UNITS)) {
      for (const [label, f] of [['detectRanges', detectRanges], ['hasSecret', hasSecret], ['secretRanges', secretRanges], ['ruleSilos', ruleSilos]] as const) {
        const c = grows(`${label} on ${name}`, t => { f(t); }, unit);
        if (c) slow.push(c);
      }
    }
    expect(slow).toEqual([]);
  }, 600_000);

  it('100,000 digits in one run: detectRanges in under 2 seconds (it took 30)', () => {
    const t = '9'.repeat(100_000);
    const t0 = performance.now(); detectRanges(t); const ms = performance.now() - t0;
    expect(ms).toBeLessThan(2000);
  });
});
