import './legacy-env.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BRAND, LEGACY, type Brand } from './brand.js';
import { registerRoot, writeBytes } from './secure/vault-fs.js';

/** Root of all local Shrugbit state. Override with SHRUGBIT_HOME (tests, demo). */
export function shrugbitHome(): string {
  return process.env.SHRUGBIT_HOME ?? defaultHome();
}

/** A folder that has been used as a vault: it holds the notes folder or the encryption settings. */
function holdsVault(dir: string): boolean {
  return fs.existsSync(path.join(dir, 'context')) || fs.existsSync(path.join(dir, 'vault.json'));
}

/**
 * The data folder when SHRUGBIT_HOME is not set: a dot-folder named after the product in the home folder. After a rename,
 * the vault made under an earlier name keeps opening: while the folder under today's name holds no vault and one under
 * an earlier name does, the earlier one is used. Holding a vault means having notes or encryption settings, so a new
 * folder that something else created on the way (an empty one, or one with only the feed database) does not hide the
 * person's vault. Nothing is moved or copied.
 */
export function defaultHome(home: string = os.homedir(), brand: Brand = BRAND, legacy: readonly Brand[] = LEGACY): string {
  const current = path.join(home, `.${brand.slug}`);
  if (holdsVault(current)) return current;
  for (const b of legacy) {
    const earlier = path.join(home, `.${b.slug}`);
    if (holdsVault(earlier)) return earlier;
  }
  return current;
}

/**
 * For other files named after the product (a list kept in the home folder, for example): today's path, or an earlier
 * name's path while only that one exists. `build` turns a short name into the full path.
 */
export function legacyAwarePath(build: (slug: string) => string, brand: Brand = BRAND, legacy: readonly Brand[] = LEGACY): string {
  const current = build(brand.slug);
  if (fs.existsSync(current)) return current;
  for (const b of legacy) {
    const earlier = build(b.slug);
    if (fs.existsSync(earlier)) return earlier;
  }
  return current;
}

export interface HomePaths {
  root: string;
  context: string;
  trash: string;
  inbox: string;
  grants: string;
  accessLog: string;
  market: string;
  issuer: string;
}

export function homePaths(root = shrugbitHome()): HomePaths {
  registerRoot(root);
  return {
    root,
    context: path.join(root, 'context'),
    trash: path.join(root, 'trash'),
    inbox: path.join(root, 'inbox'),
    grants: path.join(root, 'grants.json'),
    accessLog: path.join(root, 'access-log.jsonl'),
    market: path.join(root, 'market-private.json'),
    issuer: path.join(root, 'demo-issuer.json'),
  };
}

export function ensureHome(root = shrugbitHome()): HomePaths {
  const p = homePaths(root);
  for (const dir of [p.root, p.context, p.trash, p.inbox]) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  return p;
}

/**
 * Write a file readable only by the owner, atomically, and sealed when the vault is encrypted. Flushed to the drive
 * unless `durable: false` (bulk work that can be redone, such as an import that can be run again from its file).
 */
export function writePrivate(file: string, data: string | Uint8Array, opts: { durable?: boolean } = {}): void {
  writeBytes(file, data, opts);
}
