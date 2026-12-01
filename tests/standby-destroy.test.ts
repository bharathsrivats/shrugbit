// The destroy-only standby key (2026-11-26). A restore carries neither the standby key nor the server's SSH key, so a restored vault
// could not end anything on the server: the copy there stayed readable for up to 30 days. At "standby on" this computer now puts a
// second key on the server that can do exactly one thing, whatever it asks for: refuse the standby apps and remove the copies and the
// sealed key. It travels in the person's backup. It cannot read, replace or extend anything.
//
// The server here is a folder with an authorized_keys file; the stand-in for ssh does what sshd does with it: it looks up the offered
// key, and when its line carries command="...", runs that command and not the one asked for. Real shell, real ssh-keygen, the real
// standby server code. A real sshd is NOT in this test. Made-up data only.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { addItem } from '../src/context/vault.js';
import { encryptVault, readTextIfExists } from '../src/secure/vault-fs.js';
import { createGrant } from '../src/connect/grants.js';
import { KINDS } from '../src/context/doc.js';
import { SUBS } from '../src/context/silo.js';
import { recordUser } from '../src/sentinel/state.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { saveState, paths } from '../src/backup-server/store.js';
import type { Run, RunResult } from '../src/backup-server/transport.js';
import { addSlot, loadStandby, pushNow, standbyOn, type StandbyWire } from '../src/standby/sync.js';
import { runStandby } from '../src/standby/command.js';
import { DESTROY_REL } from '../src/standby/destroy.js';
import { StandbyCore } from '../src/standby/core.js';
import { makeBackup, restoreBackup } from '../src/vault/backup.js';

