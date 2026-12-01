// The shared SSH connection's socket path (2026-11-26, real-server drill). macOS allows 103 bytes for such a path, and ssh makes the
// socket under a temporary name 17 characters longer than the one asked for. The old rule forgot those 17: with a key folder of 42 to
// 55 characters, which is the default folder of a Mac account name of 11 to 24 letters, every standby send failed ("too long for Unix
// domain socket"; measured on a real server, 41 worked and 42 failed). The socket stays beside the key, in the same private folder.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { standbySshOptions } from '../src/standby/sync.js';
import { sshOptions } from '../src/backup-server/transport.js';

const MAC_MAX = 103;
const SSH_TEMP = 17;
const opts = (dir: string, ip = '192.0.2.10') => standbySshOptions({ ip, user: 'shrugbit', keyFile: `${dir}/id_ed25519`, knownHostsFile: `${dir}/known_hosts` });
const controlPath = (o: string[]) => o.find(x => x.startsWith('ControlPath='))?.slice('ControlPath='.length) ?? null;
/** What ssh writes on disk while it makes the socket: %C is 40 hex characters, %% is one %. */
const onDisk = (cp: string) => Buffer.byteLength(cp.replace(/%C/g, 'a'.repeat(40)).replace(/%%/g, '%')) + SSH_TEMP;
const home = (letters: number) => `/Users/${'n'.repeat(letters)}/.shrugbit/backup-server`;

describe('the standby SSH socket path fits what the system allows', () => {
  it('account names of 1 to 40 letters at the default folder: one shared connection, a path that fits, beside the key', () => {
    for (let n = 1; n <= 40; n++) {
      const o = opts(home(n));
      const cp = controlPath(o);
      expect(o, `${n} letters`).toContain('ControlMaster=auto');
      expect(o, `${n} letters`).toContain('ControlPersist=60');
      expect(path.dirname(cp!), `${n} letters`).toBe(home(n));
      expect(onDisk(cp!), `${n} letters`).toBeLessThanOrEqual(MAC_MAX);
    }
  });
  it('the measured edge: 41 characters keep the long name, 42 and 24-letter accounts get the short one', () => {
    expect(controlPath(opts(home(10)))).toBe(`${home(10)}/sbs-%C`); // 41 characters
    for (const n of [11, 24]) expect(controlPath(opts(home(n)))).toMatch(new RegExp(`^${home(n)}/s-[0-9a-f]{12}$`));
  });
  it('the short name differs by server, so one server\'s open connection is never used for another', () => {
    expect(controlPath(opts(home(24), '192.0.2.10'))).not.toBe(controlPath(opts(home(24), '192.0.2.11')));
    expect(controlPath(opts(home(24)))).toBe(controlPath(opts(home(24))));
  });
  it('bytes are counted, not characters, and a % in the folder is not read as an ssh token', () => {
    const wide = `/Users/${'é'.repeat(20)}/.shrugbit/backup-server`; // 31 + 40 bytes
    expect(onDisk(controlPath(opts(wide))!)).toBeLessThanOrEqual(MAC_MAX);
    // 39 characters, 47 bytes: counted in characters, the long name would be picked and would not fit.
    const mixed = `/Users/${'é'.repeat(8)}/.shrugbit/backup-server`;
    expect(mixed.length).toBeLessThanOrEqual(41);
    expect(onDisk(controlPath(opts(mixed))!)).toBeLessThanOrEqual(MAC_MAX);
    expect(controlPath(opts('/Users/a%h/b'))).toBe('/Users/a%%h/b/sbs-%C');
  });
  it('a folder too long for any socket name: no shared connection at all, and never /tmp', () => {
    for (const n of [41, 60, 200]) {
      const o = opts(home(n));
      expect(o).toContain('ControlMaster=no');
      expect(controlPath(o)).toBeNull();
    }
    for (let n = 1; n <= 200; n++) expect(opts(home(n)).join(' ')).not.toContain('/tmp/');
  });
  it('host-key pinning and key use are the same with the short name', () => {
    const o = opts(home(24));
    for (const x of ['StrictHostKeyChecking=yes', `UserKnownHostsFile=${home(24)}/known_hosts`, 'GlobalKnownHostsFile=/dev/null', 'IdentitiesOnly=yes', 'PasswordAuthentication=no', 'ForwardAgent=no']) expect(o).toContain(x);
  });
});

