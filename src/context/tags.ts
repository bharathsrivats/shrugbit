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
import path from 'node:path';
import { createHash } from 'node:crypto';
import { ensureHome, writePrivate } from '../home.js';
import { fileInfo, onLock, readTextIfExists } from '../secure/vault-fs.js';
import { SILO_INFO, SILOS, SUBS, bucketMatches, isSilo, type Silo } from './silo.js';
import { refuseChest } from '../chest/chest.js';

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
}

export type Strictness = 'strict' | 'balanced' | 'relaxed';

/**
 * How sure the sorter must be before a sentence flows without asking you. Chosen on the two used sets:
 * at 0.05, 97% of what flowed went to the right area and no sensitive sentence slipped through; on the blind
 * set 97% and 1 of 110 (docs/BENCHMARKS-2026-09-28.md, section 11).
 */
export const STRICTNESS_MARGIN: Record<Strictness, number> = { strict: 0.05, balanced: 0.02, relaxed: 0 };

/**
 * One of the three settings, by its own name only. `x in STRICTNESS_MARGIN` also said yes to names every object has
 * ("constructor", "toString"), which then behaved as Relaxed (audit 2026-11-19, TRP-1).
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

interface Stored { v: 1; strictness: Strictness; /** Ids of tags the person deleted: never given to a new tag, so an old answer or whitelist cannot name it (TRP-2). */ retired?: string[]; /** Written only when the person turns the second opinion off; anything else means on. */ secondOpinion?: false; tags: Array<{ id: string; name: string; description: string; silo: Silo; examples: string[]; created: string }>; /** Sentences you added to a starter tag to teach it what you mean by it. */ teach?: Record<string, string[]> }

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
  memo.set(f, { size, mtimeMs, value });
  const r = ensureHome(root).root;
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
      return { v: 1, strictness: isStrictness(j.strictness) ? j.strictness : 'strict', ...(retired.length ? { retired } : {}), ...(j.secondOpinion === false ? { secondOpinion: false as const } : {}), tags: j.tags.filter(t => isSilo(t.silo)), ...(Object.keys(teach).length ? { teach } : {}) };
    }
  } catch { /* fall through to defaults */ }
  return { v: 1, strictness: 'strict', tags: [] };
}

function save(root: string | undefined, s: Stored): void {
  writePrivate(file(root), `${JSON.stringify(s, null, 2)}\n`);
  memo.delete(file(root));
}

const slug = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 36) || 'tag';

export function listTags(root?: string): Tag[] { return tagsOf(load(root)); }

function tagsOf(s: Stored): Tag[] {
  return [...STARTER_TAGS, ...s.tags.map(t => ({
    id: t.id, name: t.name, description: t.description, buckets: [`${t.silo}/${t.id}`], custom: true,
    sensitive: SILO_INFO[t.silo].posture === 'locked', silo: t.silo, examples: t.examples, created: t.created,
  }))];
}

export function getStrictness(root?: string): Strictness { return load(root).strictness; }

export function setStrictness(s: Strictness, root?: string): void {
  if (!isStrictness(s)) throw new Error('choose strict, balanced or relaxed');
  const cur = load(root);
  save(root, { ...cur, strictness: s });
}

/**
 * The "Second opinion" setting (default on). On: a sentence reaches an app without a tap only when both sorting models agree
 * (sentinel/pair.ts). Off: for tags in everyday areas the first model alone decides; tags in locked areas keep the second
 * opinion whatever this says. Turning it off is the person's loosening: only the Tags page's own request does it.
 */
export function getSecondOpinion(root?: string): boolean { return load(root).secondOpinion !== false; }

export function setSecondOpinion(on: boolean, root?: string): void {
  const { secondOpinion: _drop, ...cur } = load(root);
  save(root, on ? cur : { ...cur, secondOpinion: false });
}