const KDF = { t: 1, m: 8192, p: 1 };
const PASS = 'standby destroy test passphrase';
const MAC_PASS = 'destroy test mac vault passphrase';
const BACKUP_PASS = 'destroy test backup passphrase';
const FACT = 'My dentist is Dr Quillfeather on Larch Street';
const dirs: string[] = [];
afterAll(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = (p: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); dirs.push(d); return d; };
const sha = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');
const sh = (cmd: string, cwd: string, input?: Uint8Array, extra: Record<string, string> = {}): RunResult => { const r = spawnSync('/bin/sh', ['-c', cmd], { cwd, input: input ? Buffer.from(input) : undefined, env: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', HOME: cwd, ...extra }, timeout: 30_000 }); return { code: r.status, stdout: r.stdout, stderr: String(r.stderr) }; };
const publicOf = (keyFile: string) => spawnSync('ssh-keygen', ['-y', '-f', keyFile], { encoding: 'utf8', timeout: 30_000 }).stdout.trim().split(/\s+/).slice(0, 2).join(' ');

/** A server: a home folder, its authorized_keys, and a stand-in for ssh (and ssh-agent) that treats keys as sshd does. */
function server() {
  const home = tmp('shrugbit-destroy-srv-');
  fs.mkdirSync(path.join(home, '.ssh'), { mode: 0o700 });
  const asked: Array<{ key: string; command: string; ran: string }> = [];
  const hooks: { up: boolean; wrongHost?: boolean; forceAll?: string; afterRead?: () => void; onKey?: (privateKey: string) => void } = { up: true };
  const publicOfText = (text: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-test-pub-')); try { const f = path.join(d, 'k'); fs.writeFileSync(f, text, { mode: 0o600 }); return publicOf(f); } finally { fs.rmSync(d, { recursive: true, force: true }); } };
  const run: Run = async (cmd, args, input) => {
    let sshArgs = args, privateKey: string | null = null, stdin = input;
    if (cmd === 'ssh-agent') {
      // The destroy key travels only into a private agent, through its standard input.
      expect(args.slice(0, 4)).toEqual(['sh', '-c', 'ssh-add -q -t 60 - >/dev/null 2>&1 || exit 70; exec ssh "$@"', 'sh']);
      sshArgs = args.slice(4); privateKey = Buffer.from(input!).toString('utf8'); stdin = undefined;
      expect(sshArgs).toContain('IdentityAgent=SSH_AUTH_SOCK');
      hooks.onKey?.(privateKey);
    } else expect(cmd).toBe('ssh');
    if (!hooks.up) return { code: 255, stdout: Buffer.alloc(0), stderr: 'ssh: connect to host port 22: Connection refused' };
    if (hooks.wrongHost && privateKey) return { code: 255, stdout: Buffer.alloc(0), stderr: '@@@ WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED! @@@\nHost key verification failed.' };
    const keyFile = sshArgs[sshArgs.indexOf('-i') + 1];
    const known = sshArgs.find(a => a.startsWith('UserKnownHostsFile='))!.slice('UserKnownHostsFile='.length);
    expect(fs.readFileSync(known, 'utf8')).toContain('ssh-ed25519 AAAAhostkey'); // the pinned host key goes with every connection
    expect(sshArgs).toContain('StrictHostKeyChecking=yes');
    const offered = privateKey ? publicOfText(privateKey) : publicOf(keyFile);
    if (privateKey) expect(fs.readFileSync(keyFile, 'utf8').trim()).toBe(offered); // the file given to ssh is the public half only
    const line = fs.readFileSync(path.join(home, '.ssh', 'authorized_keys'), 'utf8').split(/\r?\n/).find(l => l.includes(offered));
    if (!line) return { code: 255, stdout: Buffer.alloc(0), stderr: 'Permission denied (publickey).' };
    const forced = hooks.forceAll ?? /command="((?:[^"\\]|\\.)*)"/.exec(line)?.[1];
    const command = sshArgs[sshArgs.length - 1];
    asked.push({ key: offered, command, ran: forced ?? command });
    const r = sh(forced ?? command, home, forced ? undefined : stdin, forced ? { SSH_ORIGINAL_COMMAND: command } : {});
    if (command.startsWith('cd .ssh || exit 3') ) hooks.afterRead?.();
    return r;
  };
  return { home, run, asked, hooks, inDir: path.join(home, 'backups', 'standby'), outDir: path.join(home, 'backups', 'standby-log'), down: () => { hooks.up = false; }, keysFile: path.join(home, '.ssh', 'authorized_keys'), keys: () => fs.readFileSync(path.join(home, '.ssh', 'authorized_keys'), 'utf8') };
}

async function world(o: { others?: string[] } = {}) {
  const srv = server();
  const root = path.join(tmp('shrugbit-destroy-mac-'), 'vault');
  addItem({ kind: 'note', text: 'Vault for the destroy key test.', share: 'personal' }, root);
  encryptVault(root, { keychain: false, passphrase: MAC_PASS });
  addItem({ kind: 'note', text: `${FACT}.`, share: 'personal' }, root);
  for (const a of analyzeVault(root)) for (const s of a.spans) if (s.unit !== 'heading') recordUser(root, a.file.id, s.key, { silo: 'style', sub: SUBS.style[0], release: true });
  const g = createGrant({ vendor: 'Example App', kinds: [...KINDS], shares: ['personal', 'public'], silos: ['style'] }, root).grant;
  const slot = addSlot(root, g.id, 'My AI app on my phone').id;
  // This computer's own connection to the server: its main key is the one already authorized there.
  const p = paths(root); fs.mkdirSync(p.dir, { recursive: true, mode: 0o700 });
  expect(spawnSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'main', '-f', p.key], { timeout: 30_000 }).status).toBe(0);
  fs.writeFileSync(p.known, '192.0.2.10 ssh-ed25519 AAAAhostkey\n');
  const mainLine = fs.readFileSync(`${p.key}.pub`, 'utf8').trim();
  fs.writeFileSync(srv.keysFile, [...(o.others ?? []), mainLine].join('\n')); // no line end at the last line
  saveState(root, { version: 1, name: 'made-up-host', serverId: 1, sshKeyId: 1, ip: '192.0.2.10', user: 'shrugbit-backup', hostKey: 'ssh-ed25519 AAAAhostkey', location: 'x', serverType: 'x', currency: 'EUR', monthlyServer: 0, monthlyIpv4: null, createdAt: new Date().toISOString() });
  const wire: StandbyWire = {
    async upload(n, d) { fs.mkdirSync(srv.inDir, { recursive: true }); fs.writeFileSync(path.join(srv.inDir, n), d); },
    async sha256(n) { return sha(fs.readFileSync(path.join(srv.inDir, n))); },
    async rename(a, b) { fs.renameSync(path.join(srv.inDir, a), path.join(srv.inDir, b)); },
    async remove(n) { fs.rmSync(path.join(srv.inDir, n), { force: true }); },
    async list() { try { return fs.readdirSync(srv.inDir); } catch { return []; } },
    async downloadLog() { return null; },
    async rotateLog() { /* not used */ },
  };
  const cmd = async (args: string[], at = root, answers: string[] = []) => {
    const out: string[] = [];
    const secrets = [PASS, PASS];
    await runStandby(args, { root: at, home: at, out: l => out.push(l), ensureOpen: async () => {}, wire: () => wire, run: (c: string, a: string[], i?: Uint8Array) => srv.run(c, a, i), kdf: KDF,
      input: { secret: async () => Buffer.from(secrets.shift() ?? ''), line: async () => answers.shift() ?? '' } });
    return out.join('\n');
  };
  return { srv, root, wire, slot, cmd, mainLine };
}
type World = Awaited<ReturnType<typeof world>>;
const destroyLines = (w: World) => w.srv.keys().split('\n').filter(l => l.endsWith(' shrugbit-standby-destroy'));
const backup = (from: string) => makeBackup(from, BACKUP_PASS, { withConnections: true, kdf: KDF }).blob;
const restore = (from: string, current: string | null = from, blob = backup(from)) => {
  const to = path.join(tmp('shrugbit-destroy-restored-'), 'vault');
  const r = restoreBackup(blob, BACKUP_PASS, to, { encrypt: true, passphrase: MAC_PASS, current });
  return { to, r };
};
/** A standby server opened now, and everything an app can ask it. */
function opened(w: World) {
  const core = new StandbyCore({ inDir: w.srv.inDir, outDir: w.srv.outDir });
  expect(core.unlock(PASS, 8)).toMatchObject({ ok: true });
  return core;
}
const everything = (core: StandbyCore, slot: string) => ['get_context', 'search', 'get_profile', 'get_offer'].map(name => JSON.stringify(core.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: name === 'search' ? { query: 'dentist' } : {} } }, slot))).join('\n');

