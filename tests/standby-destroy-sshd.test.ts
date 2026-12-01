// The destroy-only key against a real sshd (referee of 164d935, 2026-11-26). A throwaway OpenSSH server of this account, on a random
// port of 127.0.0.1, with its own host key and its own authorized_keys file in a temporary folder; stopped at the end. The person's
// real ~/.ssh and system settings are never touched: every line sshd reads starts by moving into the temporary folder (a line that
// could not is made to stop), which stands for the server account's home. Made-up data only. Skipped where there is no sshd.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { addItem } from '../src/context/vault.js';
import { encryptVault, readTextIfExists } from '../src/secure/vault-fs.js';
import { createGrant } from '../src/connect/grants.js';
import { KINDS } from '../src/context/doc.js';
import { saveState, paths } from '../src/backup-server/store.js';
import type { Run } from '../src/backup-server/transport.js';
import { addSlot, type StandbyWire } from '../src/standby/sync.js';
import { runStandby } from '../src/standby/command.js';
import { DESTROY_REL } from '../src/standby/destroy.js';
import { makeBackup, restoreBackup } from '../src/vault/backup.js';
import { createHash } from 'node:crypto';

const SSHD = '/usr/sbin/sshd';
const KDF = { t: 1, m: 8192, p: 1 };
const PASS = 'standby real sshd test passphrase';
const dirs: string[] = [];
const tmp = (p: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); dirs.push(d); return d; };
const free = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });

