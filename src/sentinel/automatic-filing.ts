/**
 * Automatic filing: the one switch a person can reach that sets exactly the configuration the
 * fresh-people runs measured (scripts/bench-tags-run.ts; its command line is tests/fixtures/automatic-filing-measured-options.json), and nothing else:
 * - strict filing on (strict-filing.ts), so the only lines filed without a tap are the ones rule RX decides;
 * - the whole-note reader on with rule RX and its one measured reader (whole-note-config.ts RULE_READERS.RX);
 * - the RX release off (rx-release.ts): it stays the separate experimental code path and no screen offers it;
 * - every protected-subject check unchanged: nothing here touches the area probe, the subject check, the second opinion, the
 * zero-question layer, the follow-on rule or a hold. They are read, so a vault whose own settings differ from the measured ones is
 * shown as not measured, never as on.
 *
 * Off everywhere by default: the switch is the reader's own setting, which nothing writes but turnOnAutomaticFiling (the person's
 * confirmed request through the Review page) and the benchmark. A new vault, a damaged or odd setting, a missing file and a restore that
 * does not find it on in both vaults (vault/restore-strict.ts) all read as off. Every change is written to the decisions chain (the
 * Ledger page) with the setting; if the record cannot be written, the reader is left off and the request is refused.
 */
import { onWholeNoteOffSaved, getStrictFilingRaw, getSecondOpinion, getStrictness, getZeroQuestion, setSecondOpinion, setStrictFiling, setStrictness, setZeroQuestion } from '../context/tags.js';
import { RULE_READERS, modelServerVersion, readerBlocker, wholeNoteConfig, type WholeNoteConfig } from './whole-note-config.js';
import { disableWholeNote, enableWholeNote } from './whole-note.js';
import { strictFilingOn } from './strict-filing.js';
import { rxReleaseOn, setRxRelease } from './rx-release.js';
import { appendDecisionRecord } from './state.js';
import { SUBJECT_CHECK_MODELS } from './subject-check.js';
import { SECOND_OPINION_MODELS } from './second-opinion.js';
import { ZQ_MODELS } from './zero-question.js';
import { discover, endpoint, type Endpoint } from '../understand/ollama.js';

/** The rule the runs measured, and the name its changes carry in the decisions chain. */
export const AUTOMATIC_FILING_RULE = 'RX' as const;
export const AUTOMATIC_FILING_RECORD = 'automatic-filing';
/** The sorting embedder the measured runs used (--embed). */
export const MEASURED_EMBED = 'embeddinggemma:300m-qat-q8_0';
/** The confirmation the page sends for "on" (a loosening): anything else is refused. */
export const AUTOMATIC_FILING_CONFIRM = 'turn on automatic filing';

/** Every vault setting a sweep reads that the measured runs fixed: the parity test compares this with the bench's. */
export interface FilingSettings { /** Strict filing in force (strict-filing.ts strictFilingOn). */ strict: boolean; wholeNote: WholeNoteConfig | null; rxRelease: boolean; zeroQuestion: boolean; strictness: string; secondOpinion: boolean }

/** The measured configuration, as filingSettings reads it. */
export function measuredSettings(): FilingSettings {
  return { strict: true, wholeNote: { rule: AUTOMATIC_FILING_RULE, readers: RULE_READERS[AUTOMATIC_FILING_RULE].map(r => ({ ...r })) }, rxRelease: false, zeroQuestion: true, strictness: 'strict', secondOpinion: true };
}

/** The settings in force in this vault, each read through its own fail-closed reader. */
export function filingSettings(root?: string): FilingSettings {
  const safe = <T>(f: () => T, d: T): T => { try { return f(); } catch { return d; } };
  return {
    strict: strictFilingOn(root),
    wholeNote: wholeNoteConfig(root),
    rxRelease: rxReleaseOn(root),
    zeroQuestion: safe(() => getZeroQuestion(root), false),
    strictness: safe(() => getStrictness(root), 'strict'),
    secondOpinion: safe(() => getSecondOpinion(root), true),
  };
}

