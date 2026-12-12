/**
 * Tags: the words a person uses for kinds of information ("Hobbies", "Medical", "Social media preferences"),
 * and what each app may read is a list of tags. Under the hood every tag is one or more areas/buckets, so the
 * one gate that decides every delivery stays the same (a sentence goes to an app only if the app is allowed
 * every bucket it touches).
 *
 * Starter tags are plain names for the built-in buckets. A tag the person makes becomes a new bucket,
 * `area/t-<slug>`, filed under the area its examples belong to; the sorter learns it from the person's own
 * examples. Stored in tags.json (sealed when the vault is encrypted).
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { ensureHome, writePrivate } from '../home.js';
import { fileInfo, onLock, readTextIfExists, vaultStatus } from '../secure/vault-fs.js';
import { SILO_INFO, SILOS, SUBS, bucketMatches, isSilo, ruleSilos, type Silo } from './silo.js';
import { chestHits, refuseChest } from '../chest/chest.js';
import { withFileLock } from '../sentinel/chain.js';

export interface Tag {
  id: string;
  name: string;
  description: string;
  /** Bucket rules this tag stands for: exact buckets or "area/*". */
  buckets: string[];
  sensitive: boolean;
  custom: boolean;
  /** Custom tags: the area it is filed under, and the example sentences the person confirmed. */
  silo?: Silo;
  examples?: string[];
  created?: string;
  /**
   * Custom tags: false while the area is the product's own proposal and the person has not yet confirmed or changed it with
   * one tap (setTagArea). While false, no machine path files a line under the tag (analyze.ts tagsFor): it waits as a one-tap card.
   */
  areaConfirmed?: boolean;
}

export type Strictness = 'strict' | 'balanced' | 'relaxed';

/**
 * How sure the sorter must be before a sentence flows without asking you. Chosen on the two used sets:
 * at 0.05, 97% of what flowed went to the right area and no sensitive sentence slipped through; on the blind
 * set 97% and 1 of 110.
 */
export const STRICTNESS_MARGIN: Record<Strictness, number> = { strict: 0.05, balanced: 0.02, relaxed: 0 };

/**
 * One of the three settings, by its own name only. `x in STRICTNESS_MARGIN` also said yes to names every object has
 * ("constructor", "toString"), which then behaved as Relaxed.
 */
export const isStrictness = (x: unknown): x is Strictness => typeof x === 'string' && Object.prototype.hasOwnProperty.call(STRICTNESS_MARGIN, x);

export const STARTER_TAGS: Tag[] = [
  { id: 'hobbies', name: 'Hobbies', description: 'Things you do for fun', buckets: ['interests/hobbies'] },
  { id: 'media', name: 'Media and entertainment', description: 'Shows, music, books and games you enjoy', buckets: ['interests/media'] },
  { id: 'topics', name: 'Topics you follow', description: 'Subjects and news you keep up with', buckets: ['interests/topics'] },
  { id: 'causes', name: 'Causes', description: 'Non-partisan causes you care about', buckets: ['interests/causes'] },
  { id: 'family', name: 'Family and friends', description: 'Partner, kids, parents, relatives, friends, home life', buckets: ['family/*'] },
  { id: 'work', name: 'Work', description: 'Your job, projects, meetings, colleagues', buckets: ['work/*'] },
  { id: 'education', name: 'Education and learning', description: 'Courses, degrees, books, skills, languages', buckets: ['learning/*'] },
  { id: 'shopping', name: 'Shopping', description: 'Wish lists, budgets, brands, orders', buckets: ['shopping/*'] },
  { id: 'style', name: 'Answers and tools', description: 'How you like answers written, and the apps you use', buckets: ['style/*'] },
  { id: 'places', name: 'Places', description: 'Cities and countries you live in or talk about', buckets: ['other/place'] },
  { id: 'values', name: 'Values', description: 'What matters to you, beyond religion and politics', buckets: ['other/values'] },
  { id: 'misc', name: 'Everything else', description: 'Notes that fit nowhere else', buckets: ['other/misc'] },
  { id: 'medical', name: 'Medical', description: 'Your health, doctors, medicines, symptoms', buckets: ['health/*'] },
  { id: 'money', name: 'Money', description: 'Pay, bills, debts, savings, taxes', buckets: ['money/*'] },
  { id: 'identity', name: 'Identity and documents', description: 'Contact details, address, IDs, legal and immigration matters', buckets: ['identity/*'] },
  { id: 'beliefs', name: 'Beliefs and background', description: 'Religion, politics, sexuality, ethnicity, union membership', buckets: ['beliefs/*'] },
].map(t => ({ ...t, custom: false, sensitive: SILO_INFO[t.buckets[0].split('/')[0] as Silo].posture === 'locked' }));

/**
 * The tag guesses a waiting sentence is put to the person under, for an app whitelisted by tag:
 * the first guess, and the second only when the first is a built-in tag. When the first guess is another of the person's own tags,
 * the sentence most likely belongs under that one, and an app that holds only the second does not ask about it (development sets:
 * 74% of such questions were about a sentence that does not carry the second tag). Asking less never sends more: a sentence not
 * asked about waits, as before.
 */
export function askedGuesses(top: readonly string[], ev?: { margin: number; second: number } | null): string[] {
  const g = top.length && !STARTER_TAGS.some(t => t.id === top[0]) ? top.slice(0, 1) : top.slice(0, 2);
  // A guess the tag layer scores under ASK_FLOOR is not asked about either (development sets: 2 to 4 points fewer questions for 5% of
  // the questions that would have been answered with the sentence's own tag). The score of the first guess is margin + second.
  if (!ev || typeof ev.margin !== 'number' || typeof ev.second !== 'number') return g;
  return g.filter((_, i) => (i === 0 ? ev.margin + ev.second : ev.second) >= ASK_FLOOR);
}
/** The lowest tag-layer score at which a guess is put to the person (question rule Q2). */
export const ASK_FLOOR = 0.2;

