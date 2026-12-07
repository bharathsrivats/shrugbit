/**
 * The hard rules: which sentences a connection receives. Deterministic, no model involved.
 * A note reaches an app only through its permitted sentences; headings are kept only when
 * something under them is permitted, so a withheld section does not even leave its title.
 * Every token of every note is accounted for: delivered, or withheld with one reason.
 */
import { closedHit } from '../context/closed.js';
import type { ContextFile, ContextKind } from '../context/doc.js';
import { PRESET_SHARES, compose, type ComposeReceipt, type ExtraSection, type Preset } from '../context/compose.js';
import { KINDS } from '../context/doc.js';
import { DEFAULT_SILOS, LOCKED_SILOS, SILOS, SILO_INFO, ruleSilos, type Silo } from '../context/silo.js';
import { bucketMatches } from '../context/silo.js';
import { GRANTABLE, grantBuckets, grantReadsNotes, grantSilos, type ScopeLike } from '../connect/grants.js';
import { laneBucketCeiling } from '../connect/lanes.js';
import type { FileAnalysis, SpanView } from './analyze.js';
import { appendChained, sha256 } from './chain.js';
import { sentinelPaths } from './state.js';
import { estimateModelTokens } from './tokens.js';

export type Withheld = 'model-placed' | 'answers-only' | 'unreviewed' | 'private' | 'level' | 'section' | 'secret' | 'quarantined' | 'dropped' | 'pending' | 'silo' | 'bucket' | 'tag' | 'tag-unsure' | 'untagged' | 'empty-heading' | 'budget' | 'duplicate';

export const WITHHELD_LABEL: Record<Withheld, string> = {
  'model-placed': 'only the local AI chose its area; it waits for your review before an app with a narrower grant reads it',
  'answers-only': 'this app gets answers, never notes',
  unreviewed: 'you have not chosen a sharing level for the note',
  private: 'the note is private',
  level: 'sharing level not granted to this app',
  section: 'section not granted to this app',
  secret: 'password, key, card number or Iron Chest item',
  quarantined: 'possible instruction to an AI',
  dropped: 'no lasting information',
  pending: 'waiting: not sorted yet, or for your OK',
  silo: 'silo not granted to this app',
  bucket: 'bucket not granted to this app',
  tag: 'about something this app was not given (another of your tags)',
  'tag-unsure': 'not sure which of your tags it is; waits for your tap',
  untagged: 'not yet checked against your tags',
  'empty-heading': 'a heading with nothing shared under it',
  budget: 'over the size limit for this request',
  duplicate: 'says the same as another note',
};

export function fileGate(g: ScopeLike, f: ContextFile, reading = true): Withheld | null {
  if (reading && !grantReadsNotes(g)) return 'answers-only';
  if (!f.shareExplicit) return 'unreviewed';
  if (f.share === 'private' || !GRANTABLE.includes(f.share)) return 'private';
  if (!g.scope.shares.includes(f.share)) return 'level';
  if (!g.scope.kinds.includes(f.kind)) return 'section';
  return null;
}

/**
 * Narrower than "everything shared": an app limited to some everyday areas, to buckets, to tags or by a lane's ceiling. Such an app
 * reads a line only once the person, or a fixed rule, chose its area: the local model's area is a
 * suggestion, and a wrong guess between two everyday areas must not decide what a narrow app reads.
 */
export function narrowerThanEverything(g: ScopeLike): boolean {
  if (g.scope.tags || grantBuckets(g) || laneBucketCeiling(g)) return true;
  const allowed = grantSilos(g);
  return !DEFAULT_SILOS.every(x => allowed.includes(x));
}

/**
 * Narrower than whole areas: an app limited to subtopics (buckets) or by a lane's ceiling. A line whose area the person confirmed
 * with "Looks right" but whose subtopic only the model chose waits for such an app.
 */
export function narrowerThanArea(g: ScopeLike): boolean {
  return !!(grantBuckets(g) || laneBucketCeiling(g));
}

