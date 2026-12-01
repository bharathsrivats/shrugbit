/**
 * The standby copy, made on the Mac (2026-11-20, `docs/STANDBY.md`, D-STANDBY-1 and D-STANDBY-2).
 *
 * A standby copy is not the vault. It is, for each standby connection the person made, exactly what that connection would receive
 * from the Mac at this moment, already passed through the Mac's own gate: the sentences its grant permits (viewFor), the document
 * get_context would return (composeFor), the profile it would read, the terms it was given, and the proofs the person already
 * decided for it. Everything else never leaves the Mac: notes outside the grant, areas opened only until a date, held ("keep private")
 * lines, secrets, unsorted sentences, the Iron Chest, the sorter's decisions, the logs, the vault's keys.
 *
 * So the server needs no gate, no model and no Iron Chest to stay inside the grant: it cannot hand out what it was never given.
 * As a second line, every piece is run through the Iron Chest's last check here, on the Mac, before it enters the copy: a piece that
 * would carry a chest value is left out (counted, never named).
 */
import { analyzeVault } from '../sentinel/analyze.js';
import { composeFor, tagsSaid, viewFor } from '../sentinel/policy.js';
import { grantActive, grantReadsNotes, loadGrants, type Grant } from '../connect/grants.js';
import { revokedHere } from '../connect/revoked-tokens.js';
import { offerFor, publicId } from '../connect/mcp.js';
import { profileSections } from '../profile/store.js';
import { notesForGrant } from '../profile/app-notes.js';
import { ChestBlocked, guardEgress } from '../chest/chest.js';
import { loadWallet } from '../verify/holder.js';
import { proofRecorded } from '../verify/holder.js';
import { onDeviceAnswersOn } from '../connect/answers-setting.js';

export interface Slot {
  /** The standby connection's own id ("sb_..."). Note ids it sees are made from it, so they differ from the Mac connection's. */
  id: string;
  /** The Mac connection it follows. Revoking, pausing or ending that connection ends this one at the next copy and revocation. */
  grantId: string;
  /** What the person calls it ("My AI app on my phone"). */
  label: string;
  created: string;
}

export interface StandbyDoc { id: string; title: string; text: string; metadata: Record<string, string>; priority: number }
export interface StandbyProfile { id: string; title: string; body: string }
export interface StandbyProof { request_id: string; status: string; request: unknown; response: unknown }

export interface StandbySlotPack {
  slot: string;
  label: string;
  vendor: string;
  reads: boolean;
  /** The Mac connection may ask questions. On the server `ask` always answers that the answering model is on the Mac. */
  answers: boolean;
  maxTokens: number;
  expires: string | null;
  offer: Record<string, unknown>;
  offerSha256: string;
  /** get_context as the Mac composed it, at the connection's own size limit. Null when it would have carried a chest value. */
  context: { markdown: string; sha256: string; tokens: number; items: number } | null;
  docs: StandbyDoc[];
  profile: StandbyProfile[];
  proofs: StandbyProof[];
}

export interface StandbyPack {
  format: 'shrugbit-standby';
  v: 1;
  /** Counts up with every copy. The server never goes back to a lower number (an old copy put back is refused). */
  seq: number;
  madeAt: string;
  /** Standby connections that must answer nothing, from now on, for ever (the server keeps the union of every list it saw). */
  revoked: string[];
  slots: StandbySlotPack[];
}

export interface PackReport { pack: StandbyPack; withheldByChest: number; dropped: Array<{ slot: string; why: string }> }

const profileId = (id: string) => `profile/${id.slice('profile:'.length)}`;

