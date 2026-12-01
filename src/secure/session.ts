/**
 * Owner sessions for a vault served from a cloud server (remote mode, SHRUGBIT_PUBLIC_URL set). On this computer the pages
 * are reachable only from this computer and need no sign-in; on a server they are behind an HTTPS proxy, and every page
 * and API call needs a session started with the vault's passphrase.
 *  - Session ids are 32 random bytes, kept only in memory (a restart signs everyone out), sent as a cookie that page
 *    scripts cannot read (HttpOnly), that travels only over HTTPS (Secure) and never with a request another site starts
 *    (SameSite=Strict).
 *  - A session ends after 12 hours unused or 7 days in all.
 *  - Failed sign-ins are counted: after 10 in 15 minutes, sign-in is refused for the rest of the window (the passphrase is
 *    also slow to check by design: Argon2id). A browser that has signed in before carries a device cookie and has its own
 *    count, so a stranger guessing passphrases uses up only the strangers' count and cannot lock the owner out.
 */
import fs from 'node:fs';
import { writeFileAtomic } from './vault-fs.js';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type http from 'node:http';
import { steadyNow, stampNow, stillCounts, type Stamp } from './steady-clock.js';

const IDLE_MS = 12 * 3600_000;
const MAX_MS = 7 * 24 * 3600_000;
export const COOKIE = 'shrugbit_session';

export class Sessions {
  private m = new Map<string, { created: number; seen: number; via: string | null }>();
  private failures = new Map<string, Stamp[]>();

  /** `via` names what started the session (a passkey's id), so removing that passkey ends the sessions it started (green audit H-7). */
  create(now = steadyNow(), via: string | null = null): string {
    const id = randomBytes(32).toString('base64url');
    this.m.set(id, { created: now, seen: now, via });
    return id;
  }

  valid(id: string | null, now = steadyNow()): boolean {
    if (!id) return false;
    // Compared in constant time against each live session, so response timing says nothing about a guessed id.
    let hit: string | null = null;
    const want = Buffer.from(id);
    for (const k of this.m.keys()) { const b = Buffer.from(k); if (b.length === want.length && timingSafeEqual(b, want)) hit = k; }
    if (!hit) return false;
    const s = this.m.get(hit)!;
    if (now - s.seen > IDLE_MS || now - s.created > MAX_MS) { this.m.delete(hit); return false; }
    s.seen = now;
    return true;
  }

  drop(id: string | null): void { if (id) this.m.delete(id); }
  clear(): void { this.m.clear(); }
  /** Ends every session a given passkey started (green audit H-7, 2026-11-28: removing a lost phone's passkey left its sessions reading the vault). */
  endStartedBy(via: string): number {
    let n = 0;
    for (const [k, v] of this.m) if (v.via === via) { this.m.delete(k); n++; }
    return n;
  }
  /** Ends every session but `keep` (a passphrase change: whoever signed in with the old one is signed out; H-7). With no `keep`, all of them. */
  endAllBut(keep: string | null): number {
    let n = 0;
    for (const k of [...this.m.keys()]) if (k !== keep) { this.m.delete(k); n++; }
    return n;
  }

  /** Sign-in attempts left in the current 15-minute window for this count ('unknown', or one known device); call `failed()` after each wrong passphrase. */
  allowed(bucket = 'unknown', now?: number): boolean {
    const f = (this.failures.get(bucket) ?? []).filter(s => stillCounts(s, 15 * 60_000, now));
    this.failures.set(bucket, f);
    return f.length < 10;
  }
  failed(bucket = 'unknown', now?: number): void { this.failures.set(bucket, [...(this.failures.get(bucket) ?? []), stampNow(now)]); }

  /**
   * The one way a secret is tried (2026-11-26, network audit): the try is counted BEFORE the check runs and taken back only
   * if it was right, so no request can be checked without being counted, however its body was timed, and a check that
   * throws stays counted. Paused after 10 wrong in 15 minutes, even for the right secret. The check must be synchronous.
   */
  attempt(bucket: string, check: () => boolean, now?: number): 'paused' | 'wrong' | 'ok' {
    if (!this.allowed(bucket, now)) return 'paused';
    const stamp = stampNow(now);
    this.failures.set(bucket, [...(this.failures.get(bucket) ?? []), stamp]);
    let ok = false;
    try { ok = check() === true; } finally {
      if (ok) this.failures.set(bucket, (this.failures.get(bucket) ?? []).filter(s => s !== stamp));
    }
    return ok ? 'ok' : 'wrong';
  }
}

export const DEVICE_COOKIE = 'shrugbit_device';
const MAX_DEVICES = 20;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

/**
 * Browsers that have signed in before, kept as hashes of a random cookie value in a small file next to the vault (not in
 * it: it must be readable while the vault is locked, and it holds nothing about the person). Only for sign-in counts.
 */
export class TrustedDevices {
  constructor(private file: string) {}
  private load(): string[] {
    try { const j = JSON.parse(fs.readFileSync(this.file, 'utf8')); return Array.isArray(j) ? j.filter((x): x is string => typeof x === 'string' && /^[0-9a-f]{64}$/.test(x)) : []; } catch { return []; }
  }
  /** The count a request's device cookie belongs to, or 'unknown'. */
  bucket(req: http.IncomingMessage): string {
    const id = cookieNamed(req, DEVICE_COOKIE);
    if (!id) return 'unknown';
    const h = sha(id);
    return this.load().includes(h) ? `device:${h.slice(0, 16)}` : 'unknown';
  }
  /** Remembers a new device and returns its cookie value. */
  add(): string {
    const id = randomBytes(32).toString('base64url');
    const list = [...this.load(), sha(id)].slice(-MAX_DEVICES);
    writeFileAtomic(this.file, JSON.stringify(list));
    return id;
  }
}

function cookieNamed(req: http.IncomingMessage, name: string): string | null {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) { const val = v.join('='); return /^[A-Za-z0-9_-]{43}$/.test(val) ? val : null; }
  }
  return null;
}

/** The device cookie goes only to the sign-in call (remote mode's /login; phone mode's approval call). */
export const deviceCookie = (id: string, path = '/login') => `${DEVICE_COOKIE}=${id}; HttpOnly; Secure; SameSite=Strict; Path=${path}; Max-Age=${365 * 24 * 3600}`;

export function cookieOf(req: http.IncomingMessage): string | null {
  const raw = req.headers.cookie ?? '';
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === COOKIE) { const val = v.join('='); return /^[A-Za-z0-9_-]{43}$/.test(val) ? val : null; }
  }
  return null;
}

export const sessionCookie = (id: string) => `${COOKIE}=${id}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${Math.floor(MAX_MS / 1000)}`;
export const clearCookie = () => `${COOKIE}=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0`;
