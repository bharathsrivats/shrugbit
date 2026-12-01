/**
 * Turning encryption on in ordinary use (2026-11-26, gate round 72). Made-up data only, temporary folders only, never the Keychain.
 * 1. Another live Shrugbit process that has the vault open still stops the switch, and the message names it by role and process
 *    number, never as the path to node (the round showed "process 31973 (/Users/.../node --require /Users/.../a", which said
 *    nothing a person could close).
 * 2. A finished process never blocks: one that ended normally, one killed without its exit handler, and one that has ended but
 *    is not yet collected by its parent (a zombie).
 * 3. Restore into a folder that holds only this process's presence entry works (a server being set up restores into its own
 *    folder); another live process present in that folder is named and the restore is refused.
 */
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync, execFileSync, type ChildProcess } from 'node:child_process';
import { encryptVault, registerRoot, forgetRoot, vaultStatus, describePresence, VaultInUse } from '../src/secure/vault-fs.js';
import { addItem } from '../src/context/vault.js';
import { makeBackup, restoreBackup } from '../src/vault/backup.js';

const REPO = path.join(import.meta.dirname, '..');
const HELPER = path.join(REPO, 'tests', 'helpers', 'presence-child.ts');
const PASS = 'presence close test passphrase';
const cleanup: string[] = [];
const kids: ChildProcess[] = [];
afterEach(() => {
  for (const k of kids.splice(0)) { try { k.kill('SIGKILL'); } catch { /* gone */ } }
  for (const d of cleanup.splice(0)) { forgetRoot(d); fs.rmSync(d, { recursive: true, force: true }); }
});
const plainVault = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-pc-')); cleanup.push(root);
  addItem({ kind: 'about', text: 'Made-up: the reading club meets on Thursdays.', share: 'personal' }, root);
  return root;
};
const entries = (root: string) => { try { return fs.readdirSync(path.join(root, 'presence.lock')); } catch { return []; } };
const otherEntries = (root: string) => entries(root).filter(n => !n.startsWith(`${process.pid}-`));
async function startChild(mode: 'stay', root: string): Promise<ChildProcess> {
  const c = spawn(process.execPath, ['--import', 'tsx', HELPER, mode, root], { cwd: REPO });
  kids.push(c);
  let out = '';
  c.stdout!.on('data', d => { out += String(d); });
  for (let i = 0; i < 400 && !out.includes('READY'); i++) await new Promise(r => setTimeout(r, 50));
  expect(out).toContain('READY');
  return c;
}