/** Make the copy. The vault must be open. Throws when anything it needs cannot be read: no partial copy is ever made. */
export function buildPack(root: string, slots: Slot[], removed: string[], opts: { seq: number; now?: Date }): PackReport {
  const now = opts.now ?? new Date();
  const grants = loadGrants(root);
  const analyses = analyzeVault(root);
  const revoked = new Set(removed);
  const dropped: PackReport['dropped'] = [];
  let withheldByChest = 0;
  // The Iron Chest's last check, here on the Mac. A damaged or locked chest throws, and no copy is made (fail closed).
  const clean = (v: unknown): boolean => {
    try { guardEgress(v, 'standby copy', root); return true; } catch (e) {
      if (e instanceof ChestBlocked) { withheldByChest++; return false; }
      throw e;
    }
  };
  let wallet: ReturnType<typeof loadWallet> | null = null;
  const out: StandbySlotPack[] = [];
  for (const s of slots) {
    if (revoked.has(s.id)) continue;
    const g = grants.find(x => x.id === s.grantId);
    // Paused on the Mac (AUD21-1): left out of this copy but not put on the ended list, which the server keeps for ever; a resume
    // brings it back in the next copy.
    // Ended on this computer's own list (referee of fix-c, change 4): a vault rolled back to before a revoke lists the connection as
    // live, and the server cannot see this list. A list that cannot be read throws here, and no copy is made (fail closed).
    const endedHere = !!g && revokedHere(g.tokenHash);
    if (g && !endedHere && !g.revoked && g.paused && grantActive({ ...g, paused: null }, now)) { dropped.push({ slot: s.id, why: 'its Mac connection is paused' }); continue; }
    const why = !g ? 'its Mac connection was removed' : endedHere || !grantActive(g, now) ? 'its Mac connection is revoked or ended'
      : g.lane || g.lanes?.length ? 'lanes are not on standby in this version' : null;
    if (why || !g) { revoked.add(s.id); dropped.push({ slot: s.id, why: why ?? 'no connection' }); continue; }
    // Areas the person opened until a date never go into the copy (2026-11-26, audit): the server keeps serving a copy after that date, when the Mac
    // is off or cannot reach it, so the only safe copy is one that never held them. Every rule below reads the connection without them.
    const { leases: _untilADate, ...lasting } = g;
    const sg: Grant = { ...lasting, id: s.id };
    const reads = grantReadsNotes(g);
    const docs: StandbyDoc[] = [];
    const profile: StandbyProfile[] = [];
    let context: StandbySlotPack['context'] = null;
    if (reads) {
      for (const a of analyses) {
        const v = viewFor(lasting, a);
        if (!v.text.trim()) continue;
        const f = a.file;
        const doc: StandbyDoc = {
          id: publicId(sg, f.id, root), title: v.title, text: v.text, priority: f.priority,
          metadata: { kind: f.kind, share: f.share, tags: tagsSaid(f.tags, v.text).join(','), ...(/^\d{4}-\d{2}-\d{2}/.test(f.created) ? { written_utc: f.created.slice(0, 10) } : {}) },
        };
        if (clean(doc)) docs.push(doc);
      }
      const sections = [...profileSections(root), ...notesForGrant(g, root)];
      for (const p of sections) {
        const item = { id: profileId(p.id), title: `${p.title} (written by the user)`, body: p.body };
        if (clean(item)) profile.push(item);
      }
      const c = composeFor(lasting, analyses, { maxTokens: g.maxTokens, audience: g.vendor, extra: sections });
      if (clean(c.markdown)) context = { markdown: c.markdown, sha256: c.receipt.sha256, tokens: c.receipt.tokens, items: c.receipt.included.length };
    }
    // Proofs the person already decided on the Mac for this connection, as get_proof would serve them now. New questions wait for the Mac.
    const proofs: StandbyProof[] = [];
    wallet ??= loadWallet(root);
    for (const p of Object.values(wallet.pending)) {
      if (p.grantId !== g.id || p.lane) continue;
      let status: string = p.status === 'failed' ? 'denied' : p.status;
      const held = status === 'allowed' && !proofRecorded(root, p.response?.requestHash ?? '');
      if (held) status = 'pending';
      const item = { request_id: p.id, status, request: p.request, response: held || status !== 'allowed' ? null : p.response ?? null };
      if (clean(item.response)) proofs.push(item);
    }
    const { offer, sha256 } = offerFor(sg, onDeviceAnswersOn(root));
    out.push({
      slot: s.id, label: s.label, vendor: g.vendor, reads, answers: !!g.allowAnswers && onDeviceAnswersOn(root), maxTokens: g.maxTokens, expires: g.expires,
      offer, offerSha256: sha256, context, docs, profile, proofs,
    });
  }
  const pack: StandbyPack = { format: 'shrugbit-standby', v: 1, seq: opts.seq, madeAt: now.toISOString(), revoked: [...revoked].sort(), slots: out };
  return { pack, withheldByChest, dropped };
}

/** Shape check on the server side: anything that is not a whole pack is refused (no partial reading). */
export function validPack(x: unknown): x is StandbyPack {
  const p = x as StandbyPack | null;
  if (!p || p.format !== 'shrugbit-standby' || p.v !== 1 || !Number.isSafeInteger(p.seq) || p.seq < 1 || typeof p.madeAt !== 'string' || !Number.isFinite(Date.parse(p.madeAt))) return false;
  if (!Array.isArray(p.revoked) || !p.revoked.every(r => typeof r === 'string') || !Array.isArray(p.slots)) return false;
  return p.slots.every(s => s && typeof s.slot === 'string' && typeof s.vendor === 'string' && typeof s.reads === 'boolean' && Array.isArray(s.docs) && Array.isArray(s.profile) && Array.isArray(s.proofs)
    && s.docs.every(d => d && typeof d.id === 'string' && typeof d.text === 'string' && typeof d.title === 'string')
    && (s.context === null || (typeof s.context === 'object' && typeof s.context.markdown === 'string')));
}