/**
 * The area a new tag is filed under when the person did not pick one (3 December 2026). The old rule took the area most of the tag's
 * example sentences had been sorted into; one stray guess of the area sorter then filed a person's children or husband under Beliefs,
 * and a parent's diabetes care under Family. This reads the person's own words for the tag first, in a fixed order:
 *
 *  1. The tag's NAME says a protected subject (health, money, identity and legal matters, beliefs): that locked area.
 *  2. The DESCRIPTION names two or more things of one protected subject: in its first sentence, at least as many as everyday things;
 *     or over the whole of it, more than everyday things: locked. A sentence that says what the tag is not is not counted.
 *  3. Half or more of the EXAMPLES show a protected subject, by the fixed patterns or by their own words: locked.
 *  4. Nothing in the name or the description says an everyday subject, and half or more of the examples were sorted into locked
 *     areas: locked (unsure means locked).
 *  5. Otherwise an everyday area: the one the name says, else the description, else where most examples were sorted among the
 *     everyday areas, else Other.
 *
 * It never opens anything: a sentence sorted into a locked area still reaches only an app allowed that area, whatever area its tag
 * is filed under, and the person can pick the area themselves.
 */
const AREA_WORDS: Record<'health' | 'money' | 'identity' | 'beliefs' | 'family' | 'work' | 'learning' | 'interests' | 'shopping', RegExp> = {
  health: /\b(health|medical|medicines?|medication|illness(es)?|ill|sick(ness)?|disease|diabet\w*|insulin|sugar readings?|thyroid|migraines?|blood|tablets?|pills?|clinics?|doctors?|gp|hospital|surgery|therap\w*|diagnos\w*|symptoms?|pain|body|mental|depress\w*|anxiety|pregnan\w*|allerg\w*|dementia|memory|cancer|dentist|care|carers?|falls?)\b/gi,
  money: /\b(money|loans?|debts?|owed?|mortgage|budget|salary|income|savings?|bank|rent|bills?|tax(es)?|instal+ments?|interest|credit|invest\w*|pension|wages?|financ\w*|arrears|contributions?)\b/gi,
  identity: /\b(visa|immigration|passports?|citizenship|legal|court|lawyers?|lawsuit|dispute|case|deed|custody|divorce|alimony|child support|bailiff|police|asylum|permit)\b/gi,
  beliefs: /\b(faith|religio\w*|church|temple|mosque|synagogue|prayers?|pray\w*|god|buddhis\w*|christian\w*|muslim|islam\w*|hindu\w*|jewish|politic\w*|party|election|union|sexual\w*|gay|lesbian|ethnic\w*|namaz|quran|bible|ramadan|sermons?|tithe|poya|pirith)\b/gi,
  family: /\b(mother|mum|mom|mami|amma|father|dad|bapak|husband|wife|partner|sons?|daughters?|child|children|kids?|brothers?|sisters?|siblings?|family|relatives?|home|house|flat|garden|household|friends|behaviou?r|moods?)\b/gi,
  work: /\b(job|work|business|shop|office|orders?|customers?|shifts?|rota|boss(es)?|manager|colleagues?|staff|duty|treasurer|committee|payroll|depot|plant|lab|sales|stock|drivers?)\b/gi,
  learning: /\b(stud(y|ies|ying)|courses?|exams?|diploma|class(es)?|homework|lessons?|ielts|school|tuition|grades?|subjects?|teachers?)\b/gi,
  interests: /\b(hobb(y|ies)|football|swim\w*|club|pigeons?|bees|beehives?|team|coach\w*|match(es)?|training|choir|volunteer\w*|allotment|plot|herbs|flowers|loft|racing)\b/gi,
  shopping: /\b(buy|purchases?|wish ?list|brands?)\b/gi,
};
const LOCKED_AREAS = ['identity', 'health', 'money', 'beliefs'] as const;
const EVERYDAY_AREAS = ['family', 'work', 'learning', 'interests', 'shopping'] as const;
const areaHits = (text: string, area: keyof typeof AREA_WORDS): number => new Set((text.match(AREA_WORDS[area]) ?? []).map(w => w.toLowerCase())).size;
const best = <A extends string>(areas: readonly A[], score: (a: A) => number): { area: A; n: number } => areas.map(area => ({ area, n: score(area) })).sort((x, y) => y.n - x.n)[0];

