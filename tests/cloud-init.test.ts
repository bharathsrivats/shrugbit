// The one-paste server setup (deploy/cloud-init.yaml carrying deploy/setup-server.sh), tested without a server or Docker:
// the file is rendered with a release address and checksum and refuses bad ones; the script inside it is extracted from
// the rendered YAML and run in a temporary folder with fake `ip`, `curl`, `apt-get` and `docker` (every other command is
// the real one), so its own logic runs for real: the checksum check, the server's name from its addresses, the setup code
// (root-only files and the console, never the log), the model for the server's memory, and the order of the steps.
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import http from 'node:http';
import YAML from 'yaml';
import { createUiServer } from '../src/server.js';
import { vaultStatus } from '../src/secure/vault-fs.js';
// A plain JavaScript module (node built-ins only, so the release workflow can run it before installing anything).
import { renderCloudInit, renderTemplate, MAX_BYTES, PLACEHOLDER_RELEASE } from '../scripts/render-cloud-init.mjs';

const REPO = path.resolve(__dirname, '..');
const SCRIPT = path.join(REPO, 'deploy', 'setup-server.sh');
const RELEASE = 'https://github.com/shrugbit-test/shrugbit/releases/download/v0.1.0/shrugbit-0.1.0.tar.gz';
const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
const SHELLS = ['/bin/sh', '/bin/dash'].filter(s => fs.existsSync(s));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-cloudinit-'));

// ---------- fakes: only the commands that would touch the network, the package system, Docker or the real addresses ----------
const FAKES: Record<string, string> = {
  id: '[ "$1" = "-u" ] && echo "${FAKE_UID:-0}" || echo "uid=0(root)"',
  // The machine's own settings (harden_host): recorded, and the firewall answers as active unless a test says it did not come up.
  ufw: 'echo "$*" >> "$SHRUGBIT_SANDBOX/fake/ufw.log"; case "$*" in status*) [ -e "$SHRUGBIT_SANDBOX/fake/ufw-broken" ] || echo "Status: active" ;; esac',
  sysctl: 'echo "$*" >> "$SHRUGBIT_SANDBOX/fake/sysctl.log"',
  sleep: ':',
  swapoff: 'echo "$*" >> "$SHRUGBIT_SANDBOX/fake/swapoff.log"',
  ip: 'case "$*" in *-4*) cat "$SHRUGBIT_SANDBOX/fake/ip4" 2>/dev/null ;; *-6*) cat "$SHRUGBIT_SANDBOX/fake/ip6" 2>/dev/null ;; esac; exit 0',
  dpkg: 'echo amd64',
  'apt-get': 'echo "$*" >> "$SHRUGBIT_SANDBOX/fake/apt.log"; F="$SHRUGBIT_SANDBOX/fake/apt-update-fails"; if [ "$1" = update ] && [ -s "$F" ]; then n=$(cat "$F"); echo $((n - 1)) > "$F"; [ "$n" -le 0 ] || exit 100; fi; case "$*" in *docker-compose-plugin*) : > "$SHRUGBIT_SANDBOX/fake/docker-installed" ;; esac',
  docker: 'echo "$*" >> "$SHRUGBIT_SANDBOX/fake/docker.log"; case "$*" in "compose version") [ -e "$SHRUGBIT_SANDBOX/fake/docker-installed" ] ;; *) exit 0 ;; esac',
  curl: [
    'echo "$*" >> "$SHRUGBIT_SANDBOX/fake/curl.log"',
    'out=""; url=""',
    'while [ $# -gt 0 ]; do case "$1" in -o) out="$2"; shift 2 ;; -*) shift ;; *) url="$1"; shift ;; esac; done',
    'case "$url" in https://download.docker.com/linux/*/gpg) echo "FAKE KEY" > "$out" ;; "$FAKE_RELEASE_URL") cp "$SHRUGBIT_SANDBOX/fake/release.tar.gz" "$out" ;; *) exit 22 ;; esac',
  ].join('\n'),
};
const fakebin = path.join(tmp, 'fakebin');
let archive: Buffer;
let rendered: { env: string; script: string };