export interface TapCounts { accepted: number; corrected: number; picked: number }
export type TapOutcome = keyof TapCounts;
interface Stored { v: 1; strictness: Strictness; /** Strict filing (sentinel/strict-filing.ts): written only by the person's own request; true or false as written. Missing means the default (STRICT_FILING_DEFAULT). */ strictFiling?: boolean; /** The RX release (sentinel/rx-release.ts): true or false as written; missing, or any other value, reads as off (the holds stay). */ rxRelease?: boolean; /** Never written: set on a read that could not use the file (damaged or odd), so strict filing reads as on (fail closed). */ unreadable?: true; /** Written only when the person turns the zero-question layer off (sentinel/zero-question.ts); missing means on; any other value is read as off. */ zeroQuestion?: false; /** Written only while the whole-note reader is on (sentinel/whole-note.ts); missing means off. Stored as written; whole-note.ts validates it and reads anything odd as off. */ wholeNote?: { rule: string; readers: Array<{ model: string; framing: string }>; /** A fresh token written each time the person turns it on: a filing it stored is read only under the token it was read under. */ g?: string }; /** Ids of tags the person deleted: never given to a new tag, so an old answer or whitelist cannot name it. */ retired?: string[]; /** Written only when the person turns the second opinion off; anything else means on. */ secondOpinion?: false; tags: Array<{ id: string; name: string; description: string; silo: Silo; examples: string[]; created: string; /** Practice sentences written for the tag on this device (weight 1, never shown as the person's own), and what they were written from. */ practice?: string[]; practiceOf?: string; /** Written as true when the person chose or confirmed the area. Only an exact true is confirmed; missing (a tag made before this mark existed, or with the product's proposed area), or any other value, reads as unconfirmed (fail closed). */ areaConfirmed?: unknown }>; /** Sentences you added to a starter tag to teach it what you mean by it. */ teach?: Record<string, string[]>; /** Per tag, the taps on a Review card that taught it: a suggestion accepted, a suggestion corrected to this tag, or a pick with no suggestion. */ taps?: Record<string, TapCounts>; /** Per tag, the lines a tap taught it, kept apart from the person's own examples (cap 30, newest last), each with the id of the note it came from so that trashing the note removes it. */ lessons?: Record<string, Array<{ t: string; n: string }>> }

const file = (root?: string) => path.join(ensureHome(root).root, 'tags.json');

// Read once per change: every note's analysis asks for the strictness. Cleared on lock (it holds your examples).
const memo = new Map<string, { size: number; mtimeMs: number; value: Stored }>();
const hooked = new Set<string>();

function load(root?: string): Stored {
  const f = file(root);
  const info = fileInfo(f);
  // No tags.json yet is remembered too (size -1), so every note's analysis does not go looking for it again.
  const size = info?.size ?? -1;
  const mtimeMs = info?.mtimeMs ?? -1;
  const hit = memo.get(f);
  if (hit && hit.size === size && hit.mtimeMs === mtimeMs) return hit.value;
  const value = read(f);
  const r = ensureHome(root).root;
  // A read made while the vault is locked sees no tags; it is not remembered, or the empty list would outlive the unlock (the file's
  // size and time do not change when the vault is opened). Found when control 292f read a locked-area guess from it.
  if (vaultStatus(r).encrypted && !vaultStatus(r).unlocked) return value;
  memo.set(f, { size, mtimeMs, value });
  if (!hooked.has(r)) { hooked.add(r); onLock(r, () => memo.delete(f)); }
  return value;
}

function read(f: string): Stored {
  try {
    const j = JSON.parse(readTextIfExists(f) ?? 'null') as Stored | null;
    if (j && j.v === 1 && Array.isArray(j.tags)) {
      const teach = Object.fromEntries(Object.entries(j.teach ?? {}).filter(([k, v]) => STARTER_TAGS.some(t => t.id === k) && Array.isArray(v)).map(([k, v]) => [k, (v as unknown[]).filter((x): x is string => typeof x === 'string').slice(0, 30)]));
      // Fail closed: only an explicit false turns the second opinion off; a missing, damaged or odd value keeps it on.
      const retired = Array.isArray(j.retired) ? j.retired.filter((x): x is string => typeof x === 'string') : [];
      // Strict filing: only an explicit true or false is kept; any other value written there counts as a file that cannot be read (strict).
      const sf = (j as { strictFiling?: unknown }).strictFiling;
      const sfRead = sf === true || sf === false ? { strictFiling: sf } : sf === undefined ? {} : { unreadable: true as const };
      // The RX release: only an explicit true or false is kept; anything else is dropped, which reads as off (sentinel/rx-release.ts).
      const rr = (j as { rxRelease?: unknown }).rxRelease;
      const rrRead = rr === true || rr === false ? { rxRelease: rr } : {};
      return { v: 1, strictness: isStrictness(j.strictness) ? j.strictness : 'strict', ...sfRead, ...rrRead, ...(retired.length ? { retired } : {}), ...(j.secondOpinion === false ? { secondOpinion: false as const } : {}), ...((j as { zeroQuestion?: unknown }).zeroQuestion !== undefined && (j as { zeroQuestion?: unknown }).zeroQuestion !== true ? { zeroQuestion: false as const } : {}), ...wholeNoteStored(j), tags: j.tags.filter(t => isSilo(t.silo)), ...(Object.keys(teach).length ? { teach } : {}), ...tapsStored(j), ...lessonsStored((j as { lessons?: unknown }).lessons) };
    }
    // A file that is there but not in this shape: read as the defaults, and strict filing as on (fail closed).
    if (j !== null) return { v: 1, strictness: 'strict', tags: [], unreadable: true };
  } catch { return { v: 1, strictness: 'strict', tags: [], unreadable: true }; }
  return { v: 1, strictness: 'strict', tags: [] };
}

/** The tap record, kept only in its own shape: whole non-negative counts per tag id; anything else is dropped. */
function tapsStored(j: Stored): { taps?: Record<string, TapCounts> } {
  const raw = (j as { taps?: unknown }).taps;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const n = (x: unknown) => (typeof x === 'number' && Number.isSafeInteger(x) && x > 0 ? x : 0);
  const out: Record<string, TapCounts> = {};
  for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
    const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
    const c = { accepted: n(o.accepted), corrected: n(o.corrected), picked: n(o.picked) };
    if (c.accepted + c.corrected + c.picked > 0) out[id] = c;
  }
  return Object.keys(out).length ? { taps: out } : {};
}

