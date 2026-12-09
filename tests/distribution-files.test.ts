// Distribution files, prepared and not submitted: packaging/mcp-registry/server.json for the official MCP
// Registry and
// packaging/homebrew/shrugbit.rb, a Homebrew formula that installs from the release archive. Before either is used, the
// maintainer fills in OWNER/REPO and the two SHA-256 values (zeros now), and the release must attach shrugbit-<version>.mcpb.
// These checks keep both files in step with package.json and with the Claude Desktop relay they describe, and hold the
// rules the registry and Homebrew enforce that matter here. The full schema check was run offline with ajv on 2026-10-21
// (valid; seven broken copies all refused); it is not repeated here so the suite needs no copy of the registry's schema.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import crypto from 'node:crypto';
import { MCPB_PROXY_JS, mcpbManifest } from '../src/connect/kit.js';

const REPO = path.resolve(__dirname, '..');
const read = (f: string) => fs.readFileSync(path.join(REPO, f), 'utf8');
const pkg = JSON.parse(read('package.json')) as { version: string; license: string };
const V = pkg.version;

describe('server.json for the MCP Registry', () => {
  const raw = read('packaging/mcp-registry/server.json');
  const s = JSON.parse(raw);

  it('has the fields the 2025-12-11 schema requires, within its limits', () => {
    expect(s.$schema).toBe('https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json');
    expect(s.name).toMatch(/^[a-zA-Z0-9.-]+\/[a-zA-Z0-9._-]+$/);
    expect(s.name.length).toBeGreaterThanOrEqual(3);
    expect(s.name.length).toBeLessThanOrEqual(200);
    expect(s.description.length).toBeGreaterThanOrEqual(1);
    expect(s.description.length).toBeLessThanOrEqual(100);
    expect(s.title.length).toBeLessThanOrEqual(100);
    expect(Object.keys(s).every(k => ['$schema', 'name', 'title', 'description', 'version', 'repository', 'packages', 'remotes', 'websiteUrl', 'icons', '_meta'].includes(k))).toBe(true);
    // Plain ASCII: the publisher refuses anything but valid UTF-8, and nothing here needs more.
    expect(/^[\x09\x0a\x0d\x20-\x7e]*$/.test(raw)).toBe(true);
  });

  it('names one version, package.json\'s, everywhere', () => {
    expect(s.version).toBe(V);
    const p = s.packages[0];
    expect(p.version).toBe(V);
    expect(p.identifier).toBe(`https://github.com/${s.repository.url.split('/').slice(3, 5).join('/')}/releases/download/v${V}/shrugbit-${V}.mcpb`);
  });

  it('is published under the GitHub owner whose repository and release it names', () => {
    const [owner, repo] = s.repository.url.replace(/^https:\/\/github\.com\//, '').split('/');
    expect(s.repository).toEqual({ url: `https://github.com/${owner}/${repo}`, source: 'github' });
    expect(s.name).toBe(`io.github.${owner}/shrugbit`);
    expect(s.packages[0].identifier.startsWith(`https://github.com/${owner}/${repo}/releases/download/`)).toBe(true);
  });

  it('describes the Claude Desktop extension as it is built: a relay to Shrugbit on this computer, its token a secret', () => {
    expect(s.packages).toHaveLength(1);
    const p = s.packages[0];
    expect(p.registryType).toBe('mcpb');
    // The registry's rules for an MCPB package: a GitHub or GitLab release, "mcp" in the address, and its SHA-256.
    expect(p.identifier).toMatch(/^https:\/\/github\.com\/[^/]+\/[^/]+\/releases\/download\//);
    expect(p.identifier).toContain('mcp');
    expect(p.fileSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(p.transport).toEqual({ type: 'stdio' });
    // The same settings the extension's manifest passes to its relay, and the relay's own default address.
    const env = mcpbManifest('http://127.0.0.1:3457/mcp').server.mcp_config.env as Record<string, string>;
    expect(p.environmentVariables.map((e: { name: string }) => e.name).sort()).toEqual(Object.keys(env).sort());
    const token = p.environmentVariables.find((e: { name: string }) => e.name === 'SHRUGBIT_TOKEN');
    expect(token).toMatchObject({ isRequired: true, isSecret: true });
    expect(token.default).toBeUndefined();
    const url = p.environmentVariables.find((e: { name: string }) => e.name === 'SHRUGBIT_URL');
    expect(MCPB_PROXY_JS).toContain(`process.env.SHRUGBIT_URL || '${url.default}'`);
  });

  it('a remote is only the person\'s own server, over HTTPS, with no address or token of anyone\'s in the file', () => {
    expect(s.remotes).toEqual([{ type: 'streamable-http', url: 'https://{host}/mcp', variables: { host: expect.objectContaining({ isRequired: true }) } }]);
    expect(raw).not.toMatch(/Bearer|sbt_|sbo_|headers/);
    expect(s._meta).toBeUndefined();
  });
});

describe('the Homebrew formula', () => {
  const rb = read('packaging/homebrew/shrugbit.rb');
  const field = (k: string) => new RegExp(`^  ${k} "([^"]*)"$`, 'm').exec(rb)?.[1];

  it('installs package.json\'s version from the release archive, refused unless its SHA-256 matches', () => {
    expect(field('url')).toMatch(new RegExp(`^https://github\\.com/[^/]+/[^/]+/releases/download/v${V.replace(/\./g, '\\.')}/shrugbit-${V.replace(/\./g, '\\.')}\\.tar\\.gz$`));
    expect(field('sha256')).toMatch(/^[a-f0-9]{64}$/);
    expect(field('license')).toBe(pkg.license);
    expect(field('homepage')).toMatch(/^https:\/\//);
  });

  it('keeps Homebrew\'s description rules', () => {
    const desc = field('desc')!;
    expect(desc.length).toBeLessThanOrEqual(80);
    expect(desc).not.toMatch(/^(a|an|the|shrugbit)\b/i);
    expect(desc).not.toMatch(/\.$/);
  });

  it('installs exactly what package-lock.json names, with install scripts off, and downloads nothing itself', () => {
    expect(rb).toMatch(/^  depends_on "node"$/m);
    expect(rb).toContain('system "npm", "ci", "--ignore-scripts", "--no-audit", "--no-fund"');
    expect(rb).toContain('system "npm", "prune", "--omit=dev"');
    const code = rb.split('\n').filter(l => !/^\s*#/.test(l)).join('\n');
    expect(code).not.toMatch(/\b(curl|wget|git|resource)\b|npm", "install/);
    expect(code).toMatch(/test do\n\s+assert_match version\.to_s, shell_output\("#\{bin\}\/shrugbit --version"\)/);
  });

  it('takes the SQLite module only by the recorded checksum, or builds it from source with the download off', () => {
    const code = rb.split('\n').filter(l => !/^\s*#/.test(l)).join('\n');
    expect(code).toMatch(/^    native_sqlite_checked$/m);
    // The one npm rebuild sits inside the check, never on its own in install.
    const install = /def install\n([\s\S]*?)\n  end/.exec(code)![1];
    expect(install).not.toMatch(/rebuild/);
    expect(code).toContain('File.readlines("packaging/native-sha256.txt")');
    expect(code).toContain('Digest::SHA256.file(native).hexdigest');
  });

  const ruby = spawnSync('ruby', ['-v'], { encoding: 'utf8' }).status === 0;
  it.skipIf(!ruby)('is valid Ruby', () => {
    const r = spawnSync('ruby', ['-c', path.join(REPO, 'packaging/homebrew/shrugbit.rb')], { encoding: 'utf8' });
    expect(r.stdout.trim()).toBe('Syntax OK');
  });
});

// R3-PKG-1: the SQLite module (better-sqlite3's better_sqlite3.node) is fetched by the package's own install step with
// no checksum, and is loaded into the process that holds the open vault. install.sh and the Homebrew formula keep it only when its
// SHA-256 is the one in packaging/native-sha256.txt for this package version, platform, processor and Node ABI, and otherwise build
// it from source with the download off. install.sh's cells run in tests/install-script.test.ts; the formula's run here.
describe('the recorded SQLite module checksums', () => {
  const table = read('packaging/native-sha256.txt');
  const rows = table.split('\n').filter(l => l.trim() && !l.startsWith('#')).map(l => l.trim().split(/\s+/));
  const sha = (b: Buffer | string) => crypto.createHash('sha256').update(b).digest('hex');
  const lock = JSON.parse(read('package-lock.json')) as { packages: Record<string, { version: string }> };
  const glibc = process.platform !== 'linux' || Boolean((process.report.getReport() as { header?: { glibcVersionRuntime?: string } }).header?.glibcVersionRuntime);
  const KEY = [lock.packages['node_modules/better-sqlite3'].version, process.platform === 'linux' && !glibc ? 'linuxmusl' : process.platform, process.arch, process.versions.modules].join(' ');

  it('every line is a version, a platform, a processor, an ABI and a 64-character SHA-256, one line per computer kind, at least one for the locked version', () => {
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      expect(r, r.join(' ')).toHaveLength(5);
      expect(r[0]).toMatch(/^\d+\.\d+\.\d+$/);
      expect(r[1]).toMatch(/^(darwin|linux|linuxmusl|win32|freebsd)$/);
      expect(r[2]).toMatch(/^(arm64|x64|arm|ia32)$/);
      expect(r[3]).toMatch(/^\d+$/);
      expect(r[4]).toMatch(/^[0-9a-f]{64}$/);
    }
    const keys = rows.map(r => r.slice(0, 4).join(' '));
    expect(new Set(keys).size).toBe(keys.length);
    expect(rows.some(r => r[0] === lock.packages['node_modules/better-sqlite3'].version)).toBe(true);
  });

  it('install.sh, the formula and the list\'s own instructions work out which line applies with one and the same expression', () => {
    const fromSh = /NATIVE_KEY="\$\("\$NODE" -p '([^']+)'/.exec(read('install.sh'))?.[1];
    const fromRb = /NATIVE_KEY_JS = '([^']+)'\.freeze/.exec(read('packaging/homebrew/shrugbit.rb'))?.[1];
    const fromTable = /node -p '([^']+)'/.exec(table)?.[1];
    expect(fromSh).toBeTruthy();
    expect(fromRb).toBe(fromSh);
    expect(fromTable).toBe(fromSh);
    // And that expression, run in this repository, gives the key worked out here independently.
    const r = spawnSync(process.execPath, ['-p', fromSh!], { cwd: REPO, encoding: 'utf8' });
    expect(r.stdout.trim()).toBe(KEY);
  });

  const ruby = spawnSync('ruby', ['-v'], { encoding: 'utf8' }).status === 0;
  // The formula's own check, run by Ruby with stand-ins for the few Homebrew calls it makes and for npm.
  const HARNESS = `require "digest"; require "fileutils"; require "pathname"
class Formula
  %i[desc homepage url sha256 license depends_on].each { |m| define_singleton_method(m) { |*_a| nil } }
  def self.test(*_a); end
  def self.[](_n); Struct.new(:opt_bin).new(Pathname(ENV.fetch("H_NODE_BIN"))); end
  def odie(m); warn "ODIE: #{m}"; exit 3; end
  def rm_f(p); FileUtils.rm_f(p); end
end
module Utils; def self.safe_popen_read(*a); IO.popen(a.map(&:to_s), &:read); end; end
load ARGV[0]
Shrugbit.new.native_sqlite_checked
puts "KEPT"`;
  const PLANT = Buffer.from('a sample module file\n');
  const dirs: string[] = [];
  afterAll(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
  function brew(o: { table: string; env?: Record<string, string> }) {
    const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-formula-'))); dirs.push(d);
    const work = path.join(d, 'work'); const bin = path.join(d, 'bin');
    fs.mkdirSync(path.join(work, 'packaging'), { recursive: true }); fs.mkdirSync(bin);
    fs.copyFileSync(path.join(REPO, 'package-lock.json'), path.join(work, 'package-lock.json'));
    fs.writeFileSync(path.join(work, 'packaging', 'native-sha256.txt'), o.table);
    fs.writeFileSync(path.join(d, 'plant'), PLANT);
    fs.writeFileSync(path.join(d, 'h.rb'), HARNESS);
    fs.writeFileSync(path.join(bin, 'npm'), `#!/bin/sh\n[ "$1" = rebuild ] || exit 1\nenv > "${d}/rebuild.env"\nmkdir -p node_modules/better-sqlite3/build/Release\ncp "${d}/plant" node_modules/better-sqlite3/build/Release/better_sqlite3.node\n`);
    fs.chmodSync(path.join(bin, 'npm'), 0o755);
    const r = spawnSync('ruby', [path.join(d, 'h.rb'), path.join(REPO, 'packaging/homebrew/shrugbit.rb')], { cwd: work, encoding: 'utf8', timeout: 30_000,
      env: { PATH: `${bin}:/usr/bin:/bin`, HOME: d, H_NODE_BIN: path.dirname(process.execPath), ...(o.env ?? {}) } });
    const envFile = path.join(d, 'rebuild.env');
    return { status: r.status, out: `${r.stdout}${r.stderr}`, mod: path.join(work, 'node_modules/better-sqlite3/build/Release/better_sqlite3.node'), rebuildEnv: fs.existsSync(envFile) ? fs.readFileSync(envFile, 'utf8') : '' };
  }

  it.skipIf(!ruby)('the formula keeps a file whose SHA-256 is on this computer\'s line', () => {
    const r = brew({ table: `${KEY} ${sha(PLANT)}\n` });
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain('KEPT');
    expect(fs.existsSync(r.mod)).toBe(true);
    expect(r.rebuildEnv).not.toMatch(/^npm_config_build_from_source=/m);
  });

  it.skipIf(!ruby)('the formula deletes any other file and stops', () => {
    const r = brew({ table: `${KEY} ${sha('something else')}\n` });
    expect(r.status, r.out).toBe(3);
    expect(r.out).toContain(`is not the one recorded for ${KEY}`);
    expect(r.out).not.toContain('KEPT');
    expect(fs.existsSync(r.mod)).toBe(false);
  });

  it.skipIf(!ruby)('the formula drops download mirrors and moving settings from the environment before the install step', () => {
    const env = { npm_config_better_sqlite3_binary_host: 'https://mirror.example.invalid/a', NPM_CONFIG_BETTER_SQLITE3_BINARY_HOST_MIRROR: 'https://mirror.example.invalid/b', npm_config_download: 'https://mirror.example.invalid/c', npm_config_platform: 'win32', 'prebuild-install_download': 'https://mirror.example.invalid/d' };
    const r = brew({ table: `${KEY} ${sha(PLANT)}\n`, env });
    expect(r.status, r.out).toBe(0);
    expect(r.rebuildEnv).not.toMatch(/mirror\.example\.invalid|win32/);
  });

  it.skipIf(!ruby)('with no line for this computer the formula builds from source with the download switched off', () => {
    const r = brew({ table: `0.0.1 plan9 mips 1 ${sha(PLANT)}\n`, env: { npm_config_better_sqlite3_binary_host_mirror: 'https://mirror.example.invalid' } });
    expect(r.status, r.out).toBe(0);
    expect(r.rebuildEnv).toMatch(/^npm_config_build_from_source=true$/m);
    expect(r.rebuildEnv).toMatch(/^npm_config_better_sqlite3_binary_host=https:\/\/source-build-only\.invalid$/m);
    expect(r.rebuildEnv).not.toMatch(/mirror\.example\.invalid/);
  });
});

// R3-PKG-2: a workflow that runs an action by tag runs whatever the tag points at on the day; the release workflow
// can write the release, its attestation and an identity token. Every action is pinned to a full commit, its version in a comment.
//
// EXPORT RULE: the public tree is made by scripts/clean-export.mjs, which drops the private repository's CI
// (.github/workflows/, its PRIVATE rule 'CI for the private repository'). A file the export removes cannot be checked there, so this
// test knows the list. In the private tree (it holds publish/clean-rules/) every listed folder MUST exist and is checked in full; in
// a tree without it (the export) the folder must be ABSENT, so a half-exported tree fails and nothing is skipped silently. The private
// tree also proves the list is the export's own: each entry must appear in the export recipe's PRIVATE rules.
const EXPORT_DROPS = ['.github/workflows'];
const PRIVATE_TREE = fs.existsSync(path.join(REPO, 'publish', 'clean-rules'));
describe('the export rule: what the public tree drops', () => {
  it.skipIf(!PRIVATE_TREE)('every folder this test treats as dropped is one the export recipe really drops (its PRIVATE rules)', () => {
    const recipe = read('scripts/clean-export.mjs');
    for (const d of EXPORT_DROPS) expect(recipe, `${d} is not dropped by scripts/clean-export.mjs`).toContain(d.replace(/\//g, '\\/'));
  });
  it('a dropped folder is present in the private tree and absent in the exported one', () => {
    for (const d of EXPORT_DROPS) expect(fs.existsSync(path.join(REPO, d)), `${d} ${PRIVATE_TREE ? 'is missing from the private tree' : 'is in the exported tree'}`).toBe(PRIVATE_TREE);
  });
});

describe('the GitHub workflows run actions by commit, not by tag', () => {
  const dir = path.join(REPO, '.github', 'workflows');
  // The export drops the folder (EXPORT_DROPS): nothing to read there, and the rule above has already required it to be absent.
  const files = PRIVATE_TREE ? fs.readdirSync(dir).filter(f => /\.ya?ml$/.test(f)) : [];
  it.skipIf(!PRIVATE_TREE)('every uses: line in every workflow names a full 40-character commit, with its version in a trailing comment', () => {
    expect(files.length).toBeGreaterThan(0);
    const bad: string[] = []; let n = 0;
    for (const f of files) {
      fs.readFileSync(path.join(dir, f), 'utf8').split('\n').forEach((l, i) => {
        if (!/^\s*(-\s*)?uses:/.test(l)) return;
        n++;
        if (!/^\s*(-\s*)?uses:\s*[\w.-]+\/[\w.\/-]+@[0-9a-f]{40}\s+#\s*v\d+(\.\d+)*\s*$/.test(l)) bad.push(`${f}:${i + 1}: ${l.trim()}`);
      });
    }
    expect(bad).toEqual([]);
    expect(n).toBeGreaterThan(0);
  });
  it('dependabot proposes updates for the actions, so the pins do not go stale', () => {
    expect(read('.github/dependabot.yml')).toMatch(/- package-ecosystem: github-actions\n\s+directory: \/\n\s+schedule:\n\s+interval: weekly/);
  });
});
