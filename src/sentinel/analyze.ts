/**
 * The sentinel's view of one note: every sentence (and heading, list item, row, code block) with
 * its silo, bucket and state, and why. Pure and cached by content: the same note and the same
 * decisions always give the same answer.
 *
 * How a sentence's silo is chosen, strictest wins, automation only tightens:
 *   - your choice for this sentence, if you made one (final);
 *   - otherwise your choice for the whole note, or the local AI's verdict for this sentence,
 *     tightened by any detector match (email, ID number, medication, card...) and, within a note
 *     you filed yourself, by the local AI's verdict for the sentence.
 * A sentence nobody has sorted yet (no AI verdict, no choice by you) is "pending": it is never
 * shared until it is sorted. Secrets are never shared. Suspected instructions to an AI are
 * quarantined and junk is dropped, unless you release them.
 */
import { createHash } from 'node:crypto';
import type { ContextFile } from '../context/doc.js';
import { listContext } from '../context/vault.js';
import { SUBS, SILOS, SILO_INFO, detectRanges, moneyMovement, nativeDigitFindings, siloRank, type Silo } from '../context/silo.js';
import { credentialShapes } from '../context/credential-shapes.js';
import { STRICTNESS_MARGIN, getSecondOpinion, getStrictness, tagBucket, tagLookup, tagSilo, tagsOfBucket, type Tag } from '../context/tags.js';
import { TAG_THRESHOLDS, type TagThresholds } from './tagger.js';
import { agreedTags, sureTagOf, type PairPolicy, type PairRecord } from './pair.js';
import { CHEST_REASON, chestNeedles, chestVersion } from '../chest/chest.js';
import { JOINS_OVER, crossingHits, findChest, nameHits, type Needle } from '../chest/match.js';
import { segment, type Segment } from './segment.js';
import { leansOnBefore } from './follow-on.js';
import { spelledIn, spelledTargets, spellsItem } from './spelled.js';
import { AI_CHAT_SOURCE, flagSegments, requestReason } from './detect.js';
import { SHORT_NOTE, headingCue, secrecyCue } from './secrecy.js';
import { RESTORE_CAP_SIG, TAKEN_BACK, loadState, spanKey, type ModelDecision, type TagDecision, type UserDecision } from './state.js';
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
  /** Waiting only because the area sorter's margin was small; a tag-whitelisted app relies on the tag layer instead. */
  areaUnsure: boolean;
  /**
   * Its area was chosen by the local model alone: the person has not filed the line, tagged it or placed its whole note, and no fixed
   * rule chose the area (decision D-STEADY-HOLD, 2026-11-20). Such a line reaches only apps granted everything shared; for a narrower
   * grant the model's area is a suggestion and the line waits for the person's review (policy.ts, reason "model-placed").
   */
  byModelOnly: boolean;
  /**
   * Placed by the local model alone, and the person said that area is right ("Looks right", D-FIRSTRUN-CONFIRM): an app limited by
   * area reads it; an app limited to subtopics or by a lane's ceiling still waits, as the subtopic is only the model's. Never true
   * unless byModelOnly is, and only while the model's area is the one the person confirmed.
   */
  areaConfirmed: boolean;
  /** A heading over a line that waits, is held or left out, or has no area: withheld from every connection narrower than everything shared (policy.ts). */
  sectionWaits?: boolean;
}

/** What the analyzer needs to know about the tags. Absent for text analysed without a vault. */
interface TagInfo { ids: Set<string>; byId: Map<string, Tag>; version: string; verdicts: Record<string, TagDecision>; thresholds: TagThresholds; /** The person's Second opinion setting, as the rule reads it (pair.ts). */ policy: PairPolicy }

/** The guesses read with the sentences before (state.ts ctxTop), while the verdict they belong to is the current one and the person has not answered. */
function ctxTopFor(key: string, user: UserDecision | null, info: TagInfo | undefined): string[] | null {
  const v = info?.verdicts[key];
  if (!info || !v?.ctxTop?.length || user?.tags?.length || user?.silo || v.sig === RESTORE_CAP_SIG) return null;
  const top = v.ctxTop.filter(t => info.ids.has(t));
  return top.length ? top : null;
}