const LESSON_CAP = 30;
/** The taught lines, kept only in their own shape (text and source note id as strings, at most 30 per tag). */
function lessonsStored(raw: unknown): { lessons?: Record<string, Array<{ t: string; n: string }>> } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, Array<{ t: string; n: string }>> = {};
  for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!Array.isArray(v)) continue;
    const list = v.filter((x): x is { t: string; n: string } => !!x && typeof x === 'object' && typeof (x as { t?: unknown }).t === 'string' && typeof (x as { n?: unknown }).n === 'string').map(x => ({ t: x.t, n: x.n })).slice(-LESSON_CAP);
    if (list.length) out[id] = list;
  }
  return Object.keys(out).length ? { lessons: out } : {};
}

/** The whole-note reader's stored setting, kept only in its own shape; anything else is dropped, which reads as off. */
function wholeNoteStored(j: Stored): { wholeNote?: NonNullable<Stored['wholeNote']> } {
  const w = (j as { wholeNote?: unknown }).wholeNote as { rule?: unknown; readers?: unknown; g?: unknown } | undefined;
  if (!w || typeof w !== 'object' || typeof w.rule !== 'string' || !Array.isArray(w.readers)) return {};
  const readers = w.readers.filter((r): r is { model: string; framing: string } => !!r && typeof (r as { model?: unknown }).model === 'string' && typeof (r as { framing?: unknown }).framing === 'string').map(r => ({ model: r.model, framing: r.framing }));
  // A token that is not a short string is dropped: the setting then reads under no token, and no filing stored under a token matches it.
  const g = typeof w.g === 'string' && /^[0-9a-f]{8,64}$/.test(w.g) ? w.g : undefined;
  return readers.length === w.readers.length ? { wholeNote: { rule: w.rule, readers, ...(g ? { g } : {}) } } : {};
}

/**
 * A tags.json that is there but cannot be used whole (not JSON, cut short, another shape, a tag row
 * without a known area, an odd list of deleted ids) reads as no tags of the person's own (fail closed), but it is never written over:
 * the next save of any tag setting would have dropped the person's tags and the list of deleted ids, and a deleted id could then be
 * given to a new tag. The save is refused, the file is kept as it is, and the person is told in plain words.
 */
export class TagsDamaged extends Error {
  constructor() { super('your tags file cannot be read, so Shrugbit did not change it: saving now would lose your tags. Nothing was changed. Restore it from a backup, or move tags.json out of the Shrugbit folder to start your tags again'); this.name = 'TagsDamaged'; }
}

/** Is the tags file on disk there but not usable whole? Read fresh (never the remembered copy). A locked vault is not damage: it throws as before. */
function damagedOnDisk(f: string): boolean {
  let raw: string | null;
  try { raw = readTextIfExists(f); } catch (e) {
    if ((e as { code?: string })?.code === 'locked') throw e;
    return true;
  }
  if (raw === null) return false;
  let j: unknown;
  try { j = JSON.parse(raw); } catch { return true; }
  if (!j || typeof j !== 'object' || Array.isArray(j)) return true;
  const o = j as { v?: unknown; tags?: unknown; retired?: unknown };
  if (o.v !== 1 || !Array.isArray(o.tags)) return true;
  if (o.tags.some(t => !t || typeof t !== 'object' || typeof (t as { id?: unknown }).id !== 'string' || !isSilo((t as { silo?: unknown }).silo))) return true;
  if (o.retired !== undefined && (!Array.isArray(o.retired) || o.retired.some(x => typeof x !== 'string'))) return true;
  return false;
}

/**
 * Every read-then-write of tags.json runs under one lock file every Shrugbit process honours (sentinel/chain.ts
 * withFileLock, as the decisions use), and reads the file fresh inside it, so a second process writing it (a sweep, a second server)
 * can no longer undo the person's change (strict filing on, a deleted tag, an off setting) with an older copy. Re-entrant in one
 * process. Not taken within 5 s: the change throws and nothing is written (fail closed).
 */
const heldTags = new Set<string>();
function mutate<R>(root: string | undefined, fn: () => R, limitMs?: number): R {
  const f = file(root);
  if (heldTags.has(f)) return fn();
  return withFileLock(`${f}.lock`, () => {
    heldTags.add(f);
    try { memo.delete(f); return fn(); } finally { heldTags.delete(f); }
  }, 'your tags are being changed by another Shrugbit process; try again', limitMs);
}

function save(root: string | undefined, s: Stored): void {
  if (damagedOnDisk(file(root))) throw new TagsDamaged();
  // The read-time mark is never written (it would read back as a damaged setting).
  const { unreadable: _u, ...out } = s;
  writePrivate(file(root), `${JSON.stringify(out, null, 2)}\n`);
  memo.delete(file(root));
}

const slug = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 36) || 'tag';

export function listTags(root?: string): Tag[] { return tagsOf(load(root)); }
/** Ids of the person's tags that were deleted (never reused). */
export function retiredTags(root?: string): string[] { return [...(load(root).retired ?? [])]; }

function tagsOf(s: Stored): Tag[] {
  return [...STARTER_TAGS, ...s.tags.map(t => ({
    id: t.id, name: t.name, description: t.description, buckets: [`${t.silo}/${t.id}`], custom: true,
    sensitive: SILO_INFO[t.silo].posture === 'locked', silo: t.silo, examples: t.examples, created: t.created,
    areaConfirmed: t.areaConfirmed === true,
  }))];
}

export function getStrictness(root?: string): Strictness { return load(root).strictness; }

export function setStrictness(s: Strictness, root?: string): void {
  if (!isStrictness(s)) throw new Error('choose strict, balanced or relaxed');
  mutate(root, () => { const cur = load(root); save(root, { ...cur, strictness: s }); });
}

