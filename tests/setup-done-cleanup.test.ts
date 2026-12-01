// After the one-paste setup (2026-10-21): once the person has set the passphrase, the setup code is spent, but it stayed in
// /root/Shrugbit-SETUP.txt, on the console's login text and on the console screen. The setup script now waits in the
// background for Shrugbit's setup-done marker, then removes the code from those files and says on the console that setup is
// complete, with no code. Tested as tests/cloud-init.test.ts tests the script: extracted from the rendered cloud-init file
// and run in a temporary folder, with only `ip`, `curl`, `apt-get`, `docker`, `dpkg` and `id` faked.
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import YAML from 'yaml';
import { renderCloudInit } from '../scripts/render-cloud-init.mjs';

const RELEASE = 'https://github.com/shrugbit-test/shrugbit/releases/download/v0.1.0/shrugbit-0.1.0.tar.gz';
const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
const SHELLS = ['/bin/sh', '/bin/dash'].filter(s => fs.existsSync(s));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-setup-done-'));

// Docker answers the marker question from a file in the sandbox, as Shrugbit's container would from /data/vault.setup-done.
const FAKES: Record<string, string> = {
  ufw: 'case "$*" in status*) echo "Status: active" ;; esac',
  sysctl: ':',
  swapoff: ':',
  id: '[ "$1" = "-u" ] && echo 0 || echo "uid=0(root)"',
  ip: 'case "$*" in *-4*) echo "2: eth0    inet 49.12.34.56/32 scope global eth0" ;; esac; exit 0',
  dpkg: 'echo amd64',
  'apt-get': ': > "$SHRUGBIT_SANDBOX/fake/docker-installed"',
  docker: [
    'echo "$*" >> "$SHRUGBIT_SANDBOX/fake/docker.log"',
    'case "$*" in',
    '  "compose version") [ -e "$SHRUGBIT_SANDBOX/fake/docker-installed" ] ;;',
    '  "compose exec -T shrugbit cat /data/vault.setup-done") cat "$SHRUGBIT_SANDBOX/fake/vault.setup-done" ;;',
    '  *) exit 0 ;;',
    'esac',
  ].join('\n'),
  curl: [
    'out=""; url=""',
    'while [ $# -gt 0 ]; do case "$1" in -o) out="$2"; shift 2 ;; -*) shift ;; *) url="$1"; shift ;; esac; done',
    'case "$url" in https://download.docker.com/linux/*/gpg) echo "FAKE KEY" > "$out" ;; "$FAKE_RELEASE_URL") cp "$SHRUGBIT_SANDBOX/fake/release.tar.gz" "$out" ;; *) exit 22 ;; esac',
  ].join('\n'),
};
const fakebin = path.join(tmp, 'fakebin');
let script = '';
let env = '';