describe('describePresence: the owner is told what to close', () => {
  it('names Shrugbit commands by role and leaves out node and its loader', () => {
    const tsx = '/Users/sam/.nvm/node/bin/node --require /Users/sam/app/node_modules/tsx/dist/preflight.cjs --import file:///Users/sam/app/node_modules/tsx/dist/loader.mjs';
    expect(describePresence(41, `${tsx} /Users/sam/app/src/index.ts serve 3930`)).toBe('another Shrugbit window (shrugbit serve), process 41');
    expect(describePresence(42, '/usr/local/bin/node /opt/shrugbit/dist/index.js mcp')).toMatch(/^an AI app's connection to Shrugbit \(shrugbit mcp\).*Claude Desktop.*, process 42$/);
    expect(describePresence(43, '/usr/local/bin/node /opt/shrugbit/dist/index.js guard --name Files -- npx server')).toMatch(/^Guard in front of an AI app's tools.*quit that AI app, process 43$/);
    expect(describePresence(44, `${tsx} /Users/sam/app/scripts/demo-journey.ts --port 3930`)).toBe('a program running demo-journey.ts --port 3930, process 44');
    expect(describePresence(45, '/usr/local/bin/shrugbit backup --out x.sbv')).toBe('the Shrugbit command "shrugbit backup", process 45');
    for (const d of [describePresence(41, `${tsx} /x/src/index.ts serve`), describePresence(44, `${tsx} /x/scripts/a.ts`)]) {
      expect(d).not.toMatch(/--require|--import|preflight|loader\.mjs|bin\/node/);
    }
  });
});

describe('a switch in ordinary use', () => {
  it('1: a live Shrugbit process with the vault open stops "turn on", named by role and number; once it ends, "turn on" works', async () => {
    const root = plainVault();
    const c = await startChild('stay', root);
    let err: unknown = null;
    try { encryptVault(root, { keychain: false, passphrase: PASS }); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(VaultInUse);
    const msg = (err as Error).message;
    expect(msg).toContain(`a program running presence-child.ts stay`);
    expect(msg).toContain(`process ${c.pid}`);
    expect(msg).not.toMatch(/--require|--import|loader\.mjs/);
    expect(msg).toMatch(/Nothing was changed/);
    expect(vaultStatus(root).encrypted).toBe(false);
    c.kill('SIGTERM');
    await new Promise(r => c.once('exit', r));
    encryptVault(root, { keychain: false, passphrase: PASS });
    expect(vaultStatus(root).encrypted).toBe(true);
  }, 60_000);

  it('2: a process that ended normally, or was killed before its exit handler ran, never blocks', () => {
    const root = plainVault();
    const r = spawnSync(process.execPath, ['--import', 'tsx', '-e', `import(${JSON.stringify(path.join(REPO, 'src', 'home.ts'))}).then(m => m.homePaths(${JSON.stringify(root)}))`], { cwd: REPO, encoding: 'utf8', timeout: 60_000 });
    expect(r.status, r.stderr).toBe(0);
    const k = spawnSync(process.execPath, ['--import', 'tsx', HELPER, 'die', root], { cwd: REPO, encoding: 'utf8', timeout: 60_000 });
    expect(k.signal).toBe('SIGKILL');
    expect(otherEntries(root), 'the killed one left its entry behind').toHaveLength(1);
    encryptVault(root, { keychain: false, passphrase: PASS });
    expect(vaultStatus(root).encrypted).toBe(true);
    expect(otherEntries(root)).toEqual([]);
  }, 60_000);

  it('2b: a process that has ended but is not yet collected by its parent (a zombie) never blocks', async () => {
    if (process.platform === 'win32') return;
    const root = plainVault();
    // sh starts the child in the background and becomes sleep, which never collects it: the child stays a zombie.
    const node = process.execPath.replace(/'/g, '');
    const sh = spawn('/bin/sh', ['-c', `'${node}' --import tsx '${HELPER}' die '${root}' >/dev/null & exec sleep 20`], { cwd: REPO, stdio: 'ignore' });
    kids.push(sh);
    let pid = 0;
    for (let i = 0; i < 400 && !pid; i++) {
      const n = otherEntries(root)[0];
      if (n) {
        const p = Number(n.split('-')[0]);
        let stat = '';
        try { stat = execFileSync('ps', ['-o', 'stat=', '-p', String(p)], { encoding: 'utf8' }).trim(); } catch { stat = ''; }
        if (stat.includes('Z')) pid = p;
      }
      if (!pid) await new Promise(r => setTimeout(r, 50));
    }
    expect(pid, 'the child became a zombie with its entry left behind').toBeGreaterThan(0);
    expect(() => process.kill(pid, 0), 'a zombie still answers signal 0').not.toThrow();
    encryptVault(root, { keychain: false, passphrase: PASS });
    expect(vaultStatus(root).encrypted).toBe(true);
  }, 60_000);
});

describe('restore and presence', () => {
  const backupOf = () => {
    const src = plainVault();
    return makeBackup(src, 'backup passphrase for presence', { kdf: { t: 1, m: 8192, p: 1 } }).blob;
  };
  it('3: a folder holding only this process\'s presence entry takes a restore', () => {
    const blob = backupOf();
    const target = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-pc-t-')); cleanup.push(target);
    registerRoot(target);
    expect(entries(target)).toEqual([expect.stringMatching(new RegExp(`^${process.pid}-`))]);
    const r = restoreBackup(blob, 'backup passphrase for presence', target, { current: null, encrypt: true, passphrase: PASS });
    expect(r.written).toBeGreaterThan(0);
    expect(vaultStatus(target).encrypted).toBe(true);
  });
  it('3b: another live process present in the folder is named and the restore is refused, with nothing written', async () => {
    const blob = backupOf();
    const target = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-pc-t-')); cleanup.push(target);
    const c = await startChild('stay', target);
    expect(() => restoreBackup(blob, 'backup passphrase for presence', target, { current: null, encrypt: true, passphrase: PASS })).toThrow(new RegExp(`cannot restore a backup into this folder.*process ${c.pid}`));
    expect(fs.readdirSync(target).sort()).toEqual(['presence.lock']);
  }, 60_000);
  it('3c: a folder with anything else in it is still refused as not empty', () => {
    const blob = backupOf();
    const target = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-pc-t-')); cleanup.push(target);
    registerRoot(target);
    fs.writeFileSync(path.join(target, 'notes.txt'), 'made-up');
    expect(() => restoreBackup(blob, 'backup passphrase for presence', target, { current: null, encrypt: true, passphrase: PASS })).toThrow(/new, empty folder/);
  });
});