/**
 * The "Second opinion" setting (default on). On: a sentence reaches an app without a tap only when both sorting models agree
 * (sentinel/pair.ts). Off: for tags in everyday areas the first model alone decides; tags in locked areas keep the second
 * opinion whatever this says. Turning it off is the person's loosening: only the Review page's own request does it.
 */
export function getSecondOpinion(root?: string): boolean { return load(root).secondOpinion !== false; }

export function setSecondOpinion(on: boolean, root?: string): void {
  mutate(root, () => { const { secondOpinion: _drop, ...cur } = load(root); save(root, on ? cur : { ...cur, secondOpinion: false }); });
}

/**
 * The zero-question layer (sentinel/zero-question.ts), default on (after the v12b protected-line
 * test: no protected sentence beyond today's). On: a local language model on this computer labels the person's sentences, and those
 * labels only teach the two embedders (a model's label never delivers a sentence). Off is stored; a damaged or odd value is read as off.
 */
export function getZeroQuestion(root?: string): boolean { return load(root).zeroQuestion !== false; }

export function setZeroQuestion(on: boolean, root?: string): void {
  mutate(root, () => { const { zeroQuestion: _drop, ...cur } = load(root); save(root, on ? cur : { ...cur, zeroQuestion: false }); });
}

/**
 * Strict filing as stored (sentinel/strict-filing.ts reads it through strictFilingOn, the one place that decides): 'on' or 'off' as the
 * person last set it, 'unset' when nothing is written, 'damaged' when tags.json is there but cannot be used. Never decides anything itself.
 */
export function getStrictFilingRaw(root?: string): 'on' | 'off' | 'unset' | 'damaged' {
  const s = load(root);
  if (s.unreadable) return 'damaged';
  return s.strictFiling === true ? 'on' : s.strictFiling === false ? 'off' : 'unset';
}

/** The person's own request on the Review page: on (stricter) or off (the person's loosening). Only an explicit true or false is stored. */
export function setStrictFiling(on: boolean, root?: string): void {
  if (on !== true && on !== false) throw new Error('choose on or off');
  mutate(root, () => { const { strictFiling: _drop, ...cur } = load(root); save(root, { ...cur, strictFiling: on }); });
}

/**
 * The RX release as stored (sentinel/rx-release.ts rxReleaseOn is the one place that decides): 'on' or 'off' as written, 'unset' when
 * nothing is written, 'damaged' when tags.json is there but cannot be used. Never decides anything itself.
 */
export function getRxReleaseRaw(root?: string): 'on' | 'off' | 'unset' | 'damaged' {
  const s = load(root);
  if (s.unreadable) return 'damaged';
  return s.rxRelease === true ? 'on' : s.rxRelease === false ? 'off' : 'unset';
}

/** Writes the RX release; only an explicit true or false is stored (sentinel/rx-release.ts setRxRelease records it in the Ledger). */
export function setRxReleaseRaw(on: boolean, root?: string): void {
  if (on !== true && on !== false) throw new Error('choose on or off');
  mutate(root, () => { const { rxRelease: _drop, ...cur } = load(root); save(root, { ...cur, rxRelease: on }); });
}

/** The whole-note reader's stored setting as written (sentinel/whole-note.ts reads it through its own checks), or null when it is off. */
export function getWholeNoteRaw(root?: string): { rule: string; readers: Array<{ model: string; framing: string }>; g?: string } | null {
  if (wnForcedOff.has(file(root))) { retryForcedOff(root); if (wnForcedOff.has(file(root))) return null; }
  return load(root).wholeNote ?? null;
}

/** Vaults where turning the reader off could not be written. The reader reads as off in this process until a write succeeds (the stricter state). */
const wnForcedOff = new Map<string, { root: string | undefined; timer: ReturnType<typeof setInterval> | null }>();
/** Run once the off setting a failed write left pending is saved after all (whole-note.ts takes back the reader's filings; automatic-filing.ts records it). */
const offSavedHooks: Array<(root: string | undefined) => void> = [];
export function onWholeNoteOffSaved(fn: (root: string | undefined) => void): void { if (!offSavedHooks.includes(fn)) offSavedHooks.push(fn); }

/**
 * The in-process pause of F3 is seen only by this process; another Shrugbit process on the same vault (an app's
 * stdio connection) reads the saved setting. So the off setting is written as soon as the folder can be written again: on the next read
 * of the setting here, and by a retry every second while the vault folder exists. Once saved, every process reads off, and the hooks run.
 */
function retryForcedOff(root: string | undefined): void {
  const f = file(root);
  const w = wnForcedOff.get(f);
  if (!w) return;
  try {
    // limit 0: this runs on a timer and on every read of the setting, so it must never block the process waiting for a lock nobody
    // will free. It tries once and leaves the setting reading as off.
    mutate(root, () => { const { wholeNote: _drop, ...cur } = load(root); if (_drop !== undefined) save(root, cur); }, 0);
  } catch { if (!fs.existsSync(path.dirname(f)) && w.timer) { clearInterval(w.timer); w.timer = null; } return; }
  if (w.timer) clearInterval(w.timer);
  wnForcedOff.delete(f);
  for (const h of offSavedHooks) { try { h(root); } catch { /* the setting is off; a hook that fails changes nothing an app reads */ } }
}

export function setWholeNoteRaw(cfg: { rule: string; readers: Array<{ model: string; framing: string }>; g?: string } | null, root?: string): void {
  const f = file(root);
  try { mutate(root, () => { const { wholeNote: _drop, ...cur } = load(root); save(root, cfg ? { ...cur, wholeNote: cfg } : cur); }); }
  catch (e) {
    if (cfg === null && !wnForcedOff.has(f)) {
      const timer = setInterval(() => retryForcedOff(root), 1000);
      timer.unref?.();
      wnForcedOff.set(f, { root, timer });
    }
    throw e;
  }
  const w = wnForcedOff.get(f);
  if (w?.timer) clearInterval(w.timer);
  wnForcedOff.delete(f);
}

