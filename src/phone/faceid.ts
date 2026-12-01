/**
 * Face ID on the phone (2026-11-20): approving a new app connection with a passkey instead of typing the vault passphrase.
 *
 * What it is. A passkey made on the person's phone for this Mac's public address (the relying party is that address's name), with
 * userVerification required, which on an iPhone is Face ID or the phone's code. The passkey is made by the person present at the Mac:
 * on the Mac they press "Add Face ID for a phone" and prove it is them (Touch ID, or the passphrase where Touch ID is off); the Mac
 * shows a one-time setup code; the phone's browser, at the public address, makes the passkey after that code. A passkey cannot be
 * made for another address's name from the Mac's own page, so the ceremony has to run on the phone.
 *
 * What it replaces. Only the typed passphrase at the approval page. The pairing code still has to be typed, because it is what
 * proves the person pressed "Allow a new connection" on the Mac a moment ago, and the window, the counts of wrong tries and the log
 * work as before. It opens nothing and unlocks nothing: like passphrase-check.ts, it only says yes or no.
 *
 * Kept beside the vault folder (readable while locked, like the custody file): public keys, names and counters; nothing secret and
 * nothing about the person. Fail closed: a file that cannot be read means no passkey is honoured and none is added; a passkey made
 * for another address (the Mac was renamed in Tailscale) is listed but never answers; every challenge is single use and short-lived.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { writeFileAtomic } from '../secure/vault-fs.js';
import { withFileLock } from '../sentinel/chain.js';
import { steadyNow } from '../secure/steady-clock.js';
import { WebAuthnError, b64u, checkAssertion, checkRegistration } from '../secure/webauthn.js';

export interface PhonePasskey { id: string; jwk: Record<string, string>; counter: number; name: string; created: string; rpId: string; lastUsed: string | null }
export const MAX_PHONE_PASSKEYS = 4;
/** The setup code lives five minutes, takes five wrong tries, and is used once. */
export const ENROLL_MS = 5 * 60_000;
export const ENROLL_TRIES = 5;
/** A challenge (setup or approval) lives two minutes and is used once. */
export const CHALLENGE_MS = 120_000;
export const faceidFile = (root: string) => `${path.resolve(root)}.phone-passkeys.json`;

export interface PhoneFaceIdView {
  /** False when the file beside the vault cannot be read: nothing is honoured or added until the person repairs it. */
  readable: boolean;
  passkeys: Array<{ id: string; name: string; created: string; lastUsed: string | null; /** True when it was made for another address than this one's: it cannot answer. */ stale: boolean }>;
  /** A setup in progress: the code to type on the phone, shown on this Mac only. */
  enrolling: { code: string; until: string; name: string } | null;
}

interface Pending { code: string; name: string; until: number; wrong: number; challenge: { value: string; at: number; userId: string } | null }
type Read = { ok: true; passkeys: PhonePasskey[] } | { ok: false };

function read(root: string): Read {
  let raw: string;
  try { raw = fs.readFileSync(faceidFile(root), 'utf8'); } catch (e) { return (e as NodeJS.ErrnoException).code === 'ENOENT' ? { ok: true, passkeys: [] } : { ok: false }; }
  try {
    const j = JSON.parse(raw) as { v?: unknown; passkeys?: unknown };
    if (j?.v !== 1 || !Array.isArray(j.passkeys)) return { ok: false };
    const out: PhonePasskey[] = [];
    for (const k of j.passkeys as Array<Partial<PhonePasskey>>) {
      if (!k || typeof k.id !== 'string' || !k.id || typeof k.name !== 'string' || typeof k.created !== 'string' || typeof k.rpId !== 'string' || !k.jwk || typeof k.jwk !== 'object' || typeof k.jwk.kty !== 'string' || !Number.isInteger(k.counter) || (k.counter as number) < 0) return { ok: false };
      out.push({ id: k.id, jwk: k.jwk, counter: k.counter as number, name: k.name, created: k.created, rpId: k.rpId, lastUsed: typeof k.lastUsed === 'string' ? k.lastUsed : null });
    }
    return { ok: true, passkeys: out };
  } catch { return { ok: false }; }
}