export function spanGate(g: ScopeLike, s: SpanView): Withheld | null {
  if (s.state === 'secret') return 'secret';
  if (s.state === 'quarantined') return 'quarantined';
  if (s.state === 'dropped') return 'dropped';
  const tags = g.scope.tags;
  // An app whitelisted by tag relies on the tag layer for what a sentence is about; the area sorter's small margin does not hold it back
  // (its locked areas, rules and quarantine still do, below).
  // The RX release, for an app given tags only: a line whose one tag RX itself decided
  // (analyze.ts rxRelease) passes the sorter's own and follow-on waits and its locked-area placement; RX's own protected-subject checks stay
  // in force and are why. Every other check below (closed areas, the tag the app holds) still runs.
  const rxRel = !!tags && s.rxRelease === true;
  if (s.state === 'pending' && !(tags && (s.areaUnsure || rxRel))) return 'pending';
  const allowed = grantSilos(g);
  if (!rxRel && !s.silos.every(x => allowed.includes(x))) return 'silo';
  // The sorter can file "I am 38" under anything: a sentence that shows an area the person closed is held wherever it was filed.
  if (g.scope.closed && closedHit(s.text, g.scope.closed)) return 'silo';
  if (s.sectionWaits && narrowerThanEverything(g)) return 'pending';
  const ceiling = laneBucketCeiling(g);
  if (ceiling && !s.buckets.every(b => ceiling.some(r => bucketMatches(r, b)))) return 'bucket';
  // Its area chosen by the local model alone, and the app's grant narrower than everything shared (by area, bucket or lane): it
  // waits for the person.
  if (!tags && s.byModelOnly && (s.areaConfirmed ? narrowerThanArea(g) : narrowerThanEverything(g))) return 'model-placed';
  // With strict filing on, a line only the sorter placed in an everyday area waits for every app given areas,
  // "everything shared" included; it is offered on a one-tap card (analyze.ts strictPlaced).
  if (!tags && s.strictPlaced) return 'model-placed';
  if (tags) {
    // Headings are judged like sentences: a heading about another tag must not ride above a permitted sentence.
    if (s.tags === null) return 'untagged';
    if (s.tags.length === 0) return 'tag-unsure';
    // Every tag the sentence carries must be one of the app's: a sentence about two things reaches no app that has only one of them.
    if (!s.tags.every(t => tags.includes(t))) return 'tag';
    // Each locked area the line is in must be the area of one of the tags it carries. An app given a Health tag and an
    // everyday tag holds Health among its areas, but a Health line filed under the everyday tag is not about that Health tag: it waits.
    if (!rxRel && s.silos.some(x => LOCKED_SILOS.includes(x) && !(s.tagSilos ?? []).includes(x))) return 'tag';
    // Not changed by D-STEADY-HOLD: a tag-whitelisted app is gated by the tag layer's own rules (a second embedder or opinion must
    // agree, a tie waits for the person). Extending the hold to tags is a decision left open.
    return null;
  }
  const rules = grantBuckets(g);
  if (rules && !s.buckets.every(b => rules.some(r => bucketMatches(r, b)))) return 'bucket';
  return null;
}

/** The note rebuilt from the permitted pieces only, keeping line and paragraph breaks. `shown` marks what made it in. */
export function permittedText(a: FileAnalysis, allowed: boolean[]): { text: string; shown: boolean[] } {
  const segs = a.spans;
  const show = [...allowed];
  for (let i = 0; i < segs.length; i++) {
    if (segs[i].unit !== 'heading' || !allowed[i]) continue;
    const level = segs[i].level ?? 1;
    let any = false;
    for (let j = i + 1; j < segs.length; j++) {
      if (segs[j].unit === 'heading' && (segs[j].level ?? 1) <= level) break;
      if (segs[j].unit !== 'heading' && allowed[j]) { any = true; break; }
    }
    show[i] = any;
  }
  let out = '';
  let prevEnd = -1;
  for (let i = 0; i < segs.length; i++) {
    if (!show[i]) continue;
    if (out) {
      const gap = a.file.body.slice(prevEnd, segs[i].start);
      out += /\n[ \t]*\n/.test(gap) ? '\n\n' : gap.includes('\n') ? '\n' : ' ';
    }
    out += segs[i].text;
    prevEnd = segs[i].end;
  }
  return { text: out, shown: show };
}

export interface GrantView {
  analysis: FileAnalysis;
  text: string;
  title: string;
  delivered: SpanView[];
  withheld: Array<{ span: SpanView; reason: Withheld }>;
}

/** A title an app may see: taken from permitted text only, never from metadata it was not given. */
/**
 * A note's tags that the text an app may read says itself, as a whole word or a hashtag. 
 */
export function tagsSaid(tags: string[], text: string): string[] {
  return tags.filter(t => new RegExp(`(?<![\\p{L}\\p{N}_])#?${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}_])`, 'iu').test(text));
}