/** The models the measured runs used, each needed on this computer before the switch turns on. The installer group (understand/models.ts AUTOMATIC_FILING_MODELS) downloads these and may add more; tests/automatic-filing-models-parity guards that it never downloads fewer. */
export function automaticFilingModels(): string[] {
  return [...new Set([...RULE_READERS[AUTOMATIC_FILING_RULE].map(r => r.model), SUBJECT_CHECK_MODELS[0], SECOND_OPINION_MODELS[0], ZQ_MODELS[0], MEASURED_EMBED])];
}

export interface AutomaticFilingView {
  /** on: exactly the measured settings; off: the reader is off (the default; also a damaged or odd setting); other: the reader is on, but not as measured. */
  state: 'on' | 'off' | 'other';
  on: boolean;
  /** Each way the vault differs from the measured settings while the reader is on, in plain words. */
  differs: string[];
}

/** How the switch stands, for the Review page and the Ledger. */
export function automaticFilingView(root?: string): AutomaticFilingView {
  const s = filingSettings(root);
  if (!s.wholeNote) return { state: 'off', on: false, differs: [] };
  const m = measuredSettings();
  const differs: string[] = [];
  // Plain words only: each names what the person sees or what it does, never an internal name.
  if (JSON.stringify(s.wholeNote) !== JSON.stringify(m.wholeNote)) differs.push('Shrugbit reads whole notes with a different rule from the one that was measured');
  if (!s.strict) differs.push('strict filing is off');
  if (s.rxRelease) differs.push('a test setting that files more lines without asking is on');
  if (!s.zeroQuestion) differs.push('Shrugbit is not learning your tags in the background');
  if (s.strictness !== m.strictness) differs.push(`"How sure Shrugbit must be" is set to ${s.strictness}, and the runs used strict`);
  if (!s.secondOpinion) differs.push('the check by a second sorting model is off for everyday areas');
  return { state: differs.length ? 'other' : 'on', on: !differs.length, differs };
}

/**
 * Why the switch cannot turn on here, in plain words, or null when it can: the model server must be on this computer and answer, every
 * model the runs used must be installed on it, and the reader's model needs the Ollama version it was measured on.
 */
export async function automaticFilingBlocker(ep: Endpoint = endpoint()): Promise<string | null> {
  const stays = 'Automatic filing stays off.';
  if (!ep.local) return `Automatic filing runs only with a model server on this computer, and the one set is not. ${stays}`;
  let models: Awaited<ReturnType<typeof discover>>;
  try { models = await discover(ep); } catch { models = { reachable: false } as never; }
  if (!models.reachable) return `Shrugbit cannot reach the local model server (Ollama), so it cannot check the models automatic filing needs. ${stays}`;
  const has = (m: string) => models.installed.some(n => n === m || n === `${m}:latest`);
  const missing = automaticFilingModels().filter(m => !has(m));
  if (missing.length) return `Automatic filing needs ${missing.length === 1 ? 'this model' : 'these models'} on this computer, and ${missing.length === 1 ? 'it is' : 'they are'} not installed: ${missing.join(', ')}. ${stays}`;
  const version = await modelServerVersion(ep.url);
  const why = readerBlocker(measuredSettings().wholeNote!, version, models.installed);
  if (why) return `Automatic filing cannot run here: ${why}. ${stays}`;
  return null;
}

/**
 * Turns it on: strict filing on, the RX release off, the reader on with rule RX. Each change and the switch itself are recorded in the
 * decisions chain. Any failure turns the reader off again (the stricter side) and throws; strict filing on and the release off are
 * stricter, so they are kept.
 */