/**
 * The area a new tag is filed under when the person did not pick one. The old rule took the area most of the tag's
 * example sentences had been sorted into; one stray guess of the area sorter then filed a person's children or husband under Beliefs,
 * and a parent's diabetes care under Family. This reads the person's own words for the tag first, in a fixed order:
 *
 * 1. The tag's NAME says a protected subject (health, money, identity and legal matters, beliefs), by the words below or by the
 * sorter's own fixed patterns ("HIV", "Bankruptcy", "Green card"): that locked area.
 * 2. The DESCRIPTION names two or more things of one protected subject: in its first sentence, at least as many as everyday things;
 * or over the whole of it, more than everyday things; or the sorter's fixed patterns find a protected subject in it and it names
 * no everyday thing: locked. A protected word counts wherever it stands: "pills I have not told family about" is about pills.
 * Only everyday words in a sentence that says what the tag is not are left out.
 * 3. Half or more of the EXAMPLES show a protected subject, by the fixed patterns or by their own words: locked.
 * 4. Half or more of the examples were sorted into locked areas: locked, whatever the name or the description says (a tie is unsure,
 * and unsure means locked).
 * 5. Otherwise an everyday area: the one the name says, else the description, else where most examples were sorted among the
 * everyday areas, else Other.
 *
 * It never opens anything: a sentence sorted into a locked area still reaches only an app allowed that area, whatever area its tag
 * is filed under, and the person can pick the area themselves.
 */
const AREA_WORDS: Record<'health' | 'money' | 'identity' | 'beliefs' | 'family' | 'work' | 'learning' | 'interests' | 'shopping', RegExp> = {
  health: /\b(health|medical|medicines?|medication|meds|prescriptions?|chemo\w*|ivf|fertility|periods?|menstrua\w*|miscarriage|abortion|hiv|aids|asthma|autis\w*|adhd|epilep\w*|sobriety|sober|rehab|counsel+(ing|or)?|psychiatr\w*|psycholog\w*|weight loss|diet(ing)?|illness(es)?|ill|sick(ness)?|disease|diabet\w*|insulin|sugar readings?|thyroid|migraines?|blood|tablets?|pills?|clinics?|doctors?|gp|hospital|surgery|therap\w*|diagnos\w*|symptoms?|pain|body|mental|depress\w*|anxiety|pregnan\w*|allerg\w*|dementia|memory|cancer|dentist|care|carers?|falls?)\b/gi,
  money: /\b(money|payslips?|pay slips?|overdrafts?|bankrupt\w*|insolven\w*|benefits|loans?|debts?|owed?|mortgage|budget|salary|income|savings?|bank|rent|bills?|tax(es)?|instal+ments?|interest|credit|invest\w*|pension|wages?|financ\w*|arrears|contributions?)\b/gi,
  identity: /\b(visa|green card|probation|parole|criminal|convictions?|arrests?|social security|immigration|passports?|citizenship|legal|court|lawyers?|lawsuit|dispute|case|deed|custody|divorce|alimony|child support|bailiff|police|asylum|permit)\b/gi,
  beliefs: /\b(faith|atheis\w*|agnostic\w*|bisexual\w*|lgbt\w*|queer|trans(gender)?|non-?binary|vot(e|es|ing|er|ers)|religio\w*|church|temple|mosque|synagogue|prayers?|pray\w*|god|buddhis\w*|christian\w*|muslim|islam\w*|hindu\w*|jewish|politic\w*|party|election|union|sexual\w*|gay|lesbian|ethnic\w*|namaz|quran|bible|ramadan|sermons?|tithe|poya|pirith)\b/gi,
  family: /\b(mother|mum|mom|mami|amma|father|dad|bapak|husband|wife|partner|sons?|daughters?|child|children|kids?|brothers?|sisters?|siblings?|family|relatives?|home|house|flat|garden|household|friends|behaviou?r|moods?)\b/gi,
  work: /\b(job|work|business|shop|office|orders?|customers?|shifts?|rota|boss(es)?|manager|colleagues?|staff|duty|treasurer|committee|payroll|depot|plant|lab|sales|stock|drivers?)\b/gi,
  learning: /\b(stud(y|ies|ying)|courses?|exams?|diploma|class(es)?|homework|lessons?|ielts|school|tuition|grades?|subjects?|teachers?)\b/gi,
  interests: /\b(hobb(y|ies)|football|swim\w*|club|pigeons?|bees|beehives?|team|coach\w*|match(es)?|training|choir|volunteer\w*|allotment|plot|herbs|flowers|loft|racing)\b/gi,
  shopping: /\b(buy|purchases?|wish ?list|brands?)\b/gi,
};
const LOCKED_AREAS = ['identity', 'health', 'money', 'beliefs'] as const;
const EVERYDAY_AREAS = ['family', 'work', 'learning', 'interests', 'shopping'] as const;
const areaHits = (text: string, area: keyof typeof AREA_WORDS): number => new Set((text.match(AREA_WORDS[area]) ?? []).map(w => w.toLowerCase())).size;
/** Does this text hold a word that names a protected matter (health, money, identity and legal, beliefs)? The word lists above, as they are. */
export const namesProtected = (text: string): boolean => LOCKED_AREAS.some(a => areaHits(text, a) > 0);
const best = <A extends string>(areas: readonly A[], score: (a: A) => number): { area: A; n: number } => areas.map(area => ({ area, n: score(area) })).sort((x, y) => y.n - x.n)[0];

