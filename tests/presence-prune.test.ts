/**
 * Connectors killed with SIGKILL leave `presence.lock/<pid>-<ms>` behind. Past 256 entries the old check
 * refused every owner switch ("too many Shrugbit presence entries to check") even when every entry was dead. Now:
 * 1. 300 dead entries (plus pid-reuse entries: a live pid with another start time) never block encrypt or decrypt, first try.
 * 2. The next start of a Shrugbit process prunes them: only live entries remain.
 * 3. A live entry is still obeyed after the dead ones (the switch refuses, nothing changes).
 * Sample data only, a temporary folder.
 */
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import * as vfs from '../src/secure/vault-fs.js';

const REPO = path.join(import.meta.dirname, '..');
const cleanup: string[] = [];
const kids: ReturnType<typeof spawn>[] = [];
afterEach(() => {
  for (const k of kids.splice(0)) k.kill('SIGKILL');
  for (const d of cleanup.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

/** n pids that no process holds now (checked with kill 0). */
function deadPids(n: number): number[] {
  const out: number[] = [];
  for (let p = 70000; out.length < n && p < 99999; p++) {
    try { process.kill(p, 0); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ESRCH') out.push(p); }
  }
  return out;
}
const pidEntries = (dir: string) => fs.readdirSync(dir).filter(n => /^\d+-\d+$/.test(n));

describe('presence: dead entries never block the owner (W5 F3)', () => {
  it('1+3: 300 dead and reused-pid entries, then encrypt and decrypt work at once; a live entry is still obeyed', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-prune1-')); cleanup.push(root);
    vfs.registerRoot(root);
    const dir = path.join(root, 'presence.lock');
    const pids = deadPids(300);
    expect(pids.length).toBe(300);
    for (const p of pids) fs.writeFileSync(path.join(dir, `${p}-${Date.now() - 5000}`), '');
    // Pid reuse: live processes whose start time is not the one recorded.
    const reused = [0, 1, 2].map(() => { const k = spawn(process.execPath, ['-e', 'setTimeout(()=>{}, 30000)']); kids.push(k); return k; });
    await new Promise(r => setTimeout(r, 300));
    for (const k of reused) fs.writeFileSync(path.join(dir, `${k.pid}-1000`), '');
    expect(pidEntries(dir).length).toBe(304);
    const r = vfs.encryptVault(root, { keychain: false, passphrase: 'correct horse battery staple' });
    expect(r.recoveryKey).toBeTruthy();
    expect(pidEntries(dir), 'only this process remains').toEqual([`${process.pid}-${pidEntries(dir)[0]?.split('-')[1]}`]);
    // Again with 300 fresh dead entries: turning encryption off works first time too.
    for (const p of pids) fs.writeFileSync(path.join(dir, `${p}-${Date.now() - 5000}`), '');
    vfs.decryptVault(root, { restoreDb: () => {} });
    expect(vfs.vaultStatus(root).encrypted).toBe(false);
    // A live Shrugbit-shaped entry after 300 dead ones is still obeyed.
    for (const p of pids) fs.writeFileSync(path.join(dir, `${p}-${Date.now() - 5000}`), '');
    const live = reused[0];
    const started = Date.parse(spawnSync('ps', ['-o', 'lstart=', '-p', String(live.pid)], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' } }).stdout.trim());
    fs.writeFileSync(path.join(dir, `${live.pid}-${started}`), '');
    const m0 = fs.readFileSync(path.join(root, 'vault.json'), 'utf8');
    expect(() => vfs.encryptVault(root, { keychain: false, passphrase: 'correct horse battery staple' })).toThrow(/Close the other Shrugbit windows/);
    expect(fs.readFileSync(path.join(root, 'vault.json'), 'utf8')).toBe(m0);
    vfs.forgetRoot(root);
  }, 120_000);

  it('2: the next start prunes dead entries: only live pids remain', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-prune2-')); cleanup.push(root);
    const dir = path.join(root, 'presence.lock');
    fs.mkdirSync(dir, { recursive: true });
    for (const p of deadPids(300)) fs.writeFileSync(path.join(dir, `${p}-${Date.now() - 5000}`), '');
    const live = spawn(process.execPath, ['-e', 'setTimeout(()=>{}, 30000)']); kids.push(live);
    await new Promise(r => setTimeout(r, 300));
    fs.writeFileSync(path.join(dir, `${live.pid}-999`), ''); // reused pid: another start time
    const started = Date.parse(spawnSync('ps', ['-o', 'lstart=', '-p', String(live.pid)], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' } }).stdout.trim());
    fs.writeFileSync(path.join(dir, `${live.pid}-${started}`), ''); // genuinely live, true start time
    // A fresh process starts on the vault and prints what it sees in presence.lock while it runs.
    const code = `import('${path.join(REPO, 'src/secure/vault-fs.ts').replace(/\\/g, '/')}').then(m => { m.registerRoot(process.argv[1]); console.log('SEEN ' + JSON.stringify(require('fs').readdirSync(require('path').join(process.argv[1], 'presence.lock')).filter(n => /^\\d+-\\d+$/.test(n)))); console.log('PID ' + process.pid); })`;
    const r = spawnSync(process.execPath, ['--import', 'tsx', '-e', code, root], { cwd: REPO, encoding: 'utf8', timeout: 60_000 });
    const seen: string[] = JSON.parse(r.stdout.split('\n').find(l => l.startsWith('SEEN '))!.slice(5));
    const child = r.stdout.split('\n').find(l => l.startsWith('PID '))!.slice(4);
    expect(seen.filter(n => !n.startsWith(`${child}-`)).sort(), r.stderr.slice(-400)).toEqual([`${live.pid}-${started}`]);
  }, 120_000);
});
