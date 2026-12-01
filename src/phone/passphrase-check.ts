/**
 * Whether a typed secret is this vault's passphrase, checked without touching the vault (phone mode, 2026-10-27).
 *
 * Remote mode signs its owner in with `unlockForChanges`, which also unlocks the vault, keeps the data key for the session
 * and removes the lock mark every Shrugbit process obeys. On a person's own Mac that would be wrong twice: a sign-in from the
 * internet must never open a vault the person locked, and a lock made by "Lock everything" while a sign-in was being checked
 * (the check takes a moment by design) would be undone for every process. So phone mode only checks: it reads the vault's
 * settings file, tries the passphrase wraps (never the recovery key, which is not typed on a phone), compares the key check,
 * and wipes what it derived. Nothing is unlocked, written or remembered.
 *
 * Fail closed: a settings file that cannot be read or does not look like an encrypted vault's means "no".
 */
import fs from 'node:fs';
import path from 'node:path';
import { deriveKeys, keyCheck, unwrapDataKey, wipe, type Wrap } from '../secure/crypto.js';

export function passphraseOpens(root: string, secret: string): boolean {
  if (typeof secret !== 'string' || !secret || secret.length > 500) return false;
  let meta: { format?: unknown; encrypted?: unknown; id?: unknown; keyCheck?: unknown; wraps?: unknown };
  try { meta = JSON.parse(fs.readFileSync(path.join(root, 'vault.json'), 'utf8')); } catch { return false; }
  if (!meta || meta.format !== 'shrugbit-vault' || meta.encrypted !== true || typeof meta.id !== 'string' || typeof meta.keyCheck !== 'string' || !Array.isArray(meta.wraps)) return false;
  const wraps = (meta.wraps as Wrap[]).filter(w => w && typeof w === 'object' && w.type === 'passphrase');
  if (!wraps.length) return false;
  const dk = unwrapDataKey(wraps, meta.id, secret);
  if (!dk) return false;
  const keys = deriveKeys(dk, meta.id);
  try { return keyCheck(keys) === meta.keyCheck; } finally { dk.fill(0); wipe(keys); }
}