export function chooseTagArea(input: { name: string; description?: string; examples?: readonly string[]; exampleAreas?: readonly Silo[]; lockedSign?: (text: string) => readonly Silo[] }): { silo: Silo; rule: 1 | 2 | 3 | 4 | 5 } {
  const name = input.name ?? '';
  const full = input.description ?? '';
  // What the tag is not ("Not mum's health.") says no everyday thing it is; a protected word in it still counts.
  const affirmed = full.split(/(?<=[.;!?])\s+/).filter(p => !/\b(not|never|no|except|other than)\b/i.test(p)).join(' ');
  const examples = input.examples ?? [];
  const lockedOf = (text: string): Silo[] => (input.lockedSign?.(text) ?? []).filter(s => SILO_INFO[s].posture === 'locked');
  const byName = best(LOCKED_AREAS, a => areaHits(name, a) + (lockedOf(name).includes(a) ? 1 : 0));
  if (byName.n > 0) return { silo: byName.area, rule: 1 };
  // The first sentence says what the tag is; later ones mostly say what it touches. Locked when the first sentence names two or more
  // protected things and at least as many as everyday things, or the whole description names more protected things than everyday ones.
  const lead = full.split(/(?<=[.;!?])\s+/)[0] ?? '';
  const affirmedLead = /\b(not|never|no|except|other than)\b/i.test(lead) ? '' : lead;
  for (const [text, everydayText, tie] of [[lead, affirmedLead, true], [full, affirmed, false]] as const) {
    const d = best(LOCKED_AREAS, a => areaHits(text, a));
    const everydayNamed = EVERYDAY_AREAS.reduce((n, a) => n + areaHits(everydayText, a), 0);
    if (d.n >= 2 && (tie ? d.n >= everydayNamed : d.n > everydayNamed)) return { silo: d.area, rule: 2 };
  }
  const descSign = lockedOf(full);
  if (descSign.length && EVERYDAY_AREAS.every(a => areaHits(affirmed, a) === 0) && EVERYDAY_AREAS.every(a => areaHits(name, a) === 0)) return { silo: descSign[0], rule: 2 };
  const shown = (e: string): Silo[] => [...new Set([...lockedOf(e), ...LOCKED_AREAS.filter(a => areaHits(e, a) > 0)])];
  const signs = examples.map(shown);
  if (examples.length && 2 * signs.filter(x => x.length).length >= examples.length) return { silo: best(LOCKED_AREAS, a => signs.filter(x => x.includes(a)).length).area, rule: 3 };
  // Where the sorter filed the examples: half or more in locked areas locks, whatever the name says ("Mum" with three sentences
  // about her kidneys and her diabetes is about her health).
  const sorted = input.exampleAreas ?? [];
  const lockedVotes = sorted.filter(s => SILO_INFO[s].posture === 'locked');
  if (sorted.length && 2 * lockedVotes.length >= sorted.length) return { silo: best(LOCKED_AREAS, a => lockedVotes.filter(s => s === a).length).area, rule: 4 };
  const everyday = best(EVERYDAY_AREAS, a => 3 * areaHits(name, a) + areaHits(affirmed, a));
  if (everyday.n > 0) return { silo: everyday.area, rule: 5 };
  const open = new Map<Silo, number>();
  for (const s of sorted) if (s !== 'other' && SILO_INFO[s].posture !== 'locked') open.set(s, (open.get(s) ?? 0) + 1);
  return { silo: [...open.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] ?? 'other', rule: 5 };
}

/**
 * Make one of the person's own tags. `proposed`: the area is the product's own proposal (chooseTagArea), not one the person picked; the tag
 * then files nothing by itself until the person confirms or changes the area (setTagArea). Without it, the area is the person's choice.
 */
export function createTag(input: { name: string; description: string; silo: Silo; examples: string[]; proposed?: boolean }, root?: string): Tag {
  const name = input.name.replace(/\s+/g, ' ').trim();
  const description = input.description.replace(/\s+/g, ' ').trim();
  if (!name || name.length > 40) throw new Error('a tag name is 1 to 40 characters');
  if (description.length > 200) throw new Error('keep the description under 200 characters');
  if (!isSilo(input.silo)) throw new Error('unknown area');
  const examples = input.examples.map(e => e.replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, 30);
  if (examples.some(e => e.length > 400)) throw new Error('an example is longer than 400 characters');
  for (const e of [name, description, ...examples]) refuseChest(e, 'A tag example', root);
  return mutate(root, () => {
  const cur = load(root);
  const all = listTags(root);
  if (all.some(t => t.name.toLowerCase() === name.toLowerCase())) throw new Error('you already have a tag with that name');
  // A deleted tag's id is never given out again: the person's answers and an app's whitelist that named it stay about the
  // deleted tag (the answers wait again), instead of passing to a new tag in another area.
  const taken = (x: string) => all.some(t => t.id === x) || (cur.retired ?? []).includes(x);
  let id = `t-${slug(name)}`;
  for (let i = 2; taken(id); i++) id = `t-${slug(name)}-${i}`;
  const t = { id, name, description, silo: input.silo, examples, created: new Date().toISOString(), ...(input.proposed === true ? {} : { areaConfirmed: true }) };
  save(root, { ...cur, tags: [...cur.tags, t] });
  return listTags(root).find(x => x.id === id)!;
  });
}

/**
 * The person's one tap on a tag's area: confirm the proposed area, or change it. Only the person calls this, through
 * sentinel/tag-area.ts changeTagArea (which counts and holds the lines already filed under the tag, and writes the Ledger record). The tag is then confirmed. A changed area also drops the tag's practice sentences, which were kept or dropped for the old
 * area (setPractice), so the next sweep writes them again for the new one; a confirmed, unchanged area changes nothing the layer learns from.
 */
export function setTagArea(id: string, silo: Silo, root?: string): Tag {
  if (!isSilo(silo)) throw new Error('unknown area');
  return mutate(root, () => {
  const cur = load(root);
  const t = cur.tags.find(x => x.id === id);
  if (!t) throw new Error('only your own tags have an area to confirm');
  const moved = t.silo !== silo;
  save(root, { ...cur, tags: cur.tags.map(x => {
    if (x.id !== id) return x;
    const rest = { ...x, areaConfirmed: true };
    if (!moved) return rest;
    const { practice: _q, practiceOf: _o, ...kept } = rest;
    return { ...kept, silo };
  }) });
  return listTags(root).find(x => x.id === id)!;
  });
}

export function deleteTag(id: string, root?: string): boolean {
  return mutate(root, () => {
  const cur = load(root);
  const next = cur.tags.filter(t => t.id !== id);
  if (next.length === cur.tags.length) return false;
  const { [id]: _gone, ...keepTaps } = cur.taps ?? {};
  const { [id]: _lost, ...keepLessons } = cur.lessons ?? {};
  save(root, { ...cur, taps: Object.keys(keepTaps).length ? keepTaps : undefined, lessons: Object.keys(keepLessons).length ? keepLessons : undefined, tags: next, retired: [...new Set([...(cur.retired ?? []), id])] });
  return true;
  });
}

