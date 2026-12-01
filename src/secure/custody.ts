/**
 * Who holds the keys when the vault runs on a server someone else owns (2026-10-31).
 * The server keeps a locked vault and nothing that opens it. The person lends it the key, for a time:
 *  - A lease. An open vault closes by itself when its time runs out, and the person opens it again with a passphrase or a passkey.
 *  - A passkey (Face ID, a fingerprint) can open it: the key that unwraps the vault comes out of the person's device (WebAuthn PRF)
 *    and is never stored on the server. Adding one takes the passphrase, typed then and there.
 *  - A panic code. Typed on any browser, with no sign-in, it stops every app and closes the vault. It cannot open anything.
 *  - With SHRUGBIT_HARD_LOCK (the server kit sets it), closing ends the process, so what it read leaves memory with it, and it starts again locked.
 *
 * The limit, stated so nobody relies on more: while the vault is open, someone with root on the machine, the hosting company
 * included, can read its memory. Everything here narrows when that can happen and how much it gets. Only a confidential VM, or
 * keeping the vault on your own computer, takes that away.
 *
 * Kept beside the vault folder, readable while it is locked; it holds hashes and public keys, nothing about the person.
 */
import path from 'node:path';
import fs from 'node:fs';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { writeFileAtomic } from './vault-fs.js';
import { steadyNow } from './steady-clock.js';

export interface PasskeyRecord { id: string; jwk: Record<string, string>; counter: number; name: string; created: string }
/** Touch ID on this Mac (touchid.ts): a blob only this Mac's chip can use, and the public half of the agreement. Neither opens anything alone. */
export interface EnclaveRecord { id: string; blob: string; peer: string; guard: 'fingerprint' | 'password'; created: string }
export interface Custody { v: 1; leaseHours: number | null; panic: string | null; salt: string; passkeys: PasskeyRecord[]; enclaves?: EnclaveRecord[]; closeOnSleep?: boolean; damaged?: true }

export const LEASE_CHOICES: ReadonlyArray<number | null> = [1, 8, 24, 168, null];
/** On a server, until the person says otherwise: a day. */
export const DEFAULT_LEASE_HOURS = 24;
export const custodyFile = (root: string) => `${path.resolve(root)}.custody.json`;

/**
 * A file that is there and cannot be read or understood keeps the strictest answer: the shortest time open, closed when the computer
 * sleeps, no passkeys, no Touch ID, no panic code, and it is never saved over (green audit A5-1, 2026-11-28). Until then an unreadable
 * file read as "no time limit, no close on sleep" on this Mac, the two protections the person set, and turning close-on-sleep on wrote a
 * fresh file over it, erasing the panic code, the time limit and the Touch ID records for good. Only a missing file is a fresh start.
 */
export function readCustody(root: string, onServer: boolean): Custody {
  const blank = (): Custody => ({ v: 1, leaseHours: onServer ? DEFAULT_LEASE_HOURS : null, panic: null, salt: randomBytes(32).toString('base64url'), passkeys: [] });
  const shortest = Math.min(...LEASE_CHOICES.filter((x): x is number => x !== null));
  const damaged = (): Custody => ({ v: 1, leaseHours: shortest, panic: null, salt: '', passkeys: [], enclaves: [], closeOnSleep: true, damaged: true });
  let raw: string;
  try { raw = fs.readFileSync(custodyFile(root), 'utf8'); } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return damaged();
    // ENOENT through a link to nothing is damage too: something is at that name.
    try { fs.lstatSync(custodyFile(root)); return damaged(); } catch { return blank(); }
  }
  try {
    const j = JSON.parse(raw) as Custody;
    if (j?.v !== 1 || !Array.isArray(j.passkeys) || typeof j.salt !== 'string') throw new Error('shape');
    // A lease that is not a time (missing, text, "never", an object, zero or less) or longer than the longest choice is the default
    // lease, never "no end" (audit 2026-11-19, ST-2: now + NaN never came, so the vault stayed open for good while its page said it
    // closes by itself). A shorter one is kept: it only closes the vault sooner.
    const h: unknown = j.leaseHours;
    const longest = Math.max(...LEASE_CHOICES.filter((x): x is number => x !== null));
    if (!(h === null || (typeof h === 'number' && Number.isFinite(h) && h > 0 && h <= longest))) return { ...j, leaseHours: onServer ? DEFAULT_LEASE_HOURS : null };
    return j;
  } catch {
    return damaged();
  }
}
/**
 * What the passkey sign-in is told while the file above is damaged (R4B-2, 2026-11-28): an empty salt told a stranger so in one request.
 * The same length and alphabet as a real one, and the same at every call and after a restart: keyed with the vault record's recovery
 * wrap (kept on this computer, never served; only a new recovery key changes it). With no record to read, a key of this process alone.
 * Limit: someone who noted the real salt earlier sees that it is another one.
 */
