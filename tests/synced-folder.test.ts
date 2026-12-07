// A vault in a folder a cloud service copies off this computer: found wherever it really is, said by `serve`,
// `doctor` and "Check Shrugbit yourself"; FAIL there when encryption is off.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { syncedFolder, syncedWarning } from '../src/secure/synced.js';
import { runSelftest } from '../src/selftest.js';
import { doctor } from '../src/doctor.js';

const made: string[] = [];
afterEach(() => { for (const d of made.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
function fakeHome(): string { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-synced-'))); made.push(d); return d; }

describe('which folders are synced', () => {
  it('each service\'s folder is found, by where the vault really is', () => {
    const home = fakeHome();
    const cases: Array<[string, string]> = [
      ['Library/Mobile Documents/com~apple~CloudDocs/Shrugbit', 'iCloud Drive'],
      ['Library/CloudStorage/Dropbox/vault', 'Dropbox'],
      ['Library/CloudStorage/GoogleDrive-someone@example.com/My Drive/shrugbit', 'Google Drive'],
      ['Library/CloudStorage/OneDrive-Personal/shrugbit', 'OneDrive'],
      ['Library/CloudStorage/Box-Box/shrugbit', 'Box'],
      ['Library/CloudStorage/pCloud/shrugbit', 'a cloud storage app'],
      ['Dropbox/shrugbit', 'Dropbox'], ['Dropbox (Work)/shrugbit', 'Dropbox'], ['Google Drive/shrugbit', 'Google Drive'],
      ['OneDrive - Contoso/shrugbit', 'OneDrive'], ['Nextcloud/shrugbit', 'Nextcloud'], ['ownCloud/notes', 'ownCloud'],
    ];
    for (const [rel, provider] of cases) expect(syncedFolder(path.join(home, rel), { home }), rel).toEqual({ provider });
  });

  it('ordinary folders are not: the default ~/.shrugbit, Downloads, a project folder, the home folder itself', () => {
    const home = fakeHome();
    for (const rel of ['.shrugbit', 'Downloads/Projects/shrugbit', 'code/shrugbit', 'Library/Application Support/Shrugbit', 'Dropboxes/x', '']) {
      expect(syncedFolder(path.join(home, rel), { home }), rel || 'home').toBeNull();
    }
    expect(syncedFolder(path.join(os.tmpdir(), 'elsewhere'), { home })).toBeNull();
  });

  it('Documents and Desktop count while iCloud holds them (Desktop and Documents is on), and not otherwise', () => {
    const home = fakeHome();
    expect(syncedFolder(path.join(home, 'Documents/Shrugbit'), { home })).toBeNull();
    fs.mkdirSync(path.join(home, 'Library/Mobile Documents/com~apple~CloudDocs/Documents'), { recursive: true });
    expect(syncedFolder(path.join(home, 'Documents/Shrugbit'), { home })).toEqual({ provider: 'iCloud Drive (Desktop and Documents)' });
    expect(syncedFolder(path.join(home, 'Desktop/Shrugbit'), { home })).toBeNull();
  });

  it('a link into a synced folder is found where it leads', () => {
    const home = fakeHome();
    const target = path.join(home, 'Library/CloudStorage/Dropbox/vault');
    fs.mkdirSync(target, { recursive: true });
    fs.symlinkSync(target, path.join(home, 'my-vault'));
    expect(syncedFolder(path.join(home, 'my-vault'), { home })).toEqual({ provider: 'Dropbox' });
  });

  it('the warning says what it means and what to do', () => {
    expect(syncedWarning({ provider: 'Dropbox' }, false)).toMatch(/Dropbox copies off this computer, and encryption is off.*Move the vault.*or turn encryption on/);
    expect(syncedWarning({ provider: 'Dropbox' }, true)).toMatch(/encrypted, so the copies cannot be read.*Two computers/);
  });
});

describe('where the person hears about it', () => {
  it('"Check Shrugbit yourself": FAIL for a plain vault in a synced folder; the shareable copy names no path and no service', async () => {
    const root = fakeHome();
    fs.mkdirSync(path.join(root, 'context'), { recursive: true });
    const plainHere = await runSelftest({ root, server: null, lsof: () => '', handles: () => [], configs: {}, synced: () => null });
    const files = plainHere.results.find(r => r.id === 'files')!;
    expect(files.verdict).toBe('ATTENTION');
    const synced = await runSelftest({ root, server: null, lsof: () => '', handles: () => [], configs: {}, synced: () => ({ provider: 'Dropbox' }) });
    const f2 = synced.results.find(r => r.id === 'files')!;
    expect(f2.verdict).toBe('FAIL');
    expect(f2.sentence).toContain('Dropbox copies off this computer');
    expect(f2.share).toBe('Files at rest: FAIL (encryption is off, synced folder)');
    expect(synced.share).not.toContain('Dropbox');
    expect(synced.share).not.toContain(root);
  });

  it('`shrugbit doctor` lists it, without blocking the start', async () => {
    const home = fakeHome();
    const root = path.join(home, 'Dropbox', 'vault');
    fs.mkdirSync(root, { recursive: true });
    const prev = process.env.HOME;
    const prevModel = process.env.SHRUGBIT_OLLAMA_URL;
    process.env.HOME = home;
    process.env.SHRUGBIT_OLLAMA_URL = 'http://127.0.0.1:1'; // no real model server: doctor sends a test sentence to the one it finds
    try {
      const checks = await doctor({ root, port: 4890 });
      const c = checks.find(x => x.name === 'Vault folder sync');
      expect(c, checks.map(x => x.name).join(', ')).toBeTruthy();
      expect(c!.ok).toBe(false);
      expect(c!.blocking).toBe(false);
      expect(c!.detail).toContain('Dropbox');
    } finally { process.env.HOME = prev; if (prevModel === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevModel; }
  });
});