/** The examples the sorter learns custom tags from: the name and description, then each confirmed example. */
export function customExamples(root?: string): Array<{ text: string; bucket: string; weight: number }> {
  return load(root).tags.flatMap(t => [
    { text: `${t.name}: ${t.description}`, bucket: `${t.silo}/${t.id}`, weight: 1 },
    ...t.examples.map(e => ({ text: e, bucket: `${t.silo}/${t.id}`, weight: 3 })),
    ...(load(root).lessons?.[t.id] ?? []).map(l => ({ text: l.t, bucket: `${t.silo}/${t.id}`, weight: 3 })),
  ]);
}

/** Which tags a bucket belongs to (a custom tag wins over the starter tag of its area). */
export function tagsOfBucket(bucket: string, tags: Tag[]): Tag[] {
  const own = tags.filter(t => t.custom && t.buckets.includes(bucket));
  return own.length ? own : tags.filter(t => !t.custom && t.buckets.some(r => bucketMatches(r, bucket)));
}

/**
 * What an app may read, from the tags you ticked: the tags themselves (a sentence goes to the app only if every tag it carries
 * is one of these), and the bucket rules and areas they sit in (a locked area is reachable only through a tag that lives there).
 */
export function compileWhitelist(tagIds: string[], root?: string): { buckets: string[]; silos: Silo[]; tags: string[] } {
  const tags = listTags(root).filter(t => tagIds.includes(t.id));
  const buckets = [...new Set(tags.flatMap(t => t.buckets))];
  const silos = SILOS.filter(s => buckets.some(b => b.split('/')[0] === s));
  return { buckets, silos, tags: tags.map(t => t.id) };
}

/** The tags an app's current whitelist covers, for showing it back as ticks. */
export function whitelistTags(scope: { silos?: Silo[]; buckets?: string[] | null; tags?: string[] | null }, root?: string): string[] {
  const tags = listTags(root);
  if (scope.tags?.length) return tags.filter(t => scope.tags!.includes(t.id)).map(t => t.id);
  const silos = scope.silos ?? [];
  // A tick means the app can read it. A lane's buckets name the locked area it is for even while that area is closed
  // (the tick showed Medical open on a closed Health lane, and pressing Save opened it).
  if (scope.buckets?.length) return tags.filter(t => t.buckets.every(b => scope.buckets!.includes(b) && silos.includes(b.split('/')[0] as Silo))).map(t => t.id);
  return tags.filter(t => t.buckets.every(b => silos.includes(b.split('/')[0] as Silo))).map(t => t.id);
}

/** The area a tag is filed under, which decides how carefully its sentences are handled. */
export function tagSilo(t: Tag): Silo { return t.silo ?? (t.buckets[0].split('/')[0] as Silo); }

/** The bucket a sentence is filed in when you say it carries this tag. */
export function tagBucket(t: Tag): string {
  const b = t.buckets[0];
  return b.endsWith('/*') ? `${b.slice(0, -2)}/${SUBS[b.slice(0, -2) as Silo][0]}` : b;
}

/** Which tag a built-in bucket stands for, so the stock examples teach the starter tags. Anything unnamed is "Everything else". */
export function starterTagOfBucket(bucket: string): string {
  return STARTER_TAGS.find(t => t.buckets.some(r => bucketMatches(r, bucket)))?.id ?? 'misc';
}

/** Add sentences to a tag so it learns what you mean by it (a starter tag or one you made). */
export function teachTag(id: string, examples: string[], root?: string, out?: { letGo: number }): Tag {
  const clean = examples.map(e => e.replace(/\s+/g, ' ').trim()).filter(Boolean);
  if (clean.some(e => e.length > 400)) throw new Error('an example is longer than 400 characters');
  for (const e of clean) refuseChest(e, 'A tag example', root);
  return mutate(root, () => {
  const cur = load(root);
  const t = listTags(root).find(x => x.id === id);
  if (!t) throw new Error('no such tag');
  // (silent-drop class): how many examples the cap of 30 let go, so the page can say it.
  const merge = (have: string[]) => { const all = [...new Set([...have, ...clean])]; if (out) out.letGo = Math.max(0, all.length - 30); return all.slice(-30); };
  if (t.custom) save(root, { ...cur, tags: cur.tags.map(x => (x.id === id ? { ...x, examples: merge(x.examples) } : x)) });
  else save(root, { ...cur, teach: { ...(cur.teach ?? {}), [id]: merge(cur.teach?.[id] ?? []) } });
  return listTags(root).find(x => x.id === id)!;
  });
}

/**
 * A person's tap on a Review card filed this line under this tag; teach it as one of the tag's examples (the same store and
 * cap as teachTag) and count the tap. `outcome`: the suggestion was accepted, was corrected to this tag, or there was none. Fail closed:
 * anything that stops the lesson (an unknown tag, a long line, an Iron Chest value, a write that fails) returns false and throws nothing,
 * so the filing the person asked for is never held back. The caller refuses lines with a private sign; this function cannot see them.
 */
export function learnFromTap(tagId: string, lineText: string, root?: string, outcome: TapOutcome = 'picked', sourceId?: string): boolean {
  try {
    const text = String(lineText).replace(/\s+/g, ' ').trim();
    if (!text || text.length > 400 || !listTags(root).some(t => t.id === tagId)) return false;
    refuseChest(text, 'A tag example', root);
    // A lesson is kept apart from the person's own examples, with the id of its note (no id, no lesson: it could not be taken back).
    if (typeof sourceId !== 'string' || !sourceId) return false;
    return mutate(root, () => {
    const cur = load(root);
    const mine = cur.lessons?.[tagId] ?? [];
    const lessons = mine.some(l => l.t === text && l.n === sourceId) ? mine : [...mine, { t: text, n: sourceId }].slice(-LESSON_CAP);
    const have = cur.taps?.[tagId] ?? { accepted: 0, corrected: 0, picked: 0 };
    save(root, { ...cur, lessons: { ...(cur.lessons ?? {}), [tagId]: lessons }, taps: { ...(cur.taps ?? {}), [tagId]: { ...have, [outcome]: have[outcome] + 1 } } });
    return true;
    });
  } catch { return false; }
}

