/**
 * Presence (2026-11-26, replacing the write lock): turning encryption off, on, or finishing a stopped switch runs only when no other
 * Shrugbit process has the vault open; writers are never refused or delayed by another window in normal use. Made-up data only.
 * 1. The two-window Iron Chest race (referee on 9098d42, 1 of 7 lockouts): window B saving Iron Chest values while window A turns
 *    encryption off. A is now refused before anything changes, and every value B was told was saved is there.
 * 2. Forged and stale presence entries never block: a dead pid, a live pid with another start time, a name Shrugbit never writes.
 * 3. The chokepoint: registerRoot is the only way a vault enters this process, and it leaves presence before reading vault.json;
 *    every entry point that touches a vault reaches it through registerRoot (homePaths, ensureHome) only.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, spawn } from 'node:child_process';
import * as vfs from '../src/secure/vault-fs.js';

const REPO = path.join(import.meta.dirname, '..');
const HELPER = path.join(REPO, 'tests', 'helpers', 'decrypt-crash-child.ts');
const run = (mode: string, root: string) => {
  const r = spawnSync(process.execPath, ['--import', 'tsx', HELPER, mode, root], { cwd: REPO, encoding: 'utf8', timeout: 120_000 });
  const line = r.stdout.split('\n').find(l => l.startsWith('RESULT '));
  return { out: line ? JSON.parse(line.slice(7)) : null, err: r.stderr };
};
const cleanup: string[] = [];
const children: ReturnType<typeof spawn>[] = [];
// A failed assertion must not leave a child writing into the folder being removed.
afterEach(async () => {
  for (const c of children.splice(0)) if (c.exitCode === null && c.signalCode === null) { const gone = new Promise(r => c.once('exit', r)); c.kill('SIGKILL'); await gone; }
  vi.restoreAllMocks();
  for (const d of cleanup.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});
const meta = (root: string) => JSON.parse(fs.readFileSync(path.join(root, 'vault.json'), 'utf8'));

describe('presence: a switch runs only when no other Shrugbit process has the vault open', () => {
  it('1: the two-window Iron Chest race is refused before anything changes', async () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-pres-')); cleanup.push(base);
    const root = path.join(base, 'v'); fs.mkdirSync(root);
    expect(run('seed', root).out, 'seed').not.toBeNull();
    const before = fs.readFileSync(path.join(root, 'vault.json'));
    // Window B: opens the vault and saves Iron Chest values back to back.
    const b = spawn(process.execPath, ['--import', 'tsx', HELPER, 'hold', root], { cwd: REPO, env: { ...process.env, HOLD_MS: '6000' } });
    children.push(b);
    let bOut = '';
    b.stdout.on('data', d => { bOut += String(d); });
    const bDone = new Promise<void>(r => b.on('exit', () => r()));
    for (let i = 0; i < 300 && !bOut.includes('READY'); i++) await new Promise(r => setTimeout(r, 50));
    expect(bOut).toContain('READY');
    // Window A turns encryption off while B is saving.
    const a = run('decrypt', root);
    expect(a.out, 'turn-off must not succeed while B has the vault open').toBeNull();
    expect(a.err).toMatch(/Close the other Shrugbit windows and apps/);
    expect(a.err).toMatch(/Nothing was changed/);
    const mid = meta(root);
    expect(mid.encrypted).toBe(true);
    expect(mid.state).toBe('ready');
    expect(mid.decrypt).toBeUndefined();
    expect(mid.wraps.length).toBe(JSON.parse(before.toString()).wraps.length);
    await bDone;
    const bRes = JSON.parse(bOut.split('\n').find(l => l.startsWith('RESULT '))!.slice(7));
    expect(bRes.saved, 'B was never refused by A').toBeGreaterThan(0);
    expect(bRes.refused, 'B was never refused by A').toBe(0);
    // After B has gone: every value B was told was saved is there, the vault opens, and turn-off now works.
    const c = run('check', root);
    expect(c.out, c.err.slice(-400)).not.toBeNull();
    expect(c.out.unlocked).toBe(true);
    expect(c.out.afterUnlock.snap.chest).toBe(true);
    expect(c.out.afterRetry.encrypted, JSON.stringify(c.out.afterRetry.retry)).toBe(false);
    expect(fs.readdirSync(path.join(root, 'presence.lock'))).toEqual([]);
  }, 180_000);

  it('1b: another window saving between the two reads of an unlock never reads as a damaged vault; an older record still does', () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-pres1b-')); cleanup.push(base);
    const root = path.join(base, 'v'); fs.mkdirSync(root);
    expect(run('seed', root).out, 'seed').not.toBeNull();
    const older = fs.readFileSync(path.join(root, 'vault.json'));
    const copy = path.join(root, 'sentinel', 'vault-meta.json');
    // The forced timing: vault.json has been read, the sealed copy has not; right there another process saves a chest value.
    const real = fs.readFileSync;
    let writes = 0; let every = false;
    vi.spyOn(fs, 'readFileSync').mockImplementation(((p: fs.PathOrFileDescriptor, o?: never) => {
      if (String(p) === copy && (every ? writes < 4 : writes === 0)) { writes++; process.env.ADD_N = String(700000 + writes); const r = run('add-one', root); expect(r.out, r.err.slice(-400)).not.toBeNull(); }
      return real(p, o);
    }) as typeof fs.readFileSync);
    expect(vfs.unlock(root, 'correct horse battery staple')).toBe(true);
    expect(writes).toBe(1);
    // Several saves in a row, each landing in the same gap.
    vfs.lock(root); writes = 0; every = true;
    expect(vfs.unlock(root, 'correct horse battery staple')).toBe(true);
    expect(writes).toBe(4);
    vi.restoreAllMocks();
    // Unchanged: a record put back from before those saves stays still between the reads, and is refused.
    vfs.lock(root);
    fs.writeFileSync(path.join(root, 'vault.json'), older);
    expect(() => vfs.unlock(root, 'correct horse battery staple')).toThrow(/older copy/);
    expect(vfs.isUnlocked(root)).toBe(false);
  }, 180_000);

  it('2: forged and stale presence entries never block the owner', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-pres2-')); cleanup.push(root);
    vfs.registerRoot(root);
    const dir = path.join(root, 'presence.lock');
    expect(fs.readdirSync(dir).length, 'registerRoot leaves this process present').toBe(1);
    const other = spawn(process.execPath, ['-e', 'setTimeout(()=>{}, 20000)']);
    try {
      await new Promise(r => setTimeout(r, 300));
      fs.writeFileSync(path.join(dir, '999999-1700000000000'), ''); // dead pid
      fs.writeFileSync(path.join(dir, `${other.pid}-1000`), ''); // live pid, another start time
      fs.writeFileSync(path.join(dir, 'garbage name'), ''); // a name Shrugbit never writes
      fs.writeFileSync(path.join(dir, '1-5'), ''); // pid 1
      const r = vfs.encryptVault(root, { keychain: false, passphrase: 'correct horse battery staple' });
      expect(r.recoveryKey).toBeTruthy();
      vfs.lock(root);
      expect(vfs.unlock(root, 'correct horse battery staple')).toBe(true);
      // A live entry with its true start time is obeyed: the switch refuses, nothing changes, reading still works.
      const started = Date.parse(spawnSync('ps', ['-o', 'lstart=', '-p', String(other.pid)], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' } }).stdout.trim());
      fs.writeFileSync(path.join(dir, `${other.pid}-${started}`), '');
      const m0 = fs.readFileSync(path.join(root, 'vault.json'), 'utf8');
      expect(() => vfs.decryptVault(root, { restoreDb: () => {} })).toThrow(/Close the other Shrugbit windows/);
      expect(fs.readFileSync(path.join(root, 'vault.json'), 'utf8')).toBe(m0);
      expect(vfs.isUnlocked(root)).toBe(true);
    } finally { other.kill('SIGKILL'); }
    await new Promise(r => setTimeout(r, 300));
    // The other process has ended: its entry counts as gone.
    vfs.decryptVault(root, { restoreDb: () => {} });
    expect(vfs.vaultStatus(root).encrypted).toBe(false);
    vfs.forgetRoot(root);
    expect(fs.readdirSync(dir).filter(n => /^\d+-\d+$/.test(n))).toEqual([]);
  });

  it('4: an unlock that began during another window\'s turn-off never seals the vault again from a stale copy', async () => {
    // Referee on 3865a04 (trials 11 and 18 of 20): B read vault.json while A's switch ran; A finished and exited during B's key
    // derivation; B's unlock then rolled back on the stale copy and sealed the now-plain vault again while A reported success.
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-pres4-')); cleanup.push(base);
    const root = path.join(base, 'v'); fs.mkdirSync(root);
    const plain = path.join(base, 'p'); fs.mkdirSync(plain);
    expect(run('seed', root).out).not.toBeNull();
    fs.cpSync(root, plain, { recursive: true }); fs.copyFileSync(`${root}.token`, `${plain}.token`);
    expect(run('decrypt', plain).out, 'A on its own copy turns encryption off').not.toBeNull();
    const a = spawn(process.execPath, ['-e', 'setTimeout(()=>{}, 20000)']);
    await new Promise(r => setTimeout(r, 300));
    const started = Date.parse(spawnSync('ps', ['-o', 'lstart=', '-p', String(a.pid)], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' } }).stdout.trim());
    const mf = path.join(root, 'vault.json');
    const m = meta(root); m.state = 'decrypting'; m.decrypt = { pid: a.pid, started, phase: 'writing' };
    fs.writeFileSync(mf, JSON.stringify(m)); fs.utimesSync(mf, 1_700_000_000, 1_700_000_000);
    vfs.registerRoot(root); // B reads the record while A is alive
    expect(vfs.vaultStatus(root).state).toBe('decrypting');
    // A finishes (its plain vault lands) and exits; vault.json keeps the same time, so only a fresh read can tell.
    a.kill('SIGKILL'); await new Promise(r => setTimeout(r, 300));
    for (const n of fs.readdirSync(root)) if (n !== 'presence.lock') fs.rmSync(path.join(root, n), { recursive: true, force: true });
    for (const n of fs.readdirSync(plain)) if (n !== 'presence.lock') fs.cpSync(path.join(plain, n), path.join(root, n), { recursive: true });
    fs.utimesSync(mf, 1_700_000_000, 1_700_000_000);
    try { vfs.unlock(root, 'correct horse battery staple'); } catch { /* refusing is fine; sealing again is not */ }
    const after = meta(root);
    expect(after.encrypted, 'the plain vault A left must stay plain').toBe(false);
    expect(fs.readdirSync(root, { recursive: true }).filter(f => String(f).endsWith('.sbe'))).toEqual([]);
    vfs.forgetRoot(root);
  }, 120_000);

  it('5: a presence.lock planted as a plain file fails closed', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-pres5-')); cleanup.push(root);
    fs.writeFileSync(path.join(root, 'presence.lock'), 'x');
    vfs.registerRoot(root);
    expect(() => vfs.encryptVault(root, { keychain: false, passphrase: 'correct horse battery staple' })).toThrow(/presence folder/);
    expect(fs.existsSync(path.join(root, 'vault.json'))).toBe(false);
    vfs.forgetRoot(root);
  });

  it('3: one chokepoint: vaults enter only through registerRoot, presence before vault.json', () => {
    const src = fs.readFileSync(path.join(REPO, 'src', 'secure', 'vault-fs.ts'), 'utf8');
    expect(src.match(/vaults\.set\(/g)?.length, 'the only place a vault is added').toBe(1);
    const body = src.slice(src.indexOf('export function registerRoot('), src.indexOf('function vaultFor('));
    expect(body).toContain('vaults.set(');
    expect(body.indexOf('registerPresence(abs)')).toBeGreaterThan(-1);
    expect(body.indexOf('registerPresence(abs)'), 'presence first, then the step record').toBeLessThan(body.indexOf('readMeta(abs)'));
    // Every entry point (HTTP server, stdio tool server, CLI, standby sender, Guard) that touches vault files names its vault only
    // through homePaths, ensureHome or registerRoot: a file that reads or writes vault data and never calls one of them fails here.
    const files: string[] = [];
    const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (f.endsWith('.ts')) files.push(f); } };
    walk(path.join(REPO, 'src'));
    const entries = files.filter(f => /process\.argv|\.listen\(|StdioServerTransport|process\.stdin/.test(fs.readFileSync(f, 'utf8')));
    expect(entries.map(f => path.relative(REPO, f))).toEqual(expect.arrayContaining(['src/index.ts', 'src/server.ts']));
    // Raw vault file access imported straight from vault-fs in an entry file must sit beside the chokepoint.
    const RAW = /import\s*\{[^}]*\b(readText|readBytes|writeBytes|appendLine|appendLines|writeLines|readLines|unlock|encryptVault|decryptVault)\b[^}]*\}\s*from\s*'[./]*\/?secure\/vault-fs\.js'/;
    const CHOKE = /\b(homePaths|ensureHome|registerRoot)\(/;
    const skipped = entries.filter(f => { const t = fs.readFileSync(f, 'utf8'); return RAW.test(t) && !CHOKE.test(t); }).map(f => path.relative(REPO, f));
    expect(skipped, 'entry points that touch vault files without the chokepoint').toEqual([]);
    // The serving entry points name their vault through the chokepoint at start.
    for (const f of ['src/index.ts', 'src/server.ts', 'src/connect/mcp-stdio.ts', 'src/connect/mcp-http.ts', 'src/guard/wrap.ts', 'src/standby/sync.ts']) {
      expect(CHOKE.test(fs.readFileSync(path.join(REPO, f), 'utf8')), f).toBe(true);
    }
    // The library calls entry points use (notes, Iron Chest, access log, decisions) pass through the chokepoint themselves.
    for (const lib of ['src/context/vault.ts', 'src/chest/chest.ts', 'src/connect/ledger.ts', 'src/sentinel/state.ts', 'src/guard/guard.ts', 'src/home.ts']) {
      expect(CHOKE.test(fs.readFileSync(path.join(REPO, lib), 'utf8')), lib).toBe(true);
    }
  });
});
