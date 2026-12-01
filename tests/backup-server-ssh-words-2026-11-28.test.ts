// cov2 F3 (2026-11-28): a planted `user` or `ip` in backup-server/state.json must never become an ssh option.
// Before the fix, store.ts checked only that `user` was a string, and transport.ts built `${user}@${ip}` as one ssh word, so a user
// "-oProxyCommand=..." was read by ssh as an option that runs a local program (seen with `ssh -G`, which prints the configuration and
// never connects). Made-up data only; nothing connects anywhere.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { sshOptions, sshTransport, type Run } from '../src/backup-server/transport.js';
import { loadState, paths } from '../src/backup-server/store.js';
import { standbySshOptions } from '../src/standby/sync.js';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
const home = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-sshwords-')); dirs.push(d); fs.mkdirSync(path.join(d, 'backup-server'), { mode: 0o700 }); return d; };
const state = (over: Record<string, unknown>) => ({ version: 1, name: 'shrugbit-backup-test', serverId: 1, sshKeyId: 2, ip: '203.0.113.10', user: 'shrugbit-backup', hostKey: 'ssh-ed25519 AAAA', location: 'fsn1', serverType: 'cx22', currency: 'EUR', monthlyServer: 4, monthlyIpv4: null, createdAt: '2026-11-28T00:00:00Z', ...over });
const plant = (h: string, over: Record<string, unknown>) => fs.writeFileSync(paths(h).state, JSON.stringify(state(over)), { mode: 0o600 });

const BAD_USERS = ['-oProxyCommand=touch_PLANTED_MARK', '-l', '', 'root@evil', 'a b', 'name;rm', 'x'.repeat(40), 'user\n', '..'];
const BAD_IPS = ['-oProxyCommand=x', 'host.example', '203.0.113.10 -v', 'fe80::1%en0', '203.0.113', '999.1.1.1', '[::1]', '127.0.0.1;id'];

describe('backup-server state: only a plain user name and an IP address literal', () => {
  it('refuses every planted user', () => {
    for (const user of BAD_USERS) { const h = home(); plant(h, { user }); expect(() => loadState(h), JSON.stringify(user)).toThrow(/not a plain user name or IP address/); }
  });
  it('refuses every planted address', () => {
    for (const ip of BAD_IPS) { const h = home(); plant(h, { ip }); expect(() => loadState(h), JSON.stringify(ip)).toThrow(/not a plain user name or IP address/); }
  });
  it('still loads a real state: IPv4, IPv6, and a server still being made (empty address)', () => {
    for (const ip of ['203.0.113.10', '2001:db8::1', '']) { const h = home(); plant(h, { ip }); expect(loadState(h)!.ip).toBe(ip); }
  });
});

describe('ssh words: the destination is never read as an option', () => {
  const t = { ip: '203.0.113.10', keyFile: '/h/id', knownHostsFile: '/h/known' };
  it('ends the options with -- right before the destination, and nothing after the options starts with -', () => {
    for (const o of [sshOptions(t), sshOptions({ ...t, user: 'shrugbit' }), standbySshOptions({ ...t, keyFile: '/h/b/id' })]) {
      const end = o.indexOf('--');
      expect(end).toBe(o.length - 2);
      expect(o.slice(end + 1).every(a => !a.startsWith('-'))).toBe(true);
    }
  });
  it('refuses to build words for a planted user or address (the second line after loadState)', () => {
    for (const user of BAD_USERS) expect(() => sshOptions({ ...t, user }), JSON.stringify(user)).toThrow(/Nothing was sent/);
    for (const ip of [...BAD_IPS, '']) expect(() => sshOptions({ ...t, ip }), JSON.stringify(ip)).toThrow(/Nothing was sent/);
  });
  it('runs no program at all for a planted address, and ends ssh-keyscan options with --', async () => {
    const calls: string[][] = [];
    const run: Run = async (cmd, args) => { calls.push([cmd, ...args]); return { code: 0, stdout: Buffer.from('203.0.113.10 ssh-ed25519 AAAA\n'), stderr: '' }; };
    await expect(sshTransport({ ...t, ip: '-oProxyCommand=x' }, run).hostKey()).rejects.toThrow(/Nothing was sent/);
    await expect(sshTransport({ ...t, user: '-oProxyCommand=x' }, run).list()).rejects.toThrow(/Nothing was sent/);
    expect(calls).toEqual([]);
    await sshTransport(t, run).hostKey();
    expect(calls[0].slice(-2)).toEqual(['--', '203.0.113.10']);
  });
  it.skipIf(spawnSync('ssh', ['-V']).error !== undefined)('ssh -G (prints configuration, never connects) shows no proxycommand for the words built', () => {
    const o = sshOptions(t);
    const r = spawnSync('ssh', ['-F', 'none', '-G', ...o], { encoding: 'utf8', timeout: 10_000, env: { PATH: '/usr/bin:/bin', HOME: os.tmpdir() } });
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/^hostname 203\.0\.113\.10$/m);
    expect(r.stdout).toMatch(/^user shrugbit-backup$/m);
    expect(r.stdout).not.toMatch(/^proxycommand /m);
    // And the way it was before: the planted word in the destination's place, followed by the remote command as ssh is always given
    // one, without -- , is read by ssh as an option (the attack this closes).
    const before = spawnSync('ssh', ['-F', 'none', '-G', '-oProxyCommand=touch_PLANTED_MARK@203.0.113.10', 'sha256sum'], { encoding: 'utf8', timeout: 10_000, env: { PATH: '/usr/bin:/bin', HOME: os.tmpdir() } });
    expect(before.stdout + before.stderr).toMatch(/proxycommand touch_PLANTED_MARK/i);
    // With -- in front, the same word is a destination, not an option.
    const after = spawnSync('ssh', ['-F', 'none', '-G', '--', '-oProxyCommand=touch_PLANTED_MARK@203.0.113.10', 'sha256sum'], { encoding: 'utf8', timeout: 10_000, env: { PATH: '/usr/bin:/bin', HOME: os.tmpdir() } });
    expect(after.stdout).not.toMatch(/^proxycommand /m);
  });
});