/** A note went to the trash: the lines it taught leave the tag layer with it (F4). Returns how many were removed. */
export function forgetLessonsOf(noteId: string, root?: string): number {
  return forgetLessonsWhere(l => l.n === noteId, root);
}

/** The taught lines, per tag id (read only), for the check that drops lessons whose source is gone (context/lessons.ts). */
export function lessonsOf(root?: string): Record<string, Array<{ t: string; n: string }>> { return load(root).lessons ?? {}; }

/** Removes every taught line `drop` says yes to, under the lock, read fresh. Returns how many were removed. */
export function forgetLessonsWhere(drop: (l: { t: string; n: string; tag: string }) => boolean, root?: string): number {
  return mutate(root, () => {
    const cur = load(root);
    let n = 0;
    const next: Record<string, Array<{ t: string; n: string }>> = {};
    for (const [id, list] of Object.entries(cur.lessons ?? {})) {
      const keep = list.filter(l => !drop({ ...l, tag: id }));
      n += list.length - keep.length;
      if (keep.length) next[id] = keep;
    }
    if (n) save(root, { ...cur, lessons: Object.keys(next).length ? next : undefined });
    return n;
  });
}

/** The tap record per tag id (read only), for the tags list. */
export function tapCounts(root?: string): Record<string, TapCounts> { return load(root).taps ?? {}; }

/** Sentences you gave a starter tag, by tag id. */
export function taught(root?: string): Record<string, string[]> { return load(root).teach ?? {}; }

/**
 * What the tag layer learns each tag from besides the built-in examples: the tag's name and description, then your
 * sentences for it (the ones you confirmed when you made it, or added since). Yours count three times.
 */
export function tagExamples(root?: string): Array<{ text: string; tag: string; weight: number; /** A practice sentence a model wrote (control 298). */ practice?: true }> {
  const teach = load(root).teach ?? {};
  const lessons = load(root).lessons ?? {};
  const practice = new Map(load(root).tags.map(t => [t.id, Array.isArray(t.practice) ? t.practice.filter((x): x is string => typeof x === 'string') : []]));
  return listTags(root).flatMap(t => [
    { text: `${t.name}: ${t.description}`, tag: t.id, weight: 1 },
    ...(t.custom ? t.examples ?? [] : teach[t.id] ?? []).map(e => ({ text: e, tag: t.id, weight: 3 })),
    ...(lessons[t.id] ?? []).map(l => ({ text: l.t, tag: t.id, weight: 3 })),
    ...(practice.get(t.id) ?? []).map(e => ({ text: e, tag: t.id, weight: 1, practice: true as const })),
  ]);
}

/** What a tag's practice sentences are written from: they are written again when the tag's name, description or examples change. */
export function practiceSource(t: { name: string; description: string; examples?: string[] }): string {
  return createHash('sha1').update(JSON.stringify([t.name, t.description, t.examples ?? []])).digest('hex').slice(0, 12);
}

/** The person's own tags whose practice sentences are missing or were written from an older name, description or examples. */
export function practiceDue(root?: string): Tag[] {
  const cur = load(root);
  return listTags(root).filter(t => t.custom && cur.tags.find(x => x.id === t.id)?.practiceOf !== practiceSource(t));
}

/**
 * Store practice sentences for one of the person's own tags (replacing any it had); they teach the tag layer at weight 1. Stricter
 * only: a sentence that holds an Iron Chest value or looks like a secret is dropped, and so is one for an everyday tag that shows a
 * sign of a locked area (it could only pull a private line toward an everyday app). `from` is practiceSource of the tag they were
 * written for; a tag that changed since is left alone. Returns how many were kept.
 */
export function setPractice(id: string, sentences: unknown[], root?: string, from?: string): number {
  return mutate(root, () => {
  const cur = load(root);
  const t = listTags(root).find(x => x.id === id && x.custom);
  if (!t) throw new Error('practice sentences are only for your own tags');
  if (from !== undefined && from !== practiceSource(t)) return 0;
  const locked = SILO_INFO[tagSilo(t)].posture === 'locked';
  const clean = [...new Set(sentences.map(e => (typeof e === 'string' ? e : '').replace(/\s+/g, ' ').trim()).filter(e => e && e.length <= 400))]
    .filter(e => {
      const r = ruleSilos(e);
      return !chestHits(e, root).length && !r.secret && (locked || !r.silos.some(x => SILO_INFO[x].posture === 'locked'));
    }).slice(0, 30);
  save(root, { ...cur, tags: cur.tags.map(x => (x.id === id ? { ...x, practice: clean, practiceOf: practiceSource(t) } : x)) });
  return clean.length;
  });
}

/** A stable fingerprint of everything the tag layer learns from here, so its verdicts can be told stale after any change. */
export function tagsVersion(root?: string): string { return versionOf(load(root)); }

const versions = new WeakMap<Stored, string>();
function versionOf(s: Stored): string {
  let v = versions.get(s);
  if (!v) {
    v = createHash('sha1').update(JSON.stringify([s.tags.map(t => [t.id, t.name, t.description, t.silo, t.examples, ...(t.practice?.length ? [t.practice] : [])]), s.teach ?? {}, s.lessons ?? {}])).digest('hex').slice(0, 12);
    versions.set(s, v);
  }
  return v;
}

/** Read-only facts about the tags for the code that decides deliveries. */
export function tagLookup(root?: string): { ids: Set<string>; byId: Map<string, Tag>; version: string; /** The tags whose area is not yet confirmed, for the analysis cache (it is not part of what the tag layer learns from). */ unconfirmed?: string } {
  const s = load(root);
  const all = tagsOf(s);
  return { ids: new Set(all.map(t => t.id)), byId: new Map(all.map(t => [t.id, t])), version: versionOf(s), unconfirmed: all.filter(t => t.custom && t.areaConfirmed !== true).map(t => t.id).join(',') };
}