describe.skipIf(!fs.existsSync(SSHD))('the destroy key on a real sshd', () => {
  let T = ''; let port = 0; let sshd: ChildProcess; let log = '';
  const keysFile = () => path.join(T, '.ssh', 'authorized_keys');
  /** What sshd reads: the product's file, every key line made to run inside the temporary folder. A line of another form is left out. */
  const derive = () => {
    const into = `cd ${T} || exit 99; `;
    const out = fs.readFileSync(keysFile(), 'utf8').split('\n').flatMap(l => {
      const forced = /^(restrict,)command="([^"'\\]*)" (ssh-ed25519 .*)$/.exec(l);
      if (forced) return [`${forced[1]}command="${into}exec /bin/sh -c '${forced[2]}'" ${forced[3]}`];
      return /^ssh-ed25519 /.test(l) ? [`command="${into}exec /bin/sh -c \\"$SSH_ORIGINAL_COMMAND\\"" ${l}`] : [];
    });
    fs.writeFileSync(path.join(T, 'sshd-reads'), `${out.join('\n')}\n`, { mode: 0o600 });
  };
  /** The real ssh and ssh-agent, pointed at the throwaway server, with the temporary folder as their home. */
  const run: Run = (cmd, args, input) => new Promise(resolve => {
    derive();
    const to = ['-F', 'none', '-p', String(port), '-o', 'HostKeyAlias=127.0.0.1', '-o', 'ControlMaster=no', '-o', 'ControlPath=none'];
    const all = cmd === 'ssh-agent' ? [...args.slice(0, 4), ...to, ...args.slice(4)] : [...to, ...args];
    const c = spawn(cmd, all, { env: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', HOME: T }, stdio: ['pipe', 'pipe', 'pipe'] });
    const out: Buffer[] = []; let err = '';
    c.stdout.on('data', d => out.push(d)); c.stderr.on('data', d => { err += d; });
    c.on('close', code => resolve({ code, stdout: Buffer.concat(out), stderr: err }));
    c.stdin.on('error', () => {}); c.stdin.end(input ? Buffer.from(input) : undefined);
  });

  beforeAll(async () => {
    // Short, in /tmp where the system allows it: the agent's socket path is limited.
    T = fs.realpathSync(fs.mkdtempSync('/tmp/sbsshd-')); dirs.push(T);
    fs.mkdirSync(path.join(T, '.ssh'), { mode: 0o700 });
    expect(spawnSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', path.join(T, 'host')], { timeout: 30_000 }).status).toBe(0);
    fs.writeFileSync(keysFile(), '', { mode: 0o600 }); fs.writeFileSync(path.join(T, 'sshd-reads'), '', { mode: 0o600 });
    port = await free();
    const cfg = path.join(T, 'sshd_config');
    const lines = [`Port ${port}`, 'ListenAddress 127.0.0.1', `HostKey ${T}/host`, `AuthorizedKeysFile ${T}/sshd-reads`, 'PasswordAuthentication no', 'KbdInteractiveAuthentication no', 'UsePAM no', 'StrictModes no', `PidFile ${T}/pid`, 'LogLevel ERROR'];
    fs.writeFileSync(cfg, `${[...lines, 'PerSourcePenalties no'].join('\n')}\n`);
    if (spawnSync(SSHD, ['-t', '-f', cfg], { timeout: 30_000 }).status !== 0) fs.writeFileSync(cfg, `${lines.join('\n')}\n`); // an older sshd
    sshd = spawn(SSHD, ['-D', '-e', '-f', cfg], { stdio: ['ignore', 'ignore', 'pipe'] });
    sshd.stderr!.on('data', d => { log = (log + d).slice(-4000); });
    for (let i = 0; i < 100; i++) { if (await new Promise<boolean>(res => { const s = net.connect(port, '127.0.0.1', () => { s.destroy(); res(true); }); s.on('error', () => res(false)); })) return; await new Promise(r => setTimeout(r, 100)); }
    throw new Error(`sshd did not start: ${log}`);
  }, 60_000);
  afterAll(() => { sshd?.kill('SIGKILL'); for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

  it('set up, checked, used from a restored vault: it removes and stops, runs nothing else, and an earlier key is refused', async () => {
    const root = path.join(tmp('shrugbit-sshd-mac-'), 'vault');
    addItem({ kind: 'note', text: 'Vault for the real sshd test.', share: 'personal' }, root);
    encryptVault(root, { keychain: false, passphrase: 'real sshd mac vault passphrase' });
    const g = createGrant({ vendor: 'Example App', kinds: [...KINDS], shares: ['personal', 'public'] }, root).grant;
    addSlot(root, g.id, 'My AI app on my phone');
    const p = paths(root); fs.mkdirSync(p.dir, { recursive: true, mode: 0o700 });
    expect(spawnSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'main', '-f', p.key], { timeout: 30_000 }).status).toBe(0);
    const hostKey = fs.readFileSync(path.join(T, 'host.pub'), 'utf8').trim().split(' ').slice(0, 2).join(' ');
    fs.writeFileSync(p.known, `127.0.0.1 ${hostKey}\n`);
    const person = `${fs.readFileSync(`${p.key}.pub`, 'utf8').trim()}\n# the person's own comment\n`;
    fs.writeFileSync(keysFile(), person, { mode: 0o600 });
    saveState(root, { version: 1, name: 'throwaway', serverId: 1, sshKeyId: 1, ip: '127.0.0.1', user: os.userInfo().username, hostKey, location: 'x', serverType: 'x', currency: 'EUR', monthlyServer: 0, monthlyIpv4: null, createdAt: new Date().toISOString() });
    const inDir = path.join(T, 'backups', 'standby');
    const wire: StandbyWire = {
      async upload(n, d) { fs.mkdirSync(inDir, { recursive: true }); fs.writeFileSync(path.join(inDir, n), d); },
      async sha256(n) { return createHash('sha256').update(fs.readFileSync(path.join(inDir, n))).digest('hex'); },
      async rename(a, b) { fs.renameSync(path.join(inDir, a), path.join(inDir, b)); },
      async remove(n) { fs.rmSync(path.join(inDir, n), { force: true }); },
      async list() { try { return fs.readdirSync(inDir); } catch { return []; } },
      async downloadLog() { return null; },
      async rotateLog() { /* not used */ },
    };
    const cmd = async (args: string[], at: string, answers: string[] = []) => { const out: string[] = []; const secrets = [PASS, PASS]; await runStandby(args, { root: at, home: at, out: l => out.push(l), ensureOpen: async () => {}, wire: () => wire, run, kdf: KDF, input: { secret: async () => Buffer.from(secrets.shift() ?? ''), line: async () => answers.shift() ?? '' } }); return out.join('\n'); };
    expect(await cmd(['on'], root), log).toMatch(/is now on the server/);
    const now = fs.readFileSync(keysFile(), 'utf8');
    expect(now.endsWith(person)).toBe(true);
    expect(now.split('\n').filter(l => l.startsWith('restrict,command="case '))).toHaveLength(1);
    expect(fs.readdirSync(inDir).some(n => n.endsWith('.sbp'))).toBe(true); // checking the key removed nothing
    const older = makeBackup(root, 'real sshd backup passphrase', { withConnections: true, kdf: KDF }).blob;
    const restored = () => { const to = path.join(tmp('shrugbit-sshd-restored-'), 'vault'); restoreBackup(older, 'real sshd backup passphrase', to, { encrypt: true, passphrase: 'real sshd mac vault passphrase', current: null }); return to; };
    // Whatever is asked with this key, only the script runs.
    const cred = JSON.parse(readTextIfExists(path.join(root, DESTROY_REL))!) as { privateKey: string; publicKey: string };
    const d = tmp('shrugbit-sshd-ask-'); fs.writeFileSync(path.join(d, 'k.pub'), `${cred.publicKey}\n`); fs.writeFileSync(path.join(d, 'known'), `127.0.0.1 ${hostKey}\n`);
    const asked = await run('ssh-agent', ['sh', '-c', 'ssh-add -q -t 60 - >/dev/null 2>&1 || exit 70; exec ssh "$@"', 'sh', '-i', path.join(d, 'k.pub'), '-o', 'IdentitiesOnly=yes', '-o', 'IdentityAgent=SSH_AUTH_SOCK', '-o', 'StrictHostKeyChecking=yes', '-o', `UserKnownHostsFile=${path.join(d, 'known')}`, '-o', 'BatchMode=yes', `${os.userInfo().username}@127.0.0.1`, `touch ${T}/pwned; cat ${T}/.ssh/authorized_keys`], new TextEncoder().encode(cred.privateKey));
    expect(asked.stdout.toString(), asked.stderr).toBe('shrugbit-standby-destroyed\n');
    expect(fs.existsSync(path.join(T, 'pwned'))).toBe(false);
    expect(fs.readdirSync(inDir).filter(n => /\.sbp|standby-key/.test(n))).toEqual([]);
    expect(await cmd(['destroy'], restored(), ['destroy']), log).toMatch(/removed from the server/);
    // A later "on" replaces the key: the earlier backup's is refused. "off" leaves the person's file as it was.
    expect(await cmd(['on'], root)).toMatch(/is now on the server/);
    await expect(cmd(['destroy'], restored(), ['destroy'])).rejects.toThrow(/Not destroyed.*no longer accepts/s);
    await cmd(['off'], root);
    expect(fs.readFileSync(keysFile(), 'utf8')).toBe(person);
    expect(fs.readdirSync(path.join(T, '.ssh')).filter(n => n.includes('shrugbit'))).toEqual([]);
  }, 200_000);
});
