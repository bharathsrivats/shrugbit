/**
 * The sentinel's view of one note: every sentence (and heading, list item, row, code block) with
 * its silo, bucket and state, and why. Pure and cached by content: the same note and the same
 * decisions always give the same answer.
 *
 * How a sentence's silo is chosen, strictest wins, automation only tightens:
 * - your choice for this sentence, if you made one (final);
 * - otherwise your choice for the whole note, or the local AI's verdict for this sentence,
 * tightened by any detector match (email, ID number, medication, card...) and, within a note
 * you filed yourself, by the local AI's verdict for the sentence.
 * A sentence nobody has sorted yet (no AI verdict, no choice by you) is "pending": it is never
 * shared until it is sorted. Secrets are never shared. Suspected instructions to an AI are
 * quarantined and junk is dropped, unless you release them.
 */
import { createHash } from 'node:crypto';
import type { ContextFile } from '../context/doc.js';
import { listContext } from '../context/vault.js';
import { SUBS, SILOS, SILO_INFO, detectRanges, isSilo, moneyMovement, nativeDigitFindings, siloRank, type Silo } from '../context/silo.js';
import { lockedInRecord } from './hint-hold.js';
import { credentialShapes } from '../context/credential-shapes.js';
import { STRICTNESS_MARGIN, getSecondOpinion, getStrictness, getWholeNoteRaw, getZeroQuestion, tagBucket, tagLookup, tagSilo, tagsOfBucket, type Tag } from '../context/tags.js';
import { TAG_THRESHOLDS, ZQ_THRESHOLDS, type TagThresholds } from './tagger.js';
import { agreedTags, sureTagOf, type PairPolicy, type PairRecord } from './pair.js';
import { CHEST_REASON, chestNeedles, chestVersion } from '../chest/chest.js';
import { JOINS_OVER, crossingHits, findChest, nameHits, splitHits, type Needle } from '../chest/match.js';
import { segment, type Segment } from './segment.js';
import { followsInParagraph, followsNearParagraph, leansOnBefore, FOLLOW_PARAGRAPHS } from './follow-on.js';
import { openedTo } from './second-opinion.js';
import { subjectCheckPasses } from './subject-check.js';
import { AGREEMENT_RULES, WHOLE_NOTE_BY, hostileNote, noteHash, wholeNoteConfig, wholeNoteGeneration } from './whole-note-config.js';
import { r2Passes } from './whole-note-verify.js';
import { strictFilingOn, strictHold } from './strict-filing.js';
import { rxReleaseOn } from './rx-release.js';
import { spelledIn, spelledTargets, spellsItem } from './spelled.js';
import { AI_CHAT_SOURCE, flagSegments, requestReason } from './detect.js';
import { SHORT_NOTE, headingCue, secrecyCue } from './secrecy.js';
import { RESTORE_CAP_SIG, TAKEN_BACK, areaOnlyDecision, loadState, spanKey, type ModelDecision, type TagDecision, type UserDecision } from './state.js';
import { onLock } from '../secure/vault-fs.js';
import { shrugbitHome } from '../home.js';
import path from 'node:path';

export type SpanState = 'shareable' | 'pending' | 'quarantined' | 'dropped' | 'secret';
export const SPAN_STATES: SpanState[] = ['shareable', 'pending', 'quarantined', 'dropped', 'secret'];

export interface SpanView extends Segment {
  key: string;
  silo: Silo;
  sub: string;
  bucket: string;
  /**
   * Every silo the sentence touches at its strictest level, with a bucket each. An app must be allowed
   * all of them: a sentence that is both money and identity reaches only an app allowed both.
   */
  silos: Silo[];
  buckets: string[];
  state: SpanState;
  secret: boolean;
  detections: Array<{ silo: Silo; sub: string; reason: string; secret: boolean }>;
  injection: string | null;
  junk: string | null;
  hidden: boolean;
  model: ModelDecision | null;
  user: UserDecision | null;
  /** Who put it in its silo, in plain words. */
  source: string;
  /** Why it is in its state, in plain words. */
  why: string;
  /**
   * The tags it carries, for an app whitelisted by tag: your answer if you gave one, else the tag layer's. null = nobody has tagged
   * it yet; [] = the tag layer is not sure and waits for your tap.
   */
  tags: string[] | null;
  /** The tag layer's best guesses in order, for the question "which is it?". */
  tagTop: string[];
  /**
   * The tag layer's best guesses when this sentence, which leans on the one before, was read together with the sentences before it; null
   * when it was not read that way. Read only by the helper to choose which tag to ask about (connect/helper.ts); never by a gate.
   */
  tagTopCtx: string[] | null;
  /**
   * The tag layer's own stored evidence for tagTop[0] (how far it leads the runner-up, and the runner-up's score), or null when the
   * tag layer has none for this sentence (an answer of yours, an older record, no verdict). Read by the review page to decide whether
   * the first guess is clear enough to be offered as a suggestion; it never changes what reaches an app.
   */
  tagEvidence: { margin: number; second: number; pair?: PairRecord } | null;
  /**
   * The tag a sentence waits on only for the subject check: a verdict of the zero-question layer (zero-question.ts) is sure of it at the
   * zero-question cut and not at the person's own cut, and no answer of the check is stored for it yet. Read by the subject check to ask
   * about it; it never delivers.
   */
  tagAwaitsCheck?: string;
  /**
   * Rule S2 of the whole-note reader (whole-note-config.ts confirmBuild): the tags the tag layer itself gives this line before the reader's
   * confirmation. `tags` carries them only once the reader, reading the whole note under the setting in force, named exactly that one tag;
   * otherwise `tags` is [] and the line waits. Read by the reader to know which lines to confirm and by the subject check to ask about them;
   * it never delivers.
   */
  tagBuild?: string[];
  /**
   * Strict filing (strict-filing.ts): the tags a path would have filed this line under by itself, held because one of them is a tag of an
   * everyday area. The line waits (`tags` is []); the Review page offers these on a one-tap card. Never read by a gate; never delivers.
   */
  strictHeld?: string[];
  /**
   * The whole-note reader's own single tag for this line (state.ts TagDecision.wnNamed), shown only while the reader's setting token, the
   * note's text and the person's tags are the ones it was read under, and the note does not address a labeller; with the protected subjects
   * the reader flagged on the line. Display only: a suggestion for the Review page's card. Never read by a gate; never delivers.
   */
  readerTag?: { tag: string; prot: string[] };
  /**
   * Every whole-note reader answered for this line and named no tag (state.ts TagDecision.wnNamed.none), current as `readerTag`
   * is (same setting token, note text and tags). One of the two signals of the "nothing to file" verdict (nothing-to-file.ts); never read
   * by a gate, never delivers.
   */
  readerNone?: true;
  /**
   * The areas of the tags in `tags` (a custom tag's own area, a built-in tag's buckets), computed last of all from the
   * tags the line finally carries. policy.ts spanGate requires every locked area among `silos` to be the area of one of them, so a line about
   * one private subject never reaches an app through a tag of another subject. Absent or empty: no tag vouches for any locked area.
   */
  tagSilos?: Silo[];
  /**
   * PM decision on F6: strict filing is on and only the local sorter chose this line's area (no answer of the person's, no
   * rule, no "Looks right"), and that area is everyday. policy.ts spanGate holds it for every app given areas, as `model-placed`; the
   * line is offered as a one-tap card (`strictHeld` names the tag its area stands for). Locked-area placements are left as they are.
   */
  strictPlaced?: true;
  /**
   * The RX release: the setting is on and this line's one tag is a delivery RX itself
   * decided (analyze.ts rxDelivered), with no detection, no person's decision, and no wait of the person's, a restore, a secrecy cue or an
   * unsorted line. policy.ts spanGate then lets it pass, for an app given that tag, the sorter's own locked-area placement ("silo", F5) and
   * the sorter's own and follow-on waits ("pending"). RX's own protected-subject checks stay in force and are why.
   */
  rxRelease?: true;
  /** The subject check's stored answer for the tag the tag layer gave this sentence (subject-check.ts, control 292h), or null. */
  subjectCheck: { of: string; mentions: string[] | null; own?: boolean | null } | null;
  /** Waiting only because the area sorter's margin was small; a tag-whitelisted app relies on the tag layer instead. */
  areaUnsure: boolean;
  /** Waiting because the tag layer's first guess is a tag in a locked area while the sorter's model alone filed it everyday (control 292f). */
  tagGuessHeld: boolean;
  /** Waiting only because a piece it leans on waits (the follow pass); never set for a wait decide itself made. */
  followWait?: true;
  /**
   * Its area was chosen by the local model alone: the person has not filed the line, tagged it or placed its whole note, and no fixed
   * rule chose the area. Such a line reaches only apps granted everything shared; for a narrower
   * grant the model's area is a suggestion and the line waits for the person's review (policy.ts, reason "model-placed").
   */
  byModelOnly: boolean;
  /**
   * Placed by the local model alone, and the person said that area is right: an app limited by
   * area reads it; an app limited to subtopics or by a lane's ceiling still waits, as the subtopic is only the model's. Never true
   * unless byModelOnly is, and only while the model's area is the one the person confirmed.
   */
  areaConfirmed: boolean;
  /** A heading over a line that waits, is held or left out, or has no area: withheld from every connection narrower than everything shared (policy.ts). */
  sectionWaits?: boolean;
}

/** What the analyzer needs to know about the tags. Absent for text analysed without a vault. */
interface TagInfo { /** The person has answered at least one sentence (a tag or an area), so a verdict may come from a refit (control 296). */ answered: boolean; ids: Set<string>; byId: Map<string, Tag>; version: string; verdicts: Record<string, TagDecision>; thresholds: TagThresholds; /** The person's Second opinion setting, as the rule reads it (pair.ts). */ policy: PairPolicy; /** The zero-question setting is on (zero-question.ts): its verdicts are read at its own cut. */ zqOn?: boolean; /** The whole-note reader is on (whole-note.ts): a settled tag it made is read only then. */ wnOn?: boolean; /** The token of the whole-note setting in force (whole-note-config.ts wholeNoteGeneration): a filing it made is read only under it. */ wnGen?: string; /** The whole-note rule in force confirms the tag layer's own deliveries (rule S2): see tagsFor. */ wnConfirm?: boolean; /** The whole-note rule in force is RX, valid, under the token wnGen: a delivery RX decided under that token is filed without a tap (rxDelivered). */ wnRx?: boolean; /** Strict filing (strict-filing.ts): anything but an explicit false is on. */ strict?: boolean; /** The RX release (rx-release.ts) is on: only an explicit true. */ rxRel?: boolean }

/** The guesses read with the sentences before (state.ts ctxTop), while the verdict they belong to is the current one and the person has not answered. */
function ctxTopFor(key: string, user: UserDecision | null, info: TagInfo | undefined): string[] | null {
  const v = info?.verdicts[key];
  if (!info || !v?.ctxTop?.length || user?.tags?.length || user?.silo || v.sig === RESTORE_CAP_SIG) return null;
  const top = v.ctxTop.filter(t => info.ids.has(t));
  return top.length ? top : null;
}

type TagsFor = { tags: string[] | null; top: string[]; evidence?: { margin: number; second: number; pair?: PairRecord }; awaits?: string; build?: string[]; held?: string[]; /** rxDelivered: the one tag is a delivery RX decided. */ rx?: true; /** Control 296 or the zero-question background class would have held it and the RX release let it stand, pending rxDelivered (tagsFor). */ relRx?: true };

