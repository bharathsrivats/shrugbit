/**
 * Touch ID on this Mac (2026-10-31): the recommended way to open a vault. A key made inside the Secure Enclave, which never leaves it, opens a copy of
 * the vault's data key, and the chip uses it only after a fingerprint. Nothing that opens the vault is left on disk: what is stored is a blob only
 * this chip can use, and that copy of the data key, which that key alone unwraps. A copied disk, a copied folder or a process running as you gets nothing
 * from them without a finger on this Mac's sensor.
 *
 * It needs no Apple account, no Keychain item and no network. mac/shrugbit-touchid.swift does the chip's half.
 *
 * A server has no such thing. A passkey there (Face ID on a phone, Touch ID on a Mac) only answers at the door: while the vault is open the key sits
 * in the server's memory, and every read happens with no finger at all. docs/RISKS.md says so.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { createECDH, createHash, hkdfSync } from 'node:crypto';

export class TouchIdError extends Error {}
export interface EnclaveKey { blob: string; publicKey: string; guard: 'fingerprint' | 'password' }

/** Where the helper is: beside the Mac app's own Node, or built from source. A test names its own. Only ever on a Mac. */
export function touchIdHelper(): string | null {
  const named = process.env.SHRUGBIT_TOUCHID_HELPER;
  if (named !== undefined) return named && fs.existsSync(named) ? named : null;
  if (process.platform !== 'darwin') return null;
  for (const p of [path.join(path.dirname(process.execPath), 'shrugbit-touchid'), path.resolve(import.meta.dirname, '..', '..', 'build', 'mac', 'shrugbit-touchid')]) if (fs.existsSync(p)) return p;
  return null;
}

function run(args: string[], stdin: object | null, timeout: number): Promise<Record<string, unknown>> {
  const helper = touchIdHelper();
  if (!helper) return Promise.reject(new TouchIdError('Touch ID is not available here.'));
  return new Promise((resolve, reject) => {
    const child = execFile(helper, args, { timeout, encoding: 'utf8', maxBuffer: 64 * 1024 }, (err, stdout) => {
      if (err) return reject(new TouchIdError('Touch ID did not answer yes.'));
      try { resolve(JSON.parse(stdout) as Record<string, unknown>); } catch { reject(new TouchIdError('Touch ID gave an answer that could not be read.')); }
    });
    child.stdin?.on('error', () => { /* it has gone; the callback says so */ });
    child.stdin?.end(stdin ? JSON.stringify(stdin) : '');
  });
}

let cached: { at: number; value: { enclave: boolean; fingerprint: boolean } } | null = null;
export async function touchIdStatus(now = Date.now()): Promise<{ enclave: boolean; fingerprint: boolean }> {
  if (cached && now - cached.at < 60_000 && !process.env.SHRUGBIT_TOUCHID_HELPER) return cached.value;
  let value = { enclave: false, fingerprint: false };
  try { const r = await run(['status'], null, 8000); value = { enclave: r.enclave === true, fingerprint: r.fingerprint === true }; } catch { /* not available: nothing is offered */ }
  cached = { at: now, value };
  return value;
}

export async function touchIdEnroll(): Promise<EnclaveKey> {
  const r = await run(['enroll'], null, 15_000);
  if (typeof r.blob !== 'string' || typeof r.publicKey !== 'string' || (r.guard !== 'fingerprint' && r.guard !== 'password')) throw new TouchIdError('The chip gave no key.');
  return { blob: r.blob, publicKey: r.publicKey, guard: r.guard };
}

/** Asks for the finger, up to a minute, and returns the agreed secret. Anything but a yes throws. */
export async function touchIdDerive(blob: string, peer: string, o: { noPrompt?: boolean } = {}): Promise<Buffer> {
  const r = await run(['derive', ...(o.noPrompt ? ['--no-prompt'] : [])], { blob, peer }, 65_000);
  if (typeof r.secret !== 'string') throw new TouchIdError('Touch ID did not answer yes.');
  const s = Buffer.from(r.secret, 'base64');
  if (s.length !== 32) throw new TouchIdError('Touch ID gave an answer that could not be read.');
  return s;
}

/** Our half of the agreement, made once when Touch ID is turned on and then thrown away: its public half is all that is kept. */
export function newPeer(publicKey: string): { peer: string; shared: Buffer } {
  const e = createECDH('prime256v1');
  e.generateKeys();
  const shared = e.computeSecret(Buffer.from(publicKey, 'base64'));
  return { peer: e.getPublicKey().toString('base64'), shared };
}
export const kekFrom = (shared: Buffer, vaultId: string): Buffer => Buffer.from(hkdfSync('sha256', shared, vaultId, 'shrugbit-enclave-kek-v1', 32));
export const enclaveId = (publicKey: string): string => createHash('sha256').update(publicKey).digest('hex').slice(0, 16);
export const enclaveCred = (id: string): string => `enclave:${id}`;