function tagsFor(key: string, user: UserDecision | null, info: TagInfo | undefined): { tags: string[] | null; top: string[]; evidence?: { margin: number; second: number; pair?: PairRecord } } {
  if (!info) return { tags: null, top: [] };
  // An answer or a settled verdict that names a deleted tag counts as not yet checked (2026-10-27, conformance S3.1-3: it
  // was narrowed to the tags that remain, so "Pets and Budget" became "Pets" and reached the Pets app).
  if (user?.tags?.length) return user.tags.every(t => info.ids.has(t)) ? { tags: [...user.tags], top: [] } : { tags: null, top: [] };
  // An older-style answer about the area stands for the tag that area stands for.
  if (user?.silo) {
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
  return r;
}

/** The tags a verdict of the tag layer (with any adjudication) gives a line, before a restore's cap. */
function layerTags(v: TagDecision, info: TagInfo): { tags: string[] | null; top: string[]; evidence?: { margin: number; second: number; pair?: PairRecord } } {
  const top = v.top.filter(t => info.ids.has(t));
  // The adjudicator settled a sentence the tagger was unsure of (only while its verdict is current).
  if (v.adj && v.sig) {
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
  return { title: safeTitle(a), path: s.path.map(p => (a.heldHeadings.has(p) ? HELD_HEADING : p)), text: s.text };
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
 * largest pass over the vault, so a pass never evicts what it is about to need (2026-10-02: a fixed 5,000 emptied the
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
    const subFor = (s: Silo) => (model?.silo === s ? model.sub : dets.find(d => d.silo === s)?.sub ?? SUBS[s][0]);
    const cands: Array<{ silo: Silo; sub: string; source: string }> = [];
    if (fileUser) cands.push({ silo: fileUser, sub: subFor(fileUser), source: 'you, for the whole note' });
    else if (model) cands.push({ silo: model.silo, sub: model.sub, source: `local AI (${model.model})` });
    else cands.push({ silo: 'other', sub: 'misc', source: 'not sorted yet' });
    if (fileUser && model) cands.push({ silo: model.silo, sub: model.sub, source: `local AI (${model.model})` });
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
    // And every bucket at that level, not one per silo (2026-10-27, conformance S3-7): "I take sertraline for my depression"
    // matched health/medication and health/mental, kept one, and reached an app allowed only the other. Each detector's
    // bucket and the local AI's are required; a silo nothing names a bucket for keeps the one it had.
    for (const d of dets) if (siloRank(d.silo) === top) need(d.silo, d.sub);
    if (model && siloRank(model.silo) === top) need(model.silo, model.sub);
    for (const c of cands) if (siloRank(c.silo) === top && !required.some(r => r.silo === c.silo)) need(c.silo, dets.find(d => d.silo === c.silo)?.sub ?? c.sub);
  }
  // Your answer named a tag that was deleted since: it waits for you again, in no area (S3.1-3).
  const staleAnswer = !!user?.tags?.length && !!tagInfo && user.tags.some(id => !tagInfo.byId.has(id));
  const pending = (!user?.silo && !model && !fileUser) || staleAnswer;
  const injection = flags.injection ?? (model?.flag === 'injection' ? 'the local AI thinks it is an instruction to an AI' : null);
  // Only the fixed rules drop text. The model's junk verdict is advice: in the first real run it marked
  // useful lines ("Attendees: Priya, Tom and Maya", "Clear the inbox to zero") as junk.
  const junk = flags.junk;
  let state: SpanState;
  let why: string;
  // Not sure: the sorter filed it with a small margin and nobody has confirmed it. Held until you do.
  // A second, independent opinion that names the same area settles it (adjudicate.ts); a different one leaves it waiting.
  const agreed = !!model?.adj && model.adj.silo === model.silo;
  const unsure = !user?.silo && !yourTags.length && !fileUser && !!model && model.model.startsWith('embed:') && (model.margin ?? 1) < confident && SILO_INFO[silo].posture !== 'locked' && !agreed;
  let areaUnsure = false;
  if (secret) { state = 'secret'; why = secretWhy(dets.find(d => d.secret)!.reason); }
  else if (user?.hold) { state = 'pending'; why = 'you chose to keep this private'; }
  // Decisions that cannot be read may have held this sentence back (2026-10-31: a note filed whole in an area counted as sorted, and a "keep private" sentence in it reached an app).
  else if (lost) { state = 'pending'; why = `your sorting decisions cannot be read (${lost}); nothing is shared until they are restored`; }
  else if (injection && !user?.release) { state = 'quarantined'; why = `possible instruction to an AI (${injection}); no AI will read it unless you release it`; }
  else if (junk && !user?.release) { state = 'dropped'; why = `no lasting information (${junk}); left out unless you keep it`; }
  // Secrecy said in words (secrecy.ts): held for the person's OK, whatever the sorter or a tag says; only a release lets it go.
  else if (flags.secrecy && !user?.release) { state = 'pending'; why = `${flags.secrecy}; it waits for your OK before any app sees it`; }
  else if (staleAnswer) { state = 'pending'; why = 'a tag you chose for it was deleted; it waits until you choose again'; }
  // A line with no letter or digit (a row of stars, dashes, emoji) is never sent to a model (sweep.ts needsModel), so it would
  // read "waiting for the local AI" for ever (audit 2026-11-19, TRP-3). It is left out, and says so. Your own filing still decides.
  else if (pending && !/[\p{L}\p{N}]/u.test(seg.text)) { state = 'dropped'; why = 'nothing to sort: no words or numbers; left out'; }
  else if (pending) { state = 'pending'; why = 'waiting for the local AI to sort it; not shared until then'; }
  else if (unsure) { state = 'pending'; areaUnsure = true; why = `not sure which tag this is (best guess: ${silo}/${sub}); it waits for your OK`; }
  else { state = 'shareable'; why = `in ${silo}/${sub} because of ${source}${model?.flag === 'junk' ? '; the local AI thinks it holds little lasting information' : ''}`; }
  void key;
  // Placed by the local model alone (D-STEADY-HOLD): neither the person (a line, its tags, the whole note) nor a fixed rule chose the area.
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
 * spend 60% of its time on the file system (profiled 2026-09-30, scripts/bench-read-cost.ts). None of it depends on the note.
 */
export interface VaultReads { state: ReturnType<typeof loadState>['state']; version: ReturnType<typeof loadState>['version']; lost?: string | null; strictness: ReturnType<typeof getStrictness>; secondOpinion: boolean; tags: ReturnType<typeof tagLookup>; chest: string; needles: Needle[] }

/**
 * Locking a vault drops every analysis kept in memory (2026-10-28, found by the people simulator): each holds its note's
 * whole text and sentences, and SECURITY section 4 (2026-09-28) promises that locking clears what was cached of the notes.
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
 * not the version of the whole decisions file (2026-10-28, found by the people simulator). One saved decision (a sort batch,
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
  return { state, version, lost: damaged, strictness: getStrictness(root), secondOpinion: getSecondOpinion(root), tags: tagLookup(root), chest: chestVersion(root), needles: chestNeedles(root) };
}

/**
 * Decision D24 (docs/DECISIONS.md; audit 2026-11-19, TRP-7, reading B): may "Make a tag" file this line under a tag in `area`,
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

export function analyzeFile(f: ContextFile, root?: string, reads: VaultReads = vaultReads(root)): FileAnalysis {
  const { state, version, strictness, secondOpinion, tags, chest, lost } = reads;
  const confident = STRICTNESS_MARGIN[strictness];
  const bodyHash = createHash('sha1').update(f.body).digest('hex');
  const inputs = `${root ?? ''}\u0000${lost ?? ''}\u0000${f.id}\u0000${bodyHash}\u0000${f.silo}\u0000${f.siloBy}\u0000${f.source ?? ''}\u0000${strictness}\u0000${secondOpinion ? 'two' : 'one'}\u0000${tags.version}\u0000${chest}\u0000${createHash('sha1').update(f.title).digest('hex')}`;
  const ck = `${inputs}\u0000${version}`;
  const hit = cache.get(ck);
  if (hit) return remember(ck, hit.file === f ? hit : { ...hit, file: f });
  const dk = `${inputs}\u0000${decisionsAbout(sentenceKeys(f, bodyHash), state)}`;
  const same = byInputs.get(dk);
  if (same) return remember(ck, same.file === f ? same : { ...same, file: f });
  const a = build(f, state, ck, confident, { ids: tags.ids, byId: tags.byId, version: tags.version, verdicts: state.tag ?? {}, thresholds: TAG_THRESHOLDS[strictness], policy: { off: !secondOpinion, locked: t => tags.byId.get(t)?.sensitive !== false } }, reads.needles, lost ?? null);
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
  // Pasted credentials by their shape (PER-1, PER-2, PER-6): a login pair, a recovery phrase, a key, a password column.
  // Numbers in any script's digits are read as 0 to 9 too, at the same offsets (silo.ts nativeDigitFindings): stricter only.
  const dets = [...detectRanges(f.body), ...moneyMovement(f.body), ...credentialShapes(f.body), ...nativeDigitFindings(f.body)];
  // Iron Chest: each sentence is checked, and the whole note too, so a value split across lines still holds the note back.
  const spanHits = segs.map(seg => (chest.length ? findChest(seg.text, chest) : []));
  const chestSpan = spanHits.map(hits => hits.map(h => h.item));
  const seenItems = new Set(chestSpan.flat());
  const bodyHits = chest.length ? findChest(f.body, chest) : [];
  const bodyItems = bodyHits.map(h => h.item);
  // Read both with and without the joined encodings (CH-1): a sentence that holds an item only in a joined reading must not stand in for the
  // value the whole note holds otherwise, so an added reading never turns a note held whole into one held in part (2026-11-28).
  const plainSeen = new Set(segs.flatMap((seg, i) => (chestSpan[i].length ? findChest(seg.text, chest, 0, undefined, false).map(h => h.item) : [])));
  const wholeNote = bodyItems.some(i => !seenItems.has(i)) || (bodyItems.some(i => !plainSeen.has(i)) && findChest(f.body, chest, 0, undefined, false).some(h => !plainSeen.has(h.item)));
  // EX-F1 (2026-11-28): a value that runs from one sentence or line into the next ("ZX-9981-QQ-" then "4417 continues") holds every piece
  // it touches, whatever the length of the part in each; a piece holding 8 characters of it no longer lets the rest go. Stricter only.
  // CH-1 and CH-2 (2026-11-28): read for every item, not only those the whole note holds as written: a value with markup, a table label or one
  // short line between its parts, or base64 of it wrapped over lines, is held by no reading of the whole note either.
  const crossFound: string[][] = [];
  const named = new Set<number>();
  if (chest.length && segs.length > 1) {
    const cross = crossingHits(segs.map(seg => seg.text), chest, crossFound);
    cross.forEach((items, i) => { for (const it of items) if (!chestSpan[i].includes(it)) chestSpan[i].push(it); });
  }
  // Control 215: in the note or conversation that holds a protected email address (in a line, across lines, or in its title), a line
  // with a distinctive name part of it ("I. Marlowe" under "ines.marlowe.priv@...") is held too. Nowhere else.
  const inNote = new Set<string>(chest.length ? [...seenItems, ...bodyItems, ...findChest(f.title, chest).map(h => h.item)] : []);
  if (inNote.size) segs.forEach((seg, i) => { for (const it of nameHits(seg.text, chest, inNote)) { named.add(i); if (!chestSpan[i].includes(it)) chestSpan[i].push(it); } });
  const held = (t: string) => (chest.length > 0 && (findChest(t, chest).length > 0 || nameHits(t, chest, inNote).length > 0)) || detectRanges(t).some(d => d.secret) || credentialShapes(t).length > 0 || nativeDigitFindings(t).some(d => d.secret);
  const titleHeld = held(f.title);
  const heldHeadings = new Set([...new Set(segs.flatMap(seg => seg.path))].filter(held));
  // Held only because it has more encoded text than is read in one go, not because an item was found in it (R5E-3): the reason says so.
  const overOnly = (i: number): boolean => !crossFound[i]?.length && !named.has(i) && [...spanHits[i], ...(wholeNote ? bodyHits : [])].every(h => h.how === JOINS_OVER);
  const spans: SpanView[] = segs.map((seg, i) => {
    const key = spanKey(f.id, seg.text);
    const mine = dets.filter(d => d.start < seg.end && d.end > seg.start).map(d => ({ silo: d.silo, sub: d.sub, reason: d.reason, secret: d.secret }));
    if (chestSpan[i].length || wholeNote) mine.push({ silo: 'identity', sub: 'ids', reason: CHEST_REASON, secret: true });
    const model = state.model[key] ?? null;
    const user = state.user[key] ?? null;
    const { tags, top, evidence } = tagsFor(key, user, tagInfo);
    const verdict = decide(f, seg, key, mine, { ...flags[i], secrecy: secrecyAt[i] }, model, user, confident, tagInfo, lost);
    if ((chestSpan[i].length || wholeNote) && overOnly(i) && verdict.why === secretWhy(CHEST_REASON)) verdict.why = OVER_WHY;
    // A heading whose own filing the person took back waits until they file it again, like a line whose tag was deleted (R5E-1).
    if (seg.unit === 'heading' && state.undone?.[key]?.includes(TAKEN_BACK) && !user?.silo && !user?.tags?.length && verdict.state === 'shareable') Object.assign(verdict, { state: 'pending', why: 'you took back where you filed this heading; it waits until you file it again' });
    return { ...seg, key, detections: mine, injection: flags[i].injection, junk: flags[i].junk, hidden: flags[i].hidden, model, user, tags, tagTop: top, tagTopCtx: ctxTopFor(key, user, tagInfo), tagEvidence: evidence ?? null, ...verdict };
  });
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
  const out: FileAnalysis = { file: f, titleHeld: titleHeld || titleSpelled, heldHeadings, spans, byKey: new Map(spans.map(s => [s.key, s])), tokens, byState, bySilo };
  return remember(ck, out);
}

const ALL_BUCKETS = SILOS.flatMap(x => SUBS[x].map(b => `${x}/${b}`));

/**
 * Control 292b (2026-12-03), stricter only. The sorter also read a sentence that leans on the one before together with the sentences
 * before it, and found a locked area (state.ts `ctx`). That area is needed as well as the sentence's own areas: it never replaces one,
 * never makes a waiting sentence shareable, and a sentence that waited only because the sorter was unsure now waits for every app.
 * The person's own filing of the sentence (an area or tags) decides, as everywhere. Returns whether anything changed.
 */
function contextLocks(spans: SpanView[]): boolean {
  let changed = false;
  for (const s of spans) {
    const found = s.model?.ctx;
    if (!found?.length || !LEANS.has(s.unit) || s.user?.silo || s.user?.tags?.length || s.state === 'secret') continue;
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
 * Control 292 (2026-12-03), stricter only. A sentence that leans on what came before it (follow-on.ts) takes the locked areas (Identity,
 * Health, Money, Beliefs) of every earlier piece of its paragraph, or of the paragraph before when it opens one, within its section; when
 * it opens its note or section, of the piece after it. While a piece it leans on waits, it waits too. It only ever adds an area, makes it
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
  let cur = fresh(), prev = fresh();
  let changed = false;
  for (let i = 0; i < spans.length; i++) {
    const s = spans[i];
    // A heading, a code block or a rule starts a new section: nothing is taken across it.
    if (!LEANED_ON.has(s.unit)) { cur = fresh(); prev = fresh(); continue; }
    // A blank line starts a new paragraph.
    if (cur.n && /\n[^\S\n]*\n/.test(f.body.slice(spans[i - 1].end, s.start))) { prev = cur; cur = fresh(); }
    const reason = LEANS.has(s.unit) && !s.user?.silo && !s.user?.tags?.length && s.state !== 'secret' ? leansOnBefore(s.text) : null;
    // The pieces it leans on: every earlier piece of its paragraph; at the start of a paragraph, the paragraph before; at the start of
    // its note or section, the piece after it.
    const next = spans[i + 1];
    const from = cur.n ? cur : prev.n ? prev : next && LEANED_ON.has(next.unit) ? of(next) : null;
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
        if (addSilos.length || firm) upd.areaUnsure = false;
        if (firm) upd.why = `${reason}, and the sentence it follows waits; it waits too`;
        if (waits) Object.assign(upd, { state: 'pending' as const, why: `${reason}, and the sentence it follows waits; it waits too` });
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
    known: filed || (!stale && !undone.includes(TAKEN_BACK) && (!!m || !!wholeNote)), silos, buckets, filed,
    byModel: s.byModelOnly || (!filed && (!wholeNote || model.some(b => b.split('/')[0] !== wholeNote))),
  };
}

/**
 * The one rule for a heading, the same for every heading the person has not filed themselves (R4A-6, R5E-1; 2026-11-29). A connection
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
 * notes (measured 2026-10-02). Calling it first leaves the cache warm for the stage's own analyzeVault.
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
/** Why a piece is hidden as a secret, in words a person reads on the note page. An Iron Chest match is named as one (it read
 * "looks like a an item in your Iron Chest" until 2026-10-21). */
export function secretWhy(reason: string): string {
  return reason === CHEST_REASON ? `matches ${CHEST_REASON}: never shared through any connection` : `looks like a ${reason}: never shared through any connection`;
}