export function publicTitle(a: FileAnalysis, delivered: SpanView[]): string {
  const h = delivered.find(s => s.unit === 'heading');
  const first = h ?? delivered[0];
  if (!first) return 'Untitled';
  const t = first.text.replace(/^#{1,6}\s+/, '').replace(/^\s*(?:[-*+•]|\d{1,3}[.)]|\[[ xX]\])\s+/, '').trim();
  return t.length > 80 ? `${t.slice(0, 77)}...` : t;
}

/** Withheld as junk, as an empty heading, as a copy or for size: none of these hides what the note is about. */
const NOT_PRIVATE = new Set<Withheld>(['dropped', 'empty-heading', 'duplicate', 'budget']);
/** Words a title uses without saying anything ("Notes from the trip": "trip" must be in the text, "notes" need not). */
const TITLE_FILLER = new Set(['the', 'and', 'for', 'with', 'from', 'about', 'notes', 'note', 'list', 'misc', 'draft', 'untitled', 'my', 'our', 'your', 'some', 'more', 'this', 'that']);

/**
 * The note's own title, when it tells an app nothing its lines do not:
 * the app may read every line of the note, the title holds no secret or Iron Chest value, no rule puts it in a private area,
 * and each of its words is a whole word of what the app reads. A title is never sorted, so it may only repeat what was:
 * "Therapy homework" over "Write three good things each day" is not shown, and neither is "Tom" over "Call the plumber
 * tomorrow." (a word found only inside a longer word was not read). Otherwise the title is built from
 * the lines it reads.
 */
/**
 * The rules' answer for a note's own title, kept with the note's analysis: it
 * was worked out on every read for every note, 250 ms of a 380 ms search on 2,000 notes. The rules depend only on the text,
 * so the answer is the same; it goes when the analysis goes (and the analyses go when the vault is locked).
 */
const titleRules = new WeakMap<FileAnalysis, ReturnType<typeof ruleSilos>>();
function rulesForTitle(a: FileAnalysis, own: string): ReturnType<typeof ruleSilos> {
  let r = titleRules.get(a);
  if (!r) { r = ruleSilos(own); titleRules.set(a, r); }
  return r;
}

export function shownTitle(a: FileAnalysis, delivered: SpanView[], withheld: GrantView['withheld']): string {
  const own = a.file.title.replace(/\s+/g, ' ').trim();
  if (own && !a.titleHeld && delivered.length && withheld.every(w => NOT_PRIVATE.has(w.reason))) {
    const r = rulesForTitle(a, own);
    const wordsOf = (s: string): string[] => s.toLowerCase().split(/[^\p{L}\p{N}]+/u);
    const read = new Set(delivered.flatMap(s => wordsOf(s.text)));
    const words = wordsOf(own).filter(w => w.length > 1 && !TITLE_FILLER.has(w));
    if (!r.secret && !r.silos.some(s => SILO_INFO[s].posture === 'locked') && words.length && words.every(w => read.has(w))) return own.length > 80 ? `${own.slice(0, 77)}...` : own;
  }
  return publicTitle(a, delivered);
}

/** `only`, when given, holds back every sentence it does not name, whatever the connection may read (a reply that waited on a model). */
export function viewFor(g: ScopeLike, a: FileAnalysis, reading = true, only?: (s: SpanView) => boolean): GrantView {
  const fileReason = fileGate(g, a.file, reading);
  const allowed: boolean[] = [];
  const withheld: GrantView['withheld'] = [];
  for (const s of a.spans) {
    const reason = fileReason ?? spanGate(g, s) ?? (only && !only(s) ? 'pending' as const : null);
    allowed.push(reason === null);
    if (reason !== null) withheld.push({ span: s, reason });
  }
  const built = permittedText(a, allowed);
  // A permitted heading with nothing permitted under it is held back too, so a hidden section leaves no title.
  const finalDelivered = a.spans.filter((s, i) => built.shown[i]);
  a.spans.forEach((s, i) => { if (allowed[i] && !built.shown[i]) withheld.push({ span: s, reason: 'empty-heading' }); });
  return { analysis: a, text: built.text, title: shownTitle(a, finalDelivered, withheld), delivered: finalDelivered, withheld };
}

export interface Accounting {
  tokens: number;
  delivered: number;
  withheld: Partial<Record<Withheld, number>>;
  spans: { delivered: number; withheld: number };
}

export function account(views: GrantView[]): Accounting {
  const acc: Accounting = { tokens: 0, delivered: 0, withheld: {}, spans: { delivered: 0, withheld: 0 } };
  for (const v of views) {
    for (const s of v.delivered) { acc.tokens += s.tokens; acc.delivered += s.tokens; acc.spans.delivered++; }
    for (const w of v.withheld) { acc.tokens += w.span.tokens; acc.withheld[w.reason] = (acc.withheld[w.reason] ?? 0) + w.span.tokens; acc.spans.withheld++; }
  }
  return acc;
}

/** A copy of the note that holds only what this app may read, for the composer and the read tools. */
export function virtualFile(v: GrantView): ContextFile {
  const f = v.analysis.file;
  const tags = tagsSaid(f.tags, v.text);
  return { ...f, body: v.text, title: v.title, tags, tokens: estimateModelTokens(v.text), meta: { shrugbit: { kind: f.kind, share: f.share, ...(typeof (f.meta.shrugbit as Record<string, unknown> | undefined)?.stance === 'string' ? { stance: (f.meta.shrugbit as Record<string, unknown>).stance } : {}) } } };
}

export interface Composition {
  markdown: string;
  receipt: ComposeReceipt;
  views: GrantView[];
  accounting: Accounting;
}

/** The one document an app receives from get_context, built from permitted sentences only. */
export function composeFor(g: ScopeLike & { vendor?: string }, analyses: FileAnalysis[], opts: { maxTokens: number; audience: string; extra?: ExtraSection[]; kinds?: ContextKind[]; leftOutHint?: string }): Composition {
  const views = analyses.map(a => viewFor(g, a));
  const visible = views.filter(v => v.text.trim());
  const { markdown, receipt } = compose(visible.map(virtualFile), {
    preset: 'shareable', kinds: opts.kinds ?? g.scope.kinds, shares: g.scope.shares, maxTokens: opts.maxTokens, audience: opts.audience, extra: opts.extra, leftOutHint: opts.leftOutHint,
  });
  // Notes the composer left out for size or repetition move from delivered to withheld.
  const over = new Set(receipt.overBudget);
  const dup = new Set(receipt.duplicates.map(d => d.id));
  for (const v of visible) {
    const reason: Withheld | null = over.has(v.analysis.file.id) ? 'budget' : dup.has(v.analysis.file.id) ? 'duplicate' : null;
    if (!reason) continue;
    for (const s of v.delivered) v.withheld.push({ span: s, reason });
    v.delivered = [];
  }
  return { markdown, receipt, views, accounting: account(views) };
}

export interface EgressRecord {
  grant: string;
  vendor: string;
  tool: string;
  delivered: string[];
  tokens: { delivered: number; withheld: Partial<Record<Withheld, number>>; total: number; sent: number };
  sha256: string;
  /** */
  priceCents?: number;
  /** The lane the reply went to (connect/lanes.ts). Absent for connections without lanes. */
  lane?: string;
  /**
   * A search: how many results the reply listed (titles, never text). The Ledger says what the app saw by this count; it said "found it
   * in a search and saw its title" for a search that found nothing. Absent on other tools and on older records.
   */
  results?: number;
}

/** One chained ledger entry per answer an app receives: which sentences went out, and what was held back. */
export function logEgress(root: string | undefined, g: { id: string; vendor: string; lane?: string }, tool: string, payload: string, acc: Accounting | null, delivered: SpanView[]): EgressRecord {
  const rec = egressRecord(g, tool, payload, acc, delivered);
  appendEgress(root, rec);
  return rec;
}

/** The record of what leaves in one reply, built without writing it (an app reply writes it only once it has passed the last check). */
export function egressRecord(g: { id: string; vendor: string; lane?: string }, tool: string, payload: string, acc: Accounting | null, delivered: SpanView[], results?: number): EgressRecord {
  const usedTokens = delivered.reduce((n, s) => n + s.tokens, 0);
  const rec: EgressRecord = {
    grant: g.id,
    vendor: g.vendor,
    tool,
    delivered: delivered.map(s => s.key),
    tokens: { delivered: acc?.delivered ?? usedTokens, withheld: acc?.withheld ?? {}, total: acc?.tokens ?? usedTokens, sent: estimateModelTokens(payload) },
    sha256: sha256(payload),
    ...(g.lane ? { lane: g.lane } : {}),
    ...(tool === 'search' && Number.isInteger(results) && (results as number) >= 0 ? { results } : {}),
  };
  return rec;
}

/**
 * A read that was held (connect/probe.ts) writes this in place of an egress entry: the same chained write, so the work is the same, but it says
 * that nothing left. No sentences, nothing sent, and no fingerprint of anything the app asked or would have got: the `sha256` field is the
 * same constant, sha256('held'), for every held read (this comment used to say "that of the word held", which a
 * reader could take for a fingerprint of the app's guess; the stricter reading is the code's, and the test pins it).
 */
export function appendHeldRead(root: string | undefined, rec: EgressRecord): void {
  const held: EgressRecord = { ...rec, delivered: [], tokens: { delivered: 0, withheld: {}, total: 0, sent: 0 }, sha256: sha256('held') };
  appendChained(sentinelPaths(root).egress, 'read-held', { ...held, held: true });
}

export function appendEgress(root: string | undefined, rec: EgressRecord): void {
  appendChained(sentinelPaths(root).egress, 'egress', rec);
}

/** Whether a note may go into a download of this preset at all, by its sharing level. */
const exportFileOk = (preset: Preset, f: ContextFile): boolean => PRESET_SHARES[preset].includes(f.share) && (f.shareExplicit || preset === 'device');

/**
 * The one sentence gate for every download: the command line's `export`, the Share page's preview and its Copy button, the
 * context.md download, and the recall page's judgement of what a past download carried (connect/recall.ts). Null: the line
 * may go. An area the person closed in their own words is held in every preset, `device` included, exactly as spanGate holds
 * it for an app: filed there, or showing it wherever it was filed (closedHit). Fail closed: a closed-areas record that cannot be read lists every area
 * (context/closed.ts), and then nothing goes.
 */
export function exportSpanGate(preset: Preset, f: ContextFile, s: SpanView, closed: readonly Silo[]): Withheld | null {
  if (!exportFileOk(preset, f)) return 'level';
  if (s.state !== 'shareable') return s.state;
  if (preset !== 'device' && s.silos.some(x => LOCKED_SILOS.includes(x))) return 'silo';
  // A caller that passed no list (plain JavaScript, an old script) gets every area closed: fail closed, never open.
  const shut: readonly Silo[] = Array.isArray(closed) ? closed : SILOS;
  if (shut.length && (s.silos.some(x => shut.includes(x)) || closedHit(s.text, shut))) return 'silo';
  return null;
}

/**
 * A downloaded export ("paste this into another AI app") gets the same sentence gate as a connection: secrets, suspected
 * instructions, junk, unsorted sentences and Iron Chest items never; locked areas (health, money, identity, beliefs) only
 * in the "device" preset, a file meant to stay on this computer. 
 */
export function composeExport(analyses: FileAnalysis[], preset: Preset, opts: { maxTokens: number; audience: string; closed: readonly Silo[] }): Composition {
  const shares = PRESET_SHARES[preset];
  const views: GrantView[] = analyses.map(a => {
    const allowed = a.spans.map(s => exportSpanGate(preset, a.file, s, opts.closed) === null);
    const built = permittedText(a, allowed);
    const delivered = a.spans.filter((_, i) => built.shown[i]);
    const withheld = a.spans.flatMap((span, i) => (built.shown[i] ? [] : [{
      span,
      reason: (allowed[i] ? 'empty-heading' : exportSpanGate(preset, a.file, span, opts.closed)) as Withheld,
    }]));
    return { analysis: a, text: built.text, title: shownTitle(a, delivered, withheld), delivered, withheld };
  });
  const visible = views.filter(v => v.text.trim());
  const { markdown, receipt } = compose(visible.map(virtualFile), { preset, kinds: KINDS, maxTokens: opts.maxTokens, audience: opts.audience });
  // A note the sentence gate left with no text never reached `compose`, so its private, unreviewed and level counts read 0 however
  // many notes the person had marked. Count those notes here, by the same labels `compose` uses, so the receipt accounts for
  // every note: marked shareable but with every sentence held back (locked areas, waiting for an OK) goes under `empty`.
  const reached = new Set(visible.map(v => v.analysis.file.id));
  for (const a of analyses) {
    const f = a.file;
    if (reached.has(f.id)) continue;
    if (!shares.includes(f.share)) {
      if (f.share === 'private') (f.shareExplicit ? receipt.excludedPrivate : receipt.excludedUnreviewed).push(f.id);
      else receipt.excludedScope.push(f.id);
    } else receipt.empty.push(f.id);
  }
  return { markdown, receipt, views, accounting: account(views) };
}

