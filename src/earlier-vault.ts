/**
 * A vault written by an earlier version of this program, under its earlier name, is not readable by this one: the labels inside it
 * (the format tag of vault.json, the sealed-file magic, the note header key, the backup extension) are fixed for good and carry the
 * name the program had when the file was written (docs/DECISIONS.md D13). Nothing here reads such a vault, converts it, moves it or
 * deletes it: it only recognises one and says so in plain words, so a person is not told "wrong passphrase" for a vault that this
 * version cannot open, or shown every note of a plain one as private.
 *
 * Recognised by shape, never by the earlier name: a format tag, a magic, a header key or an extension that has the shape of this
 * program's own but is not this program's. Reads at most the first few hundred bytes of at most 20 notes; text is never kept or shown.
 * A file that cannot be read counts as no marker (no claim is made).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** The one sentence every place says. */
export const EARLIER_VAULT_MESSAGE = 'This vault was made by an earlier version of Shrugbit (under its earlier name). This version cannot open it; open it with the earlier version, or ask for the migration.';

const OWN = { format: 'shrugbit-vault', magic: 'SBE1', header: 'shrugbit', backupExt: 'sbv' } as const;
const MAX_NOTES = 20;
const HEAD = 600;

function headOf(file: string, n: number): Buffer {
  const fd = fs.openSync(file, 'r');
  try { const b = Buffer.alloc(n); const got = fs.readSync(fd, b, 0, n, 0); return b.subarray(0, got); } finally { fs.closeSync(fd); }
}

/** True when this folder holds anything written under another name. */
export function holdsEarlierVault(dir: string): boolean {
  try {
    // 1. The vault's own settings file: a format tag shaped like ours ("<name>-vault") that is not ours.
    try {
      const meta = JSON.parse(fs.readFileSync(path.join(dir, 'vault.json'), 'utf8')) as { format?: unknown };
      if (typeof meta.format === 'string' && /^[a-z][a-z0-9]*-vault$/.test(meta.format) && meta.format !== OWN.format) return true;
    } catch { /* no settings file, or not readable as one */ }
    // 2. Notes: a sealed file whose four-byte magic has our shape (two capitals, E, 1) but is not ours; a plain note whose header block
    // is under another key than ours (the key that holds its share setting).
    const ctx = path.join(dir, 'context');
    let names: string[] = [];
    try { names = fs.readdirSync(ctx).filter(n => !n.startsWith('.') && !n.includes('.tmp-')).sort().slice(0, MAX_NOTES); } catch { names = []; }
    for (const n of names) {
      let head: Buffer;
      try { head = headOf(path.join(ctx, n), HEAD); } catch { continue; }
      const magic = head.subarray(0, 4).toString('latin1');
      if (/^[A-Z]{2}E1$/.test(magic) && magic !== OWN.magic) return true;
      const text = head.toString('utf8');
      if (!text.startsWith('---')) continue;
      // The header block holds both a kind and a share line (ours always did). One key of a site generator's own, such as Hugo's
      // "params: share: true", is not an earlier vault (2026-11-19, EU-2).
      const blocks = [...(text.split(/^---\s*$/m)[1] ?? '').matchAll(/^([A-Za-z][\w-]*):[ \t]*\r?\n((?:[ \t]+[^\n]*\r?\n?)+)/gm)];
      if (blocks.some(m => m[1] !== OWN.header && /^[ \t]+kind:/m.test(m[2]) && /^[ \t]+share:/m.test(m[2]))) return true;
    }
    // 3. A backup beside the vault: "<name>-backup-<date>.<xx>v" whose extension is not ours.
    try {
      for (const n of fs.readdirSync(dir).slice(0, 500)) {
        const b = /^[a-z][a-z0-9]*-backup-\d{4}-.*\.([a-z]{2}v)$/.exec(n);
        if (b && b[1] !== OWN.backupExt) return true;
      }
    } catch { /* unreadable folder */ }
  } catch { /* nothing readable: no claim */ }
  return false;
}

export interface EarlierVault { found: boolean; where: 'vault' | 'home' | null }

/**
 * Whether the vault folder, or (only when it holds no vault of its own and the person did not choose the folder) a data folder in the
 * home folder, was written under an earlier name. `home` is undefined when the person chose the folder: the home folder is then not looked at.
 */
export function earlierVault(root: string, home: string | undefined = undefined): EarlierVault {
  if (holdsEarlierVault(root)) return { found: true, where: 'vault' };
  if (!home) return { found: false, where: null };
  const own = fs.existsSync(path.join(root, 'context')) || fs.existsSync(path.join(root, 'vault.json'));
  if (own) return { found: false, where: null };
  try {
    for (const n of fs.readdirSync(home).filter(x => x.startsWith('.') && x.length > 1 && x.length <= 40).slice(0, 300)) {
      const d = path.join(home, n);
      if (path.resolve(d) === path.resolve(root)) continue;
      let st: fs.Stats;
      try { st = fs.lstatSync(d); } catch { continue; }
      if (!st.isDirectory()) continue;
      if (holdsEarlierVault(d)) return { found: true, where: 'home' };
    }
  } catch { /* unreadable home: no claim */ }
  return { found: false, where: null };
}

/** The same, for the running program: the home folder is looked at only when the person set no folder of their own. */
export function earlierVaultHere(root: string): EarlierVault {
  return earlierVault(root, process.env.SHRUGBIT_HOME ? undefined : os.homedir());
}

const seen = new Map<string, { at: number; found: boolean }>();
/**
 * The message, when it applies; otherwise ''. For a line that is appended to another. Asked on every page, so a folder is looked at at
 * most once in 20 seconds (`fresh` looks again).
 */
export function earlierVaultNote(root: string, fresh = false): string {
  try {
    const hit = seen.get(root);
    if (!fresh && hit && Date.now() - hit.at < 20_000) return hit.found ? EARLIER_VAULT_MESSAGE : '';
    const found = earlierVaultHere(root).found;
    seen.set(root, { at: Date.now(), found });
    return found ? EARLIER_VAULT_MESSAGE : '';
  } catch { return ''; }
}
