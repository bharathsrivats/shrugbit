// The reproducible-build check (scripts/reproducible-build-check.sh, 2026-10-27) must tell a reproducible build from one that
// is not, and name the cause. A tiny project is built twice by the real script: once with a build that writes its own
// folder into the output and a release archive that carries each copy's file times (the archive scripts/package-release.sh
// made on 2026-10-27 did), once with neither. Nothing is downloaded: the project has no dependencies.
import { describe, it, expect } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.join(__dirname, '..');
const CHECK = path.join(ROOT, 'scripts', 'reproducible-build-check.sh');

// A release archive written byte for byte the same every time: one ustar entry, fixed time and owner, gzip without a time.
/** The release script as it was before 2026-10-27 (each copy's file times, gzip's own time): the case the check must explain. */
const UNFIXED_RELEASE = `#!/bin/sh
# Make the release archive that install.sh and deploy/cloud-init.yaml take, and print its SHA-256.
#   sh scripts/package-release.sh            -> build/release/shrugbit-<version>.tar.gz
# The archive holds the source, the lockfile and the deploy kit; not node_modules, builds, demo data or test results.
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
VERSION="$(node -p "require('$ROOT/package.json').version")"
OUT="$ROOT/build/release"
mkdir -p "$OUT"
NAME="shrugbit-$VERSION"
ARCHIVE="$OUT/$NAME.tar.gz"
STAGE="$(mktemp -d)"
mkdir -p "$STAGE/$NAME"
(cd "$ROOT" && tar -cf - --exclude ./node_modules --exclude ./dist --exclude ./build --exclude ./.demo --exclude './.demo-*' --exclude ./bench/results --exclude ./.git --exclude './.[c]laude' --exclude .DS_Store .) | tar -xf - -C "$STAGE/$NAME"
(cd "$STAGE" && COPYFILE_DISABLE=1 tar -czf "$ARCHIVE" "$NAME")
rm -rf "$STAGE"
SHA="$( (shasum -a 256 "$ARCHIVE" 2>/dev/null || sha256sum "$ARCHIVE") | cut -d' ' -f1)"
echo "$SHA  $NAME.tar.gz" > "$ARCHIVE.sha256"
echo "Release: $ARCHIVE ($(du -h "$ARCHIVE" | cut -f1))"
echo "SHA-256: $SHA"
`;
const FIXED_RELEASE = `#!/bin/sh
set -eu
mkdir -p build/release
node -e 'const z = require("zlib"), fs = require("fs"); const b = Buffer.from("hello\\n"); const h = Buffer.alloc(512);
h.write("tiny-1.0.0/a.txt"); h.write("0000644\\0", 100); h.write("0000000\\0", 108); h.write("0000000\\0", 116);
h.write(b.length.toString(8).padStart(11, "0") + "\\0", 124); h.write("15000000000\\0", 136); h.write("        ", 148); h.write("0", 156); h.write("ustar\\u000000", 257);
let s = 0; for (const x of h) s += x; h.write(s.toString(8).padStart(6, "0") + "\\0 ", 148);
fs.writeFileSync("build/release/tiny-1.0.0.tar.gz", z.gzipSync(Buffer.concat([h, b, Buffer.alloc(512 - b.length), Buffer.alloc(1024)])));'
`;

function project(opts: { leaksFolder: boolean; release: string }) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-repro-test-'));
  const repo = path.join(d, 'tiny');
  fs.mkdirSync(path.join(repo, 'scripts'), { recursive: true });
  fs.copyFileSync(CHECK, path.join(repo, 'scripts', 'reproducible-build-check.sh'));
  fs.writeFileSync(path.join(repo, 'scripts', 'package-release.sh'), opts.release);
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'tiny', version: '1.0.0', license: 'MIT', scripts: { build: 'node build.js' } }, null, 2));
  fs.writeFileSync(path.join(repo, 'package-lock.json'), JSON.stringify({ name: 'tiny', version: '1.0.0', lockfileVersion: 3, requires: true, packages: { '': { name: 'tiny', version: '1.0.0', license: 'MIT' } } }, null, 2));
  fs.writeFileSync(path.join(repo, 'build.js'), `const fs = require('fs'); fs.mkdirSync('dist', { recursive: true }); fs.writeFileSync('dist/a.js', 'module.exports = 1;\\n');${opts.leaksFolder ? " fs.writeFileSync('dist/where.js', 'module.exports = ' + JSON.stringify(__dirname) + ';\\n');" : ''}\n`);
  fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules/\nbuild/\n');
  const git = (...a: string[]) => execFileSync('git', ['-C', repo, ...a], { stdio: 'ignore' });
  git('init', '-q');
  git('add', '-A');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'tiny');
  return { d, repo };
}
const runCheck = (repo: string) => {
  const r = spawnSync('sh', [path.join(repo, 'scripts', 'reproducible-build-check.sh')], { cwd: repo, encoding: 'utf8', timeout: 240_000, env: { ...process.env, TMPDIR: path.dirname(repo) } });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
};

describe('the reproducible-build check', () => {
  it('names the causes: the build folder written into dist/, and each copy\'s file times in the release archive', () => {
    const { d, repo } = project({ leaksFolder: true, release: UNFIXED_RELEASE.replace(/shrugbit-\$VERSION/g, 'tiny-$VERSION') });
    const r = runCheck(repo);
    expect(r.code, r.out).toBe(1);
    expect(r.out).toMatch(/FAIL {2}dist\/: 1 of 2 files differ/);
    expect(r.out).toMatch(/where\.js differs \(holds the build folder's path\)/);
    expect(r.out).toMatch(/FAIL {2}release archive .*\n[\s\S]*file times/);
    expect(r.out).toContain("every file's contents are identical");
    fs.rmSync(d, { recursive: true, force: true });
  }, 240_000);
  it('passes a build that is the same from any folder, at any time, in any time zone', () => {
    const { d, repo } = project({ leaksFolder: false, release: FIXED_RELEASE });
    const r = runCheck(repo);
    expect(r.out).toMatch(/PASS {2}dist\/: 1 of 1 files identical/);
    expect(r.out).toMatch(/PASS {2}npm pack: identical/);
    expect(r.out).toMatch(/PASS {2}release archive/);
    expect(r.code, r.out).toBe(0);
    fs.rmSync(d, { recursive: true, force: true });
  }, 240_000);
});