export function chooseTagArea(input: { name: string; description?: string; examples?: readonly string[]; exampleAreas?: readonly Silo[]; lockedSign?: (text: string) => readonly Silo[] }): { silo: Silo; rule: 1 | 2 | 3 | 4 | 5 } {
  const name = input.name ?? '';
  // What the tag is not ("Not mum's health.", "Bapak's pills are not here") says nothing about what it is.
  const description = (input.description ?? '').split(/(?<=[.;!?])\s+/).filter(p => !/\b(not|never|no|except|other than)\b/i.test(p)).join(' ');
  const examples = input.examples ?? [];
  const byName = best(LOCKED_AREAS, a => areaHits(name, a));
  if (byName.n > 0) return { silo: byName.area, rule: 1 };
  // The first sentence says what the tag is; later ones mostly say what it touches. Locked when the first sentence names two or more
  // protected things and at least as many as everyday things, or the whole description names more protected things than everyday ones.
  const lead = description.split(/(?<=[.;!?])\s+/)[0] ?? '';
  for (const [text, tie] of [[lead, true], [description, false]] as const) {
    const d = best(LOCKED_AREAS, a => areaHits(text, a));
    const everydayNamed = EVERYDAY_AREAS.reduce((n, a) => n + areaHits(text, a), 0);
    if (d.n >= 2 && (tie ? d.n >= everydayNamed : d.n > everydayNamed)) return { silo: d.area, rule: 2 };
  }
  const shown = (e: string): Silo[] => [...new Set([...(input.lockedSign?.(e) ?? []).filter(s => SILO_INFO[s].posture === 'locked'), ...LOCKED_AREAS.filter(a => areaHits(e, a) > 0)])];
  const signs = examples.map(shown);
  if (examples.length && 2 * signs.filter(x => x.length).length >= examples.length) return { silo: best(LOCKED_AREAS, a => signs.filter(x => x.includes(a)).length).area, rule: 3 };
  const everyday = best(EVERYDAY_AREAS, a => 3 * areaHits(name, a) + areaHits(description, a));
  const sorted = input.exampleAreas ?? [];
  const lockedVotes = sorted.filter(s => SILO_INFO[s].posture === 'locked');
  if (everyday.n === 0 && sorted.length && 2 * lockedVotes.length >= sorted.length) return { silo: best(LOCKED_AREAS, a => lockedVotes.filter(s => s === a).length).area, rule: 4 };
  if (everyday.n > 0) return { silo: everyday.area, rule: 5 };
  const open = new Map<Silo, number>();
  for (const s of sorted) if (s !== 'other' && SILO_INFO[s].posture !== 'locked') open.set(s, (open.get(s) ?? 0) + 1);
  return { silo: [...open.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] ?? 'other', rule: 5 };
}

export function createTag(input: { name: string; description: string; silo: Silo; examples: string[] }, root?: string): Tag {
  const name = input.name.replace(/\s+/g, ' ').trim();
  const description = input.description.replace(/\s+/g, ' ').trim();
  if (!name || name.length > 40) throw new Error('a tag name is 1 to 40 characters');
  if (description.length > 200) throw new Error('keep the description under 200 characters');
  if (!isSilo(input.silo)) throw new Error('unknown area');
  const examples = input.examples.map(e => e.replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, 30);
  if (examples.some(e => e.length > 400)) throw new Error('an example is longer than 400 characters');
  for (const e of [name, description, ...examples]) refuseChest(e, 'A tag example', root);
  const cur = load(root);
  const all = listTags(root);
  if (all.some(t => t.name.toLowerCase() === name.toLowerCase())) throw new Error('you already have a tag with that name');
  // A deleted tag's id is never given out again: the person's answers and an app's whitelist that named it stay about the
  // deleted tag (the answers wait again), instead of passing to a new tag in another area (audit 2026-11-19, TRP-2).
  const taken = (x: string) => all.some(t => t.id === x) || (cur.retired ?? []).includes(x);
  let id = `t-${slug(name)}`;
  for (let i = 2; taken(id); i++) id = `t-${slug(name)}-${i}`;
  const t = { id, name, description, silo: input.silo, examples, created: new Date().toISOString() };
  save(root, { ...cur, tags: [...cur.tags, t] });
  return listTags(root).find(x => x.id === id)!;
}

