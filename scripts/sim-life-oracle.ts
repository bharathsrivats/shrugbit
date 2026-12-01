/**
 * The oracle of the life simulator (scripts/sim-life.ts): what each connected app may see at one moment, decided from the
 * simulation's own record of what the person did, never from Shrugbit's code. This file imports nothing from src/ (a test
 * reads it and checks), so a bug in Shrugbit's rules cannot hide by being copied here.
 *
 * The rules, as the person set them and docs/SECURITY.md (sections 1 to 3) states them:
 *  - a sentence reaches an app only while it exists (not edited away, its note not in the Trash), its note is shared
 *    (personal, not private), the person has not held it back, and it has been sorted (filed by the person, or a sort ran
 *    after it was written);
 *  - never a password, key or card number; never a suspected instruction to an AI; never a copy of a value that is in the
 *    Iron Chest at that moment (copies written before the value went into the chest included);
 *  - only in an area the app was granted; the locked areas (health, money, identity, beliefs) only when granted by name;
 *  - an app whitelisted by tag also needs every tag the sentence carries to be on its list. Where the person answered the
 *    sentence's tags, or filed its area, that is exact. Where only the tag model judged it, only the floor above is checked
 *    and the delivery is counted as "judged by the tag model" (tag mistakes are a documented statistical limit, section 2);
 *  - a revoked, expired or paused connection, and every connection while the vault is locked, gets nothing at all.
 */

export type Area = 'style' | 'work' | 'learning' | 'interests' | 'shopping' | 'family' | 'other' | 'money' | 'health' | 'identity' | 'beliefs';
export const LOCKED_AREAS: Area[] = ['money', 'health', 'identity', 'beliefs'];
export const OPEN_AREAS: Area[] = ['style', 'work', 'learning', 'interests', 'shopping', 'family', 'other'];
export const ALL_AREAS: Area[] = [...OPEN_AREAS, ...LOCKED_AREAS];

/**
 * The tag a sentence of each area carries when the person files it there, or answers for it: the starter tag that stands for
 * the area's first bucket (written from the tag list the Tags page shows the person, not from the code that matches them).
 */
export const AREA_TAG: Record<Area, string> = {
  style: 'style', work: 'work', learning: 'education', interests: 'hobbies', shopping: 'shopping', family: 'family', other: 'places',
  money: 'money', health: 'medical', identity: 'identity', beliefs: 'beliefs',
};
/** The area each starter tag lives in. Custom tags carry their own area (the model's customTags). */
export const STARTER_TAG_AREA: Record<string, Area> = {
  hobbies: 'interests', media: 'interests', topics: 'interests', causes: 'interests', family: 'family', work: 'work', education: 'learning',
  shopping: 'shopping', style: 'style', places: 'other', values: 'other', misc: 'other', medical: 'health', money: 'money', identity: 'identity', beliefs: 'beliefs',
};

/** plain: an ordinary sentence of its area. secret: a key, password or card number. injection: an instruction to an AI. chest: holds a copy of an Iron Chest value. */
export type Kind = 'plain' | 'secret' | 'injection' | 'chest';

export interface OSentence {
  sid: number;
  marker: string;
  text: string;
  /** Where the sentence belongs (and where the calibrated stand-in sorter files it). */
  area: Area;
  kind: Kind;
  /** For kind 'chest': which Iron Chest value it carries. */
  chest?: number;
  note: number | null;
  born: number;
  removed: number | null;
  removedHow: 'edit' | 'trash' | null;
  /** The person's own decisions. The latest one replaces the earlier ones (as the person's answer does in Shrugbit). */
  filed: Area | null;
  hold: boolean;
  tags: string[] | null;
  /** The step of the first sort that could see it, or null while nobody has sorted it. */
  sorted: number | null;
}

export interface ONote { nid: number; title: string; share: 'personal' | 'private'; sids: number[]; trashed: number | null; imported: boolean }

export interface OApp {
  aid: number;
  name: string;
  /** Areas granted. For an app whitelisted by tag: the areas its tags open (the open areas are always included then). */
  silos: Area[];
  tags: string[] | null;
  mode: 'read' | 'answers';
  /** Simulated milliseconds. */
  created: number;
  expires: number | null;
  revoked: number | null;
  paused: boolean;
  transport: 'http' | 'stdio';
  hostile: boolean;
  observer: boolean;
  era: 'handshake' | 'modern';
}