describe('standby on puts a destroy-only key on the server and keeps it in the vault', () => {
  it('one restricted line beside the person\'s own keys, none of them lost; the key is in the vault, sealed, and not the main one', async () => {
    const other = 'ssh-ed25519 AAAAsomeoneelse laptop';
    const w = await world({ others: [other, '# a comment of the person\'s'] });
    const said = await w.cmd(['on']);
    expect(said).toMatch(/a key that can only remove and stop that copy is now on the server and in this vault/);
    expect(destroyLines(w)).toHaveLength(1);
    expect(destroyLines(w)[0]).toMatch(/^restrict,command="[^"]+" ssh-ed25519 \S+ shrugbit-standby-destroy$/);
    expect(w.srv.keys().split('\n').slice(1).join('\n')).toBe([other, '# a comment of the person\'s', w.mainLine].join('\n')); // every other byte as it was
    for (const l of [other, w.mainLine, '# a comment of the person\'s']) expect(w.srv.keys().split('\n')).toContain(l);
    const cred = JSON.parse(readTextIfExists(path.join(w.root, DESTROY_REL))!) as { privateKey: string; ip: string; user: string; hostKey: string };
    expect(cred).toMatchObject({ ip: '192.0.2.10', user: 'shrugbit-backup', hostKey: 'ssh-ed25519 AAAAhostkey' });
    expect(cred.privateKey).toContain('PRIVATE KEY');
    expect(cred.privateKey).not.toBe(fs.readFileSync(paths(w.root).key, 'utf8'));
    expect(fs.readFileSync(path.join(w.root, DESTROY_REL)).includes('PRIVATE KEY')).toBe(false); // sealed on disk
    expect(fs.readdirSync(w.root).filter(n => n.startsWith('.destroy-'))).toEqual([]);
    // Turning it on again replaces the line, never adds a second.
    await w.cmd(['on']);
    expect(destroyLines(w)).toHaveLength(1);
  }, 120_000);

  it('a server file with no other key in it: nothing is written, standby is on, no destroy key is claimed', async () => {
    const w = await world();
    // The stand-in still finds the main key in a comment line; as sshd reads it, no key line of the person's remains.
    fs.writeFileSync(w.srv.keysFile, `# ${w.mainLine}\n`);
    const before = w.srv.keys();
    const said = await w.cmd(['on']);
    expect(said).toMatch(/Standby is on/);
    expect(said).toMatch(/No destroy key was set up this time/);
    expect(said).not.toMatch(/is now on the server/);
    expect(w.srv.keys()).toBe(before);
    expect(readTextIfExists(path.join(w.root, DESTROY_REL))).toBeNull();
  }, 120_000);
});