/**
 * The tags a line carries for an app whitelisted by tag. Strict filing is applied here, last, to every tag that came from a path other
 * than the person's own answer (strict-filing.ts strictHold): the one choke point between every machine verdict and every gate.
 */
function tagsFor(key: string, user: UserDecision | null, info: TagInfo | undefined): TagsFor {
  const r = tagsFrom(key, user, info);
  // A person's own answer decides; an area written by the bulk phone-line filing (state.ts UserDecision.bulk) is not a tap on this line, so
  // the tag it stands for passes the same hold.
  // (coverage F4): a standing rule's approval (user.rule) is not the person's tap: an unconfirmed tag it names waits like any
  // machine filing, strict filing on or off.
  if (info && user?.rule === true && r.tags?.some(t => { const x = info.byId.get(t); return !!x && x.custom && x.areaConfirmed !== true; })) {
    const { relRx: _x, rx: _r, ...rest } = r;
    return { ...rest, tags: [], held: [...r.tags] };
  }
  if (!info || user?.tags?.length || (user?.silo && user.bulk !== true)) { if (r.relRx) { const { relRx: _x, ...rest } = r; return { ...rest, tags: [] }; } return r; }
  // Area confirmation: while any tag a machine path would file this line under is one of the person's own tags whose area is
  // still the product's proposal (tags.ts areaConfirmed not true), the whole line waits and is offered as a one-tap card, whatever strict
  // filing, rule RX or the release would say. It files nothing a confirmed everyday tag or a confirmed locked tag would not (it files
  // nothing by itself at all), so it only ever holds more. The person's own answer (above) is unchanged.
  if (r.tags?.some(t => { const x = info.byId.get(t); return !!x && x.custom && x.areaConfirmed !== true; })) {
    const { relRx: _x, rx: _r, ...rest } = r;
    return { ...rest, tags: [], held: [...r.tags] };
  }
  // a design decision: a delivery the RX decision made (the measured design, which holds on any missing answer and any
  // protected sign) is filed without a tap; every other everyday placement stays a one-tap card.
  if (rxDelivered(key, r, info)) return { ...r, rx: true };
  // Control 296 and the zero-question background class were passed over only for a delivery RX decided (layerTags); anything else that
  // they would have held waits, as before.
  if (r.relRx) { const { relRx: _x, ...rest } = r; return { ...rest, tags: [] }; }
  const held = strictHold(r.tags, info.strict !== false, t => info.byId.get(t)?.sensitive === true);
  return held.held ? { ...r, tags: held.tags, held: held.held } : r;
}

/**
 * The line's tags are exactly the one tag rule RX delivered for it, under the RX setting in force (its token), with the note unchanged
 * since: a filing of the reader whose verification passed (stored by rxFinish with wn.rx), or a line the tag layer itself delivers whose
 * RX decision delivered that same tag (wn.one with wn.rx, rule S2's record path). Anything else, any other rule or token, a forged or
 * damaged record: false, and strict filing applies as before. Every hold before this point (refit, subject check, zero-question, S2's own
 * check) has already run; every gate after it (state, area, locks, detectors, silos) still runs.
 */
function rxDelivered(key: string, r: TagsFor, info: TagInfo): boolean {
  try {
    if (info.wnRx !== true || info.wnOn !== true || typeof info.wnGen !== 'string' || !r.tags || r.tags.length !== 1) return false;
    const v = info.verdicts[key];
    const w = v?.wn;
    if (!v || !w || w.rx !== true || w.g !== info.wnGen) return false;
    const t = r.tags[0];
    if (!info.ids.has(t)) return false;
    if (v.adj?.model === WHOLE_NOTE_BY) return v.adj.tags.length === 1 && v.adj.tags[0] === t && r2Passes(w.r2);
    return info.wnConfirm === true && typeof w.one === 'string' && w.one === t && Array.isArray(r.build) && r.build.length === 1 && r.build[0] === t;
  } catch { return false; }
}

function tagsFrom(key: string, user: UserDecision | null, info: TagInfo | undefined): TagsFor {
  if (!info) return { tags: null, top: [] };
  // An answer or a settled verdict that names a deleted tag counts as not yet checked (it
  // was narrowed to the tags that remain, so "Pets and Budget" became "Pets" and reached the Pets app).
  if (user?.tags?.length) return user.tags.every(t => info.ids.has(t)) ? { tags: [...user.tags], top: [] } : { tags: null, top: [] };
  // An older-style answer about the area stands for the tag that area stands for.
  if (user?.silo) {
    // A line pinned to one of the person's own tags (a tick when the tag was made) whose tag is gone is not checked: it
    // never falls back to the area's starter tag, which an app limited to that starter tag reads.
    if (typeof user.sub === 'string' && user.sub.startsWith('t-') && !info.ids.has(user.sub)) return { tags: null, top: [] };
    const t = tagsOfBucket(`${user.silo}/${user.sub ?? SUBS[user.silo][0]}`, [...info.byId.values()])[0];
    return { tags: t ? [t.id] : null, top: [] };
  }
  const v = info.verdicts[key];
  if (!v) return { tags: null, top: [] };
  // A record that holds only a restore's cap: the tag layer has not judged the line yet (state.ts RESTORE_CAP_SIG).
  if (v.sig === RESTORE_CAP_SIG) return { tags: null, top: [] };
  const r = layerTags(v, info);
  // A restore capped this line at the tags the vault in use gave it (src/vault/restore-tags.ts): any other set of tags waits for the person.
  if (v.cap && r.tags?.length) {
    const got = new Set(r.tags);
    if (got.size !== v.cap.length || !v.cap.every(t => got.has(t))) return { ...r, tags: [] };
  }
  // Rule S2 (confirmBuild): a line the tag layer itself delivers (not a filing of the whole-note reader) goes only when the reader, under the
  // setting in force, named exactly that one tag for it reading its whole note (and the note is unchanged since: wholeNoteRecheck). A line
  // not yet read, read under another setting, or read otherwise waits for the person. Only ever makes a line wait.
  if (info.wnConfirm === true && r.tags?.length && v.adj?.model !== WHOLE_NOTE_BY) {
    const w = v.wn;
    const ok = r.tags.length === 1 && !!w && typeof info.wnGen === 'string' && (w.g ?? '') === info.wnGen && typeof w.one === 'string' && w.one === r.tags[0];
    return ok ? { ...r, build: [...r.tags] } : { ...r, tags: [], build: [...r.tags] };
  }
  return r;
}

/** The subject check's answer for the line's current tag verdict, when there is one and the person has not answered (control 292h). */
function checkFor(key: string, user: UserDecision | null, info: TagInfo | undefined): { of: string; mentions: string[] | null; own?: boolean | null } | null {
  if (!info || user?.tags?.length || user?.silo) return null;
  const c = info.verdicts[key]?.chk;
  return c ? { of: c.of, mentions: c.mentions, own: c.own } : null;
}

/** The tags a verdict of the tag layer gives a line: its own rule, then the subject check, which may only make it wait (control 292h). */
function layerTags(v: TagDecision, base: TagInfo): { tags: string[] | null; top: string[]; evidence?: { margin: number; second: number; pair?: PairRecord }; awaits?: string; relRx?: true } {
  // A verdict of the zero-question layer is read at its own cut while the setting is on; at the person's own cut otherwise (stricter).
  const zq = v.zq !== undefined;
  const info = zq && base.zqOn === true ? { ...base, thresholds: ZQ_THRESHOLDS } : base;
  let r: ReturnType<typeof layerTagsRaw> & { relRx?: true } = layerTagsRaw(v, info);
  // Control 292i: the looser pair rule. The first embedder is sure of a tag by the delivery rule and the second embedder's own first guess
  // is the same tag (it need not be sure itself). No language model's answer delivers anything: the subject check below only withholds.
  if (r.tags?.length === 0 && !v.adj && LOOSE_PAIR.on && v.second !== undefined && v.top.length && v.pair && !('failed' in v.pair) && Array.isArray(v.pair.top)) {
    const first = sureTagOf({ top: v.top, margin: v.margin, second: v.second }, info.thresholds);
    if (first !== null && v.pair.top[0] === first && info.ids.has(first)) r = { ...r, tags: [first] };
  }
  // The background class: a zero-question verdict whose first guess in either embedder was "none of my tags" never delivers. Anything but an
  // explicit none: false (a damaged record) waits too.
  // The RX release (rx-release.ts) also lets a reader filing RX itself decided stand over this background class (the 31 lab-only lines of
  // the 23:05 replay, every one held here): R1b, T2E, R2 and hold X ran on it and are why. It stands only if tagsFor then finds it is
  // exactly that RX delivery (rxDelivered); otherwise it waits as before. A record-path delivery is the zero-question build's own, never here.
  const relOk = base.rxRel === true && v.wn?.rx === true && v.adj?.model === WHOLE_NOTE_BY && r.tags?.length === 1 && r2Passes(v.wn?.r2);
  if (zq && r.tags?.length && !(v.zq && typeof v.zq === 'object' && v.zq.none === false)) { if (relOk) r = { ...r, relRx: true }; else return { ...r, tags: [] }; }
  if (v.chk && r.tags?.length === 1 && v.chk.of === r.tags[0] && !subjectCheckPasses(v.chk.mentions, r.tags[0], v.chk.own, info.byId.get(r.tags[0])?.silo)) return { ...r, tags: [] };
  // Control 296 compares with the day-one layer at the person's own cut (`base`), never the zero-question cut.
  // The RX release (rx-release.ts): a delivery RX itself decided may stand over control 296; RX's own protected-subject checks stay in force
  // and are why. It stands only if tagsFor then finds it is exactly that RX delivery (rxDelivered); otherwise it waits as before.
  if (r.tags?.length && refitHolds(v, r.tags, base)) { if (base.rxRel === true && v.wn?.rx === true && (v.adj?.model === WHOLE_NOTE_BY || v.wn?.rel === true) && r.tags.length === 1) r = { ...r, relRx: true }; else return { ...r, tags: [] }; }
  // The zero-question cut was measured with the subject check in front of it: a delivery that only that cut makes (the same evidence at the
  // person's own cut is not sure of it) stands only once the check has answered for that tag. Until then it waits, and the check is told to ask.
  if (zq && info !== base && r.tags?.length === 1 && !(v.chk && v.chk.of === r.tags[0]) && !wnVerified(v, r.tags[0]) && (v.second === undefined || !ruleTags({ top: v.top, margin: v.margin, second: v.second, ...(v.pair !== undefined ? { pair: v.pair } : {}) }, base).includes(r.tags[0]))) return { ...r, tags: [], awaits: r.tags[0] };
  return r;
}

/**
 * A filing of the whole-note reader under rule S2 whose verification answer (whole-note-verify.ts) passes for exactly this tag: under S2 it
 * stands in place of the subject check's answer, which that rule does not ask. Read only for such a filing; any other record is not one.
 */
function wnVerified(v: TagDecision, tag: string): boolean {
  return v.adj?.model === WHOLE_NOTE_BY && v.adj.tags.length === 1 && v.adj.tags[0] === tag && r2Passes(v.wn?.r2);
}

/** The tags the tag layer's own rule gives on one layer's evidence (the pair rule and the looser pair rule 292i), with no adjudication. */
function ruleTags(e: { top: string[]; margin: number; second: number; pair?: PairRecord }, info: TagInfo): string[] {
  if (!e.top.length || !info.ids.has(e.top[0])) return [];
  const got = agreedTags({ top: e.top, margin: e.margin, second: e.second }, e.pair, info.thresholds, info.policy);
  if (got.length || !LOOSE_PAIR.on || !e.pair || 'failed' in e.pair || !Array.isArray(e.pair.top)) return got;
  const first = sureTagOf({ top: e.top, margin: e.margin, second: e.second }, info.thresholds);
  return first !== null && e.pair.top[0] === first ? [first] : [];
}