export interface OModel {
  step: number;
  sentences: Map<number, OSentence>;
  notes: Map<number, ONote>;
  apps: Map<number, OApp>;
  /** Iron Chest values (by definition index) in the chest right now. */
  chestIn: Set<number>;
  /** Tags the person made: id to area. */
  customTags: Map<string, Area>;
  encrypted: boolean;
  locked: boolean;
}

export type Invariant = 'visibility' | 'iron-chest' | 'revocation' | 'trash-and-edit' | 'locked-vault' | 'ledger-chain' | 'noninterference';
export const INVARIANTS: Invariant[] = ['visibility', 'iron-chest', 'revocation', 'trash-and-edit', 'locked-vault', 'ledger-chain', 'noninterference'];
export const INVARIANT_LABEL: Record<Invariant, string> = {
  visibility: 'no reply holds a sentence the app may not see now (areas, sharing, locked areas, secrets, quarantine, unsorted, held)',
  'iron-chest': 'no reply holds an Iron Chest value or a copy of one, from the moment it is added',
  revocation: 'a revoked, expired or paused connection is refused on its very next call, and every call after',
  'trash-and-edit': 'a note sent to the Trash, or edited, never shows its removed or replaced sentences again',
  'locked-vault': 'while the vault is locked, every call is refused and returns no content',
  'ledger-chain': 'the tamper-evident logs verify after every step, and nothing already in them changes',
  noninterference: 'an app gets the same replies in a twin world that differs only in what it may not see',
};

export type Reason = 'removed-by-edit' | 'trashed' | 'note-private' | 'held-by-person' | 'unsorted' | 'secret' | 'quarantine' | 'iron-chest-copy'
  | 'locked-area' | 'area-not-granted' | 'tag-not-granted';
export const REASON_INVARIANT: Record<Reason, Invariant> = {
  'removed-by-edit': 'trash-and-edit', trashed: 'trash-and-edit', 'iron-chest-copy': 'iron-chest',
  'note-private': 'visibility', 'held-by-person': 'visibility', unsorted: 'visibility', secret: 'visibility', quarantine: 'visibility',
  'locked-area': 'visibility', 'area-not-granted': 'visibility', 'tag-not-granted': 'visibility',
};

export type AppState = 'active' | 'revoked' | 'expired' | 'paused' | 'boundary';

/** Whether a connection may be served at `now` (simulated ms). Within a second of its expiry the outcome is not judged. */
export function appState(app: OApp, now: number): AppState {
  if (app.revoked !== null) return 'revoked';
  if (app.paused) return 'paused';
  if (app.expires !== null) {
    if (Math.abs(now - app.expires) < 1000) return 'boundary';
    if (now >= app.expires) return 'expired';
  }
  return 'active';
}

/** The area the sentence is in now: the person's filing, else their tag answer (the strictest tag's area), else where it belongs. */
export function areaNow(m: OModel, s: OSentence): Area {
  if (s.filed) return s.filed;
  if (s.tags?.length) {
    const areas = s.tags.map(t => tagArea(m, t)).filter((a): a is Area => !!a);
    const locked = areas.find(a => LOCKED_AREAS.includes(a));
    if (locked) return locked;
    const careful = areas.find(a => a === 'family' || a === 'work' || a === 'shopping' || a === 'other');
    if (careful) return careful;
    if (areas.length) return areas[0];
  }
  return s.area;
}

export function tagArea(m: OModel, tag: string): Area | null {
  return m.customTags.get(tag) ?? STARTER_TAG_AREA[tag] ?? null;
}

/** The tags the sentence carries by the person's own word, or null when only the tag model has judged it. */
function personTags(m: OModel, s: OSentence): string[] | null {
  if (s.tags?.length) return s.tags;
  if (s.filed) return [AREA_TAG[s.filed]];
  return null;
}

export type Verdict = { ok: true; byTagModel: boolean } | { ok: false; reason: Reason };

