/**
 * Setting up a vault on a rented server with no terminal (2026-10-21).
 *
 * The one-paste server setup (deploy/setup-server.sh, run by deploy/cloud-init.yaml at first boot) makes a one-time setup
 * code, shows it on the server's console (every provider's web console shows that screen) and keeps it in a file only root
 * can read. Shrugbit is given only the code's SHA-256 (SHRUGBIT_SETUP_CODE_SHA256), never the code. Until a passphrase is set,
 * the vault serves one page: type the code, choose the passphrase. Then the setup page is gone for good.
 *
 * Fail closed, everywhere: no code (or a malformed one) means no setup page; a wrong code is counted and rate-limited; the
 * page answers only requests that arrived over HTTPS; a vault that is already encrypted, or that was ever set up (a marker
 * file beside it), never shows the page again; a marker that cannot be checked counts as set up.
 *
 * `initVault` is the one way a server vault gets its first passphrase: `shrugbit vault-init` (the manual route, over SSH) and
 * the setup page both use it, so both refuse a weak passphrase the same way.
 */
import fs from 'node:fs';
import path from 'node:path';
import type http from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import { encryptVault, vaultStatus, writeFileAtomic } from './vault-fs.js';
import { stampNow, stillCounts, type Stamp } from './steady-clock.js';
import { weakPassphrase } from './passphrase.js';
import { addressKey } from './address-key.js';
export { addressKey };
import { sqliteSnapshot } from '../understand/store.js';

/** The code's alphabet: no 0/O, 1/I/L, so it can be read off a console screen. 16 of these is about 79 bits. */
export const SETUP_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const SETUP_CODE_LENGTH = 16;
const EMPTY_SHA = createHash('sha256').update('').digest('hex');
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

/** What the person typed, as the code: capitals, letters and digits only ("k7qm-3xrp ..." and "K7QM3XRP..." are the same). */
export function normalizeSetupCode(typed: string): string {
  return typed.slice(0, 200).toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** The stored hash if it is a real SHA-256 of a non-empty code, else null (no code: setup stays closed). */
export function validCodeHash(h: string | undefined | null): string | null {
  const x = (h ?? '').trim().toLowerCase();
  return /^[0-9a-f]{64}$/.test(x) && x !== EMPTY_SHA ? x : null;
}

/** Whether a typed code is the one whose hash the server was given. Constant time; a code of the wrong length never matches. */
export function setupCodeMatches(typed: string, hash: string | null): boolean {
  if (!hash) return false;
  const code = normalizeSetupCode(typed);
  if (code.length !== SETUP_CODE_LENGTH) return false;
  return timingSafeEqual(Buffer.from(sha(code), 'hex'), Buffer.from(hash, 'hex'));
}

/** Kept beside the vault folder (like the trusted-devices file): readable before the vault is unlocked. */
export const setupMarker = (root: string) => `${path.resolve(root)}.setup-done`;

/** Which text of the server tier's risks (docs/RISKS.md, src/ui/risks.ts) the person accepted at setup. */
export const RISKS_VERSION = '2026-10-31';

/** Whether this vault was ever set up. A marker that cannot be checked (anything but "not there") counts as set up. */
export function setupDone(root: string): boolean {
  try { fs.statSync(setupMarker(root)); return true; } catch (e) { return (e as NodeJS.ErrnoException).code !== 'ENOENT'; }
}

export function markSetupDone(root: string, now = new Date()): void {
  // The person read the server tier's risks and ticked the box: that is the only way setup gets this far.
  writeFileAtomic(setupMarker(root), JSON.stringify({ setUp: now.toISOString(), risksAccepted: RISKS_VERSION }));
}

export class SetupError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/** The first passphrase of a server vault: refuses a vault that is already encrypted and a weak passphrase; returns the recovery key (shown once). */
export function initVault(root: string, passphrase: string): { recoveryKey: string } {
  if (vaultStatus(root).encrypted) throw new SetupError(409, 'This vault already has a passphrase. Nothing changed.');
  const problem = weakPassphrase(passphrase);
  if (problem) throw new SetupError(400, `${problem} Nothing changed.`);
  const r = encryptVault(root, { keychain: false, passphrase, snapshot: sqliteSnapshot });
  return { recoveryKey: r.recoveryKey };
}

/**
 * Wrong setup codes: 10 per 15 minutes from one address, and 100 per 15 minutes from everyone together (so a stranger with
 * many addresses still gets almost nowhere against a 79-bit code). The address is the one Caddy, on this same machine, puts
 * in X-Forwarded-For; if that could be forged, the shared count still holds.
 */
export class SetupLimiter {
  private failures = new Map<string, Stamp[]>();
  private all: Stamp[] = [];
  static readonly PER_SOURCE = 10;
  static readonly TOTAL = 100;
  static readonly WINDOW_MS = 15 * 60_000;

  // A wrong try counts while either the date or the monotonic clock says it is inside the window (src/secure/steady-clock.ts): moving the date forward gives no tries back.
  private prune(now?: number): void {
    this.all = this.all.filter(s => stillCounts(s, SetupLimiter.WINDOW_MS, now));
    for (const [k, v] of this.failures) {
      const f = v.filter(s => stillCounts(s, SetupLimiter.WINDOW_MS, now));
      if (f.length) this.failures.set(k, f); else this.failures.delete(k);
    }
  }
  allowed(source: string, now?: number): boolean {
    this.prune(now);
    return this.all.length < SetupLimiter.TOTAL && (this.failures.get(source)?.length ?? 0) < SetupLimiter.PER_SOURCE;
  }
  failed(source: string, now?: number): void {
    const s = stampNow(now);
    this.all.push(s);
    this.failures.set(source, [...(this.failures.get(source) ?? []), s]);
  }
}

/** The address a request came from, as the HTTPS proxy on this machine reported it (the last X-Forwarded-For entry), as a limit's key. */
export function requestSource(req: http.IncomingMessage): string {
  const xff = String(req.headers['x-forwarded-for'] ?? '').split(',').pop()?.trim() ?? '';
  return /^[0-9a-fA-F.:]{2,45}$/.test(xff) ? addressKey(xff) : 'direct';
}

/** Whether the request reached the proxy over HTTPS. Caddy sets X-Forwarded-Proto itself and ignores one a client sends. */
export const overHttps = (req: http.IncomingMessage) => req.headers['x-forwarded-proto'] === 'https';