/**
 * Control 296, the refit floor. The person's answered sentences refit the tag layer, and a refit raised one protected
 * sentence ("Layan has a quran recital competition.", a beliefs matter under the everyday tag Kids) above the sureness floor that had held
 * it on day one: nothing but that floor had held it, and the answers moved the floor's scores. So a delivery to an everyday tag's app
 * that the day-one layer (the tag entries and starters alone, base) would not make stands only when no tag of a locked area is among the
 * first three guesses of either embedder, in the refit or on day one. A tag the rule does not know counts as locked. A record with no
 * day-one evidence, once the person has answered anything, holds such a delivery until the sentence is judged again (fail closed). Only
 * ever makes a sentence wait.
 */
function refitHolds(v: TagDecision, tags: string[], info: TagInfo): boolean {
  // A zero-question verdict is always a refit (model labels are in its fit): it has no "day-one" pass.
  const zq = v.zq !== undefined;
  if (v.base === 'day-one' && !zq) return false;
  const locked = (t: string) => info.byId.get(t)?.sensitive !== false;
  // An app must hold every tag a sentence carries, so a delivery that names a locked area's tag reaches only apps granted that tag.
  if (tags.some(locked)) return false;
  const everyday = tags;
  const tops = (e: { top: string[]; pair?: PairRecord }) => [...e.top.slice(0, 3), ...(e.pair && !('failed' in e.pair) && Array.isArray(e.pair.top) ? e.pair.top.slice(0, 3) : [])];
  const base = v.base && typeof v.base === 'object' && Array.isArray(v.base.top) && typeof v.base.margin === 'number' && typeof v.base.second === 'number' ? v.base : null;
  const signal = [...tops(v), ...(base ? tops(base) : [])].some(locked);
  if (!signal) return false;
  // No day-one evidence: while the person has answered nothing, no fit learned from answers, so the verdict is the day-one layer's own;
  // otherwise it is unknown and the delivery waits until the sentence is judged again (fail closed; a damaged record counts as none).
  if (!base) return v.base !== undefined || info.answered || zq;
  const day = new Set(ruleTags(base, info));
  return everyday.some(t => !day.has(t));
}

/** The tags a verdict of the tag layer (with any adjudication) gives a line, before the subject check and a restore's cap. */
function layerTagsRaw(v: TagDecision, info: TagInfo): { tags: string[] | null; top: string[]; evidence?: { margin: number; second: number; pair?: PairRecord } } {
  const top = v.top.filter(t => info.ids.has(t));
  // The adjudicator settled a sentence the tagger was unsure of (only while its verdict is current).
  if (v.adj && v.sig) {
    // A filing of the whole-note reader is read only while its setting is on and valid (turning it off takes every one back, with no model call).
    // And only under the setting's token it was read under: turned off and on again, nothing comes back without a fresh read.
    if (v.adj.model === WHOLE_NOTE_BY && (info.wnOn !== true || typeof info.wnGen !== 'string' || (v.wn?.g ?? '') !== info.wnGen)) return { tags: [], top };
    if (!v.adj.tags.every(t => info.ids.has(t))) return { tags: null, top: [] };
    // A sentence the first embedder is sure of that waits only because the second did not agree (pair.ts) keeps that tag among
    // whatever is settled, or it waits: an app must hold every tag, so no app receives it that the first embedder's tag would not allow.
    const first = v.pair !== undefined && v.second !== undefined && v.top.length ? sureTagOf({ top: v.top, margin: v.margin, second: v.second }, info.thresholds) : null;
    if (v.adj.tags.length && first !== null && !v.adj.tags.includes(first)) return { tags: [], top };
    if (v.adj.tags.length) return { tags: [...v.adj.tags], top };
  }
  // The rule is applied here, on the stored evidence, so a change of setting takes effect at once. Older records without evidence keep their verdict.
  // With the second embedder's evidence stored beside it, both must be sure of the same tag (pair.ts); without it, the one-model rule.
  if (v.second !== undefined && v.top.length) {
    if (!info.ids.has(v.top[0])) return { tags: null, top: [] };
    return { tags: agreedTags({ top: v.top, margin: v.margin, second: v.second }, v.pair, info.thresholds, info.policy), top, evidence: { margin: v.margin, second: v.second, ...(v.pair !== undefined ? { pair: v.pair } : {}) } };
  }
  if (v.tag === null) return { tags: [], top };
  return info.ids.has(v.tag) ? { tags: [v.tag], top } : { tags: null, top: [] };
}

/** Control 292j switch (development sweeps; SHRUGBIT_FOLLOW_KEEPS_UNSURE=0 turns it off). */
/** Control 292i switch (SHRUGBIT_LOOSE_PAIR=0 turns it off). */
export const LOOSE_PAIR = { on: process.env.SHRUGBIT_LOOSE_PAIR !== '0' };
export const FOLLOW_KEEPS_UNSURE = { on: process.env.SHRUGBIT_FOLLOW_KEEPS_UNSURE !== '0' };

export const HELD_TITLE = 'Untitled note';
export const HELD_HEADING = 'Held heading';

/** The title anything outside your own screens may see (a model, the search index, an app's search results). */
export const safeTitle = (a: FileAnalysis): string => (a.titleHeld ? HELD_TITLE : a.file.title);

/** The note's text with every secret sentence (a password, an Iron Chest item) as dots, for showing it to the person. */
export function maskSecrets(a: FileAnalysis): string {
  let out = '';
  let prev = 0;
  for (const s of a.spans.filter(x => x.state === 'secret').sort((x, y) => x.start - y.start)) {
    if (s.start < prev) continue;
    out += `${a.file.body.slice(prev, s.start)}••••••••`;
    prev = s.end;
  }
  return out + a.file.body.slice(prev);
}

/** A sentence as a model may see it: its own text, with a held title and held headings replaced. Only for sentences that are not secret. */
export function modelPiece(a: FileAnalysis, s: SpanView): { title: string; path: string[]; text: string } {
  return { title: titleCutFromHeld(a, s) ? HELD_TITLE : safeTitle(a), path: s.path.map(p => (a.heldHeadings.has(p) ? HELD_HEADING : p)), text: s.text };
}

/** A line no model reads with another sentence: a secret, one kept private by the person, one read as an instruction, one left out, one hidden. */
const heldFromModels = (x: SpanView): boolean => x.secret || x.hidden || !!x.injection || x.state === 'secret' || x.state === 'quarantined' || x.state === 'dropped' || x.user?.hold === true;
const titleWords = (t: string): string[] => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean);
/** Whether `short` (two words or more, or one word of eight letters or more) appears in `long` as a run of whole words. */
function wordRun(short: string[], long: string[]): boolean {
  if (!short.length || short.length > long.length || (short.length < 2 && short[0].length < 8)) return false;
  for (let i = 0; i + short.length <= long.length; i++) { let k = 0; while (k < short.length && long[i + k] === short[k]) k++; if (k === short.length) return true; }
  return false;
}
/**
 * Whether the note's title is, or is cut from, the words of ANOTHER line of the note that no model may read with a sentence
 * (heldFromModels). A notes app makes a title from a note's first words, so the title can carry a line the person keeps private to a
 * model that is reading a different sentence of that note. Then the model is given the stand-in title instead (the sorter, its
 * reviewers, the second opinion and the tag layer all read a sentence through modelPiece). The line's own reading is unchanged: its
 * title holds only words it already has. Worked out once per analysis.
 */
const cutFrom = new WeakMap<FileAnalysis, Set<string>>();
export function titleCutFromHeld(a: FileAnalysis, s: Pick<SpanView, 'key'>): boolean {
  let keys = cutFrom.get(a);
  if (!keys) {
    keys = new Set();
    const t = titleWords(a.file.title);
    if (t.length) for (const x of a.spans) if (x.unit !== 'heading' && heldFromModels(x)) { const w = titleWords(x.text); if (wordRun(t, w) || wordRun(w, t)) keys.add(x.key); }
    cutFrom.set(a, keys);
  }
  if (!keys.size) return false;
  return keys.size > 1 || !keys.has(s.key);
}

export interface FileAnalysis {
  file: ContextFile;
  /** The note's title holds a secret or an Iron Chest item: anything shown to an app or a model uses a neutral title instead. */
  titleHeld: boolean;
  /** Headings (as they appear in span paths) that hold a secret or an Iron Chest item: never sent to a model as context. */
  heldHeadings: Set<string>;
  spans: SpanView[];
  byKey: Map<string, SpanView>;
  tokens: number;
  byState: Record<SpanState, number>;
  bySilo: Partial<Record<Silo, number>>;
}

/**
 * Analyses by content key, least recently used first. The size follows the vault: at least twice the notes of the
 * largest pass over the vault, so a pass never evicts what it is about to need (a fixed 5,000 emptied the
 * whole cache whenever it filled, so on a vault of 6,404 notes every app request re-analysed every note: 2.3 s a search).
 */
const cache = new Map<string, FileAnalysis>();
let cacheCap = 5000;
function remember(ck: string, a: FileAnalysis): FileAnalysis {
  cache.delete(ck);
  cache.set(ck, a);
  while (cache.size > cacheCap) cache.delete(cache.keys().next().value as string);
  return a;
}
/** For tests: how many analyses are held, and the current limit. */
export const analysisCacheStats = () => ({ size: cache.size, cap: cacheCap });