const clean = (s: unknown) => (typeof s === 'string' ? s : '').replace(/[^\p{L}\p{N} ._'-]/gu, '').slice(0, 40).trim();
const same = (a: string, b: string) => { const x = createHash('sha256').update(a).digest(); const y = createHash('sha256').update(b).digest(); return timingSafeEqual(x, y); };

const NOT_THE_CODE = 'That is not the setup code shown on your Mac, or no Face ID setup is waiting. On your Mac, open Shrugbit, go to Phone, and press "Add Face ID for a phone".';

export class PhoneFaceId {
  private origin: URL | null = null;
  private pending: Pending | null = null;
  /**
   * Approval challenges are kept nowhere until one is answered (green audit G-3, 2026-11-28): each is a random part, its time and an
   * HMAC over both and the request it is for, with a key that lives in memory and is replaced by reset(). Before, every begin stored a
   * challenge in a table of 64 that anyone in the window could fill, pushing out the person's own. Only an answered challenge is
   * remembered (so it works once), and answers arrive only after the pairing code (approval) or a live ask link (ask-link.ts).
   */
  private challengeKey = randomBytes(32);
  private answered = new Map<string, number>();
  private readonly now: () => number;

  constructor(private readonly root: string, private readonly o: { now?: () => number; log?: (line: string, outcome: 'ok' | 'denied') => void } = {}) {
    this.now = o.now ?? steadyNow;
  }

  /** The public address, once phone access is ready; null when it is not. Setting it to null forgets any setup and every challenge. */
  setOrigin(publicUrl: string | null): void {
    this.origin = publicUrl ? new URL(publicUrl) : null;
    if (!this.origin) this.reset();
  }

  /** Forgets a setup in progress and every waiting challenge (phone access stopped, or the vault locked). */
  reset(): void { this.pending = null; this.challengeKey = randomBytes(32); this.answered.clear(); }

  private get rpId(): string | null { return this.origin ? this.origin.hostname : null; }
  private log(line: string, outcome: 'ok' | 'denied' = 'ok') { try { this.o.log?.(line, outcome); } catch { /* the log is the person's, never a reason to stop */ } }

  // ---- the Mac's side: the person present ----

  view(): PhoneFaceIdView {
    const r = read(this.root);
    const rp = this.rpId;
    const p = this.live();
    return {
      readable: r.ok,
      passkeys: r.ok ? r.passkeys.map(k => ({ id: k.id, name: k.name, created: k.created, lastUsed: k.lastUsed, stale: !rp || k.rpId !== rp })) : [],
      enrolling: p ? { code: `${p.code.slice(0, 4)} ${p.code.slice(4)}`, until: new Date(p.until).toISOString(), name: p.name } : null,
    };
  }

  private live() {
    if (this.pending && this.now() >= this.pending.until) this.pending = null;
    return this.pending;
  }

  /** The person proved it is them on the Mac: a setup code for one phone. Replaces any earlier unused one. */
  startEnroll(name: unknown): { code: string; until: string; name: string } {
    if (!this.origin) throw new FaceIdError(409, 'Turn on phone access first: the phone makes its Face ID passkey for this Mac\'s public address.');
    const r = read(this.root);
    if (!r.ok) throw new FaceIdError(503, 'Shrugbit cannot read its list of phone Face ID passkeys (the file beside the vault is damaged), so none was added. Restore that file from a backup or remove it, then try again.');
    if (r.passkeys.length >= MAX_PHONE_PASSKEYS) throw new FaceIdError(400, `Four phones is the most. Remove one first.`);
    const n = clean(name) || 'My phone';
    if (r.passkeys.some(k => k.name.toLowerCase() === n.toLowerCase())) throw new FaceIdError(400, `A phone named "${n}" already has Face ID. Pick another name, or remove that one first.`);
    this.pending = { code: String(randomInt(0, 100_000_000)).padStart(8, '0'), name: n, until: this.now() + ENROLL_MS, wrong: 0, challenge: null };
    this.log(`phone access: Face ID setup code made for a new phone called "${n}", good for 5 minutes`);
    return { code: this.pending.code, until: new Date(this.pending.until).toISOString(), name: n };
  }

  cancelEnroll(): void { if (this.pending) { this.pending = null; this.log('phone access: Face ID setup cancelled'); } }

  remove(id: unknown): string {
    // Read and write under one lock every Shrugbit process honours (green audit PH-4, 2026-11-28): a second process that
    // changes the list between this read and this write is never overwritten. A lock that cannot be taken changes nothing.
    try {
      return this.locked(() => {
        const r = read(this.root);
        if (!r.ok) throw new FaceIdError(503, 'Shrugbit cannot read its list of phone Face ID passkeys (the file beside the vault is damaged). Restore that file from a backup or remove it.');
        const k = typeof id === 'string' ? r.passkeys.find(x => x.id === id) : undefined;
        if (!k) throw new FaceIdError(404, 'That phone is not in the list.');
        this.save(r.passkeys.filter(x => x.id !== k.id));
        // A challenge already issued for it dies with it: the passkey is looked up again when the answer arrives, and it is gone.
        this.log(`phone access: Face ID removed for "${k.name}"`);
        return k.name;
      });
    } catch (e) { if (e instanceof FaceIdError) throw e; throw new FaceIdError(503, 'The Face ID list is busy in another Shrugbit process, so nothing was changed. Try again in a moment.'); }
  }

  /** Runs `fn` holding the lock file for the passkey list (see PH-4). */
  private locked<R>(fn: () => R): R {
    return withFileLock(`${faceidFile(this.root)}.lock`, fn, 'the Face ID list is busy in another Shrugbit process; try again');
  }

  private save(passkeys: PhonePasskey[]): void {
    writeFileAtomic(faceidFile(this.root), JSON.stringify({ v: 1, passkeys }), { durable: true });
  }

  // ---- the phone's side, setup ----

  /** The name of the phone being set up while a setup code is waiting (the phone's setup page is shown only then), else null. */
  enrollingName(): string | null { return this.origin ? this.live()?.name ?? null : null; }

  private checkCode(code: unknown): Pending {
    const p = this.live();
    // One answer whether or not a setup waits (night audit A-4, 2026-11-27): a stranger with the public address learns nothing about the Mac.
    if (!this.origin || !p) throw new FaceIdError(403, NOT_THE_CODE);
    const typed = typeof code === 'string' ? code.replace(/[\s-]/g, '') : '';
    if (!/^\d{8}$/.test(typed) || !same(typed, p.code)) {
      p.wrong++;
      if (p.wrong >= ENROLL_TRIES) { this.pending = null; this.log('phone access: the Face ID setup code was used up by wrong tries; make a new one on the Mac', 'denied'); throw new FaceIdError(403, 'Too many wrong codes. The setup code was cancelled: make a new one on your Mac.'); }
      throw new FaceIdError(403, NOT_THE_CODE);
    }
    return p;
  }

  beginEnroll(code: unknown): { challenge: string; rpId: string; rpName: string; userId: string; name: string; exclude: string[] } {
    const p = this.checkCode(code);
    const r = read(this.root);
    if (!r.ok) throw new FaceIdError(503, 'Shrugbit cannot read its list of phone Face ID passkeys, so none was added.');
    const challenge = { value: randomBytes(32).toString('base64url'), at: this.now(), userId: b64u(randomBytes(16)) };
    p.challenge = challenge;
    return { challenge: challenge.value, rpId: this.rpId!, rpName: 'Shrugbit on my Mac', userId: challenge.userId, name: p.name, exclude: r.passkeys.map(k => k.id) };
  }

  finishEnroll(code: unknown, a: { challenge?: unknown; attestationObject?: unknown; clientDataJSON?: unknown }): string {
    const p = this.checkCode(code);
    const c = p.challenge;
    // Single use: taken before anything is checked, so a failed answer needs a new begin.
    p.challenge = null;
    if (!c || typeof a.challenge !== 'string' || !same(a.challenge, c.value) || this.now() - c.at > CHALLENGE_MS) throw new FaceIdError(400, 'That took too long, or was not the request made a moment ago. Press Set up Face ID again.');
    const r = read(this.root);
    if (!r.ok) throw new FaceIdError(503, 'Shrugbit cannot read its list of phone Face ID passkeys, so none was added.');
    if (r.passkeys.length >= MAX_PHONE_PASSKEYS) throw new FaceIdError(400, 'Four phones is the most. Remove one on the Mac first.');
    let made: ReturnType<typeof checkRegistration>;
    try { made = checkRegistration({ attestationObject: a.attestationObject, clientDataJSON: a.clientDataJSON, challenge: c.value, origin: this.origin!.origin, rpId: this.rpId! }); }
    catch (e) { if (e instanceof WebAuthnError) throw new FaceIdError(400, `Face ID was not set up: ${e.message}.`); throw e; }
    // Read again and written under the lock (PH-4, referee F3 2026-11-28): a phone removed by another process since the read above is
    // never written back by this one. A lock that cannot be taken adds nothing.
    try {
      this.locked(() => {
        const r2 = read(this.root);
        if (!r2.ok) throw new FaceIdError(503, 'Shrugbit cannot read its list of phone Face ID passkeys, so none was added.');
        if (r2.passkeys.length >= MAX_PHONE_PASSKEYS) throw new FaceIdError(400, 'Four phones is the most. Remove one on the Mac first.');
        if (r2.passkeys.some(k => k.id === made.id)) throw new FaceIdError(400, 'This phone already has Face ID here.');
        this.save([...r2.passkeys, { id: made.id, jwk: made.jwk, counter: made.counter, name: p.name, created: new Date().toISOString(), rpId: this.rpId!, lastUsed: null }]);
      });
    } catch (e) { if (e instanceof FaceIdError) throw e; throw new FaceIdError(503, 'The Face ID list is busy in another Shrugbit process, so no phone was added. Try again in a moment.'); }
    this.pending = null;
    this.log(`phone access: Face ID added for "${p.name}"`);
    return p.name;
  }

  // ---- the phone's side, approving ----

  /** Whether the approval page should offer Face ID: a passkey made for this address exists and the list can be read. */
  usable(): boolean {
    const r = read(this.root);
    return !!this.origin && r.ok && r.passkeys.some(k => k.rpId === this.rpId);
  }

  /** A challenge for one approval request (`binding` names the app, its address and its request): null when Face ID cannot be used. */
  beginApproval(binding: string): { challenge: string; rpId: string; allow: never[] } | null {
    const r = read(this.root);
    if (!this.origin || !r.ok) return null;
    const mine = r.passkeys.filter(k => k.rpId === this.rpId);
    if (!mine.length) return null;
    const challenge = this.makeChallenge(binding, this.now());
    // No passkey ids (green audit G-2, 2026-11-28): whoever asks has shown no pairing code yet, and the ids told a stranger how many phones
    // have Face ID and a stable id for each. The phone finds its own passkey for this address (passkeys on a phone are discoverable).
    return { challenge, rpId: this.rpId!, allow: [] };
  }

  /**
   * A challenge of exactly the same form when no phone can answer (green audit G-2 and G-3): the door sends it so that its answer does not
   * show whether Face ID is set up. Nothing is kept; any answer to it is refused (no passkey matches).
   */
  decoyChallenge(binding: string): string { return this.makeChallenge(binding, this.now()); }

  /** A challenge: 16 random bytes, the time (8 bytes), and an HMAC over both and the request (32 bytes), base64url. */
  private makeChallenge(binding: string, at: number): string {
    const head = Buffer.alloc(24);
    randomBytes(16).copy(head, 0);
    head.writeBigUInt64BE(BigInt(Math.max(0, Math.floor(at))), 16);
    return Buffer.concat([head, this.mac(head, binding)]).toString('base64url');
  }
  private mac(head: Buffer, binding: string): Buffer { return createHmac('sha256', this.challengeKey).update(head).update('\0').update(binding).digest(); }
  /** The time inside a challenge of this form, or null; whether it was made here is checked by signs(). */
  private readChallenge(ch: string): { at: number } | null {
    if (!/^[A-Za-z0-9_-]{75}$/.test(ch)) return null;
    const b = Buffer.from(ch, 'base64url');
    if (b.length !== 56) return null;
    return { at: Number(b.readBigUInt64BE(16)) };
  }
  /** True only when this challenge was made here, with the current key, for this very request. */
  private signs(ch: string, binding: string): boolean {
    const b = Buffer.from(ch, 'base64url');
    const want = this.mac(b.subarray(0, 24), binding);
    return timingSafeEqual(b.subarray(24), want);
  }

  /**
   * An approval answered. Returns the phone's name, or why not. Every check refuses: the challenge must be one made here, once, within two
   * minutes, for this very request; the passkey must be listed and made for this address; the answer must name this address, carry user
   * verification (Face ID or the phone's code), count up, and be signed by the key. A counter that cannot be saved refuses too.
   */
  verifyApproval(a: unknown, binding: string): { ok: true; name: string } | { ok: false; why: string } {
    const no = (why: string) => ({ ok: false as const, why });
    if (!this.origin) return no('Face ID is not available now.');
    if (!a || typeof a !== 'object' || Array.isArray(a)) return no('That was not a Face ID answer.');
    const x = a as Record<string, unknown>;
    const ch = typeof x.challenge === 'string' ? x.challenge : '';
    const t = this.now();
    for (const [k, at] of this.answered) if (t - at > CHALLENGE_MS) this.answered.delete(k);
    const made = this.readChallenge(ch);
    if (!made) return no('That took too long. Try Face ID again.');
    // Any answer, right or wrong, uses the challenge up, as before: one tried for another request cannot approve its own afterwards.
    // Answers arrive only after the pairing code or a live ask link, so strangers cannot fill this; entries go after two minutes.
    const used = this.answered.has(ch);
    this.answered.set(ch, t);
    if (used || t - made.at > CHALLENGE_MS || made.at > t) return no('That took too long. Try Face ID again.');
    if (!this.signs(ch, binding)) return no('That Face ID answer was for another request.');
    const r = read(this.root);
    if (!r.ok) return no('Shrugbit cannot read its Face ID list.');
    const k = typeof x.id === 'string' ? r.passkeys.find(p => p.id === x.id) : undefined;
    if (!k) return no('That passkey is not one you added on your Mac.');
    if (k.rpId !== this.rpId) return no('That passkey was made for another address.');
    let counter: number;
    try {
      counter = checkAssertion({ authenticatorData: x.authenticatorData, clientDataJSON: x.clientDataJSON, signature: x.signature, challenge: ch, origin: this.origin.origin, rpId: this.rpId!, jwk: k.jwk, counter: k.counter });
    } catch (e) {
      if (e instanceof WebAuthnError) return no(`Face ID did not check out: ${e.message}.`);
      return no('Face ID did not check out.');
    }
    // The list is read again under the lock before the count is written back: a phone removed (or added) by another process since
    // the read above stays as that process left it, and a passkey removed meanwhile is not approved (green audit PH-4, 2026-11-28).
    try {
      const again = this.locked((): boolean => {
        const r2 = read(this.root);
        if (!r2.ok || !r2.passkeys.some(p => p.id === k.id)) return false;
        this.save(r2.passkeys.map(p => (p.id === k.id ? { ...p, counter, lastUsed: new Date().toISOString() } : p)));
        return true;
      });
      if (!again) return no('That passkey is not one you added on your Mac.');
    }
    catch { return no('Shrugbit could not save the Face ID count, so it did not approve.'); }
    return { ok: true, name: k.name };
  }
}

export class FaceIdError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/** What an approval request is, boiled down: the app, where it returns, its challenge, its state and the resource. A challenge made for one cannot approve another. */
export function approvalBinding(c: { clientId: string; redirectUri: string; codeChallenge: string; state: string; resource: string }): string {
  return createHash('sha256').update(JSON.stringify([c.clientId, c.redirectUri, c.codeChallenge, c.state, c.resource])).digest('hex');
}
