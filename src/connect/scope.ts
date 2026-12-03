/**
 * "What would this app get?" for a connection that does not exist yet, sentence by sentence.
 * Built from the same function the real connections use, so the preview cannot disagree with reality.
 */
import { closedAreas } from '../context/closed.js';
import type { ContextFile, ContextKind, Share } from '../context/doc.js';
import { KIND_LABEL } from '../context/doc.js';
import { DEFAULT_SILOS, SILOS, SILO_INFO, type Silo } from '../context/silo.js';
import { grantReadsNotes, type GrantMode, type ScopeLike } from './grants.js';
import { analyzeVault } from '../sentinel/analyze.js';
import { account, composeFor, fileGate, spanGate, viewFor, type Accounting, type Withheld } from '../sentinel/policy.js';
import { profileSections } from '../profile/store.js';
import { notesForGrant } from '../profile/app-notes.js';

export interface PreviewScope {
  kinds: ContextKind[];
  shares: Share[];
  silos?: Silo[];
  buckets?: string[];
  tags?: string[];
  mode?: GrantMode;
}

export type HeldReason = Withheld;

export interface ScopePreview {
  mode: GrantMode;
  /** Notes with at least one sentence the app would receive. */
  visible: number;
  /** Notes it would receive nothing from, by the main reason. */
  held: Partial<Record<Withheld, number>>;
  /** Sentences per silo: how many it would receive and how many are held back by silo or bucket. */
  bySilo: Array<{ silo: Silo; visible: number; heldBySilo: number }>;
  /** Sentences nobody has sorted yet. They are shared with no one until sorted. */
  unsortedHeld: number;
  titles: Array<{ id: string; title: string; silo: Silo; share: Share }>;
  /** The exact file the app would receive on its first call. Null when it only gets answers. */
  markdown: string | null;
  tokens: number;
  /** Visible sentences that look like passwords or keys. Always 0: the rules block them. A nonzero value would be a bug. */
  secretsVisible: number;
  /** Every token of every note: delivered, or withheld with a reason. */
  accounting: Accounting;
}