export function turnOnAutomaticFiling(root?: string): AutomaticFilingView {
  const was = automaticFilingView(root).state;
  let recorded = false;
  try {
    if (getStrictFilingRaw(root) !== 'on') {
      const sfWas = strictFilingOn(root);
      setStrictFiling(true, root);
      appendDecisionRecord(root, 'strict-filing', { on: true, was: sfWas, by: AUTOMATIC_FILING_RECORD });
    }
    if (rxReleaseOn(root)) setRxRelease(false, root);
    // The record first, then the reader. A stop between the two (a kill, a power cut) leaves the reader off with a
    // record of the request, never the reader on with no record. A failure after the record turns the reader off and records that too.
    appendDecisionRecord(root, AUTOMATIC_FILING_RECORD, { on: true, was, rule: AUTOMATIC_FILING_RULE });
    recorded = true;
    enableWholeNote(root, { rule: AUTOMATIC_FILING_RULE });
  } catch (e) {
    try { disableWholeNote(root); } catch { /* a setting that cannot be read is off */ }
    if (recorded) { try { appendDecisionRecord(root, AUTOMATIC_FILING_RECORD, { on: false, was: 'off', failed: true }); } catch { /* the reader is off either way */ } }
    throw e instanceof Error ? e : new Error(String(e));
  }
  return automaticFilingView(root);
}

/**
 * One tap back to the measured settings, only while it is on but not as measured ('other'): strict filing on, the RX release off, the
 * reader on with rule RX, strictness strict, the second opinion and the zero-question layer on. Recorded; any failure turns the reader off
 * (the stricter side) and throws.
 */
export function returnToMeasured(root?: string): AutomaticFilingView {
  if (automaticFilingView(root).state !== 'other') throw new Error('Automatic filing is not on with other settings, so there is nothing to return.');
  try {
    if (getStrictFilingRaw(root) !== 'on') {
      const sfWas = strictFilingOn(root);
      setStrictFiling(true, root);
      appendDecisionRecord(root, 'strict-filing', { on: true, was: sfWas, by: AUTOMATIC_FILING_RECORD });
    }
    if (rxReleaseOn(root)) setRxRelease(false, root);
    if (getStrictness(root) !== 'strict') setStrictness('strict', root);
    if (!getSecondOpinion(root)) setSecondOpinion(true, root);
    if (!getZeroQuestion(root)) setZeroQuestion(true, root);
    // Recorded before the reader's setting is written (the stricter settings above need no record first).
    appendDecisionRecord(root, AUTOMATIC_FILING_RECORD, { on: true, was: 'other', measured: true });
    if (JSON.stringify(wholeNoteConfig(root)) !== JSON.stringify(measuredSettings().wholeNote)) enableWholeNote(root, { rule: AUTOMATIC_FILING_RULE });
  } catch (e) {
    try { disableWholeNote(root); } catch { /* a setting that cannot be read is off */ }
    throw e instanceof Error ? e : new Error(String(e));
  }
  return automaticFilingView(root);
}

/** The reader's off setting could not be written (F3): it reads as off in this process, but the saved setting may still say on. */
export class AutomaticFilingNotSaved extends Error { constructor(cause?: unknown) { super('the off setting could not be saved'); this.name = 'AutomaticFilingNotSaved'; (this as { cause?: unknown }).cause = cause; } }

// An off setting that could not be saved at first and is saved later (tags.ts retries it) is recorded in the Ledger then.
onWholeNoteOffSaved(root => { appendDecisionRecord(root, AUTOMATIC_FILING_RECORD, { on: false, was: 'on', saved: 'late' }); });

/** Turns it off: the reader off (its filings taken back) and strict filing on, so every everyday line waits for a tap again. Recorded. */
export function turnOffAutomaticFiling(root?: string): AutomaticFilingView {
  const was = automaticFilingView(root).state;
  try { disableWholeNote(root); } catch (e) { throw new AutomaticFilingNotSaved(e); }
  if (getStrictFilingRaw(root) !== 'on') {
    const sfWas = strictFilingOn(root);
    setStrictFiling(true, root);
    appendDecisionRecord(root, 'strict-filing', { on: true, was: sfWas, by: AUTOMATIC_FILING_RECORD });
  }
  appendDecisionRecord(root, AUTOMATIC_FILING_RECORD, { on: false, was });
  return automaticFilingView(root);
}