export function deleteTag(id: string, root?: string): boolean {
  const cur = load(root);
  const next = cur.tags.filter(t => t.id !== id);
  if (next.length === cur.tags.length) return false;
  save(root, { ...cur, tags: next, retired: [...new Set([...(cur.retired ?? []), id])] });
  return true;
}

/** The examples the sorter learns custom tags from: the name and description, then each confirmed example. */
export function customExamples(root?: string): Array<{ text: string; bucket: string; weight: number }> {
  return load(root).tags.flatMap(t => [
    { text: `${t.name}: ${t.description}`, bucket: `${t.silo}/${t.id}`, weight: 1 },
    ...t.examples.map(e => ({ text: e, bucket: `${t.silo}/${t.id}`, weight: 3 })),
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
  // (2026-10-30, red team: the tick showed Medical open on a closed Health lane, and pressing Save opened it).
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
export function teachTag(id: string, examples: string[], root?: string): Tag {
  const clean = examples.map(e => e.replace(/\s+/g, ' ').trim()).filter(Boolean);
  if (clean.some(e => e.length > 400)) throw new Error('an example is longer than 400 characters');
  for (const e of clean) refuseChest(e, 'A tag example', root);
  const cur = load(root);
  const t = listTags(root).find(x => x.id === id);
  if (!t) throw new Error('no such tag');
  const merge = (have: string[]) => [...new Set([...have, ...clean])].slice(-30);
  if (t.custom) save(root, { ...cur, tags: cur.tags.map(x => (x.id === id ? { ...x, examples: merge(x.examples) } : x)) });
  else save(root, { ...cur, teach: { ...(cur.teach ?? {}), [id]: merge(cur.teach?.[id] ?? []) } });
  return listTags(root).find(x => x.id === id)!;
}

/** Sentences you gave a starter tag, by tag id. */
export function taught(root?: string): Record<string, string[]> { return load(root).teach ?? {}; }

/**
 * What the tag layer learns each tag from besides the built-in examples: the tag's name and description, then your
 * sentences for it (the ones you confirmed when you made it, or added since). Yours count three times.
 */
export function tagExamples(root?: string): Array<{ text: string; tag: string; weight: number }> {
  const teach = load(root).teach ?? {};
  return listTags(root).flatMap(t => [
    { text: `${t.name}: ${t.description}`, tag: t.id, weight: 1 },
    ...(t.custom ? t.examples ?? [] : teach[t.id] ?? []).map(e => ({ text: e, tag: t.id, weight: 3 })),
  ]);
}

/** A stable fingerprint of everything the tag layer learns from here, so its verdicts can be told stale after any change. */
export function tagsVersion(root?: string): string { return versionOf(load(root)); }

const versions = new WeakMap<Stored, string>();
function versionOf(s: Stored): string {
  let v = versions.get(s);
  if (!v) {
    v = createHash('sha1').update(JSON.stringify([s.tags.map(t => [t.id, t.name, t.description, t.silo, t.examples]), s.teach ?? {}])).digest('hex').slice(0, 12);
    versions.set(s, v);
  }
  return v;
}

/** Read-only facts about the tags for the code that decides deliveries. */
export function tagLookup(root?: string): { ids: Set<string>; byId: Map<string, Tag>; version: string } {
  const s = load(root);
  const all = tagsOf(s);
  return { ids: new Set(all.map(t => t.id)), byId: new Map(all.map(t => [t.id, t])), version: versionOf(s) };
}