// Referee of 164d935 (2026-11-26): ways the edit of the person's own authorized_keys lost a line, kept an old key alive, or left more.
describe('the person\'s authorized_keys', () => {
  const mine = ['ssh-ed25519 AAAAmine1 my laptop shrugbit-standby-destroy', 'restrict,command="echo person-ok" ssh-ed25519 AAAAmine2 shrugbit-standby-destroy', '', '# kept'];
  const without = (w: World) => w.srv.keys().split('\n').filter(l => !/^restrict,command="case /.test(l)).join('\n');

  it('lines of the person\'s that only end like ours stay, byte for byte, through "on", "on" again and "off"', async () => {
    const w = await world({ others: mine });
    const before = w.srv.keys();
    await w.cmd(['on']);
    expect(without(w)).toBe(before);
    await w.cmd(['on']);
    expect(destroyLines(w).filter(l => l.startsWith('restrict,command="case '))).toHaveLength(1);
    expect(without(w)).toBe(before);
    await w.cmd(['off']);
    expect(w.srv.keys()).toBe(before);
  }, 120_000);

  it('a file turned to CRLF line ends: setting up again still removes the earlier destroy line, and the old key is refused', async () => {
    const w = await world();
    await w.cmd(['on']);
    const older = backup(w.root);
    fs.writeFileSync(w.srv.keysFile, w.srv.keys().replace(/\n/g, '\r\n'));
    await w.cmd(['on']);
    expect(w.srv.keys().split(/\r?\n/).filter(l => l.startsWith('restrict,command="case '))).toHaveLength(1);
    const { to } = restore(w.root, null, older);
    await expect(w.cmd(['destroy'], to, ['destroy'])).rejects.toThrow(/no longer accepts/);
    await w.cmd(['off']);
    expect(w.srv.keys()).not.toContain('restrict,command="case ');
  }, 180_000);

  it('a link instead of a plain file is refused: the link and what it points to stay as they are', async () => {
    const w = await world();
    const target = path.join(w.srv.home, 'real_keys');
    fs.renameSync(w.srv.keysFile, target); fs.symlinkSync(target, w.srv.keysFile);
    const before = fs.readFileSync(target, 'utf8');
    expect(await w.cmd(['on'])).toMatch(/No destroy key was set up this time \(authorized_keys there is a link or not a plain file\)/);
    expect(fs.lstatSync(w.srv.keysFile).isSymbolicLink()).toBe(true);
    expect(fs.readFileSync(target, 'utf8')).toBe(before);
  }, 120_000);

  it('changed by someone else while Shrugbit worked: refused, their line stays, nothing is left over', async () => {
    const w = await world();
    w.srv.hooks.afterRead = () => { w.srv.hooks.afterRead = undefined; fs.appendFileSync(w.srv.keysFile, '\nssh-ed25519 AAAAadded meanwhile\n'); };
    expect(await w.cmd(['on'])).toMatch(/No destroy key was set up this time \(the file changed while Shrugbit worked\)/);
    expect(w.srv.keys()).toContain('ssh-ed25519 AAAAadded meanwhile');
    expect(w.srv.keys()).not.toContain('restrict,command="case ');
    expect(fs.readdirSync(path.join(w.srv.home, '.ssh'))).toEqual(['authorized_keys']);
  }, 120_000);

  it('another run holds the lock: refused and nothing changed; a lock left long ago does not block', async () => {
    const w = await world();
    const lockDir = path.join(w.srv.home, '.ssh', '.shrugbit-keys.lock');
    fs.mkdirSync(lockDir);
    const before = w.srv.keys();
    expect(await w.cmd(['on'])).toMatch(/another Shrugbit is changing that file/);
    expect(w.srv.keys()).toBe(before);
    expect(fs.existsSync(lockDir)).toBe(true); // not ours to remove
    const long = new Date(Date.now() - 3600_000); fs.utimesSync(lockDir, long, long);
    expect(await w.cmd(['on'])).toMatch(/is now on the server/);
    expect(fs.existsSync(lockDir)).toBe(false);
  }, 120_000);

  it('a server that does not run the script for the new key: not claimed, the line taken off again', async () => {
    const w = await world();
    const before = w.srv.keys();
    w.srv.hooks.afterRead = () => {};
    const real = w.srv.run;
    // A server-wide forced command: every connection runs it instead (checked only for the destroy key's connection).
    const forced: Run = async (cmd, args, input) => { if (cmd !== 'ssh-agent') return real(cmd, args, input); w.srv.hooks.forceAll = 'echo something-else'; try { return await real(cmd, args, input); } finally { w.srv.hooks.forceAll = undefined; } };
    w.srv.run = forced;
    const said = await w.cmd(['on']);
    expect(said).toMatch(/No destroy key was set up this time \(the server did not accept the new key/);
    expect(w.srv.keys()).toBe(before);
    expect(readTextIfExists(path.join(w.root, DESTROY_REL))).toBeNull();
  }, 120_000);

  it('the private half is never in a file on the way, and the check does nothing but answer', async () => {
    const w = await world();
    const looked: string[] = [];
    // Another test's own temporary folder can vanish mid-walk (round 72): a folder that is gone holds nothing. Any other error still fails.
    const entries = (dir: string): fs.Dirent[] => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []; throw e; } };
    const holds = (dir: string, needle: string): string[] => entries(dir).flatMap(e => { const f = path.join(dir, e.name); if (e.isDirectory()) return e.name.startsWith('shrugbit-test-pub-') ? [] : holds(f, needle); if (!e.isFile()) return []; try { return fs.readFileSync(f).includes(needle) ? [f] : []; } catch { return []; } });
    w.srv.hooks.onKey = k => { const body = k.split('\n')[3]; looked.push(...holds(os.tmpdir(), body), ...holds(w.root, body)); looked.push('looked'); };
    await w.cmd(['on']);
    const { to } = restore(w.root);
    const before = fs.readdirSync(w.srv.inDir).sort().join(' ');
    expect(fs.readdirSync(w.srv.inDir).sort().join(' ')).toBe(before); // "on" checked the key and removed nothing
    await w.cmd(['destroy'], to, ['destroy']);
    expect(looked).toEqual(['looked', 'looked']);
    expect(w.srv.asked.filter(a => a.command === 'shrugbit-check')).toHaveLength(1);
  }, 120_000);

  it('another host key is said as that, not as no answer', async () => {
    const w = await world();
    await w.cmd(['on']);
    const { to } = restore(w.root);
    w.srv.hooks.wrongHost = true;
    await expect(w.cmd(['destroy'], to, ['destroy'])).rejects.toThrow(/different host key.*nothing was sent/s);
  }, 120_000);
});

