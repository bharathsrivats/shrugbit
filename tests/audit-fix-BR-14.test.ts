// BR-14 (audit 2026-11-19): the Vault page's Mac check kept its own pattern for synced folders, apart from the finder doctor and selftest
// use (secure/synced.ts). "Dropbox (Personal)", "OneDrive - Company", Nextcloud, ownCloud and MEGA were flagged by doctor and selftest and
// called fine ("No cloud service copies this folder") by the Vault page. There is one finder now, and it keeps every folder either one
// caught: nothing the Vault page flagged before is let go (stricter only).
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { syncedFolder } from '../src/secure/synced.js';
import { deviceChecks } from '../src/secure/device-check.js';

const made: string[] = [];
afterEach(() => { for (const d of made.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
const fakeHome = () => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-fix-br14-'))); made.push(d); return d; };
const pageSays = (root: string) => deviceChecks({ root, encrypted: true, methods: ['recovery'], touchIdOffered: false, leaseHours: 24, closeOnSleep: false, fileVault: true }).find(r => r.id === 'synced')!;

describe('BR-14: one synced-folder finder for the Vault page, doctor and selftest', () => {
  it('every classic sync folder in the home folder is flagged by the Vault page too', () => {
    const home = fakeHome();
    for (const name of ['Dropbox (Personal)', 'OneDrive - Made-up Corp', 'Nextcloud', 'ownCloud', 'MEGA', 'Dropbox', 'OneDrive', 'Google Drive', 'Box Sync', 'pCloud Drive', 'My Drive']) {
      const vault = path.join(home, name, 'vault');
      expect(syncedFolder(vault, { home }), name).not.toBeNull();
      // The page uses the real home folder; the finder's own home-folder cells are covered here through a vault under the real home.
    }
    const realHome = os.homedir();
    for (const name of ['Dropbox (Personal)', 'OneDrive - Made-up Corp', 'Nextcloud', 'ownCloud', 'MEGA']) {
      const row = pageSays(path.join(realHome, name, 'sb-fix-br14-does-not-exist', 'vault'));
      expect(row.state, name).toBe('fix');
    }
  });

  it('a vault under any home folder (here a made-up one the page does not know): every classic name doctor flags, the page flags too', () => {
    const home = fakeHome();
    for (const name of ['Dropbox (Personal)', 'OneDrive - Made-up Corp', 'Nextcloud', 'ownCloud', 'MEGA', 'Dropbox', 'OneDrive', 'Google Drive', 'Box Sync', 'pCloud Drive', 'My Drive']) {
      const vault = path.join(home, name, 'vault');
      expect(syncedFolder(vault, { home }), name).not.toBeNull();
      expect(pageSays(vault).state, name).toBe('fix');
    }
  });

  it('nothing the Vault page flagged before is let go, inside or outside the home folder, and the other finders now flag it too', () => {
    for (const root of [
      '/Users/dana/Dropbox/v', '/Users/dana/Library/Mobile Documents/com~apple~CloudDocs/v', '/Volumes/Disk/Library/CloudStorage/OneDrive-Personal/v',
      '/Volumes/Disk/iCloud Drive/v', '/Volumes/Disk/GoogleDrive/v', '/Volumes/Disk/Box/v', '/Volumes/Disk/Sync/v', '/Volumes/Disk/pCloud Drive/v',
    ]) {
      expect(pageSays(root).state, root).toBe('fix');
      expect(syncedFolder(root), root).not.toBeNull();
    }
  });

  it('ordinary folders stay fine on every page', () => {
    const home = fakeHome();
    for (const rel of ['.shrugbit', 'code/shrugbit', 'Dropboxes/x', 'Syncing/x']) {
      expect(syncedFolder(path.join(home, rel), { home }), rel).toBeNull();
      expect(pageSays(path.join(home, rel)).state, rel).toBe('ok');
    }
    expect(pageSays('/Users/x/Dropboxish/v').state).toBe('ok');
  });
});