beforeAll(() => {
  fs.mkdirSync(fakebin);
  for (const [name, body] of Object.entries(FAKES)) fs.writeFileSync(path.join(fakebin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  // macOS checks a program the first time it runs (Gatekeeper and XProtect): 1.6 s for these nine on a quiet machine, and
  // 21.1 s once under a full parallel suite (release gate round 34, 2026-11-05, read from the system log), which is not the
  // setup script's time. Each stand-in runs once here, in its own folder, so the timed run below measures the script alone.
  const warm = path.join(tmp, 'warm');
  fs.mkdirSync(path.join(warm, 'fake'), { recursive: true });
  for (const name of Object.keys(FAKES)) spawnSync(path.join(fakebin, name), [], { env: { PATH: '/usr/bin:/bin', SHRUGBIT_SANDBOX: warm }, timeout: 60_000 });
  const stage = path.join(tmp, 'stage');
  fs.mkdirSync(path.join(stage, 'shrugbit-0.1.0', 'deploy'), { recursive: true });
  fs.writeFileSync(path.join(stage, 'shrugbit-0.1.0', 'deploy', 'docker-compose.yml'), 'services: {}\n');
  fs.copyFileSync(path.resolve(import.meta.dirname, '..', 'deploy', 'harden-host.sh'), path.join(stage, 'shrugbit-0.1.0', 'deploy', 'harden-host.sh'));
  expect(spawnSync('tar', ['-czf', path.join(tmp, 'release.tar.gz'), '-C', stage, 'shrugbit-0.1.0'], { env: { ...process.env, COPYFILE_DISABLE: '1' } }).status).toBe(0);
  const doc = YAML.parse(renderCloudInit({ release: RELEASE, sha256: sha(fs.readFileSync(path.join(tmp, 'release.tar.gz'))) }));
  env = doc.write_files[0].content;
  script = doc.write_files[1].content;
});

/** A server in a folder; `wait` and `poll` bound the background wait for the marker (seconds). */
function server(wait: number, poll: number, envText?: string) {
  const dir = fs.mkdtempSync(path.join(tmp, 'box-'));
  for (const d of ['etc/shrugbit', 'etc/apt/sources.list.d', 'root', 'dev', 'proc', 'fake']) fs.mkdirSync(path.join(dir, d), { recursive: true });
  fs.writeFileSync(path.join(dir, 'etc/shrugbit/release.env'), envText ?? env);
  fs.writeFileSync(path.join(dir, 'etc/os-release'), 'ID=ubuntu\nVERSION_CODENAME=noble\n');
  fs.writeFileSync(path.join(dir, 'proc/meminfo'), 'MemTotal:        3920000 kB\n');
  for (const t of ['console', 'tty1', 'ttyS0']) fs.writeFileSync(path.join(dir, 'dev', t), '');
  fs.copyFileSync(path.join(tmp, 'release.tar.gz'), path.join(dir, 'fake/release.tar.gz'));
  fs.writeFileSync(path.join(dir, 'setup.sh'), script, { mode: 0o700 });
  const p = (x: string) => path.join(dir, x);
  return {
    has: (x: string) => fs.existsSync(p(x)),
    read: (x: string) => (fs.existsSync(p(x)) ? fs.readFileSync(p(x), 'utf8') : ''),
    /** What Shrugbit writes when the passphrase is set (src/secure/setup.ts markSetupDone). */
    markDone: (text = JSON.stringify({ setUp: new Date().toISOString() })) => fs.writeFileSync(p('fake/vault.setup-done'), text),
    run: (shell: string) => {
      const t0 = Date.now();
      const r = spawnSync(shell, [p('setup.sh')], {
        encoding: 'utf8', timeout: 60_000,
        env: { PATH: `${fakebin}:/usr/bin:/bin:/usr/sbin:/sbin`, SHRUGBIT_SANDBOX: dir, FAKE_RELEASE_URL: RELEASE, HOME: p('root'), LC_ALL: 'C', SHRUGBIT_SETUP_WAIT_SECONDS: String(wait), SHRUGBIT_SETUP_POLL_SECONDS: String(poll) },
      });
      return { status: r.status, out: r.stdout + r.stderr, ms: Date.now() - t0 };
    },
  };
}

async function until(check: () => boolean, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (check()) return true; await new Promise(r => setTimeout(r, 100)); }
  return check();
}

describe('the setup code, once setup is done', () => {
  it.each(SHELLS)('with %s: removed from root\'s files and the login text, and the console says setup is complete, with no code', async shell => {
    const s = server(30, 1);
    const r = s.run(shell);
    expect(r.status, r.out).toBe(0);
    // The script does not wait for the person: it ends at "Ready", and the code is there to be typed.
    expect(r.ms, r.out).toBeLessThan(20_000);
    const code = s.read('root/shrugbit-setup-code');
    const shown = code.replace(/(....)(?!$)/g, '$1-');
    expect(code).toMatch(/^[A-Z0-9]{16}$/);
    expect(s.read('root/Shrugbit-SETUP.txt')).toContain(shown);
    expect(s.read('dev/tty1')).toContain(shown);

    // The person types the code and sets a passphrase: Shrugbit writes its marker.
    s.markDone();
    expect(await until(() => !s.has('root/Shrugbit-SETUP.txt'), 15_000)).toBe(true);
    expect(await until(() => s.read('dev/ttyS0').includes('Shrugbit setup is complete'), 5_000)).toBe(true);
    for (const f of ['root/Shrugbit-SETUP.txt', 'etc/issue.d/shrugbit-setup.issue', 'root/shrugbit-setup-code']) expect(s.has(f), f).toBe(false);
    for (const t of ['dev/console', 'dev/tty1', 'dev/ttyS0']) {
      const screen = s.read(t);
      const after = screen.slice(screen.lastIndexOf('Shrugbit setup is complete'));
      expect(after).toMatch(/^Shrugbit setup is complete\. The setup code was used and is removed from this server\./);
      expect(after).not.toContain(shown);
      // The screen is cleared first, so the old code is no longer on it.
      expect(screen.slice(0, screen.lastIndexOf('Shrugbit setup is complete'))).toMatch(/\x1b\[H\x1b\[2J\x1b\[3J$/);
    }
    const log = s.read('var/log/shrugbit-setup.log');
    expect(log).toContain('Setup complete: the setup code was removed');
    expect(log + r.out).not.toContain(code);
    expect(log + r.out).not.toContain(shown);
  });

  it('keeps the code while setup is not done, then stops waiting at the limit; an empty answer is not "done"', async () => {
    const s = server(2, 1);
    const r = s.run('/bin/sh');
    expect(r.status, r.out).toBe(0);
    s.markDone('');
    expect(await until(() => s.read('var/log/shrugbit-setup.log').includes('Setup not finished'), 60_000)).toBe(true);
    expect(s.read('root/Shrugbit-SETUP.txt')).toMatch(/Shrugbit setup code: /);
    expect(s.has('etc/issue.d/shrugbit-setup.issue')).toBe(true);
    expect(s.has('root/shrugbit-setup-code')).toBe(true);
    expect(s.read('dev/tty1')).not.toContain('Shrugbit setup is complete');
    // A marker that turns up after the wait ended changes nothing: nobody is watching any more.
    s.markDone();
    await new Promise(res => setTimeout(res, 2_500));
    expect(s.has('root/Shrugbit-SETUP.txt')).toBe(true);
  });

  it('a script that stops before Shrugbit starts never waits for the marker', async () => {
    const s = server(30, 1, env.replace(/SHRUGBIT_RELEASE_SHA256=[0-9a-f]{64}/, `SHRUGBIT_RELEASE_SHA256=${sha('another archive')}`));
    const r = s.run('/bin/sh');
    expect(r.status).not.toBe(0);
    expect(r.out).toMatch(/checksum does not match/);
    s.markDone();
    await new Promise(res => setTimeout(res, 2_500));
    expect(s.read('fake/docker.log')).not.toMatch(/vault\.setup-done/);
    expect(s.read('root/Shrugbit-SETUP.txt')).toMatch(/Shrugbit setup code: /);
  });
});