describe('a restored vault ends the standby copy, and can do nothing else', () => {
  it('destroy: copies and sealed key gone, an open server refuses and gives no note, it cannot be opened again; running it twice changes nothing', async () => {
    const w = await world();
    await w.cmd(['on']);
    const { to, r } = restore(w.root);
    expect(r.strict.mayLoosen.join(' ')).toMatch(/the copy on your server stays as it was last sent.*shrugbit standby destroy/);
    const core = opened(w);
    expect(everything(core, w.slot)).toContain('Quillfeather'); // the control: it reads before
    // Without the word, nothing happens.
    expect(await w.cmd(['destroy'], to, ['no'])).toMatch(/Nothing was changed/);
    expect(fs.readdirSync(w.srv.inDir).some(n => n.endsWith('.sbp'))).toBe(true);
    const said = await w.cmd(['destroy'], to, ['destroy']);
    expect(said).toMatch(/The copies and the sealed key are removed from the server/);
    expect(fs.readdirSync(w.srv.inDir).filter(n => /\.sbp|standby-key/.test(n))).toEqual([]);
    const after = everything(core, w.slot);
    expect(after).not.toContain('Quillfeather');
    expect(after).toMatch(/damaged|locked/i);
    expect(everything(new StandbyCore({ inDir: w.srv.inDir, outDir: w.srv.outDir }), w.slot)).not.toContain('Quillfeather');
    expect(new StandbyCore({ inDir: w.srv.inDir, outDir: w.srv.outDir }).unlock(PASS, 8)).toMatchObject({ ok: false });
    expect(loadStandby(to).on).toBe(false);
    const snapshot = () => fs.readdirSync(w.srv.inDir).sort().map(n => `${n}:${sha(fs.readFileSync(path.join(w.srv.inDir, n)))}`).join(' ') + w.srv.keys();
    const once = snapshot();
    expect(await w.cmd(['destroy'], to, ['destroy'])).toMatch(/removed from the server/);
    expect(snapshot()).toBe(once);
  }, 180_000);

  it('whatever the key is asked to do, only its one script runs: no reading, no writing, no other command', async () => {
    const w = await world();
    await w.cmd(['on']);
    const cred = JSON.parse(readTextIfExists(path.join(w.root, DESTROY_REL))!) as { privateKey: string };
    const d = tmp('shrugbit-destroy-key-');
    fs.writeFileSync(path.join(d, 'k.pub'), `${(cred as unknown as { publicKey: string }).publicKey}\n`);
    fs.writeFileSync(path.join(d, 'known'), '192.0.2.10 ssh-ed25519 AAAAhostkey\n');
    const copy = fs.readFileSync(path.join(w.srv.inDir, 'standby-key.json'), 'utf8');
    const r = await w.srv.run('ssh-agent', ['sh', '-c', 'ssh-add -q -t 60 - >/dev/null 2>&1 || exit 70; exec ssh "$@"', 'sh', '-i', path.join(d, 'k.pub'), '-o', 'IdentityAgent=SSH_AUTH_SOCK', '-o', 'StrictHostKeyChecking=yes', '-o', `UserKnownHostsFile=${path.join(d, 'known')}`, 'host', 'cat backups/standby/standby-key.json; echo x > pwned; cat .ssh/authorized_keys'], Buffer.from(cred.privateKey));
    expect(fs.existsSync(path.join(w.srv.home, 'pwned'))).toBe(false);
    expect(r.stdout.toString()).toBe('shrugbit-standby-destroyed\n');
    expect(r.stdout.toString()).not.toContain(copy.slice(0, 40));
    // The script itself prints nothing from the server and writes only the one mark.
    const script = /command="([^"]+)"/.exec(destroyLines(w)[0])![1];
    expect(script).not.toMatch(/\b(cat|cp|tee|curl|wget|base64|ssh|scp|eval|source)\b|\$\(|`|authorized_keys/);
    // What the connection asked for is only compared with the check word, never run.
    expect(script.match(/SSH_ORIGINAL_COMMAND/g)).toHaveLength(1);
    expect(script.startsWith('case x$SSH_ORIGINAL_COMMAND in xshrugbit-check) echo ')).toBe(true);
  }, 120_000);

  it('a later "standby on" replaces the key: the one in the older backup is refused and removes nothing', async () => {
    const w = await world();
    await w.cmd(['on']);
    const older = backup(w.root);
    await w.cmd(['on']);
    const { to } = restore(w.root, null, older); // the older backup, restored on another computer
    await expect(w.cmd(['destroy'], to, ['destroy'])).rejects.toThrow(/Not destroyed/);
    expect(fs.readdirSync(w.srv.inDir).some(n => n.endsWith('.sbp'))).toBe(true);
    expect(everything(opened(w), w.slot)).toContain('Quillfeather');
    // The same older backup restored beside the vault in use: the key in use there comes with it.
    const newer = restore(w.root, w.root, older).to;
    expect(await w.cmd(['destroy'], newer, ['destroy'])).toMatch(/removed from the server/);
  }, 180_000);

  it('fail closed: no answer, no key, or a damaged one: says it was not destroyed', async () => {
    const w = await world();
    await w.cmd(['on']);
    const { to } = restore(w.root);
    w.srv.down();
    const left = () => fs.readdirSync(os.tmpdir()).filter(n => n.startsWith('shrugbit-destroy-ssh-'));
    await expect(w.cmd(['destroy'], to, ['destroy'])).rejects.toThrow(/Not destroyed.*may still serve the copy/s);
    expect(left()).toEqual([]); // the private key written for ssh is gone, after a failure too
    expect(fs.readdirSync(to).filter(n => n.startsWith('.destroy-'))).toEqual([]);
    fs.rmSync(path.join(to, DESTROY_REL));
    await expect(w.cmd(['destroy'], to, ['destroy'])).rejects.toThrow(/holds no destroy key/);
    fs.writeFileSync(path.join(to, DESTROY_REL), 'not a sealed file');
    await expect(w.cmd(['destroy'], to, ['destroy'])).rejects.toThrow();
  }, 120_000);

  it('a setup made before this change: the restore says there is no key and what to do instead', async () => {
    const w = await world();
    await standbyOn(w.root, PASS, 'made-up-host', w.wire, new Date(), KDF); // standby on as it was: no destroy key
    const { to, r } = restore(w.root);
    expect(r.strict.mayLoosen.join(' ')).toMatch(/This backup has no destroy key/);
    expect(r.strict.mayLoosen.join(' ')).not.toMatch(/shrugbit standby destroy/);
    await expect(w.cmd(['destroy'], to, ['destroy'])).rejects.toThrow(/holds no destroy key/);
  }, 120_000);

  it('said plainly and true: a computer that still holds the setup can send a new copy afterwards', async () => {
    const w = await world();
    await w.cmd(['on']);
    const { to } = restore(w.root);
    expect(await w.cmd(['destroy'], to, ['destroy'])).toMatch(/A Shrugbit that still holds this setup can send a new copy/);
    await pushNow(w.root, w.wire, new Date(), { force: true });
    expect(fs.readdirSync(w.srv.inDir).some(n => n.endsWith('.sbp'))).toBe(true);
  }, 120_000);

  it('standby off takes the destroy line and the key away', async () => {
    const w = await world();
    await w.cmd(['on']);
    await w.cmd(['off']);
    expect(destroyLines(w)).toHaveLength(0);
    expect(w.srv.keys().split('\n')).toContain(w.mainLine);
    expect(readTextIfExists(path.join(w.root, DESTROY_REL))).toBeNull();
  }, 120_000);
});
