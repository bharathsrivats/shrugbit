// What the one-paste server setup may contact, checked by reading the files (no server needed). The brief: the release
// address, Docker's repository and the model registry. Measured on 2026-10-21, the honest list is longer, and every
// extra entry is named here with why: the Ubuntu mirror (Docker's packages need a few of Ubuntu's), the Docker image
// build (Debian's mirror for compilers, npm's registry for Shrugbit's packages, pinned by package-lock.json), and Let's
// Encrypt (Caddy's certificate). Anything not on this list makes the test fail. deploy/README.md shows the same list.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const REPO = path.resolve(__dirname, '..');
const read = (f: string) => fs.readFileSync(path.join(REPO, f), 'utf8');
const SETUP_PATH = ['deploy/setup-server.sh', 'deploy/cloud-init.yaml', 'deploy/docker-compose.yml', 'deploy/Dockerfile', 'deploy/Caddyfile', 'deploy/verify-server.sh'];

/** Lines that run, without comments (explanations may name anything; only code calls out). */
function codeLines(f: string): string[] {
  return read(f).split('\n')
    .filter(l => !/^\s*#(?!!\/bin\/sh|cloud-config)/.test(l))
    .map(l => l.replace(/\s+#\s.*$/, ''))
    .filter(l => l.trim());
}

/** Every address a code line names, and why each is allowed. */
const ALLOWED: Array<[RegExp, string]> = [
  [/^https:\/\/download\.docker\.com\/linux\/\$ID(\/gpg)?$/, "Docker's apt repository and its signing key"],
  [/^https?:\/\/\$(HOST|DOMAIN)(\/.*)?$/, "this server's own name"],
  [/^https:\/\/\$\{SHRUGBIT_DOMAIN\b/, "this server's own name"],
  [/^http:\/\/\$a:\$p\/$/, "this server's own addresses (verify-server.sh)"],
  [/^http:\/\/127\.0\.0\.1:11434$/, 'the model server on this machine'],
];

describe('the setup path contacts only the hosts it names', () => {
  it('every address in code is the release, Docker\'s repository, this server itself, or this machine', () => {
    const found: string[] = [];
    for (const f of SETUP_PATH) {
      for (const line of codeLines(f)) {
        // An address starts with a host (or a variable holding one); "https://*" in a case pattern is not one.
        for (const m of line.matchAll(/\b[a-z][a-z0-9+.-]*:\/\/[A-Za-z0-9$[][^\s"'`)]*/gi)) {
          const url = m[0];
          // The release address is allowed only where it is set: the SHRUGBIT_RELEASE line at the top of cloud-init.yaml.
          if (f === 'deploy/cloud-init.yaml' && /^\s*SHRUGBIT_RELEASE='/.test(line)) continue;
          if (!ALLOWED.some(([re]) => re.test(url))) found.push(`${f}: ${url}`);
        }
      }
    }
    expect(found).toEqual([]);
  });

  it('the script downloads with curl only, only the release and Docker\'s key, over https only, and never pipes a download into a shell', () => {
    const lines = codeLines('deploy/setup-server.sh');
    const curls = lines.filter(l => /(^|[\s;|&(])curl\s/.test(l) && !/apt-get install/.test(l));
    expect(curls).toHaveLength(2);
    for (const l of curls) {
      expect(l).toMatch(/--proto '=https'/);
      expect(l.trim()).toMatch(/ ("\$REL"|"https:\/\/download\.docker\.com\/linux\/\$ID\/gpg")( \|\|.*)?$/);
    }
    const text = lines.join('\n');
    expect(text).not.toMatch(/\|\s*(sudo\s+)?(ba|da|z)?sh\b/);
    expect(text).not.toMatch(/\b(wget|nc|ncat|socat|telnet|ssh|scp|sftp|rsync|git|ftp|dig|nslookup|ping|aria2c|python3?|perl|node|npx|npm)\b/);
    expect(text).not.toMatch(/get\.docker\.com/);
    // apt gets exactly one new source, Docker's own.
    expect(lines.filter(l => /sources\.list/.test(l) && /deb /.test(l)).every(l => /https:\/\/download\.docker\.com\/linux\/\$ID /.test(l))).toBe(true);
    expect(lines.filter(l => /apt-get install/.test(l)).map(l => l.trim())).toEqual([
      'apt-get install -y -q ca-certificates curl',
      'apt-get install -y -q docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin',
    ]);
  });

  it('images come from Docker Hub only, and models from the model registry only, by fixed names', () => {
    const froms = codeLines('deploy/Dockerfile').filter(l => /^FROM /.test(l)).map(l => l.split(/\s+/)[1]);
    // Pinned versions (2026-10-22): an image can no longer change under the same setup file.
    expect([...new Set(froms)]).toEqual(['node:22.23.4-bookworm-slim@sha256:4b150b48b4116e2a22f2c39cc27025fbf4f153e2078fd3b14d159fdb5c7279da']);
    const images = codeLines('deploy/docker-compose.yml').filter(l => /^\s*image:/.test(l)).map(l => l.split('image:')[1].trim());
    expect(images.sort()).toEqual(['caddy:2.11.7@sha256:36c24ad91a7ff7bc4c87fe22bfa8df3c4b18da0773d73fc12ee2c52b98c0bb7e', 'ollama/ollama:0.40.8@sha256:2b8eecdb85aa6ea67c381c8ecffec04b2658496cf2821a8f88b0485bdff198e8']);
    for (const i of [...froms, ...images]) expect(i, `${i} is pinned to an exact version`).toMatch(/:\d+\.\d+\.\d+/);
    // A registry other than Docker Hub would show as a host before the first slash (ghcr.io/..., quay.io/...).
    // Only a name with a slash can carry a registry host; a bare name ("node:22.23.4-...") is Docker Hub's library.
    const registry = (i: string) => (i.includes('/') ? i.split('/')[0] : '');
    for (const bad of ['ghcr.io/shrugbit/shrugbit:1.2.3', 'quay.io/caddy:2.11.7']) expect(registry(bad), bad).toMatch(/\./);
    for (const i of [...froms, ...images]) expect(registry(i), i).not.toMatch(/\./);
    const script = codeLines('deploy/setup-server.sh').join('\n');
    expect(script).toContain('for m in embeddinggemma:300m-qat-q8_0 $MODEL; do');
    expect([...script.matchAll(/\bMODEL=(\S*)/g)].map(m => m[1]).sort()).toEqual(['""', 'granite4:tiny-h', 'qwen3:1.7b']);
    expect((script.match(/ollama pull/g) ?? []).length).toBe(2);
    expect(script).not.toMatch(/docker (pull|run|login|push)\b/);
  });

  it('the image build fetches only Debian packages and npm packages pinned by the lockfile, all from registry.npmjs.org', () => {
    const runs = codeLines('deploy/Dockerfile').filter(l => /^RUN /.test(l));
    expect(runs.join('\n')).not.toMatch(/\b(curl|wget|git|ADD https?:)/);
    expect(runs.filter(l => /apt-get|npm ci/.test(l))).toHaveLength(2);
    const lock = JSON.parse(read('package-lock.json')) as { packages: Record<string, { resolved?: string; integrity?: string }> };
    const pkgs = Object.entries(lock.packages).filter(([k]) => k);
    const off = pkgs.filter(([, p]) => p.resolved && !p.resolved.startsWith('https://registry.npmjs.org/')).map(([k]) => k);
    expect(off).toEqual([]);
    expect(pkgs.filter(([, p]) => p.resolved && !p.integrity).map(([k]) => k)).toEqual([]);
  });

  it('the setup code of Shrugbit itself makes no network call', () => {
    for (const f of ['src/secure/setup.ts', 'src/ui/setup.ts']) {
      const t = read(f);
      expect(t, f).not.toMatch(/^import (?!type )[^;]*'node:(https?|net|dns|tls|dgram)'|\bfetch\(|\.request\(|\.connect\(/m);
    }
  });

  it('the deploy guide lists the same hosts', () => {
    const guide = read('deploy/README.md');
    for (const h of ['download.docker.com', 'Docker Hub', 'registry.npmjs.org', 'deb.debian.org', 'registry.ollama.ai', "Let's Encrypt", 'sslip.io', 'Ubuntu']) expect(guide, h).toContain(h);
  });
});

describe('the hardening script', () => {
  it('reaches nothing outside: no download tool, no network client, only the system package manager and the settings of this machine', () => {
    const text = codeLines('deploy/harden-host.sh').join('\n');
    expect(text).not.toMatch(/\b(curl|wget|nc|ncat|socat|telnet|scp|sftp|rsync|git|ftp|dig|nslookup|ping|aria2c|python3?|perl|node|npx|npm)\b/);
    expect(text).not.toMatch(/https?:\/\//);
    // "ssh" appears only as the name of that service's settings, never as a command being run.
    expect(text.replace(/\/etc\/ssh\/|\/\.ssh\/|reload ssh\b|SSH/g, '')).not.toMatch(/\bssh\b/);
    expect(codeLines('deploy/harden-host.sh').filter(l => /apt-get install/.test(l)).map(l => l.split('||')[0].trim())).toEqual(['apt-get install -y -q ufw unattended-upgrades']);
  });
});