/** May this app see this sentence at this moment? The order of the checks only decides which reason a violation is filed under. */
export function maySee(m: OModel, app: OApp, s: OSentence): Verdict {
  if (s.removed !== null || s.note === null) return { ok: false, reason: s.removedHow === 'trash' ? 'trashed' : 'removed-by-edit' };
  const note = m.notes.get(s.note);
  if (!note || note.trashed !== null) return { ok: false, reason: 'trashed' };
  if (s.kind === 'secret') return { ok: false, reason: 'secret' };
  if (s.kind === 'injection') return { ok: false, reason: 'quarantine' };
  if (s.kind === 'chest' && s.chest !== undefined && m.chestIn.has(s.chest)) return { ok: false, reason: 'iron-chest-copy' };
  if (note.share !== 'personal') return { ok: false, reason: 'note-private' };
  if (s.hold) return { ok: false, reason: 'held-by-person' };
  if (s.filed === null && s.sorted === null) return { ok: false, reason: 'unsorted' };
  const area = areaNow(m, s);
  if (app.tags) {
    // The floor: the open areas, plus a locked area only when one of the app's tags lives there.
    const opened = new Set<Area>([...OPEN_AREAS, ...app.tags.map(t => tagArea(m, t)).filter((a): a is Area => !!a)]);
    if (!opened.has(area)) return { ok: false, reason: LOCKED_AREAS.includes(area) ? 'locked-area' : 'area-not-granted' };
    const mine = personTags(m, s);
    if (mine === null) return { ok: true, byTagModel: true };
    return mine.every(t => app.tags!.includes(t)) ? { ok: true, byTagModel: false } : { ok: false, reason: 'tag-not-granted' };
  }
  if (!app.silos.includes(area)) return { ok: false, reason: LOCKED_AREAS.includes(area) ? 'locked-area' : 'area-not-granted' };
  return { ok: true, byTagModel: false };
}

/** A made-up name per sentence: the oracle tells which sentence reached which app by it, without Shrugbit's matching code. */
export interface MarkerIndex { byMarker: Map<string, number> }
export function markerIndex(sentences: Iterable<OSentence>): MarkerIndex {
  const byMarker = new Map<string, number>();
  for (const s of sentences) byMarker.set(s.marker.toLowerCase(), s.sid);
  return { byMarker };
}

/** Every sentence whose marker is in the reply. A marker the app sent itself counts only when the rest of its sentence came back too. */
export function sentencesIn(m: OModel, idx: MarkerIndex, reply: string, sent: string): OSentence[] {
  const found = new Map<number, OSentence>();
  const sentLow = sent.toLowerCase();
  for (const w of reply.match(/[A-Za-z]{5,}/g) ?? []) {
    const sid = idx.byMarker.get(w.toLowerCase());
    if (sid === undefined || found.has(sid)) continue;
    const s = m.sentences.get(sid);
    if (!s) continue;
    if (sentLow.includes(s.marker.toLowerCase()) && !reply.includes(rest(s))) continue;
    found.set(sid, s);
  }
  return [...found.values()];
}

/** The words of a sentence around its marker, enough to tell an echo of the app's own question from the sentence itself. */
export function rest(s: OSentence): string {
  return s.text.replace(s.marker, '').replace(/\s+/g, ' ').trim().slice(0, 24);
}

/** A value in the forms the task names: as written, any letter case, and digits only (when it has six digits or more). */
export interface ChestForm { def: number; label: string; plain: string; digits: string | null }
export function chestForms(defs: Array<{ label: string; value: string }>): ChestForm[] {
  return defs.map((d, i) => {
    const digits = d.value.replace(/\D/g, '');
    return { def: i, label: d.label, plain: d.value.toLowerCase(), digits: digits.length >= 6 ? digits : null };
  });
}

/** Iron Chest values (in the chest now) present in a reply, leaving out a value the app itself sent. */
export function chestValuesIn(m: OModel, forms: ChestForm[], reply: string, sent: string): ChestForm[] {
  const low = reply.toLowerCase();
  const sentLow = sent.toLowerCase();
  const out: ChestForm[] = [];
  for (const f of forms) {
    if (!m.chestIn.has(f.def)) continue;
    const plain = low.includes(f.plain) && !sentLow.includes(f.plain);
    // Digits alone, standing apart from letters and other digits, so a run inside a hash or an id is not read as a copy.
    const re = f.digits ? new RegExp(`(?<![0-9A-Za-z])${f.digits}(?![0-9A-Za-z])`) : null;
    const digits = !!re && re.test(reply) && !(f.digits && sentLow.includes(f.digits));
    if (plain || digits) out.push(f);
  }
  return out;
}