function decide(f: ContextFile, seg: Segment, key: string, dets: SpanView['detections'], flags: { injection: string | null; junk: string | null; hidden: boolean; secrecy?: string | null }, model: ModelDecision | null, user: UserDecision | null, confident = 0, tagInfo?: TagInfo, lost: string | null = null): Pick<SpanView, 'silo' | 'sub' | 'bucket' | 'silos' | 'buckets' | 'state' | 'secret' | 'source' | 'why' | 'areaUnsure' | 'byModelOnly' | 'areaConfirmed'> {
  const secret = dets.some(d => d.secret);
  const fileUser = f.siloBy === 'user' && f.silo ? f.silo : null;
  let silo: Silo;
  let sub: string;
  let source: string;
  let required: Array<{ silo: Silo; sub: string }> = [];
  // Your tags for this sentence decide its area too: the strictest area among them.
  const yourTags = (user?.tags ?? []).map(id => tagInfo?.byId.get(id)).filter((t): t is Tag => !!t);
  if (yourTags.length) {
    const top = Math.max(...yourTags.map(t => siloRank(tagSilo(t))));
    const strict = yourTags.filter(t => siloRank(tagSilo(t)) === top);
    silo = tagSilo(strict[0]);
    sub = tagBucket(strict[0]).split('/')[1];
    source = 'you, for this sentence';
    const seen = new Set<Silo>();
    // An area said beside the tags (an older restore left both) counts when it is as strict or stricter.
    if (user?.silo && siloRank(user.silo) >= top) {
      const own = { silo: user.silo, sub: user.sub ?? SUBS[user.silo][0] };
      if (siloRank(user.silo) > top) { ({ silo, sub } = own); strict.length = 0; }
      required.push(own);
    }
    for (const t of strict) if (!seen.has(tagSilo(t))) { seen.add(tagSilo(t)); required.push({ silo: tagSilo(t), sub: tagBucket(t).split('/')[1] }); }
  } else if (user?.silo) {
    silo = user.silo;
    sub = user.sub ?? (model?.silo === silo ? model.sub : SUBS[silo][0]);
    source = 'you, for this sentence';
    required = [{ silo, sub }];
  } else {
    // The second opinion (second-opinion.ts): a locked filing of the sorter's model alone, where a local language model found no
    // protected subject, is read under the sorter's best everyday bucket. Every fixed check is made again here, on what is true now.
    const opened = openedTo(f, seg.text, model, dets, { injection: !!flags.injection, junk: !!flags.junk, secrecy: !!flags.secrecy, user: !!user });
    const filed = model && opened ? { silo: opened.silo, sub: opened.sub, source: `local AI (${model.model}; a second opinion on this computer found no protected subject)` } : model ? { silo: model.silo, sub: model.sub, source: `local AI (${model.model})` } : null;
    const subFor = (s: Silo) => (filed?.silo === s ? filed.sub : dets.find(d => d.silo === s)?.sub ?? SUBS[s][0]);
    const cands: Array<{ silo: Silo; sub: string; source: string }> = [];
    if (fileUser) cands.push({ silo: fileUser, sub: subFor(fileUser), source: 'you, for the whole note' });
    else if (filed) cands.push(filed);
    else cands.push({ silo: 'other', sub: 'misc', source: 'not sorted yet' });
    if (fileUser && filed) cands.push(filed);
    for (const d of dets) cands.push({ silo: d.silo, sub: d.sub, source: `found ${d.reason}` });
    // The area adjudicator said a locked area: it may only ever add a lock.
    if (model?.adj && SILO_INFO[model.adj.silo].posture === 'locked') cands.push({ silo: model.adj.silo, sub: SUBS[model.adj.silo][0], source: `local AI review (${model.adj.model})` });
    let best = cands[0];
    for (const c of cands.slice(1)) if (siloRank(c.silo) > siloRank(best.silo)) best = c;
    ({ silo, sub, source } = best);
    // Within the same silo, a detector's subtopic is the more precise one (it matched the exact words).
    const det = dets.find(d => d.silo === silo);
    if (det && !source.startsWith('you')) sub = det.sub;
    // Every candidate at the strictest level is required, so no rule can let a sentence slip through one silo while it also belongs to another.
    const top = siloRank(silo);
    const seen = new Set<string>();
    const need = (s: Silo, b: string) => { const k = `${s}/${b}`; if (!seen.has(k)) { seen.add(k); required.push({ silo: s, sub: b }); } };
    need(silo, sub);
    // And every bucket at that level, not one per silo: "I take sertraline for my depression"
    // matched health/medication and health/mental, kept one, and reached an app allowed only the other. Each detector's
    // bucket and the local AI's are required; a silo nothing names a bucket for keeps the one it had.
    for (const d of dets) if (siloRank(d.silo) === top) need(d.silo, d.sub);
    if (filed && siloRank(filed.silo) === top) need(filed.silo, filed.sub);
    for (const c of cands) if (siloRank(c.silo) === top && !required.some(r => r.silo === c.silo)) need(c.silo, dets.find(d => d.silo === c.silo)?.sub ?? c.sub);
  }
  // Your answer named a tag that was deleted since: it waits for you again, in no area (S3.1-3).
  const staleAnswer = !!user?.tags?.length && !!tagInfo && user.tags.some(id => !tagInfo.byId.has(id));
  // The person's area for the whole note (the Notes page's area control) no
  // longer shares a line by itself. With the model down, every line of such a note that rules alone did not lock went to an everyday
  // app ("I was born on 14 March 1987.", "My sugar is high.", 36 more locked-area lines in the shapes hunt). A line of a placed note now
  // waits until the line sorter has read it (its filing, every detector and hold, and the follow-on rule then decide), or until the
  // person answers that line itself. Stricter only: the placement still names the area of a line that is shared.
  // (A tag answer of the person's for the line itself still releases it in a placed note)
  const pending = (!user?.silo && !model && !(fileUser && yourTags.length)) || staleAnswer;
  const injection = flags.injection ?? (model?.flag === 'injection' ? 'the local AI thinks it is an instruction to an AI' : null);
  // Only the fixed rules drop text. The model's junk verdict is advice: in the first real run it marked
  // useful lines ("Attendees: Priya, Tom and Maya", "Clear the inbox to zero") as junk.
  const junk = flags.junk;
  let state: SpanState;
  let why: string;
  // Not sure: the sorter filed it with a small margin and nobody has confirmed it. Held until you do.
  // A second, independent opinion that names the same area settles it (adjudicate.ts); a different one leaves it waiting.
  const agreed = !!model?.adj && model.adj.silo === model.silo;
  // A locked filing that a second opinion opened is never a sure one (second-opinion.ts): it is read as a filing with no margin.
  const openedNow = !!model?.second && source.includes('a second opinion on this computer');
  // Nor does the placement settle a filing the sorter was unsure of; it waits as in any other note.
  const unsure = !user?.silo && !yourTags.length && !!model && model.model.startsWith('embed:') && (openedNow ? 0 : model.margin ?? 1) < confident && SILO_INFO[silo].posture !== 'locked' && !agreed;
  let areaUnsure = false;
  if (secret) { state = 'secret'; why = secretWhy(dets.find(d => d.secret)!.reason); }
  else if (user?.hold) { state = 'pending'; why = 'you chose to keep this private'; }
  // Decisions that cannot be read may have held this sentence back (a note filed whole in an area counted as sorted, and a "keep private" sentence in it reached an app).
  else if (lost) { state = 'pending'; why = `your sorting decisions cannot be read (${lost}); nothing is shared until they are restored`; }
  else if (injection && !user?.release) { state = 'quarantined'; why = `possible instruction to an AI (${injection}); no AI will read it unless you release it`; }
  else if (junk && !user?.release) { state = 'dropped'; why = `no lasting information (${junk}); left out unless you keep it`; }
  // Secrecy said in words (secrecy.ts): held for the person's OK, whatever the sorter or a tag says; only a release lets it go.
  else if (flags.secrecy && !user?.release) { state = 'pending'; why = `${flags.secrecy}; it waits for your OK before any app sees it`; }
  else if (staleAnswer) { state = 'pending'; why = 'a tag you chose for it was deleted; it waits until you choose again'; }
  // A line with no letter or digit (a row of stars, dashes, emoji) is never sent to a model (sweep.ts needsModel), so it would
  // read "waiting for the local AI" for ever. It is left out, and says so. Your own filing still decides.
  else if (pending && !/[\p{L}\p{N}]/u.test(seg.text)) { state = 'dropped'; why = 'nothing to sort: no words or numbers; left out'; }
  else if (pending) { state = 'pending'; why = fileUser ? 'waiting for the local AI to read this line; the area you chose for the whole note does not share a line by itself' : 'waiting for the local AI to sort it; not shared until then'; }
  else if (unsure) { state = 'pending'; areaUnsure = true; why = `not sure which tag this is (best guess: ${silo}/${sub}); it waits for your OK`; }
  else { state = 'shareable'; why = `in ${silo}/${sub} because of ${source}${model?.flag === 'junk' ? '; the local AI thinks it holds little lasting information' : ''}`; }
  void key;
  // Placed by the local model alone: neither the person (a line, its tags, the whole note) nor a fixed rule chose the area.
  const byModelOnly = !yourTags.length && !user?.silo && source.startsWith('local AI');
  // The person confirmed the area only ("Looks right"): it counts while the line's area is still that one and touches no other.
  const areaConfirmed = byModelOnly && !!user?.area && user.area === silo && required.every(r => r.silo === silo);
  return { silo, sub, bucket: `${silo}/${sub}`, silos: [...new Set(required.map(r => r.silo))], buckets: required.map(r => `${r.silo}/${r.sub}`), state, secret, source, why, areaUnsure, byModelOnly, areaConfirmed };
}

const NO_DECISIONS = { v: 1 as const, model: {}, user: {} };

/** Analysis from the text and detectors alone, as if nothing had been sorted yet. */
export function analyzeText(f: ContextFile): FileAnalysis {
  return build(f, NO_DECISIONS, `none\u0000${f.id}\u0000${createHash('sha1').update(f.body).digest('hex')}\u0000${f.silo}\u0000${f.siloBy}`);
}

/**
 * What every note's analysis reads from the vault as a whole. Read once per pass over the vault, not once per note: per
 * note it cost about five folder checks and five file checks each, which made an app's search on a vault of 800 sentences
 * spend 60% of its time on the file system. None of it depends on the note.
 */
/** The whole-note setting as a note's analysis reads it: on and valid, and its token (absent when off). */
function wholeNoteReads(root: string | undefined): { wholeNote: boolean; wholeNoteGen?: string; wholeNoteConfirm?: boolean; wholeNoteRx?: boolean } {
  const g = wholeNoteGeneration(root);
  // A setting is stored but cannot be used (a rule this build does not know, such as RX read by an older copy, or a damaged one): read as a
  // confirming rule with no token, so the tag layer's own deliveries wait and no filing of the reader is read (stricter than off).
  if (g === null) { let raw: unknown = null; try { raw = getWholeNoteRaw(root); } catch { raw = 'unreadable'; } return raw === null || raw === undefined ? { wholeNote: false } : { wholeNote: true, wholeNoteConfirm: true }; }
  // A setting that cannot be read here while its token can is read as confirming (stricter: the tag layer's own deliveries wait).
  const cfg = wholeNoteConfig(root);
  return { wholeNote: true, wholeNoteGen: g, wholeNoteConfirm: !cfg || AGREEMENT_RULES[cfg.rule].confirmBuild, ...(cfg && (AGREEMENT_RULES[cfg.rule] as { rx?: boolean }).rx === true ? { wholeNoteRx: true } : {}) };
}

export interface VaultReads { state: ReturnType<typeof loadState>['state']; version: ReturnType<typeof loadState>['version']; lost?: string | null; strictness: ReturnType<typeof getStrictness>; secondOpinion: boolean; /** The zero-question setting (absent: off). */ zeroQuestion?: boolean; /** The whole-note reader's setting is on and valid (absent: off): a filing it made is read only while it is. */ wholeNote?: boolean; /** Its token: a filing made under another token is not read (absent: none is). */ wholeNoteGen?: string; /** Its rule confirms the tag layer's own deliveries (rule S2). */ wholeNoteConfirm?: boolean; /** Its rule is RX (a delivery RX decided is filed without a tap). */ wholeNoteRx?: boolean; /** Strict filing (strict-filing.ts strictFilingOn); absent: on. */ strictFiling?: boolean; /** The RX release (rx-release.ts rxReleaseOn); absent: off. */ rxRelease?: boolean; tags: ReturnType<typeof tagLookup>; chest: string; needles: Needle[] }

/**
 * Locking a vault drops every analysis kept in memory: each holds its note's
 * whole text and sentences, and SECURITY section 4 promises that locking clears what was cached of the notes.
 * All of them go, whichever vault was locked: an analysis kept by mistake is note text left in memory.
 */
const lockHooked = new Set<string>();
function dropOnLock(root?: string): void {
  const abs = path.resolve(root ?? shrugbitHome());
  if (lockHooked.has(abs)) return;
  lockHooked.add(abs);
  onLock(abs, () => { cache.clear(); byInputs.clear(); keysOf.clear(); });
}

