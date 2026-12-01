/**
 * Whether the vault folder is one a cloud service copies off this computer (2026-10-29). The default folder (~/.shrugbit) is
 * not, but SHRUGBIT_HOME can point anywhere: a vault in iCloud Drive, Dropbox, Google Drive or OneDrive is uploaded (readable
 * there if encryption is off), may be swapped for placeholders that are not on disk, and two computers can serve it at
 * once, which the one-server lock cannot prevent across a sync delay. Shrugbit cannot stop a sync it does not run, so this
 * only finds it: `serve` warns, `doctor` lists it, and "Check Shrugbit yourself" reports it.
 *
 * Found by where the folder really is (links followed): iCloud Drive and the File Provider folders that current macOS uses
 * for Dropbox, Google Drive, OneDrive and Box; the classic sync folders in the home folder; and iCloud's "Desktop and
 * Documents", best effort: ~/Documents and ~/Desktop count as synced while iCloud Drive holds a Documents or Desktop folder
 * (macOS keeps those paths in place when the option is on, so the path alone cannot tell).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface Synced { provider: string }

interface Options { home?: string; exists?: (p: string) => boolean }

/** The folder with links followed; for a folder not made yet, its nearest existing parent's real path plus the rest. */
function real(dir: string): string {
  let p = path.resolve(dir);
  const rest: string[] = [];
  for (;;) {
    // The native form gives the disk's own spelling: on a disk that ignores case, "documents" is "Documents" (2026-10-30, red team).
    try { return path.join(fs.realpathSync.native(p), ...rest); } catch {
      const up = path.dirname(p);
      if (up === p) return path.join(p, ...rest);
      rest.unshift(path.basename(p));
      p = up;
    }
  }
}

const inside = (p: string, dir: string) => p === dir || p.startsWith(dir + path.sep);

const STORAGE: Array<[RegExp, string]> = [[/^dropbox/i, 'Dropbox'], [/^googledrive/i, 'Google Drive'], [/^onedrive/i, 'OneDrive'], [/^box/i, 'Box']];
const CLASSIC: Array<[RegExp, string]> = [
  [/^dropbox( \(.*\))?$/i, 'Dropbox'], [/^(google drive|my drive)$/i, 'Google Drive'], [/^onedrive( - .*)?$/i, 'OneDrive'], [/^box( sync)?$/i, 'Box'],
  [/^nextcloud$/i, 'Nextcloud'], [/^owncloud$/i, 'ownCloud'], [/^pcloud ?drive$/i, 'pCloud'], [/^mega$/i, 'MEGA'],
];

/**
 * A folder on the way that is named as a sync service's own folder, wherever it is: outside the home folder too (another account's
 * home, an external disk). This was the Vault page's own pattern (secure/device-check.ts) until 2026-11-19 (audit BR-14): the two
 * finders disagreed, so one page said "No cloud service copies this folder" about a folder doctor and selftest flagged. There is one
 * finder now, and it keeps every folder either of them caught.
 */
const ANYWHERE = /(^|\/)(Library\/Mobile Documents|iCloud Drive|Dropbox|Google Drive|GoogleDrive|OneDrive|Box|Box Sync|pCloud Drive|Sync)(\/|$)|CloudStorage\//;
const ANYWHERE_NAMES: Array<[RegExp, string]> = [
  [/Mobile Documents|iCloud Drive/, 'iCloud Drive'], [/CloudStorage\//, 'a cloud storage app'], [/(^|\/)Dropbox(\/|$)/, 'Dropbox'],
  [/(^|\/)(Google Drive|GoogleDrive)(\/|$)/, 'Google Drive'], [/(^|\/)OneDrive(\/|$)/, 'OneDrive'], [/(^|\/)(Box|Box Sync)(\/|$)/, 'Box'],
  [/(^|\/)pCloud Drive(\/|$)/, 'pCloud'],
];
function syncedAnywhere(dir: string): Synced | null {
  for (const p of [path.resolve(dir), real(dir)].map(x => x.split(path.sep).join('/'))) {
    if (ANYWHERE.test(p)) return { provider: ANYWHERE_NAMES.find(([re]) => re.test(p))?.[1] ?? 'a sync service' };
    // The classic folder names ("Dropbox (Personal)", "OneDrive - Company", Nextcloud, ownCloud, MEGA...) count wherever they are too,
    // so the Vault page, which looks from the real home folder, flags every folder doctor and selftest flag (audit G6).
    for (const part of p.split('/')) { const c = CLASSIC.find(([re]) => re.test(part)); if (c) return { provider: c[1] }; }
  }
  return null;
}

export function syncedFolder(dir: string, o: Options = {}): Synced | null {
  return syncedInHome(dir, o) ?? syncedAnywhere(dir);
}

function syncedInHome(dir: string, o: Options): Synced | null {
  const exists = o.exists ?? ((p: string) => fs.existsSync(p));
  const home = real(o.home ?? os.homedir());
  const p = real(dir);
  if (!inside(p, home) || p === home) return null;
  const mobile = path.join(home, 'Library', 'Mobile Documents');
  if (inside(p, mobile)) return { provider: 'iCloud Drive' };
  const storage = path.join(home, 'Library', 'CloudStorage');
  if (inside(p, storage)) {
    const first = path.relative(storage, p).split(path.sep)[0] ?? '';
    return { provider: STORAGE.find(([re]) => re.test(first))?.[1] ?? 'a cloud storage app' };
  }
  const top = path.relative(home, p).split(path.sep)[0];
  const classic = CLASSIC.find(([re]) => re.test(top));
  if (classic) return { provider: classic[1] };
  if (top === 'Documents' || top === 'Desktop') {
    if (exists(path.join(mobile, 'com~apple~CloudDocs', top))) return { provider: 'iCloud Drive (Desktop and Documents)' };
  }
  return null;
}

/** One plain sentence for the person: what it means and what to do. */
export function syncedWarning(s: Synced, encrypted: boolean, state: string = 'ready'): string {
  // Stopped part-way through turning encryption on or off: some files are plain, and so are their synced copies (2026-11-26, referee).
  if (encrypted && state !== 'ready') return `This vault is in a folder that ${s.provider} copies off this computer, and turning encryption ${state === 'decrypting' ? 'off' : 'on'} was stopped part-way, so plain copies of some files are on disk and can be in the synced copies. Unlock Shrugbit to finish or undo it, and move the vault to a folder that is not synced.`;
  return `This vault is in a folder that ${s.provider} copies off this computer${encrypted ? ' (encrypted, so the copies cannot be read without your key)' : ', and encryption is off, so the copies can be read'}. Two computers using it at once would damage it. Move the vault to a folder that is not synced${encrypted ? '' : ', or turn encryption on'}.`;
}
