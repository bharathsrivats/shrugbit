/**
 * The filing settings a scripts/bench-tags-run.ts command line asks for, read in one place. The bench reads
 * its flags through benchFiling, and the parity test reads the measured runs' command line through
 * the same function, so the product's Automatic filing switch is compared with what the bench really set, not with a copy of it.
 *
 * applyBenchFiling makes the vault settings the bench leaves in force when it scores, with the same product calls in the same order as
 * bench-tags-run.ts main: strict filing off only with --strict-filing-off; the zero-question layer off unless --zq; with --zq it is set
 * on again before the re-sort; the reader turned on with its rule (the product's default when none is named); the RX release set only by
 * --rx-release on; the strictness scored last (strict when every level is scored).
 */
import { setStrictFiling, setStrictness, setZeroQuestion, type Strictness } from '../src/context/tags.js';
import { enableWholeNote, type RuleName } from '../src/sentinel/whole-note.js';
import { setRxRelease } from '../src/sentinel/rx-release.js';

export interface BenchFiling {
  embed: string;
  strictness: string;
  strictFilingOff: boolean;
  zq: boolean;
  wholeNote: boolean;
  /** '' means the product's default rule. */
  wholeNoteRule: string;
  rxRelease: 'on' | 'off';
  /** '' means not asked for (the bench turns the second opinion and the subject check off unless named). */
  secondOpinion: string;
  subjectCheck: string;
  /** '' means the product's own follow-on rule. */
  follow: string;
  /** true with --area-probe, false with --no-probe (which wins, as in the bench), null for the product's own setting. */
  areaProbe: boolean | null;
}

export function benchFiling(argv: readonly string[]): BenchFiling {
  const arg = (k: string, d: string) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
  const rx = arg('--rx-release', 'off');
  if (rx !== 'on' && rx !== 'off') throw new Error('--rx-release takes on or off');
  return {
    embed: arg('--embed', 'embeddinggemma:300m-qat-q8_0'),
    strictness: arg('--strictness', 'all'),
    strictFilingOff: argv.includes('--strict-filing-off'),
    zq: argv.includes('--zq'),
    wholeNote: argv.includes('--whole-note'),
    wholeNoteRule: arg('--whole-note-rule', ''),
    rxRelease: rx,
    secondOpinion: arg('--second-opinion', ''),
    subjectCheck: arg('--subject-check', ''),
    follow: arg('--follow', ''),
    areaProbe: argv.includes('--no-probe') ? false : argv.includes('--area-probe') ? true : null,
  };
}

/** The vault settings the bench leaves in force when it scores (flow later, the measured runs' flow). */
export function applyBenchFiling(root: string, b: BenchFiling): void {
  if (b.strictFilingOff) setStrictFiling(false, root);
  if (!b.zq) setZeroQuestion(false, root);
  if (b.zq) setZeroQuestion(true, root);
  if (b.wholeNote) {
    if (b.wholeNoteRule) enableWholeNote(root, { rule: b.wholeNoteRule as RuleName }); else enableWholeNote(root);
    if (b.rxRelease === 'on') setRxRelease(true, root);
  }
  setStrictness((b.strictness === 'all' ? 'strict' : b.strictness) as Strictness, root);
}