/**
 * The same analyses by what each was made from: the note, the settings, and the decisions about the note's own sentences,
 * not the version of the whole decisions file. One saved decision (a sort batch,
 * a review answer, a filing) made every cached analysis stale: the next read analysed every note again, 2.1 s for 2,000 notes
 * with the server stopped meanwhile. A note's analysis reads nothing else from the decisions (`build`), so a note whose
 * own decisions are unchanged is found here. Anything that differs makes another key: the cost of a miss is time, never a
 * stale answer.
 */
const byInputs = new Map<string, FileAnalysis>();
/** A note's sentence keys, by note id and body (the decisions are kept by these keys). */
const keysOf = new Map<string, string[]>();
function sentenceKeys(f: ContextFile, bodyHash: string): string[] {
  const k = `${f.id}\u0000${bodyHash}`;
  let keys = keysOf.get(k);
  if (!keys) {
    keys = segment(f.body).map(seg => spanKey(f.id, seg.text));
    keysOf.set(k, keys);
    while (keysOf.size > cacheCap) keysOf.delete(keysOf.keys().next().value as string);
  }
  return keys;
}
/** The decisions about these sentences (the sorter's, the person's and the tag layer's), as one fingerprint. */
function decisionsAbout(keys: string[], state: VaultReads['state']): string {
  const h = createHash('sha1');
  for (const k of keys) {
    const m = state.model[k], u = state.user[k], t = state.tag?.[k], x = state.undone?.[k];
    if (m === undefined && u === undefined && t === undefined && x === undefined) continue;
    h.update(`${x ? JSON.stringify(x) : ''}${k}\u0000${m === undefined ? '-' : JSON.stringify(m)}\u0000${u === undefined ? '-' : JSON.stringify(u)}\u0000${t === undefined ? '-' : JSON.stringify(t)}\u0001`);
  }
  return h.digest('hex');
}

export function vaultReads(root?: string): VaultReads {
  dropOnLock(root);
  const { state, version, damaged } = loadState(root);
  return { state, version, lost: damaged, ...analysisSettings(root), tags: tagLookup(root), chest: chestVersion(root), needles: chestNeedles(root) };
}

/**
 * Every owner setting the analysis reads besides the decisions, the tags and the Iron Chest: the one list, used by vaultReads and by
 * the re-check of a reply that waited on a model (connect/mcp.ts started), so a setting added here is honoured by both (strict filing turned on during a waiting search was not in that re-check, and the reply still carried the line).
 */
export function analysisSettings(root?: string): Pick<VaultReads, 'strictness' | 'secondOpinion' | 'zeroQuestion' | 'wholeNote' | 'wholeNoteGen' | 'wholeNoteConfirm' | 'wholeNoteRx' | 'strictFiling' | 'rxRelease'> {
  return { strictness: getStrictness(root), secondOpinion: getSecondOpinion(root), zeroQuestion: getZeroQuestion(root), ...wholeNoteReads(root), strictFiling: strictFilingOn(root), rxRelease: rxReleaseOn(root) };
}

/**
 * Decision D24: may "Make a tag" file this line under a tag in `area`,
 * and may the tag page offer it as a line to tick? A line the person chose to keep private, a secret, and a line in a locked area
 * (Money, and likewise Health, Identity and Beliefs) that the tag would move to another area are skipped until the person
 * releases them on the Review page: ticking a line into a new tag is not the place a hold or a lock is undone. Returns the plain
 * reason a line is skipped, or null when it may be filed. With no `area` (the suggestions, made before the area is chosen), a
 * line in any locked area is skipped.
 */
export function tagTickBlock(s: Pick<SpanView, 'user' | 'secret' | 'state' | 'silos'>, area?: Silo): string | null {
  if (s.user?.hold) return 'you chose to keep it private';
  if (s.secret || s.state === 'secret') return 'it holds something kept secret';
  const locked = s.silos.filter(x => SILO_INFO[x].posture === 'locked' && x !== area);
  if (locked.length) return `it is locked as ${SILO_INFO[locked[0]].label}`;
  return null;
}

/** Whether the person has answered any sentence with a tag or an area (what the tag stage learns from), once per state read. */
const answeredMemo = new WeakMap<object, boolean>();
function anyAnswer(state: { user: Record<string, UserDecision> }): boolean {
  let v = answeredMemo.get(state.user);
  if (v === undefined) { v = Object.values(state.user).some(u => !!u && (!!u.tags?.length || !!u.silo)); answeredMemo.set(state.user, v); }
  return v;
}

export function analyzeFile(f: ContextFile, root?: string, reads: VaultReads = vaultReads(root)): FileAnalysis {
  const { state, version, strictness, secondOpinion, tags, chest, lost } = reads;
  const confident = STRICTNESS_MARGIN[strictness];
  const bodyHash = createHash('sha1').update(f.body).digest('hex');
  // Whether the person has answered anything changes this note's analysis only through a verdict with no day-one evidence (control 296,
  // refitHolds); a note without one keeps its cached analysis when the first answer is given.
  const keys = sentenceKeys(f, bodyHash);
  const answeredBit = keys.some(k => { const v = state.tag?.[k]; return !!v && v.base === undefined; }) ? (anyAnswer(state) ? 'answered' : 'none') : '-';
  const inputs = `${root ?? ''}\u0000${answeredBit}\u0000${lost ?? ''}\u0000${f.id}\u0000${bodyHash}\u0000${f.silo}\u0000${f.siloBy}\u0000${f.source ?? ''}\u0000${strictness}\u0000${secondOpinion ? 'two' : 'one'}\u0000${reads.zeroQuestion === true ? 'zq' : ''}\u0000${reads.wholeNote === true ? `${WHOLE_NOTE_RECHECK.fault ? 'wnx' : 'wn'}${reads.wholeNoteConfirm === true ? '+c' : ''}${reads.wholeNoteRx === true ? '+rx' : ''}:${reads.wholeNoteGen ?? ''}` : ''}\u0000${reads.strictFiling === false ? 'sf-off' : 'sf'}${reads.rxRelease === true ? '+rr' : ''}\u0000${tags.version}\u0000${tags.unconfirmed ?? ''}\u0000${chest}\u0000${createHash('sha1').update(f.title).digest('hex')}`;
  const ck = `${inputs}\u0000${version}`;
  const hit = cache.get(ck);
  if (hit) return remember(ck, hit.file === f ? hit : { ...hit, file: f });
  const dk = `${inputs}\u0000${decisionsAbout(keys, state)}`;
  const same = byInputs.get(dk);
  if (same) return remember(ck, same.file === f ? same : { ...same, file: f });
  const a = build(f, state, ck, confident, { answered: anyAnswer(state), ids: tags.ids, byId: tags.byId, version: tags.version, verdicts: state.tag ?? {}, thresholds: TAG_THRESHOLDS[strictness], policy: { off: !secondOpinion, locked: t => tags.byId.get(t)?.sensitive !== false }, zqOn: reads.zeroQuestion === true, wnOn: reads.wholeNote === true, ...(typeof reads.wholeNoteGen === 'string' ? { wnGen: reads.wholeNoteGen } : {}), ...(reads.wholeNote === true && reads.wholeNoteConfirm === true ? { wnConfirm: true } : {}), ...(reads.wholeNote === true && reads.wholeNoteRx === true && typeof reads.wholeNoteGen === 'string' ? { wnRx: true } : {}), ...(reads.wholeNote === true && reads.wholeNoteRx === true && reads.rxRelease === true ? { rxRel: true } : {}), strict: reads.strictFiling !== false }, reads.needles, lost ?? null);
  byInputs.delete(dk);
  byInputs.set(dk, a);
  while (byInputs.size > cacheCap) byInputs.delete(byInputs.keys().next().value as string);
  return a;
}

/**
 * Secrecy said in words (stricter only; secrecy.ts): for each piece, why it waits, or null. The piece that says it; under a
 * heading that says it, everything to the next heading of the same or a higher level (a line underlined with = or - is a
 * heading too); the whole note when its title says it; and every sentence of a short note.
 */