/** `root` is required: the sentences' verdicts live in that vault, and a preview built on another vault's verdicts would be wrong. */
// A preview with no area list shows what createGrant would store (the everyday areas), never the empty set a stored
// connection with no list now reads (grants.ts grantSilos), so the sheet never shows less than the app would get.
export function previewScope(files: ContextFile[], scope: PreviewScope, audience: string, root: string | undefined): ScopePreview {
  const closed = closedAreas(root);
  const like: ScopeLike = { scope: { kinds: scope.kinds, shares: scope.shares, silos: scope.silos ?? DEFAULT_SILOS, ...(closed.length ? { closed } : {}), ...(scope.buckets ? { buckets: scope.buckets } : {}), ...(scope.tags ? { tags: scope.tags } : {}) }, mode: scope.mode };
  const reads = grantReadsNotes(like);
  const analyses = analyzeVault(root, files);
  // For an answers-only app, show what its answers may draw on.
  const views = analyses.map(a => viewFor(like, a, reads));
  const held: Partial<Record<Withheld, number>> = {};
  const silo = new Map<Silo, { visible: number; heldBySilo: number }>(SILOS.map(s => [s, { visible: 0, heldBySilo: 0 }]));
  let visible = 0;
  let unsortedHeld = 0;
  let secretsVisible = 0;
  for (const v of views) {
    for (const s of v.delivered) {
      silo.get(s.silo)!.visible++;
      if (s.secret) secretsVisible++;
      // Consistency: every delivered sentence must pass the same gates the real connection applies.
      if (fileGate(like, v.analysis.file, reads) !== null || spanGate(like, s) !== null) throw new Error('preview disagrees with the access rule');
    }
    for (const w of v.withheld) {
      if (w.reason === 'silo' || w.reason === 'bucket') silo.get(w.span.silo)!.heldBySilo++;
      if (w.reason === 'pending') unsortedHeld++;
    }
    if (v.delivered.length) { visible++; continue; }
    const tally = new Map<Withheld, number>();
    for (const w of v.withheld) tally.set(w.reason, (tally.get(w.reason) ?? 0) + Math.max(1, w.span.tokens));
    const main = [...tally.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    if (main) held[main] = (held[main] ?? 0) + 1;
  }
  // The file exactly as the app's first get_context builds it: the person's approved profile and their note for this app
  // first, then the notes. Without them the preview called itself "the exact file" and was not (walk-through, 2026-10-02).
  const extra = reads ? [...profileSections(root), ...notesForGrant({ id: '', vendor: audience, mode: scope.mode ?? 'read' }, root)] : [];
  const composed = reads ? composeFor(like, analyses, { maxTokens: 4000, audience, extra }) : null;
  return {
    mode: scope.mode ?? 'read',
    visible,
    held,
    bySilo: SILOS.map(s => ({ silo: s, ...silo.get(s)! })).filter(x => x.visible || x.heldBySilo),
    unsortedHeld,
    titles: views.filter(v => v.delivered.length).slice(0, 60).map(v => ({ id: v.analysis.file.id, title: v.title, silo: v.delivered[0].silo, share: v.analysis.file.share })),
    markdown: composed ? composed.markdown : null,
    tokens: composed ? composed.receipt.tokens : 0,
    secretsVisible,
    accounting: composed ? composed.accounting : account(views),
  };
}

/** One sentence an app would receive, with the area it is filed under. */
export interface SeeExample { text: string; area: string }
/** One thing an app would never receive, MASKED: the kind of note and its area, and why. Never the sentence, never a secret. */
export interface NeverExample { kind: string; area: string | null; why: string }
export interface SheetExamples { mode: GrantMode; visible: number; sees: SeeExample[]; never: NeverExample[] }

/** The plain reason a sentence stays out, for the connect sheet. Words only, no text from the sentence. */
const NEVER_WHY: Partial<Record<Withheld, string>> = {
  private: 'you keep it private',
  secret: 'no app is ever given it, whatever it may read',
  silo: 'outside the areas this app may read',
  bucket: 'outside the areas this app may read',
  level: 'not shared at the level this app gets',
  section: 'not a kind of note this app gets',
  unreviewed: 'you have not chosen who may read it',
  pending: 'not sorted yet',
  'model-placed': 'waits for your OK',
  quarantined: 'looks like an instruction to an AI',
};
/** Most telling first: what a person fears most (private, secrets) before the rest. */
const NEVER_ORDER: Withheld[] = ['private', 'secret', 'silo', 'bucket', 'unreviewed', 'pending', 'model-placed', 'quarantined', 'level', 'section'];

/**
 * The connect sheet's two columns, from the same gate the real connection uses (`viewFor`, as `previewScope` does): up to
 * `limit` sentences the app would receive, and up to `limit` kinds of thing it would not, shown masked. An answers-only app
 * receives no note, so its "would receive" list is empty; what stays out is judged as for an app that reads, because those are
 * the notes its answers may never draw on.
 */
export function sheetExamples(files: ContextFile[], scope: PreviewScope, root: string | undefined, limit = 3): SheetExamples {
  const closed = closedAreas(root);
  const mk = (mode: GrantMode | undefined): ScopeLike => ({ scope: { kinds: scope.kinds, shares: scope.shares, silos: scope.silos ?? DEFAULT_SILOS, ...(closed.length ? { closed } : {}), ...(scope.buckets ? { buckets: scope.buckets } : {}), ...(scope.tags ? { tags: scope.tags } : {}) }, mode });
  const like = mk(scope.mode);
  const reads = grantReadsNotes(like);
  const analyses = analyzeVault(root, files);
  const views = analyses.map(a => viewFor(like, a, reads));
  let visible = 0;
  const seen: SeeExample[] = [];
  const byArea = new Map<string, SeeExample[]>();
  for (const v of views) {
    if (!v.delivered.length) continue;
    visible++;
    for (const s of v.delivered) {
      if (s.unit === 'heading' || s.secret || !s.text.trim()) continue;
      const area = SILO_INFO[s.silo].label;
      const list = byArea.get(area) ?? [];
      list.push({ text: s.text.trim().slice(0, 160), area });
      byArea.set(area, list);
    }
  }
  // One from each area first, so three examples are not three lines about the same thing; then more from the first area.
  const lists = [...byArea.values()];
  for (let round = 0; seen.length < limit && lists.some(l => l.length > round); round++) {
    for (const l of lists) if (l[round] && seen.length < limit) seen.push(l[round]);
  }
  const judged = reads ? views : analyses.map(a => viewFor(mk('read'), a, true));
  const never: NeverExample[] = [];
  const seenKey = new Set<string>();
  const found = new Map<Withheld, NeverExample[]>();
  for (const v of judged) {
    for (const w of v.withheld) {
      if (w.span.unit === 'heading' || !NEVER_WHY[w.reason]) continue;
      const secret = w.reason === 'secret' || w.span.secret;
      const item: NeverExample = secret
        ? { kind: 'Password, key or Iron Chest item', area: null, why: NEVER_WHY.secret! }
        : { kind: KIND_LABEL[v.analysis.file.kind], area: SILO_INFO[w.span.silo].label, why: NEVER_WHY[w.reason]! };
      const list = found.get(secret ? 'secret' : w.reason) ?? [];
      const key = `${item.kind}|${item.area}`;
      if (!list.some(x => `${x.kind}|${x.area}` === key)) list.push(item);
      found.set(secret ? 'secret' : w.reason, list);
    }
  }
  for (let round = 0; never.length < limit && round < limit; round++) {
    for (const r of NEVER_ORDER) {
      const x = found.get(r)?.[round];
      if (x && never.length < limit && !seenKey.has(`${x.kind}|${x.area}|${x.why}`)) { seenKey.add(`${x.kind}|${x.area}|${x.why}`); never.push(x); }
    }
  }
  return { mode: scope.mode ?? 'read', visible, sees: reads ? seen : [], never };
}