// A folder with a space (referee of fe501a6, 2026-11-26): ssh refused the whole command ("extra arguments"), so nothing could be sent.
// Read back by the real ssh with -G, which parses the options and connects nowhere.
describe('a folder with a space in its path', () => {
  const read = (dir: string) => {
    const o = opts(dir);
    const r = spawnSync('ssh', ['-G', ...o], { encoding: 'utf8', timeout: 30_000 });
    return { o, code: r.status, err: r.stderr, line: (name: string) => r.stdout.split('\n').find(l => l.toLowerCase().startsWith(`${name} `))?.slice(name.length + 1) };
  };
  for (const dir of ['/Users/sam/Mobile Documents/bs', '/Users/sam/a%h b/bs', "/Users/sam/Sam's Mac/bs", '/Users/sam/#1 vault/bs', `/Users/${'n'.repeat(10)} x/.shrugbit/backup-server`]) {
    it(`${dir}: ssh reads the options, the socket and the pinned host file are the ones in that folder`, () => {
      const r = read(dir);
      expect(r.err).not.toMatch(/extra arguments|bad configuration/i);
      expect(r.code).toBe(0);
      expect(r.line('userknownhostsfile')).toBe(`${dir}/known_hosts`);
      expect(r.line('controlpath')!.startsWith(`${dir}/`)).toBe(true);
    });
  }
  it('a folder with a quote mark or a backslash gets no shared connection (it cannot be written safely)', () => {
    for (const dir of ['/Users/sam/a"b/bs', '/Users/sam/a\\b/bs']) expect(opts(dir)).toContain('ControlMaster=no');
  });
});

// A percent sign in the key's folder (2026-11-26): ssh reads % in the key path as the start of its own tokens, so the key in
// "a%h dir" was looked for in "ah dir", and "%q" stopped ssh. Escaping it in -i does not work either (ssh then looks for the %% path
// first and drops the key). The real ssh loads the key here; its proxy command is "true", so it connects nowhere.
describe('a folder with a percent sign in its path', () => {
  const made: string[] = [];
  afterAll(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
  for (const folder of ['a%h dir', 'z%q', '100% mine', 'plain dir']) {
    it(`${folder}: ssh loads the very key file in that folder`, () => {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-pct-')); made.push(root);
      const dir = path.join(root, folder); fs.mkdirSync(dir);
      const key = path.join(dir, 'id_ed25519');
      expect(spawnSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', key], { timeout: 30_000 }).status).toBe(0);
      for (const o of [sshOptions({ ip: '192.0.2.10', keyFile: key, knownHostsFile: path.join(dir, 'known_hosts') }), standbySshOptions({ ip: '192.0.2.10', keyFile: key, knownHostsFile: path.join(dir, 'known_hosts') })]) {
        // ControlMaster is switched off for this run only: the first value given wins.
        const r = spawnSync('ssh', ['-F', 'none', '-v', '-o', 'ControlMaster=no', '-o', 'ControlPath=none', '-o', 'ProxyCommand=/usr/bin/true', ...o], { encoding: 'utf8', timeout: 30_000 });
        const loaded = r.stderr.split('\n').filter(l => l.includes(`identity file ${key} type `));
        expect(loaded.length, r.stderr.split('\n').filter(l => /identity|percent|unknown|Warning/.test(l)).join(' | ')).toBeGreaterThan(0);
        expect(loaded[0]).not.toContain('type -1');
        expect(o).toContain('IdentitiesOnly=yes');
      }
    }, 60_000);
  }
});