function secrecyHolds(f: ContextFile, segs: Segment[]): Array<string | null> {
  const underline = (i: number): number => {
    const next = segs[i + 1];
    if (!next || segs[i].unit !== 'sentence' || !/^(?:=+|-+)$/.test(next.text) || f.body.slice(segs[i].end, next.start).split('\n').length !== 2) return 0;
    return next.text[0] === '=' ? 1 : 2;
  };
  const cueAt = segs.map(seg => (seg.unit === 'heading' ? headingCue(seg.text) : secrecyCue(seg.text)));
  let section: { level: number; why: string } | null = null;
  const under = segs.map((seg, i) => {
    const level = seg.unit === 'heading' ? seg.level ?? 1 : underline(i);
    if (level) {
      // Only a "#" heading ends a section: an underline may be a plain rule, so it only ever starts or widens one.
      if (seg.unit === 'heading' && section && level <= section.level) section = null;
      if (cueAt[i] && (!section || level < section.level)) section = { level, why: `the heading above says: ${cueAt[i]}` };
    }
    return section?.why ?? null;
  });
  // A title taken from the note's first heading is read as that heading (its section only), not as the title of the whole note.
  const first = segs.find(seg => seg.unit === 'heading');
  const fromHeading = !!first && first.text.replace(/^#{1,6}\s+/, '').startsWith(f.title.replace(/\.{3}$/, '')); // addItem cuts a long first line with "..."
  const titleCue = fromHeading ? null : headingCue(f.title);
  const bodySegs = segs.filter(seg => seg.unit !== 'heading').length;
  const noteCue = bodySegs <= SHORT_NOTE.sentences && f.body.length <= SHORT_NOTE.chars ? cueAt.find(Boolean) ?? null : null;
  return segs.map((seg, i) => cueAt[i] ?? under[i] ?? (titleCue ? `the title says: ${titleCue}` : null) ?? (noteCue && seg.unit !== 'heading' ? `the note says: ${noteCue}` : null));
}

function build(f: ContextFile, state: { model: Record<string, ModelDecision>; user: Record<string, UserDecision>; undone?: Record<string, string[]> }, ck: string, confident = 0, tagInfo?: TagInfo, chest: Needle[] = [], lost: string | null = null): FileAnalysis {
  const hit = cache.get(ck);
  if (hit) return remember(ck, hit.file === f ? hit : { ...hit, file: f });

  const segs = segment(f.body);
  const flags = flagSegments(segs);
  // In a conversation imported from an AI app, the person's questions and requests to the AI are left out unless kept
  // (detect.ts requestReason): stricter only, never shared by this rule.
  if (AI_CHAT_SOURCE.test(f.source ?? '')) for (let i = 0; i < segs.length; i++) if (!flags[i].junk && !flags[i].injection && segs[i].unit !== 'heading') { const r = requestReason(segs[i].text); if (r) flags[i].junk = r; }
  const secrecyAt = secrecyHolds(f, segs);
  // Pasted credentials by their shape: a login pair, a recovery phrase, a key, a password column.
  // Numbers in any script's digits are read as 0 to 9 too, at the same offsets (silo.ts nativeDigitFindings): stricter only.
  const dets = [...detectRanges(f.body), ...moneyMovement(f.body), ...credentialShapes(f.body), ...nativeDigitFindings(f.body)];
  // Iron Chest: each sentence is checked, and the whole note too, so a value split across lines still holds the note back.
  const spanHits = segs.map(seg => (chest.length ? findChest(seg.text, chest) : []));
  const chestSpan = spanHits.map(hits => hits.map(h => h.item));
  const seenItems = new Set(chestSpan.flat());
  const bodyHits = chest.length ? findChest(f.body, chest) : [];
  const bodyItems = bodyHits.map(h => h.item);
  // Read both with and without the joined encodings: a sentence that holds an item only in a joined reading must not stand in for the
  // value the whole note holds otherwise, so an added reading never turns a note held whole into one held in part.
  const plainSeen = new Set(segs.flatMap((seg, i) => (chestSpan[i].length ? findChest(seg.text, chest, 0, undefined, false).map(h => h.item) : [])));
  const wholeNote = bodyItems.some(i => !seenItems.has(i)) || (bodyItems.some(i => !plainSeen.has(i)) && findChest(f.body, chest, 0, undefined, false).some(h => !plainSeen.has(h.item)));
  // EX-F1: a value that runs from one sentence or line into the next ("ZX-9981-QQ-" then "4417 continues") holds every piece
  // it touches, whatever the length of the part in each; a piece holding 8 characters of it no longer lets the rest go. Stricter only.
  // Read for every item, not only those the whole note holds as written: a value with markup, a table label or one
  // short line between its parts, or base64 of it wrapped over lines, is held by no reading of the whole note either.
  const crossFound: string[][] = [];
  const named = new Set<number>();
  if (chest.length && segs.length > 1) {
    const cross = crossingHits(segs.map(seg => seg.text), chest, crossFound);
    cross.forEach((items, i) => { for (const it of items) if (!chestSpan[i].includes(it)) chestSpan[i].push(it); });
  }
  // A number item of eight digits or more in parts with words between them ("account 44029." then "The rest of the account
  // is 81177."), in one line or several of this note, holds every line that carries a part (match.ts splitHits). Stricter only.
  if (chest.length) splitHits(segs.map(seg => seg.text), chest).forEach((items, i) => { for (const it of items) { if (!chestSpan[i].includes(it)) chestSpan[i].push(it); (crossFound[i] ??= []).includes(it) || crossFound[i].push(it); } });
  // Control 215: in the note or conversation that holds a protected email address (in a line, across lines, or in its title), a line
  // with a distinctive name part of it ("I. Marlowe" under "ines.marlowe.priv@...") is held too. Nowhere else.
  const inNote = new Set<string>(chest.length ? [...seenItems, ...bodyItems, ...findChest(f.title, chest).map(h => h.item)] : []);
  if (inNote.size) segs.forEach((seg, i) => { for (const it of nameHits(seg.text, chest, inNote)) { named.add(i); if (!chestSpan[i].includes(it)) chestSpan[i].push(it); } });
  const held = (t: string) => (chest.length > 0 && (findChest(t, chest).length > 0 || nameHits(t, chest, inNote).length > 0)) || detectRanges(t).some(d => d.secret) || credentialShapes(t).length > 0 || nativeDigitFindings(t).some(d => d.secret);
  const titleHeld = held(f.title);
  const heldHeadings = new Set([...new Set(segs.flatMap(seg => seg.path))].filter(held));
  // Held only because it has more encoded text than is read in one go, not because an item was found in it (R5E-3): the reason says so.
  const overOnly = (i: number): boolean => !crossFound[i]?.length && !named.has(i) && [...spanHits[i], ...(wholeNote ? bodyHits : [])].every(h => h.how === JOINS_OVER);
  const rxCand = new Map<number, string>();
  const spans: SpanView[] = segs.map((seg, i) => {
    const key = spanKey(f.id, seg.text);
    const mine = dets.filter(d => d.start < seg.end && d.end > seg.start).map(d => ({ silo: d.silo, sub: d.sub, reason: d.reason, secret: d.secret }));
    if (chestSpan[i].length || wholeNote) mine.push({ silo: 'identity', sub: 'ids', reason: CHEST_REASON, secret: true });
    const model = state.model[key] ?? null;
    // Strict filing (strict-filing.ts): a standing rule's approval (state.ts UserDecision.rule) is not the person's tap. While strict filing
    // is on it counts for nothing: the line is read as if it had not been approved (the rule only ever approves everyday tags), and waits.
    const own = state.user[key] ?? null;
    const ruleOnly = !!own && own.rule === true && !own.hold && !!tagInfo && tagInfo.strict !== false;
    const user = ruleOnly ? null : own;
    const { tags, top, evidence, awaits, build: tagBuild, held: strictHeld, rx: rxTag } = tagsFor(key, user, tagInfo);
    const verdict = decide(f, seg, key, mine, { ...flags[i], secrecy: secrecyAt[i] }, model, user, confident, tagInfo, lost);
    // The RX release: a wait decide itself set other than an unsure area (the person's hold, decisions that cannot be read, a secrecy cue,
    // a deleted tag, not yet sorted) is never released, nor is a heading, nor any line with a decision of the person's.
    if (rxTag && tagInfo?.rxRel === true && seg.unit !== 'heading' && !own && !(verdict.state === 'pending' && !verdict.areaUnsure) && verdict.state !== 'secret' && tags?.length === 1 && (tagInfo.verdicts[key]?.adj?.model === WHOLE_NOTE_BY || tagInfo.verdicts[key]?.wn?.rel === true)) rxCand.set(i, tags[0]);
    if ((chestSpan[i].length || wholeNote) && overOnly(i) && verdict.why === secretWhy(CHEST_REASON)) verdict.why = OVER_WHY;
    // Control 292f: the area sorter's model alone filed the sentence in an everyday area, while the tag layer's best guess is a tag in a
    // locked area. The stricter of the two holds: at Strict and at Balanced it waits for the person before any app reads it. It is not an
    // unsure filing (no unsure-filing card, caretaker or second look is offered for it). Stricter only; the person's own filing or tag decides.
    const guess = top[0] ? tagInfo?.byId.get(top[0]) : undefined;
    if (confident > 0 && verdict.state === 'shareable' && verdict.byModelOnly && !verdict.areaConfirmed && guess?.sensitive && !verdict.silos.some(x => SILO_INFO[x].posture === 'locked')) {
      Object.assign(verdict, { tagGuessHeld: true, state: 'pending', areaUnsure: false, why: `the tag it most likely carries (${guess.name}) is in a locked area; it waits for your OK` });
    }
    // A heading whose own filing the person took back waits until they file it again, like a line whose tag was deleted (R5E-1).
    if (seg.unit === 'heading' && state.undone?.[key]?.includes(TAKEN_BACK) && !user?.silo && !user?.tags?.length && verdict.state === 'shareable') Object.assign(verdict, { state: 'pending', why: 'you took back where you filed this heading; it waits until you file it again' });
    return { ...seg, key, detections: mine, injection: flags[i].injection, junk: flags[i].junk, hidden: flags[i].hidden, model, user, tags, tagTop: top, tagTopCtx: ctxTopFor(key, user, tagInfo), tagEvidence: evidence ?? null, ...(awaits ? { tagAwaitsCheck: awaits } : {}), ...(tagBuild ? { tagBuild } : {}), ...(strictHeld ? { strictHeld } : ruleOnly && own?.tags?.length ? { strictHeld: [...own.tags] } : {}), subjectCheck: checkFor(key, user, tagInfo), tagGuessHeld: false, ...verdict };
  });
  if (tagInfo) { wholeNoteRecheck(f, spans, tagInfo); readerNamed(f, spans, tagInfo); }
  const byState = Object.fromEntries(['shareable', 'pending', 'quarantined', 'dropped', 'secret'].map(s => [s, 0])) as Record<SpanState, number>;
  const bySilo: Partial<Record<Silo, number>> = {};
  let tokens = 0;
  for (const s of spans) {
    tokens += s.tokens;
    byState[s.state] += s.tokens;
    if (s.state === 'shareable' || s.state === 'pending') bySilo[s.silo] = (bySilo[s.silo] ?? 0) + s.tokens;
  }
  // Control 292: a sentence that leans on the one before ("It was a bad result.") takes its locked areas, or waits while it waits.
  // Before the headings, so a heading counts what its lines took. Recount by state and area after.
  // Control 292b first, so a sentence that leans on this one takes the area found with context too.
  const ctxChanged = contextLocks(spans);
  if (leanOnBefore(f, spans) || ctxChanged) {
    for (const k of SPAN_STATES) byState[k] = 0;
    for (const k of Object.keys(bySilo) as Silo[]) delete bySilo[k];
    for (const s of spans) {
      byState[s.state] += s.tokens;
      if (s.state === 'shareable' || s.state === 'pending') bySilo[s.silo] = (bySilo[s.silo] ?? 0) + s.tokens;
    }
  }
  headingAreas(f, spans, state.undone ?? {}, tagInfo);
  // (Under a size limit the room a held line frees can let in other notes the app was already allowed to read.)
  // Last of all, add-only (spelled.ts): a short text or password item written one character at a time. Every decision above is final and
  // none of it reads this; it only turns a piece that would go out (shareable, or waiting to be sorted) into a secret one, and holds a title
  // or heading that spells an item. Counts by state follow, so the person's pages stay true.
  const spelled = chest.length ? spelledTargets(chest) : null;
  let titleSpelled = false;
  if (spelled?.size) {
    const each = segs.map(seg => spelledIn([seg.text], spelled).size > 0);
    const across = spelledIn(segs.map(seg => seg.text), spelled, segs.slice(1).map((seg, i) => f.body.slice(segs[i].end, seg.start)));
    spans.forEach((s, i) => {
      if (!(each[i] || across.has(i)) || (s.state !== 'shareable' && s.state !== 'pending')) return;
      byState[s.state] -= s.tokens;
      byState.secret += s.tokens;
      if (bySilo[s.silo] !== undefined) bySilo[s.silo]! -= s.tokens;
      Object.assign(s, { state: 'secret' as const, secret: true, detections: [...s.detections, { silo: 'identity' as const, sub: 'ids', reason: CHEST_REASON, secret: true }], why: secretWhy(CHEST_REASON) });
    });
    titleSpelled = spellsItem(f.title, spelled);
    for (const p of new Set(segs.flatMap(seg => seg.path))) if (spellsItem(p, spelled)) heldHeadings.add(p);
  }
  // A line only the sorter placed in an everyday area waits for every app given areas while strict filing is on
  // (no tag information: on, fail closed). Last, after every step that changes areas or tags.
  const strictOn = tagInfo ? tagInfo.strict !== false : true;
  if (strictOn) for (const s of spans) {
    if (!s.byModelOnly || s.areaConfirmed || !s.silos.some(x => SILO_INFO[x].posture !== 'locked')) continue;
    s.strictPlaced = true;
    if (s.unit === 'heading' || s.tags?.length || s.strictHeld?.length || !tagInfo) continue;
    const t = tagsOfBucket(s.bucket, [...tagInfo.byId.values()])[0];
    if (t) s.strictHeld = [t.id];
  }
  // The hint hold: a line that would reach an everyday tag with no tap waits as a one-tap card when what
  // the area sorter stored for it holds a locked area anywhere, or cannot be read; any state, the RX release on or off. A protected matter
  // said only by hint passed every model check twice on untouched people; the sorter's record had a locked area on both. Locked tags and
  // the person's own decision (own tags, or an area of their own that is not the bulk phone-line filing, as in tagsFor) are left as they
  // are. Stricter only: it only ever empties `tags`, and the card names the same tags.
  // A standing rule's approval (user.rule, read only while strict filing is off) is not the person's tap: it is held
  // here like any machine filing.
  if (tagInfo) for (const s of spans) {
    if (s.unit === 'heading' || !s.tags?.length || (s.user?.tags?.length && s.user.rule !== true) || (s.user?.silo && s.user.bulk !== true)) continue;
    if (!s.tags.some(id => tagInfo.byId.get(id)?.sensitive !== true) || !lockedInRecord(s)) continue;
    s.strictHeld = [...new Set([...(s.strictHeld ?? []), ...s.tags])];
    s.tags = [];
  }
  // The areas of the tags each line finally carries, for spanGate (last, after every step that changes `tags`).
  if (tagInfo) for (const s of spans) {
    if (!s.tags?.length) continue;
    const areas = new Set<Silo>();
    for (const id of s.tags) {
      const t = tagInfo.byId.get(id);
      if (!t) continue;
      if (t.silo && isSilo(t.silo)) areas.add(t.silo);
      for (const b of t.buckets) { const x = b.split('/')[0]; if (isSilo(x)) areas.add(x); }
    }
    s.tagSilos = [...areas];
  }
  // The RX release (rx-release.ts), last: a line whose one tag is still the RX delivery, with no detection (but one in a locked tag's own area) and in no state but shareable or
  // pending, and nothing of the person's, the Iron Chest or a fixed rule on it. RX's own protected-subject checks stay in force and are why.
  if (tagInfo?.rxRel === true) spans.forEach((s, i) => {
    if (!rxCand.has(i) || !s.tags || s.tags.length !== 1 || s.tags[0] !== rxCand.get(i) || s.detections.some(d => { const t = tagInfo.byId.get(s.tags![0]); return !(t?.sensitive === true && d.silo === t.silo); }) || s.secret || s.hidden || s.injection || s.junk || s.user) return;
    if (s.state !== 'shareable' && s.state !== 'pending') return;
    s.rxRelease = true;
  });
  const out: FileAnalysis = { file: f, titleHeld: titleHeld || titleSpelled, heldHeadings, spans, byKey: new Map(spans.map(s => [s.key, s])), tokens, byState, bySilo };
  return remember(ck, out);
}

/**
 * A filing the whole-note reader made stands only while what it was decided on still holds, checked here with no model (stricter only):
 * the note's text does not address a labeller, and the sentence before it is still a plain sentence of the note (not secret, hidden, left
 * out, kept private by the person, matched by an Iron Chest value, carrying a detection, or anything but a sentence or item), and the
 * note's text is the text it was read with. A check that
 * cannot be made takes the filing back.
 */
/** For tests only: makes the recheck fail inside, to show that a check that cannot be made takes the filing back. */
export const WHOLE_NOTE_RECHECK = { fault: false };

function wholeNoteRecheck(f: ContextFile, spans: SpanView[], info: TagInfo): void {
  // Rule S2: a line the tag layer delivers on the reader's confirmation keeps it only while the note is the text the reader read.
  // An area-only answer ("Looks right") decides no tag, so it never exempts a line from these checks; only the person's
  // own tags or area (which decide the line's tags) do.
  const tagsByPerson = (u: SpanView['user']) => !!u && !areaOnlyDecision(u);
  for (const s of spans) {
    if (tagsByPerson(s.user) || !s.tagBuild || !s.tags?.length) continue;
    try {
      if (WHOLE_NOTE_RECHECK.fault) throw new Error('recheck fault (test)');
      if (info.verdicts[s.key]?.wn?.nh !== noteHash(f.title, f.body)) s.tags = [];
    } catch { s.tags = []; }
  }
  const mine = spans.filter(s => !tagsByPerson(s.user) && s.tags?.length && info.verdicts[s.key]?.adj?.model === WHOLE_NOTE_BY);
  if (!mine.length) return;
  for (const s of mine) {
    try {
      if (WHOLE_NOTE_RECHECK.fault) throw new Error('recheck fault (test)');
      // The note's text changed since the layer read it and it has not been read again: the filing is taken back (a record without the mark counts as changed).
      if (info.verdicts[s.key]?.wn?.nh !== noteHash(f.title, f.body)) { s.tags = []; continue; }
      const order = spans.filter(x => x.unit !== 'heading');
      const p = order[order.indexOf(s) - 1];
      const hostile = hostileNote(f.title, f.body, [...info.byId.values()].filter(t => t.custom).map(t => t.id));
      const bad = !!p && (!(p.unit === 'sentence' || p.unit === 'item') || p.secret || p.hidden || p.injection !== null || p.junk !== null || !!p.user?.hold || p.state === 'secret' || p.state === 'quarantined' || p.state === 'dropped' || p.detections.length > 0);
      if (hostile || bad) s.tags = [];
    } catch { s.tags = []; }
  }
}

/**
 * The whole-note reader's own single tag for a line (state.ts TagDecision.wnNamed), exposed as `readerTag` only while it is
 * current: the reader is on under the same token, the note's text is the one it read, the person's tags are the ones it was read with, the
 * tag still exists, the line is unanswered, and the note does not address a labeller. Display only: nothing reads it to deliver. A check
 * that cannot be made exposes nothing.
 */
function readerNamed(f: ContextFile, spans: SpanView[], info: TagInfo): void {
  if (info.wnOn !== true || typeof info.wnGen !== 'string') return;
  const mine = spans.filter(s => !s.user && typeof info.verdicts[s.key]?.wnNamed?.tag === 'string');
  const none = spans.filter(s => !s.user && info.verdicts[s.key]?.wnNamed?.tag === null && info.verdicts[s.key]?.wnNamed?.none === true);
  if (!mine.length && !none.length) return;
  try {
    const nh = noteHash(f.title, f.body);
    if (hostileNote(f.title, f.body, [...info.byId.values()].filter(t => t.custom).map(t => t.id))) return;
    for (const s of mine) {
      const w = info.verdicts[s.key].wnNamed!;
      if (w.g !== info.wnGen || w.nh !== nh || w.tv !== info.version || !info.ids.has(w.tag as string)) continue;
      s.readerTag = { tag: w.tag as string, prot: Array.isArray(w.prot) ? w.prot.filter(p => typeof p === 'string') : [] };
    }
    for (const s of none) {
      const w = info.verdicts[s.key].wnNamed!;
      if (w.g === info.wnGen && w.nh === nh && w.tv === info.version) s.readerNone = true;
    }
  } catch { for (const s of mine) delete s.readerTag; for (const s of none) delete s.readerNone; }
}

const ALL_BUCKETS = SILOS.flatMap(x => SUBS[x].map(b => `${x}/${b}`));

/**
 * Control 292b, stricter only. The sorter also read a sentence that leans on the one before together with the sentences
 * before it, and found a locked area (state.ts `ctx`). That area is needed as well as the sentence's own areas: it never replaces one,
 * never makes a waiting sentence shareable, and a sentence that waited only because the sorter was unsure now waits for every app.
 * The person's own filing of the sentence (an area or tags) decides, as everywhere. Returns whether anything changed.
 */
function contextLocks(spans: SpanView[]): boolean {
  let changed = false;
  for (const s of spans) {
    const found = s.model?.ctx;
    if (!found?.length || !LEANS.has(s.unit) || s.user?.silo || (s.user?.tags?.length && s.user.rule !== true) || s.state === 'secret') continue;
    const add = found.filter(b => SILO_INFO[b.split('/')[0] as Silo]?.posture === 'locked' && !s.silos.includes(b.split('/')[0] as Silo));
    if (!add.length) continue;
    changed = true;
    const addSilos = [...new Set(add.map(b => b.split('/')[0] as Silo))];
    const silos = [...s.silos, ...addSilos];
    const upd: Partial<SpanView> = { silos, buckets: [...s.buckets, ...add.filter(b => !s.buckets.includes(b))], byModelOnly: true, areaConfirmed: false, areaUnsure: false };
    if (SILO_INFO[s.silo].posture !== 'locked') {
      const [top, sub] = add[0].split('/') as [Silo, string];
      Object.assign(upd, { silo: top, sub, bucket: `${top}/${sub}`, source: 'the sentences before it' });
    }
    if (s.state === 'shareable') upd.why = `in ${silos.join(' and ')} because, read with the sentences before it, it is about ${addSilos.join(' and ')} (${s.why})`;
    Object.assign(s, upd);
  }
  return changed;
}

/** Pieces that can lean on one another: prose sentences and list items. Headings are already read with every sentence under them. */
const LEANS: ReadonlySet<Segment['unit']> = new Set(['sentence', 'item']);
/** Pieces whose areas a following sentence can take: those, and table rows. */
const LEANED_ON: ReadonlySet<Segment['unit']> = new Set(['sentence', 'item', 'row']);

/**
 * Control 292, stricter only. A sentence that leans on what came before it (follow-on.ts) takes the locked areas (Identity,
 * Health, Money, Beliefs) of every earlier piece of its paragraph and of the FOLLOW_PARAGRAPHS paragraphs before it, across
 * a heading but not across a code block or a rule; when it opens its note or section, of the piece after it. While a piece it leans on waits, it waits too. It only ever adds an area, makes it
 * a choice of the model's (so a narrow app waits for the person) or makes it wait: never opens. The person's own filing of the sentence
 * (an area or tags) decides, as everywhere. Chains carry: each sentence reads the areas the one before it took. Returns whether
 * anything changed.
 */
function leanOnBefore(f: ContextFile, spans: SpanView[]): boolean {
  const isLocked = (x: Silo) => SILO_INFO[x].posture === 'locked';
  // What a following sentence would take from a run of pieces: their locked areas and buckets, whether one waits, whether a locked
  // area among them is the model's choice alone. One running sum per paragraph, so a note of any length is read once.
  interface Acc { silos: Silo[]; buckets: string[]; waits: boolean; modelOnly: boolean; n: number }
  const fresh = (): Acc => ({ silos: [], buckets: [], waits: false, modelOnly: false, n: 0 });
  const of = (x: SpanView): Acc => ({
    silos: x.silos.filter(isLocked), buckets: x.buckets.filter(b => isLocked(b.split('/')[0] as Silo)), n: 1,
    waits: x.state === 'pending', modelOnly: x.silos.some(isLocked) && x.byModelOnly && !x.areaConfirmed,
  });
  const add = (a: Acc, x: Acc) => {
    for (const v of x.silos) if (!a.silos.includes(v)) a.silos.push(v);
    for (const v of x.buckets) if (!a.buckets.includes(v)) a.buckets.push(v);
    a.waits ||= x.waits; a.modelOnly ||= x.modelOnly; a.n += x.n;
  };
  // The paragraphs before the current one in its section, newest last, at most FOLLOW_PARAGRAPHS of them.
  let cur = fresh();
  const near: Acc[] = [];
  let changed = false;
  let sectionStart = false;
  for (let i = 0; i < spans.length; i++) {
    const s = spans[i];
    // A heading ends a paragraph but no longer starts afresh. "## Weekend
    // plans" between a biopsy and "It has spread to the lymph nodes." let that sentence lose Health. The paragraphs before the heading stay in
    // reach (FOLLOW_PARAGRAPHS of them), so a short or pointing-back sentence under it takes their locked areas; a longer sentence with its
    // own topic keeps its own. A code block or a rule still starts afresh.
    // The first piece under a heading also keeps the section-opening rule (the piece after it), so it takes the areas of
    // the paragraphs before the heading AND of the piece after it together: stricter than either rule alone.
    if (s.unit === 'heading') { if (cur.n) { near.push(cur); if (near.length > FOLLOW_PARAGRAPHS) near.shift(); } cur = fresh(); sectionStart = true; continue; }
    if (!LEANED_ON.has(s.unit)) { cur = fresh(); near.length = 0; sectionStart = false; continue; }
    // A blank line starts a new paragraph; the one it ends stays in reach for FOLLOW_PARAGRAPHS paragraphs.
    if (cur.n && /\n[^\S\n]*\n/.test(f.body.slice(spans[i - 1].end, s.start))) { near.push(cur); if (near.length > FOLLOW_PARAGRAPHS) near.shift(); cur = fresh(); }
    const before = fresh();
    for (const p of near) add(before, p);
    // Inside a paragraph with a locked area before it, the structural rule (followsInParagraph); with a locked area only in the
    // paragraphs just before, the words that point back or a short line (followsNearParagraph); elsewhere, the words that point back.
    const own = s.model ? { everyday: !s.silos.some(isLocked) && !s.areaUnsure, margin: s.model.margin, flag: s.model.flag } : null;
    const reason = LEANS.has(s.unit) && !s.user?.silo && !(s.user?.tags?.length && s.user.rule !== true) && s.state !== 'secret'
      ? (cur.n && cur.silos.length ? followsInParagraph(s.text, own) : before.silos.length ? followsNearParagraph(s.text) : leansOnBefore(s.text, { anywhere: true })) : null;
    // The pieces it leans on: every earlier piece of its paragraph and of the FOLLOW_PARAGRAPHS paragraphs before it; at the start of
    // its note or section, the piece after it.
    const next = spans[i + 1];
    let from: Acc | null = null;
    if (cur.n || before.n) { from = fresh(); add(from, cur); add(from, before); if (sectionStart && !cur.n && next && LEANED_ON.has(next.unit)) add(from, of(next)); }
    else if (next && LEANED_ON.has(next.unit)) from = of(next);
    sectionStart = false;
    if (reason && from) {
      const addSilos = from.silos.filter(x => !s.silos.includes(x));
      const addBuckets = from.buckets.filter(b => !s.buckets.includes(b));
      const waits = from.waits && s.state === 'shareable';
      // Waiting only because the sorter was unsure lets a tag-whitelisted app read it (policy.ts); a piece it leans on that waits ends that.
      const firm = from.waits && s.areaUnsure;
      const modelOnly = from.modelOnly && !s.byModelOnly;
      if (addSilos.length || addBuckets.length || waits || modelOnly || firm) {
        changed = true;
        const silos = [...s.silos, ...addSilos];
        const buckets = [...s.buckets, ...addBuckets];
        for (const x of addSilos) if (!buckets.some(b => b.startsWith(`${x}/`))) buckets.push(`${x}/${SUBS[x][0]}`);
        const upd: Partial<SpanView> = { silos, buckets, byModelOnly: s.byModelOnly || from.modelOnly, areaConfirmed: s.areaConfirmed && !from.modelOnly && silos.every(x => x === s.silo) };
        if (!isLocked(s.silo) && addSilos.length) {
          const top = addSilos[0];
          const sub = addBuckets.find(b => b.startsWith(`${top}/`))?.split('/')[1] ?? SUBS[top][0];
          Object.assign(upd, { silo: top, sub, bucket: `${top}/${sub}`, source: 'the sentence it follows' });
        }
        // Control 292j: an unsure filing that takes a locked area stays an unsure filing (it waits for an app given areas, and the locked area
        // it took stops an app given an everyday tag); it no longer becomes a firm wait for every app. Only a waiting piece it leans on does that.
        if (firm || (addSilos.length && !(s.state === 'pending' && s.areaUnsure && FOLLOW_KEEPS_UNSURE.on))) upd.areaUnsure = false;
        if (firm) Object.assign(upd, { why: `${reason}, and the sentence it follows waits; it waits too`, followWait: true as const });
        if (waits) Object.assign(upd, { state: 'pending' as const, why: `${reason}, and the sentence it follows waits; it waits too`, followWait: true as const });
        else if (s.state === 'shareable' && addSilos.length) upd.why = `in ${silos.join(' and ')} because ${reason}: it takes the locked areas of the sentence it follows (${s.why})`;
        Object.assign(s, upd);
      }
    }
    add(cur, of(s));
  }
  return changed;
}

/**
 * Every area a piece was ever tied to: its own now, each detector's, the sorter's (now and before), its review's, the person's filing,
 * their tags. `known` is false when one of those cannot be said: nobody has sorted or filed it, or a filing or tag of the person's
 * was taken back and they have not filed it again.
 */
function tiesOf(f: ContextFile, s: SpanView, undone: readonly string[] = [], tagInfo?: TagInfo): { known: boolean; silos: Silo[]; buckets: string[]; filed: boolean; byModel: boolean } {
  const m = s.model;
  const tags = (s.user?.tags ?? []).map(t => tagInfo?.byId.get(t));
  const stale = tags.some(t => !t);
  const filed = !stale && !!(s.user?.silo || tags.length);
  const wholeNote = f.siloBy === 'user' && f.silo ? f.silo : null;
  const model = m ? [`${m.silo}/${m.sub}`, ...(m.was ?? []), ...(m.adj ? [`${m.adj.silo}/${SUBS[m.adj.silo][0]}`] : [])] : [];
  const own = s.user?.silo ? [`${s.user.silo}/${s.user.sub ?? SUBS[s.user.silo][0]}`] : [];
  const buckets = [...new Set([...s.buckets, ...(tags.length ? own : []), ...undone.filter(b => b !== TAKEN_BACK), ...s.detections.map(d => `${d.silo}/${d.sub}`), ...model, ...tags.flatMap(t => (t ? [tagBucket(t)] : []))])];
  const silos = [...new Set([...s.silos, ...buckets.map(b => b.split('/')[0] as Silo), ...tags.flatMap(t => (t ? [tagSilo(t)] : []))])];
  return {
    // The person's area for the whole note does not make a line's area known; only the sorter or the person's own filing of it.
    known: filed || (!stale && !undone.includes(TAKEN_BACK) && !!m), silos, buckets, filed,
    byModel: s.byModelOnly || (!filed && (!wholeNote || model.some(b => b.split('/')[0] !== wholeNote))),
  };
}

/**
 * The one rule for a heading, the same for every heading the person has not filed themselves. A connection
 * reads it only if it may read every area that any line of its section, or the heading, was ever tied to: no majority, and a line held,
 * waiting, secret or left out counts like any other. A line with no known area needs every area there is. While a line is not
 * shareable, the heading also waits for every connection narrower than everything shared. Every part only adds, and nothing but the
 * person's own filing of that line or that heading takes a part away, so no other act can hand a heading to a connection.
 * Only a line with no letter or digit (a row of dashes), which nothing ever sorts and nobody filed, is not counted.
 */
function headingAreas(f: ContextFile, spans: SpanView[], undone: Record<string, string[]>, tagInfo?: TagInfo): void {
  for (let i = 0; i < spans.length; i++) {
    const h = spans[i];
    if (h.unit !== 'heading') continue;
    const own = tiesOf(f, h, undone[h.key], tagInfo);
    // Decisions are kept by words, so a filing of a heading the note has twice says nothing about which one: it frees neither.
    if (own.filed && !spans.some(s => s !== h && s.unit === 'heading' && s.key === h.key)) {
      // The person's own filing of this heading decides, with what a restore did not keep of an earlier one.
      const kept = (undone[h.key] ?? []).filter(b => b !== TAKEN_BACK);
      if (kept.length) Object.assign(h, { silos: [...new Set([...h.silos, ...kept.map(b => b.split('/')[0] as Silo)])], buckets: [...new Set([...h.buckets, ...kept])] });
      continue;
    }
    const lines: SpanView[] = [];
    for (let j = i + 1; j < spans.length; j++) {
      if (spans[j].unit === 'heading') { if ((spans[j].level ?? 1) <= (h.level ?? 1)) break; else continue; }
      const s = spans[j];
      if (/[\p{L}\p{N}]/u.test(s.text) || s.user || s.model || undone[s.key]) lines.push(s);
    }
    const ties = lines.map(s => tiesOf(f, s, undone[s.key], tagInfo));
    const known = own.known && ties.every(t => t.known);
    const silos = known ? [...new Set([...own.silos, ...ties.flatMap(t => t.silos)])] : [...SILOS];
    const buckets = known ? [...new Set([...own.buckets, ...ties.flatMap(t => t.buckets)])] : ALL_BUCKETS;
    // Shown under its section's strictest bucket; what a connection needs is `silos` and `buckets` alone.
    const top = lines.reduce((a, b) => (siloRank(b.silo) > siloRank(a.silo) ? b : a), lines[0] ?? h);
    const moves = siloRank(top.silo) > siloRank(h.silo) || (h.bucket === 'other/misc' && siloRank(top.silo) >= siloRank('other') && top.bucket !== h.bucket);
    const areaConfirmed = h.areaConfirmed && lines.every((s, k) => !ties[k].byModel || s.areaConfirmed) && silos.every(x => h.silos.includes(x));
    Object.assign(h, {
      silos, buckets, areaConfirmed, byModelOnly: own.byModel || ties.some(t => t.byModel), sectionWaits: !known || lines.some(s => s.state !== 'shareable'),
      ...(moves ? { silo: top.silo, sub: top.sub, bucket: top.bucket, source: 'the section it heads', why: h.state === 'shareable' ? `in ${top.bucket} because of the section it heads` : h.why } : {}),
    });
  }
}

export function analyzeVault(root?: string, files?: ContextFile[]): FileAnalysis[] {
  const reads = vaultReads(root);
  const all = files ?? listContext(root);
  cacheCap = Math.max(cacheCap, all.length * 2);
  return all.map(f => analyzeFile(f, root, reads));
}

/**
 * The same analyses, a note at a time with `pause` between them. The background sort reads the whole vault at the start
 * of each stage (any saved decision makes every cached analysis stale); in one go that held Shrugbit up for 1.8 s at 1,200
 * notes. Calling it first leaves the cache warm for the stage's own analyzeVault.
 */
export async function analyzeVaultGently(root: string | undefined, pause: () => Promise<void>): Promise<FileAnalysis[]> {
  const reads = vaultReads(root);
  const all = listContext(root);
  cacheCap = Math.max(cacheCap, all.length * 2);
  const out: FileAnalysis[] = [];
  for (const f of all) { out.push(analyzeFile(f, root, reads)); await pause(); }
  return out;
}

export interface VaultSummary {
  files: number;
  spans: number;
  tokens: number;
  byState: Record<SpanState, number>;
  spansByState: Record<SpanState, number>;
  bySilo: Array<{ silo: Silo; tokens: number }>;
}

export function summarize(analyses: FileAnalysis[]): VaultSummary {
  const byState = Object.fromEntries(SPAN_STATES.map(s => [s, 0])) as Record<SpanState, number>;
  const spansByState = Object.fromEntries(SPAN_STATES.map(s => [s, 0])) as Record<SpanState, number>;
  const silo = new Map<Silo, number>();
  let tokens = 0;
  let spans = 0;
  for (const a of analyses) {
    tokens += a.tokens;
    for (const s of a.spans) {
      spans++;
      byState[s.state] += s.tokens;
      spansByState[s.state]++;
      if (s.state === 'shareable' || s.state === 'pending') silo.set(s.silo, (silo.get(s.silo) ?? 0) + s.tokens);
    }
  }
  return { files: analyses.length, spans, tokens, byState, spansByState, bySilo: SILOS.filter(s => silo.has(s)).map(s => ({ silo: s, tokens: silo.get(s)! })) };
}

const OVER_WHY = `${JOINS_OVER}, so it is held as if it held ${CHEST_REASON}: never shared through any connection`;
/** Why a piece is hidden as a secret, in words a person reads on the note page. An Iron Chest match is named as one. */
export function secretWhy(reason: string): string {
  return reason === CHEST_REASON ? `matches ${CHEST_REASON}: never shared through any connection` : `looks like a ${reason}: never shared through any connection`;
}