let decoyKey: string | null = null;
export function decoySalt(root: string): string {
  let key = '';
  try {
    const j = JSON.parse(fs.readFileSync(path.join(path.resolve(root), 'vault.json'), 'utf8')) as { wraps: Array<{ type: string }> };
    const w = j.wraps.find(x => x.type === 'recovery') ?? j.wraps[0];
    if (w) key = JSON.stringify(w);
  } catch { /* below */ }
  if (!key) key = decoyKey ??= randomBytes(32).toString('base64url');
  return createHmac('sha256', key).update(`shrugbit-custody-decoy-salt-v1\u0000${path.resolve(root)}`).digest('base64url');
}
export function saveCustody(root: string, c: Custody): void {
  if (!c.salt || c.damaged) throw new Error('The key settings file beside the vault cannot be read. Restore it or remove it, then try again.');
  writeFileAtomic(custodyFile(root), JSON.stringify(c), { durable: true });
}

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
/** 16 characters from an alphabet with no look-alikes: about 79 bits. Shown once, kept only as a hash. */
export function newPanicCode(): { code: string; hash: string } {
  let out = '';
  while (out.length < 16) { const b = randomBytes(1)[0]; if (b < 248) out += ALPHABET[b % 31]; }
  return { code: `${out.slice(0, 4)}-${out.slice(4, 8)}-${out.slice(8, 12)}-${out.slice(12)}`, hash: sha(out) };
}
export function panicMatches(typed: unknown, hash: string | null): boolean {
  if (!hash || typeof typed !== 'string') return false;
  const norm = typed.slice(0, 100).toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (norm.length !== 16) return false;
  return timingSafeEqual(Buffer.from(sha(norm), 'hex'), Buffer.from(hash, 'hex'));
}

/**
 * One-time challenges for passkeys: two minutes, used once.
 * Stateless (green audit G-1, 2026-11-28): a challenge carries its own issue time and a keyed tag (HMAC under a key made when the
 * server starts and kept only in memory), so there is no table of waiting challenges. Until then the server kept at most 64 and
 * dropped the oldest, so anyone with no sign-in could ask for 64 and push out the owner's own challenge while they were doing Face ID:
 * the owner's right answer was refused and charged to their browser's count. Now nobody's requests can change whether another
 * person's challenge is good. "Used once" is kept by remembering spent challenges, and only a challenge whose answer was correctly
 * signed (or, when adding a passkey, sent inside a signed-in session) is spent, so a stranger cannot fill that list either; it
 * forgets each one when it would have gone stale anyway.
 */
export class Challenges {
  private key = randomBytes(32);
  private spent = new Map<string, number>();
  private tag(head: Buffer): Buffer { return createHmac('sha256', this.key).update(head).digest().subarray(0, 16); }
  issue(now = steadyNow()): string {
    const head = Buffer.alloc(24);
    randomBytes(16).copy(head, 0);
    head.writeDoubleBE(now, 16);
    return Buffer.concat([head, this.tag(head)]).toString('base64url');
  }
  /** Issued here, not yet two minutes old, and not used. Changes nothing. */
  fresh(c: unknown, now = steadyNow()): boolean {
    if (typeof c !== 'string' || c.length !== 54) return false;
    const b = Buffer.from(c, 'base64url');
    if (b.length !== 40 || b.toString('base64url') !== c) return false;
    if (!timingSafeEqual(this.tag(b.subarray(0, 24)), b.subarray(24))) return false;
    const t = b.readDoubleBE(16);
    if (!Number.isFinite(t) || t > now || now - t > 120_000) return false;
    return !this.spent.has(c);
  }
  /** Marks a fresh challenge used: true once. Call it only after the answer proved its sender (see above). */
  spend(c: unknown, now = steadyNow()): boolean {
    if (!this.fresh(c, now)) return false;
    for (const [k, t] of this.spent) if (now - t > 120_000) this.spent.delete(k);
    this.spent.set(c as string, Buffer.from(c as string, 'base64url').readDoubleBE(16));
    return true;
  }
  /** Takes the challenge in an answer: true once, if it was issued here and is still fresh. */
  take(c: unknown, now = steadyNow()): boolean { return this.spend(c, now); }
}

/** When the open vault's time runs out. Starts when the person opens it. */
export class KeyLease {
  ends: number | null = null;
  start(hours: number | null, now = steadyNow()): void {
    // A number that is not a usable time (NaN, Infinity, zero or less) is the default lease, so the end always comes (ST-2).
    const h = hours !== null && !(Number.isFinite(hours) && hours > 0) ? DEFAULT_LEASE_HOURS : hours;
    this.ends = h === null ? null : now + h * 3_600_000;
  }
  clear(): void { this.ends = null; }
  due(now = steadyNow()): boolean { return this.ends !== null && now >= this.ends; }
}