beforeAll(() => {
  fs.mkdirSync(fakebin);
  for (const [name, body] of Object.entries(FAKES)) fs.writeFileSync(path.join(fakebin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  // A small release archive shaped like the real one: one top folder holding the deploy kit.
  const stage = path.join(tmp, 'stage');
  fs.mkdirSync(path.join(stage, 'shrugbit-0.1.0', 'deploy'), { recursive: true });
  fs.writeFileSync(path.join(stage, 'shrugbit-0.1.0', 'deploy', 'docker-compose.yml'), 'services: {}\n');
  fs.copyFileSync(path.join(REPO, 'deploy', 'harden-host.sh'), path.join(stage, 'shrugbit-0.1.0', 'deploy', 'harden-host.sh'));
  const tar = spawnSync('tar', ['-czf', path.join(tmp, 'release.tar.gz'), '-C', stage, 'shrugbit-0.1.0'], { env: { ...process.env, COPYFILE_DISABLE: '1' } });
  expect(tar.status).toBe(0);
  archive = fs.readFileSync(path.join(tmp, 'release.tar.gz'));
  const doc = YAML.parse(renderCloudInit({ release: RELEASE, sha256: sha(archive) }));
  rendered = { env: doc.write_files[0].content, script: doc.write_files[1].content };
});

interface Box { dir: string; run: (shell?: string, extra?: Record<string, string>) => { status: number | null; out: string }; read: (p: string) => string; has: (p: string) => boolean; mode: (p: string) => number; log: (n: string) => string }
/** A server in a folder: the files the script reads, then the script itself, extracted from the rendered cloud-init. */
function sandbox(o: { env?: string; ip4?: string; ip6?: string; memKb?: number; dockerInstalled?: boolean } = {}): Box {
  const dir = fs.mkdtempSync(path.join(tmp, 'box-'));
  for (const d of ['etc/shrugbit', 'etc/apt/sources.list.d', 'root', 'dev', 'proc', 'fake']) fs.mkdirSync(path.join(dir, d), { recursive: true });
  fs.writeFileSync(path.join(dir, 'etc/shrugbit/release.env'), o.env ?? rendered.env);
  fs.writeFileSync(path.join(dir, 'etc/os-release'), 'ID=ubuntu\nVERSION_CODENAME=noble\n');
  fs.writeFileSync(path.join(dir, 'proc/meminfo'), `MemTotal:        ${o.memKb ?? 3_920_000} kB\nMemFree:          100000 kB\n`);
  for (const t of ['console', 'tty1', 'ttyS0']) fs.writeFileSync(path.join(dir, 'dev', t), '');
  fs.writeFileSync(path.join(dir, 'fake/ip4'), o.ip4 ?? '2: eth0    inet 49.12.34.56/32 metric 100 scope global dynamic eth0\\       valid_lft 86000sec preferred_lft 86000sec\n2: eth0    inet 10.19.0.5/16 brd 10.19.255.255 scope global eth0\\       valid_lft forever preferred_lft forever\n');
  fs.writeFileSync(path.join(dir, 'fake/ip6'), o.ip6 ?? '');
  fs.copyFileSync(path.join(tmp, 'release.tar.gz'), path.join(dir, 'fake/release.tar.gz'));
  if (o.dockerInstalled) fs.writeFileSync(path.join(dir, 'fake/docker-installed'), '');
  fs.writeFileSync(path.join(dir, 'setup.sh'), rendered.script, { mode: 0o700 });
  const p = (x: string) => path.join(dir, x);
  return {
    dir,
    run: (shell = '/bin/sh', extra = {}) => {
      const r = spawnSync(shell, [p('setup.sh')], { encoding: 'utf8', timeout: 60_000, env: { PATH: `${fakebin}:/usr/bin:/bin:/usr/sbin:/sbin`, SHRUGBIT_SANDBOX: dir, FAKE_RELEASE_URL: RELEASE, HOME: p('root'), LC_ALL: 'C', ...extra } });
      return { status: r.status, out: r.stdout + r.stderr };
    },
    read: x => fs.readFileSync(p(x), 'utf8'),
    has: x => fs.existsSync(p(x)),
    mode: x => fs.statSync(p(x)).mode & 0o777,
    log: n => (fs.existsSync(p(`fake/${n}.log`)) ? fs.readFileSync(p(`fake/${n}.log`), 'utf8') : ''),
  };
}
const envOf = (b: Box) => Object.fromEntries(b.read('opt/shrugbit/deploy/.env').trim().split('\n').map(l => l.split('=') as [string, string]));

describe('rendering the cloud-init file', () => {
  it('puts the release address and its checksum at the top, carries the script unchanged, and fits every provider', () => {
    const text = renderCloudInit({ release: RELEASE, sha256: sha(archive).toUpperCase() });
    const doc = YAML.parse(text);
    expect(text.startsWith('#cloud-config\n')).toBe(true);
    expect(doc.write_files[0].path).toBe('/etc/shrugbit/release.env');
    expect(doc.write_files[0].permissions).toBe('0600');
    expect(doc.write_files[0].content.split('\n').slice(0, 2)).toEqual([`SHRUGBIT_RELEASE='${RELEASE}'`, `SHRUGBIT_RELEASE_SHA256=${sha(archive)}`]);
    expect(doc.write_files[1].content).toBe(fs.readFileSync(SCRIPT, 'utf8'));
    expect(doc.write_files[1].permissions).toBe('0700');
    expect(JSON.stringify(doc.runcmd)).toContain('/root/shrugbit-setup.sh >> /var/log/shrugbit-setup.log');
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(MAX_BYTES);
  });
  it('the committed deploy/cloud-init.yaml is the template rendered from today\'s script (no drift)', () => {
    expect(fs.readFileSync(path.join(REPO, 'deploy', 'cloud-init.yaml'), 'utf8')).toBe(renderTemplate());
  });
  it('refuses a bad checksum, a non-https or shell-unsafe address, and a malformed domain', () => {
    for (const s of ['', 'abc', sha(archive).slice(1), `${sha(archive)}0`, `${sha(archive).slice(1)}g`, `${sha(archive)} `]) expect(() => renderCloudInit({ release: RELEASE, sha256: s }), s).toThrow(/SHA-256/);
    for (const r of ['http://example.com/a.tgz', 'https://example.com/a b.tgz', "https://example.com/a'.tgz", 'https://example.com/a;reboot', 'https://example.com/$(id)', 'https://example.com/a&b', 'ftp://example.com/a', 'https://example.com']) expect(() => renderCloudInit({ release: r, sha256: sha(archive) }), r).toThrow(/https/);
    for (const d of ['https://vault.example.com', 'vault', '-x.example.com', 'vault.example.com;id']) expect(() => renderCloudInit({ release: RELEASE, sha256: sha(archive), domain: d }), d).toThrow(/domain/);
    const out = path.join(tmp, 'refused.yaml');
    const cli = spawnSync(process.execPath, [path.join(REPO, 'scripts', 'render-cloud-init.mjs'), '--release', RELEASE, '--sha256', 'not-a-checksum', '--out', out], { encoding: 'utf8' });
    expect(cli.status).toBe(1);
    expect(cli.stderr).toMatch(/Nothing written/);
    expect(fs.existsSync(out)).toBe(false);
  });
});

describe('the manual route', () => {
  it('its settings example ships with the release (git does not ignore it) and leaves the setup code empty', () => {
    expect(spawnSync('git', ['check-ignore', '-q', 'deploy/.env.example'], { cwd: REPO }).status).toBe(1);
    expect(fs.readFileSync(path.join(REPO, 'deploy', '.env.example'), 'utf8')).toMatch(/^SHRUGBIT_SETUP_CODE_SHA256=$/m);
  });
});

describe('the setup script, run in a sandbox', () => {
  it.each(SHELLS)('the whole path with %s: checked release, sslip.io name, code kept for root and shown on the console only, Docker from its repository, models for 4 GB', shell => {
    const b = sandbox();
    const r = b.run(shell);
    expect(r.status, r.out).toBe(0);
    // The code: 16 characters, in a file only root reads, its hash (not the code) handed to Shrugbit.
    const code = b.read('root/shrugbit-setup-code');
    expect(code).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{16}$/);
    expect(b.mode('root/shrugbit-setup-code')).toBe(0o600);
    const shown = code.replace(/(....)(?!$)/g, '$1-');
    const env = envOf(b);
    expect(env).toEqual({ SHRUGBIT_DOMAIN: '49-12-34-56.sslip.io', SHRUGBIT_NOTES_MODEL: 'qwen3:1.7b', SHRUGBIT_SETUP_CODE_SHA256: sha(code) });
    expect(b.mode('opt/shrugbit/deploy/.env')).toBe(0o600);
    expect(b.read('opt/shrugbit/deploy/.env')).not.toContain(code);
    // Shown where the provider's console shows it, kept in root-only files, never in the log.
    for (const t of ['dev/console', 'dev/tty1', 'dev/ttyS0']) {
      expect(b.read(t)).toContain(`Shrugbit setup code: ${shown}`);
      expect(b.read(t)).toContain('https://49-12-34-56.sslip.io/setup');
    }
    for (const f of ['etc/issue.d/shrugbit-setup.issue', 'root/Shrugbit-SETUP.txt']) {
      expect(b.read(f)).toContain(shown);
      expect(b.read(f)).toContain('Ready: open https://49-12-34-56.sslip.io/setup');
      expect(b.mode(f)).toBe(0o600);
    }
    expect(b.read('root/.profile')).toContain('cat /root/Shrugbit-SETUP.txt');
    expect(r.out).not.toContain(code);
    expect(r.out).not.toContain(shown);
    // Docker from Docker's apt repository; the release from its address; nothing else fetched.
    expect(b.log('apt')).toMatch(/install -y -q docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin/);
    expect(b.read('etc/apt/sources.list.d/docker.list')).toBe('deb [arch=amd64 signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu noble stable\n');
    const fetched = b.log('curl').trim().split('\n').map(l => l.split(' ').pop());
    expect(fetched).toEqual(['https://download.docker.com/linux/ubuntu/gpg', RELEASE]);
    expect(b.log('curl')).toContain("--proto =https --proto-redir =https");
    // Installed, then built and started in order, with the embedder and the 4 GB answer model.
    expect(b.has('opt/shrugbit/deploy/docker-compose.yml')).toBe(true);
    expect(b.has('opt/shrugbit-release.tar.gz')).toBe(false);
    const docker = b.log('docker').trim().split('\n').filter(l => l !== 'compose version');
    const order = ['compose build', 'compose up -d ollama', 'compose exec -T ollama ollama pull embeddinggemma:300m-qat-q8_0', 'compose exec -T ollama ollama pull qwen3:1.7b', 'compose up -d'];
    expect(order.map(s => docker.indexOf(s))).toEqual([...order.map(s => docker.indexOf(s))].sort((x, y) => x - y));
    expect(order.every(s => docker.includes(s))).toBe(true);
  });

  it('refuses a release whose checksum differs: nothing installed, nothing built, the download removed', () => {
    const b = sandbox({ env: rendered.env.replace(sha(archive), sha('a different archive')) });
    const r = b.run();
    expect(r.status).not.toBe(0);
    expect(r.out).toMatch(/checksum does not match/);
    expect(b.read('dev/console')).toMatch(/Shrugbit setup stopped: the release's checksum does not match/);
    expect(b.has('opt/shrugbit')).toBe(false);
    expect(b.has('opt/shrugbit-release.tar.gz')).toBe(false);
    expect(b.log('docker')).not.toMatch(/compose (build|up)/);
  });

  it('refuses the template as it is (placeholder release) before contacting anything', () => {
    const tmpl = YAML.parse(renderTemplate()).write_files[0].content;
    for (const env of [tmpl, rendered.env.replace(RELEASE, PLACEHOLDER_RELEASE), rendered.env.replace(RELEASE, 'http://example.com/shrugbit.tar.gz'), rendered.env.replace(RELEASE, 'https://example.com/a$(id).tgz'), rendered.env.replace(sha(archive), '0'.repeat(64)), rendered.env.replace(sha(archive), 'abc')]) {
      const b = sandbox({ env });
      const r = b.run();
      expect(r.status, env).not.toBe(0);
      expect(r.out).toMatch(/STOPPED/);
      expect(b.log('curl') + b.log('apt') + b.log('docker')).toBe('');
      expect(b.has('root/shrugbit-setup-code')).toBe(false);
    }
  });

  it('names an IPv6-only server, refuses a server with no public address, and takes a domain you set', () => {
    const v6 = sandbox({ ip4: '', ip6: '2: eth0    inet6 2a01:4f8:c17:b8f::2/64 scope global \\       valid_lft forever preferred_lft forever\n' });
    expect(v6.run().status).toBe(0);
    expect(envOf(v6).SHRUGBIT_DOMAIN).toBe('2a01-04f8-0c17-0b8f-0000-0000-0000-0002.sslip.io');
    const natted = sandbox({ ip4: '2: eth0    inet 10.0.0.5/24 scope global eth0\n2: eth0    inet 100.64.3.4/10 scope global eth0\n', ip6: '2: eth0    inet6 fd00::5/64 scope global\n' });
    const r = natted.run();
    expect(r.status).not.toBe(0);
    expect(r.out).toMatch(/no public address/);
    expect(natted.log('curl') + natted.log('docker')).toBe('');
    const own = sandbox({ env: rendered.env.replace('SHRUGBIT_DOMAIN=', 'SHRUGBIT_DOMAIN=Vault.Example.com') });
    expect(own.run().status).toBe(0);
    expect(envOf(own).SHRUGBIT_DOMAIN).toBe('vault.example.com');
    const wrong = sandbox({ env: rendered.env.replace('SHRUGBIT_DOMAIN=', 'SHRUGBIT_DOMAIN=https://vault.example.com') });
    expect(wrong.run().status).not.toBe(0);
  });

  it('picks the answer model from memory (none on 2 GB, a bigger one on 8 GB), skips Docker\'s install when present, and keeps one code across runs', () => {
    const small = sandbox({ memKb: 1_950_000, dockerInstalled: true });
    expect(small.run().status).toBe(0);
    expect(envOf(small).SHRUGBIT_NOTES_MODEL).toBe('');
    expect(small.log('docker')).not.toMatch(/qwen3|granite/);
    // With Docker present, the only packages installed are the firewall and security updates.
    expect(small.log('apt').trim().split('\n').filter(l => l.startsWith('install'))).toEqual(['install -y -q ufw unattended-upgrades']);
    const first = small.read('root/shrugbit-setup-code');
    expect(small.run().status).toBe(0);
    expect(small.read('root/shrugbit-setup-code')).toBe(first);
    const big = sandbox({ memKb: 7_960_000 });
    expect(big.run().status).toBe(0);
    expect(envOf(big).SHRUGBIT_NOTES_MODEL).toBe('granite4:tiny-h');
    const notRoot = sandbox();
    const r = spawnSync('/bin/sh', [path.join(notRoot.dir, 'setup.sh')], { encoding: 'utf8', env: { PATH: `${fakebin}:/usr/bin:/bin:/usr/sbin:/sbin`, SHRUGBIT_SANDBOX: notRoot.dir, FAKE_UID: '1000' } });
    expect(r.status).not.toBe(0);
    expect(notRoot.has('root/shrugbit-setup-code')).toBe(false);
  });
});

describe('installing from a copy you carried (a full file path instead of an https address)', () => {
  const ME = process.getuid?.() ?? 0;
  /** In the sandbox "root" is whoever runs the tests; SHRUGBIT_SANDBOX_OWNER_UID names who counts as root (the real script has no such switch). */
  const AS_ROOT = { SHRUGBIT_SANDBOX_OWNER_UID: String(ME) };
  const envFor = (rel: string, sum = sha(archive)) => `SHRUGBIT_RELEASE='${rel}'\nSHRUGBIT_RELEASE_SHA256=${sum}\nSHRUGBIT_DOMAIN=\n`;
  /** A server whose release.env names `rel`; `prep` makes the files; the archive is put at root/shrugbit-release.tar.gz when `put` is true. */
  function carried(rel: string, o: { sum?: string; put?: boolean; mode?: number; prep?: (b: Box) => void } = {}) {
    const b = sandbox({ env: envFor(rel, o.sum) });
    fs.mkdirSync(path.join(b.dir, 'tmp'), { recursive: true });
    fs.mkdirSync(path.join(b.dir, 'opt'), { recursive: true });
    if (o.put !== false) { fs.writeFileSync(path.join(b.dir, 'root/shrugbit-release.tar.gz'), archive, { mode: o.mode ?? 0o600 }); fs.chmodSync(path.join(b.dir, 'root/shrugbit-release.tar.gz'), o.mode ?? 0o600); }
    o.prep?.(b);
    return b;
  }
  const NOT_STARTED = (b: Box, r: { status: number | null; out: string }, why: RegExp) => {
    expect(r.status, r.out).not.toBe(0);
    expect(r.out).toMatch(why);
    expect(b.read('dev/console')).toMatch(/Shrugbit setup stopped: /);
    // Nothing unpacked, built or started, nothing fetched, and (for these early refusals) no setup code made yet.
    expect(b.has('opt/shrugbit')).toBe(false);
    expect(b.has('opt/shrugbit-release.tar.gz')).toBe(false);
    expect(b.log('docker')).not.toMatch(/compose (build|up)/);
    expect(b.log('curl')).toBe('');
    expect(b.has('root/shrugbit-setup-code')).toBe(false);
  };

  it.each(SHELLS)('a root-owned plain file in /root with the right SHA-256 installs with %s, with no download, and leaves your copy in place', shell => {
    const b = carried('/root/shrugbit-release.tar.gz', { sum: sha(archive).toUpperCase() });
    const r = b.run(shell, AS_ROOT);
    expect(r.status, r.out).toBe(0);
    expect(b.has('opt/shrugbit/deploy/docker-compose.yml')).toBe(true);
    expect(b.has('opt/shrugbit-release.tar.gz')).toBe(false);
    expect(b.log('curl').trim().split('\n').map(l => l.split(' ').pop())).toEqual(['https://download.docker.com/linux/ubuntu/gpg']);
    expect(Buffer.compare(fs.readFileSync(path.join(b.dir, 'root/shrugbit-release.tar.gz')), archive)).toBe(0);
    expect(b.log('docker')).toMatch(/compose build/);
  });
  it('the other allowed folder, /opt/shrugbit-release, works too, and a file others can read but not write is fine', () => {
    const b = carried('/opt/shrugbit-release/shrugbit.tar.gz', {
      put: false,
      prep: x => { const d = path.join(x.dir, 'opt/shrugbit-release'); fs.mkdirSync(d); fs.chmodSync(d, 0o755); fs.writeFileSync(path.join(d, 'shrugbit.tar.gz'), archive); fs.chmodSync(path.join(d, 'shrugbit.tar.gz'), 0o640); },
    });
    const r = b.run('/bin/sh', AS_ROOT);
    expect(r.status, r.out).toBe(0);
    expect(b.has('opt/shrugbit/deploy/docker-compose.yml')).toBe(true);
  });

  it('a wrong SHA-256 stops before anything is unpacked, removes the private copy and keeps your file', () => {
    const b = carried('/root/shrugbit-release.tar.gz', { sum: sha('a different archive') });
    const r = b.run('/bin/sh', AS_ROOT);
    expect(r.status).not.toBe(0);
    expect(r.out).toMatch(/checksum does not match/);
    expect(b.read('dev/console')).toMatch(/Shrugbit setup stopped: the release's checksum does not match/);
    expect(b.has('opt/shrugbit')).toBe(false);
    expect(b.has('opt/shrugbit.new')).toBe(false);
    expect(b.has('opt/shrugbit-release.tar.gz')).toBe(false);
    expect(b.has('root/shrugbit-release.tar.gz')).toBe(true);
    expect(b.log('docker')).not.toMatch(/compose (build|up)/);
  });
  it('the SHA-256 is still required: a missing, malformed or placeholder checksum stops before the file is even looked at', () => {
    for (const [sum, why] of [['', /64 hexadecimal/], ['abc', /64 hexadecimal/], ['0'.repeat(64), /placeholder checksum/]] as const) {
      const b = carried('/root/shrugbit-release.tar.gz', { sum });
      NOT_STARTED(b, b.run('/bin/sh', AS_ROOT), why);
    }
  });
  it('the checksum is taken on the private copy, so a file changed after it was copied still installs the bytes that were checked', () => {
    const b = carried('/root/shrugbit-release.tar.gz');
    const bin = path.join(b.dir, 'bin');
    fs.mkdirSync(bin);
    // A cp that copies faithfully and then rewrites the original, as an attacker with a moment's access would.
    fs.writeFileSync(path.join(bin, 'cp'), '#!/bin/sh\n[ "$1" = "--" ] && shift\n/bin/cp "$1" "$2" || exit 1\nprintf tampered >> "$1"\n', { mode: 0o755 });
    const r = b.run('/bin/sh', { ...AS_ROOT, PATH: `${bin}:${fakebin}:/usr/bin:/bin:/usr/sbin:/sbin` });
    expect(r.status, r.out).toBe(0);
    expect(b.has('opt/shrugbit/deploy/docker-compose.yml')).toBe(true);
    expect(fs.readFileSync(path.join(b.dir, 'root/shrugbit-release.tar.gz')).length).toBeGreaterThan(archive.length);
  });
  it('in the script, the release file is read once, by cp, and only the private copy is hashed', () => {
    const code = fs.readFileSync(SCRIPT, 'utf8').split('\n').filter(l => !/^\s*#/.test(l));
    expect(code.filter(l => /\bcp\b/.test(l)).map(l => l.trim())).toEqual(['cp -- "$P$REL" "$TGZ" || stop "could not copy $REL"']);
    expect(code.filter(l => /sha256sum/.test(l) && /TGZ/.test(l)).map(l => l.trim())).toEqual(['GOT=$(sha256sum "$TGZ" | cut -d\' \' -f1)']);
    expect(code.filter(l => /sha256sum\s+"?\$(\{?F\b|\{?P\$?REL|REL)/.test(l))).toEqual([]);
  });

  it('refuses a symbolic link (even to a good file), a folder, a device or pipe, and a missing file, each with what to fix', () => {
    const link = carried('/root/shrugbit-release.tar.gz', { put: false, prep: b => { fs.writeFileSync(path.join(b.dir, 'root/real.tar.gz'), archive, { mode: 0o600 }); fs.symlinkSync('real.tar.gz', path.join(b.dir, 'root/shrugbit-release.tar.gz')); } });
    NOT_STARTED(link, link.run('/bin/sh', AS_ROOT), /is a link: copy the real file instead/);
    const dir = carried('/root/shrugbit-release.tar.gz', { put: false, prep: b => fs.mkdirSync(path.join(b.dir, 'root/shrugbit-release.tar.gz')) });
    NOT_STARTED(dir, dir.run('/bin/sh', AS_ROOT), /is a folder, not the release file/);
    const pipe = carried('/root/shrugbit-release.tar.gz', { put: false, prep: b => expect(spawnSync('mkfifo', [path.join(b.dir, 'root/shrugbit-release.tar.gz')]).status).toBe(0) });
    NOT_STARTED(pipe, pipe.run('/bin/sh', AS_ROOT), /is not a plain file/);
    const none = carried('/root/shrugbit-release.tar.gz', { put: false });
    NOT_STARTED(none, none.run('/bin/sh', AS_ROOT), /there is no file \/root\/shrugbit-release\.tar\.gz/);
    // The folder itself may not be a link either.
    const dlink = carried('/opt/shrugbit-release/shrugbit.tar.gz', { put: false, prep: b => { fs.mkdirSync(path.join(b.dir, 'opt/real')); fs.writeFileSync(path.join(b.dir, 'opt/real/shrugbit.tar.gz'), archive, { mode: 0o600 }); fs.symlinkSync('real', path.join(b.dir, 'opt/shrugbit-release')); } });
    NOT_STARTED(dlink, dlink.run('/bin/sh', AS_ROOT), /\/opt\/shrugbit-release is not a plain folder/);
  });
  it('refuses a file in /tmp or anywhere else, a sub-folder, and a path that climbs out with ..', () => {
    const put = (rel: string) => (b: Box) => { const f = path.join(b.dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, archive, { mode: 0o600 }); };
    for (const rel of ['/tmp/shrugbit-release.tar.gz', '/var/tmp/shrugbit-release.tar.gz', '/etc/shrugbit-release.tar.gz', '/root/sub/shrugbit-release.tar.gz', '/opt/shrugbit-release/sub/x.tar.gz', '/opt/x.tar.gz', '/shrugbit-release.tar.gz']) {
      const b = carried(rel, { put: false, prep: put(rel) });
      NOT_STARTED(b, b.run('/bin/sh', AS_ROOT), /must be directly in \/root or \/opt\/shrugbit-release/);
    }
    for (const rel of ['/root/../tmp/shrugbit-release.tar.gz', '/root/./shrugbit-release.tar.gz', '/root//shrugbit-release.tar.gz', '/root/..', '//root/shrugbit-release.tar.gz']) {
      const b = carried(rel, { put: false, prep: put('/tmp/shrugbit-release.tar.gz') });
      NOT_STARTED(b, b.run('/bin/sh', AS_ROOT), /no \.\. or \/\//);
    }
    for (const rel of ['/root/a b.tar.gz', '/root/a;id.tar.gz', '/root/a$(id).tar.gz', '/root/a*.tar.gz']) {
      const b = carried(rel, { put: false });
      NOT_STARTED(b, b.run('/bin/sh', AS_ROOT), /may hold only letters, digits/);
    }
  });
  it('refuses a file that group or others can write, and one root does not own, and a folder others can write', () => {
    for (const mode of [0o620, 0o660, 0o602, 0o606, 0o666, 0o777]) {
      const b = carried('/root/shrugbit-release.tar.gz', { mode });
      NOT_STARTED(b, b.run('/bin/sh', AS_ROOT), /can be written by group or others \(run: chmod go-w \/root\/shrugbit-release\.tar\.gz\)/);
    }
    // Owned by someone else: in the sandbox, "root" is a different user than the file's owner.
    const other = carried('/root/shrugbit-release.tar.gz');
    NOT_STARTED(other, other.run('/bin/sh', { SHRUGBIT_SANDBOX_OWNER_UID: String(ME + 1) }), /\/root\/shrugbit-release\.tar\.gz is not owned by root \(run: chown root:root \/root\/shrugbit-release\.tar\.gz\)/);
    // Without the test switch the owner must be uid 0: a file owned by the test user is refused unless that user is root.
    if (ME !== 0) {
      const dflt = carried('/root/shrugbit-release.tar.gz');
      NOT_STARTED(dflt, dflt.run('/bin/sh'), /is not owned by root/);
    }
    // The folder: world-writable or group-writable means someone else could swap the file.
    for (const mode of [0o777, 0o775, 0o757]) {
      const b = carried('/root/shrugbit-release.tar.gz', { prep: x => fs.chmodSync(path.join(x.dir, 'root'), mode) });
      NOT_STARTED(b, b.run('/bin/sh', AS_ROOT), /\/root can be written by group or others \(run: chmod go-w \/root\)/);
    }
  });
  it('refuses file://, http://, other schemes and relative paths, saying what is accepted', () => {
    for (const rel of ['file:///root/shrugbit-release.tar.gz', 'file:/root/shrugbit-release.tar.gz']) {
      const b = carried(rel);
      NOT_STARTED(b, b.run('/bin/sh', AS_ROOT), /file:\/\/ is not accepted: write the plain path/);
    }
    for (const rel of ['http://example.com/shrugbit.tar.gz', 'ftp://example.com/shrugbit.tar.gz', 'HTTPS://example.com/shrugbit.tar.gz', 'root/shrugbit-release.tar.gz', './shrugbit-release.tar.gz', 'shrugbit-release.tar.gz', '~/shrugbit-release.tar.gz', '']) {
      const b = carried(rel);
      NOT_STARTED(b, b.run('/bin/sh', AS_ROOT), /must start with https:\/\/, or be the full path of a file you copied here, such as \/root\/shrugbit-release\.tar\.gz/);
    }
  });
  // ---- review R3 (A-1, A-3, A-4) ----
  const leftovers = (b: Box) => fs.readdirSync(path.join(b.dir, 'root')).filter(n => n.startsWith('.shrugbit-rel.'));
  /** A cp that records where it was told to write (and that folder's mode) and then copies for real. */
  const recordingCp = (b: Box) => {
    const bin = path.join(b.dir, 'bin');
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, 'cp'), '#!/bin/sh\n[ "$1" = "--" ] && shift\necho "$2" >> "$SHRUGBIT_SANDBOX/fake/cp-dest.txt"\nls -ld "$(dirname "$2")" >> "$SHRUGBIT_SANDBOX/fake/cp-dest.txt"\nexec /bin/cp "$1" "$2"\n', { mode: 0o755 });
    return { ...AS_ROOT, PATH: `${bin}:${fakebin}:/usr/bin:/bin:/usr/sbin:/sbin` };
  };
  it('the private copy lives in a fresh folder under /root (mode 700, a new name every run), never at a fixed path, and is removed afterwards', () => {
    const names = new Set<string>();
    for (let i = 0; i < 2; i++) {
      const b = carried('/root/shrugbit-release.tar.gz');
      // A symlink planted at the old fixed path must not matter.
      fs.mkdirSync(path.join(b.dir, 'opt'), { recursive: true });
      fs.writeFileSync(path.join(b.dir, 'victim.txt'), 'keep');
      fs.symlinkSync(path.join(b.dir, 'victim.txt'), path.join(b.dir, 'opt/shrugbit-release.tar.gz'));
      const r = b.run('/bin/sh', recordingCp(b));
      expect(r.status, r.out).toBe(0);
      const rec = b.read('fake/cp-dest.txt').split('\n');
      const m = new RegExp(`^${b.dir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/root/\\.shrugbit-rel\\.[A-Za-z0-9]{6}/release\\.tar\\.gz$`).exec(rec[0]);
      expect(m, rec[0]).not.toBeNull();
      expect(rec[1]).toMatch(/^drwx------[@+ ]/);
      names.add(rec[0]);
      expect(leftovers(b)).toEqual([]);
      expect(b.read('victim.txt')).toBe('keep');
    }
    expect(names.size).toBe(2);
  });
  it('the https download goes into that same private folder, and it is removed afterwards', () => {
    const b = sandbox();
    expect(b.run().status).toBe(0);
    const out = /-o (\S+) /.exec(b.log('curl').split('\n').find(l => l.includes(RELEASE))!)![1];
    expect(out).toMatch(/\/root\/\.shrugbit-rel\.[A-Za-z0-9]{6}\/release\.tar\.gz$/);
    expect(leftovers(b)).toEqual([]);
  });
  it('the private folder is removed when the setup stops: a wrong checksum, an archive that will not open', () => {
    const wrong = carried('/root/shrugbit-release.tar.gz', { sum: sha('another') });
    expect(wrong.run('/bin/sh', AS_ROOT).status).not.toBe(0);
    expect(leftovers(wrong)).toEqual([]);
    const junk = Buffer.from('this is not a tar file');
    const bad = carried('/root/shrugbit-release.tar.gz', { sum: sha(junk), prep: b => fs.writeFileSync(path.join(b.dir, 'root/shrugbit-release.tar.gz'), junk, { mode: 0o600 }) });
    const r = bad.run('/bin/sh', AS_ROOT);
    expect(r.status).not.toBe(0);
    expect(r.out).toMatch(/archive could not be opened/);
    expect(leftovers(bad)).toEqual([]);
    expect(bad.has('opt/shrugbit')).toBe(false);
  });
  it('a checksum that is not exactly 64 hex characters on one line is refused before anything runs (an extra line, a hidden line, a space, a tab)', () => {
    const good = sha(archive);
    for (const sum of [`${good}\nzzz`, `0${'0'.repeat(63)}\n${good}`, `${good}\n${good}`, `\n${good}`, `${good.slice(0, 32)}\n${good.slice(32)}`, `${good} `, `${good}\t`, ` ${good}`]) {
      for (const env of [`SHRUGBIT_RELEASE='${RELEASE}'\nSHRUGBIT_RELEASE_SHA256='${sum}'\nSHRUGBIT_DOMAIN=\n`, envFor('/root/shrugbit-release.tar.gz').replace(/SHRUGBIT_RELEASE_SHA256=.*/, `SHRUGBIT_RELEASE_SHA256='${sum}'`)]) {
        const b = sandbox({ env });
        fs.writeFileSync(path.join(b.dir, 'root/shrugbit-release.tar.gz'), archive, { mode: 0o600 });
        const r = b.run('/bin/sh', AS_ROOT);
        expect(r.status, JSON.stringify(sum)).not.toBe(0);
        expect(r.out).toMatch(/64 hexadecimal characters on one line/);
        expect(b.log('apt') + b.log('docker') + b.log('curl')).toBe('');
        expect(b.has('root/shrugbit-setup-code')).toBe(false);
        expect(leftovers(b)).toEqual([]);
      }
    }
  });
  it('a long or odd release path is refused with a fixed message that does not repeat it', () => {
    for (const rel of [`/root/${'a'.repeat(5000)}`, `/root/${'a'.repeat(200)}`, '/root/odd;name$(id)`x`', '/root/a b\u00e9.tar.gz']) {
      const b = carried(rel, { put: false });
      const r = b.run('/bin/sh', AS_ROOT);
      NOT_STARTED(b, r, /the release path is too long|may hold only letters, digits/);
      expect(r.out).not.toContain(rel);
      expect(b.read('dev/console')).not.toContain(rel);
      expect(r.out.length).toBeLessThan(600);
    }
  });
  it('the https path is unchanged: an https address still downloads, and a bad one is refused as before', () => {
    const b = sandbox();
    expect(b.run().status).toBe(0);
    expect(b.log('curl')).toContain(`--proto =https --proto-redir =https --tlsv1.2 --retry 3 -o`);
    const bad = sandbox({ env: rendered.env.replace(RELEASE, 'https://example.com/a$(id).tgz') });
    const r = bad.run();
    expect(r.status).not.toBe(0);
    expect(r.out).toMatch(/no usable release address/);
    // An https address is never read as a local path, and a local path never reaches curl.
    const local = carried('/root/shrugbit-release.tar.gz');
    expect(local.run('/bin/sh', AS_ROOT).status).toBe(0);
    expect(local.log('curl')).not.toContain('shrugbit-release.tar.gz');
  });
});

describe('the server name from its address', () => {
  const label = (shell: string, fn: string, ip: string) => {
    const r = spawnSync(shell, ['-c', `. "$0"; ${fn} "$1"`, SCRIPT, ip], { encoding: 'utf8', env: { PATH: '/usr/bin:/bin', SHRUGBIT_SETUP_LIB: '1' } });
    return r.status === 0 ? r.stdout.trim() : null;
  };
  it.each(SHELLS)('IPv4 with %s: public addresses become dashed sslip.io labels; private and reserved ones are refused', shell => {
    expect(label(shell, 'ipv4_label', '49.12.34.56')).toBe('49-12-34-56');
    expect(label(shell, 'ipv4_label', '172.32.0.1')).toBe('172-32-0-1');
    expect(label(shell, 'ipv4_label', '100.128.0.1')).toBe('100-128-0-1');
    for (const ip of ['10.0.0.1', '172.16.5.4', '172.31.255.1', '192.168.1.1', '100.64.0.1', '127.0.0.1', '169.254.1.1', '0.1.2.3', '224.0.0.1', '255.255.255.255', '192.0.2.1', '198.51.100.1', '203.0.113.5', '198.18.0.1', '1.2.3', '1.2.3.4.5', '256.1.1.1', '01.2.3.4', '', 'a.b.c.d']) expect(label(shell, 'ipv4_label', ip), ip).toBeNull();
  });
  it.each(SHELLS)('IPv6 with %s: global addresses written out in full with dashes; others refused', shell => {
    expect(label(shell, 'ipv6_label', '2a01:4f8:c17:b8f::2')).toBe('2a01-04f8-0c17-0b8f-0000-0000-0000-0002');
    expect(label(shell, 'ipv6_label', '2A01:04F8:0C17:0B8F:0:0:0:2')).toBe('2a01-04f8-0c17-0b8f-0000-0000-0000-0002');
    expect(label(shell, 'ipv6_label', '2600:1f18:abcd:1:2:3:4:5')).toBe('2600-1f18-abcd-0001-0002-0003-0004-0005');
    expect(label(shell, 'ipv6_label', '2a01:4f8::')).toBe('2a01-04f8-0000-0000-0000-0000-0000-0000');
    for (const ip of ['::1', 'fe80::1', 'fd00::1', '2001:db8::1', '3fff::1', '2a01::4f8::1', '2a01:4f8:c17:b8f:0:0:0:0:2', '2a01:4f8:c17:b8f:1:2:3', '2a01:4f8:c17:12345::1', '::ffff:1.2.3.4', '', ':2a01::1', '2a01:4f8:c17:b8f::2/64']) expect(label(shell, 'ipv6_label', ip), ip).toBeNull();
  });
});

describe('from the console to the setup page', () => {
  it('the code the script showed opens the setup page of a Shrugbit given only the hash the script wrote', async () => {
    const b = sandbox();
    expect(b.run().status).toBe(0);
    const shown = /Shrugbit setup code: ([A-Z0-9-]{19})/.exec(b.read('dev/tty1'))![1];
    const env = envOf(b);
    const root = fs.mkdtempSync(path.join(tmp, 'vault-'));
    const server = createUiServer({ port: 0, mcpPort: 1, root, publicUrl: `https://${env.SHRUGBIT_DOMAIN}`, setupCodeSha256: env.SHRUGBIT_SETUP_CODE_SHA256 });
    await new Promise<void>(r => server.listen(0, '127.0.0.1', () => r()));
    const port = (server.address() as { port: number }).port;
    const post = (code: string) => new Promise<number>((resolve, reject) => {
      const body = JSON.stringify({ code, passphrase: 'lantern pebble orbit meadow', again: 'lantern pebble orbit meadow', accepted: true });
      const r = http.request({ host: '127.0.0.1', port, method: 'POST', path: '/setup', headers: { Host: env.SHRUGBIT_DOMAIN, Origin: `https://${env.SHRUGBIT_DOMAIN}`, 'X-Forwarded-Proto': 'https', 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(body)) } }, res => { res.resume(); res.on('end', () => resolve(res.statusCode ?? 0)); });
      r.on('error', reject);
      r.end(body);
    });
    try {
      expect(await post('AAAA-BBBB-CCCC-DDDD')).toBe(401);
      expect(await post(shown.toLowerCase())).toBe(200);
      expect(vaultStatus(root).encrypted).toBe(true);
    } finally { server.close(); }
  });
});

describe('the machine is locked down before anything starts', () => {
  it('firewall closed by default, only 80 and 443 (and SSH when there is a key), no swap, no core dumps, updates on', () => {
    const b = sandbox();
    expect(b.run().status).toBe(0);
    const ufw = b.log('ufw');
    expect(ufw).toContain('default deny incoming');
    expect(ufw.match(/^(allow|limit) .*$/gm)).toEqual(['allow 80/tcp', 'allow 443/tcp']);
    expect(ufw).toContain('--force enable');
    expect(b.log('swapoff')).toContain('-a');
    const kernel = b.read('etc/sysctl.d/90-shrugbit.conf');
    for (const k of ['kernel.yama.ptrace_scope=2', 'fs.suid_dumpable=0', 'kernel.core_pattern=|/bin/false']) expect(kernel).toContain(k);
    // The crash reporter sets these back at boot, so it goes off too.
    expect(fs.readFileSync(path.join(REPO, 'deploy', 'harden-host.sh'), 'utf8')).toContain('systemctl disable --now apport');
    expect(b.read('etc/apt/apt.conf.d/20auto-upgrades')).toContain('Unattended-Upgrade "1"');
    // When the vault closes, what Caddy and the model server saw goes too.
    expect(b.read('etc/systemd/system/shrugbit-close-watch.service')).toContain('ExecStart=/bin/sh /opt/shrugbit/deploy/close-watch.sh');
    // With no key, SSH stays closed and its settings are not touched.
    expect(b.has('etc/ssh/sshd_config.d/10-shrugbit.conf')).toBe(false);
    // The firewall comes up before anything is built or started.
    expect(b.log('docker').indexOf('compose build')).toBeGreaterThan(-1);
  });
  it('with an SSH key: that port opens, slowly, and passwords go off', () => {
    const b = sandbox();
    fs.mkdirSync(path.join(b.dir, 'root/.ssh'), { recursive: true });
    fs.writeFileSync(path.join(b.dir, 'root/.ssh/authorized_keys'), 'ssh-ed25519 AAAA test\n');
    expect(b.run().status).toBe(0);
    expect(b.log('ufw')).toContain('limit 22/tcp');
    expect(b.read('etc/ssh/sshd_config.d/10-shrugbit.conf')).toContain('PasswordAuthentication no');
  });
  it('a package mirror mid-update is tried again, and one that never answers stops with a reason on the console', () => {
    const b = sandbox();
    fs.writeFileSync(path.join(b.dir, 'fake/apt-update-fails'), '1');
    const r = b.run();
    expect(r.status).toBe(0);
    expect(r.out).toContain('trying again');
    const c = sandbox();
    fs.writeFileSync(path.join(c.dir, 'fake/apt-update-fails'), '99');
    const r2 = c.run();
    expect(r2.status).not.toBe(0);
    expect(r2.out).toContain('the package mirror did not answer');
    expect(c.read('dev/console')).toContain('the package mirror did not answer');
    expect(c.log('docker')).not.toContain('compose build');
  }, 60_000);
  it('a firewall that does not come up stops the setup: nothing is built or started', () => {
    const b = sandbox();
    fs.writeFileSync(path.join(b.dir, 'fake/ufw-broken'), '');
    const r = b.run();
    expect(r.status).not.toBe(0);
    expect(r.out).toContain('the machine could not be locked down');
    expect(b.log('docker')).not.toContain('compose build');
    expect(b.log('docker')).not.toContain('up -d');
  });
  it('a release with no hardening script stops the setup', () => {
    const stage = fs.mkdtempSync(path.join(tmp, 'stage-'));
    fs.mkdirSync(path.join(stage, 'shrugbit-0.1.0', 'deploy'), { recursive: true });
    fs.writeFileSync(path.join(stage, 'shrugbit-0.1.0', 'deploy', 'docker-compose.yml'), 'services: {}\n');
    const f = path.join(stage, 'r.tar.gz');
    expect(spawnSync('tar', ['-czf', f, '-C', stage, 'shrugbit-0.1.0'], { env: { ...process.env, COPYFILE_DISABLE: '1' } }).status).toBe(0);
    const raw = fs.readFileSync(f);
    const doc = YAML.parse(renderCloudInit({ release: RELEASE, sha256: sha(raw) }));
    const b = sandbox({ env: doc.write_files[0].content });
    fs.copyFileSync(f, path.join(b.dir, 'fake/release.tar.gz'));
    const r = b.run();
    expect(r.status).not.toBe(0);
    expect(r.out).toContain('no hardening script');
    expect(b.log('docker')).not.toContain('compose build');
  });
  it('the compose file gives every service the least it can run with, and the vault closes for real', () => {
    const c = YAML.parse(fs.readFileSync(path.join(REPO, 'deploy', 'docker-compose.yml'), 'utf8'), { merge: true });
    for (const s of ['shrugbit', 'caddy', 'ollama']) {
      expect(c.services[s].cap_drop, s).toEqual(['ALL']);
      expect(c.services[s].security_opt, s).toContain('no-new-privileges=true');
      expect(c.services[s].ulimits.core, s).toBe(0);
    }
    expect(c.services.shrugbit.cap_add).toBeUndefined();
    expect(c.services.caddy.cap_add).toEqual(['NET_BIND_SERVICE']);
    expect(c.services.shrugbit.read_only).toBe(true);
    expect(c.services.caddy.read_only).toBe(true);
    expect(c.services.shrugbit.environment.SHRUGBIT_HARD_LOCK).toBe('1');
    expect(fs.readFileSync(path.join(REPO, 'deploy', 'Dockerfile'), 'utf8')).toMatch(/^USER node$/m);
  });
});
