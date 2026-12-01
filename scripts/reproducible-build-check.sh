#!/bin/sh
# Is the build reproducible? Two clean copies of the last commit, built the same way in two different folders, must give
# byte-identical results. Compared: every file of dist/ (the compiled Shrugbit that runs), the archive `npm pack` makes, and
# the release archive (scripts/package-release.sh, what install.sh and the server setup download). Every difference is
# listed with its cause where it can be told (a time stamp, a folder name, file order, owner, permissions).
#
#   sh scripts/reproducible-build-check.sh            # exit 0 only when all three are identical
#   sh scripts/reproducible-build-check.sh --keep     # keep the two copies to look at (the folder is printed)
#
# The two copies differ on purpose in what must not matter: folder name and depth, the time of the build (the second runs
# later), the time zone (UTC+14) and the language (German). Offline: packages come from npm's cache on this computer
# (npm_config_offline=true), so nothing is downloaded; install scripts are not run, because neither dist/ nor the two
# archives contain the native SQLite module (install.sh installs the same way, then builds that module on its own).
# It builds the last commit: changes not committed yet are not part of it.
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
KEEP=0
[ "${1:-}" = "--keep" ] && KEEP=1
W="$(mktemp -d "${TMPDIR:-/tmp}/shrugbit-repro.XXXXXX")"
# Removing the copies never decides the result: the Finder can drop a .DS_Store in them mid-removal (gate round 27).
cleanup() {
  if [ "$KEEP" = 1 ]; then echo "Kept: $W"; return 0; fi
  rm -rf "$W" 2>/dev/null || { sleep 2; rm -rf "$W" 2>/dev/null; } || echo "Could not remove $W"
}
trap cleanup EXIT
say() { printf '%s\n' "$*"; }
stop() { say "CANNOT CHECK: $*"; exit 2; }

COMMIT="$(git -C "$ROOT" rev-parse HEAD)"
say "Commit $COMMIT"
if [ -n "$(git -C "$ROOT" status --porcelain --untracked-files=no)" ]; then say "Note: this folder has changes not committed yet; they are not part of this check."; fi

A="$W/a/shrugbit"
B="$W/second copy, deeper/x/shrugbit-b"
build() { # $1 folder, then environment settings for that build
  DIR="$1"; shift
  mkdir -p "$(dirname "$DIR")"
  git clone -q --no-hardlinks "$ROOT" "$DIR" || stop "could not copy the repository"
  [ "$(git -C "$DIR" rev-parse HEAD)" = "$COMMIT" ] || stop "the copy is not at commit $COMMIT"
  ( cd "$DIR" && env "$@" npm_config_offline=true npm ci --ignore-scripts --no-audit --no-fund --silent >"$DIR.install.log" 2>&1 ) \
    || { tail -5 "$DIR.install.log"; stop "npm could not install offline (a package is missing from npm's cache on this computer)"; }
  ( cd "$DIR" && env "$@" npm run build --silent >"$DIR.build.log" 2>&1 ) || { tail -5 "$DIR.build.log"; stop "the build failed"; }
  mkdir -p "$DIR.pack"
  ( cd "$DIR" && env "$@" npm_config_offline=true npm pack --silent --pack-destination "$DIR.pack" >"$DIR.pack.log" 2>&1 ) || { tail -5 "$DIR.pack.log"; stop "npm pack failed"; }
  ( cd "$DIR" && env "$@" sh scripts/package-release.sh >"$DIR.release.log" 2>&1 ) || { tail -5 "$DIR.release.log"; stop "scripts/package-release.sh failed"; }
  if [ -f "$DIR/scripts/sbom.mjs" ]; then
    ( cd "$DIR" && env "$@" node scripts/sbom.mjs --out "$DIR.sbom.cdx.json" >"$DIR.sbom.log" 2>&1 ) || { tail -5 "$DIR.sbom.log"; stop "scripts/sbom.mjs failed"; }
  fi
}
say "Building copy 1 in $A"
build "$A" TZ=UTC LC_ALL=C
sleep 2
say "Building copy 2 in $B (UTC+14, German)"
build "$B" TZ=Pacific/Kiritimati LC_ALL=de_DE.UTF-8

node --input-type=module - "$A" "$B" <<'EOF'
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createHash } from 'node:crypto';
const [A, B] = process.argv.slice(2);
const sha = b => createHash('sha256').update(b).digest('hex');
const walk = (d, base = d, out = []) => { for (const n of fs.readdirSync(d).sort()) { const f = path.join(d, n); if (fs.statSync(f).isDirectory()) walk(f, base, out); else out.push(path.relative(base, f)); } return out; };
const folderHints = (buf, dirs) => dirs.filter(x => buf.includes(Buffer.from(x))).length ? ' (holds the build folder\'s path)' : '';
let failed = 0;

// 1. dist/: every file, by SHA-256.
{
  const fa = walk(path.join(A, 'dist')), fb = walk(path.join(B, 'dist'));
  const all = [...new Set([...fa, ...fb])].sort();
  const diff = [];
  for (const f of all) {
    const pa = path.join(A, 'dist', f), pb = path.join(B, 'dist', f);
    if (!fs.existsSync(pa) || !fs.existsSync(pb)) { diff.push(`${f} is only in copy ${fs.existsSync(pa) ? 1 : 2}`); continue; }
    const ba = fs.readFileSync(pa), bb = fs.readFileSync(pb);
    if (sha(ba) !== sha(bb)) diff.push(`${f} differs${folderHints(ba, [A, path.dirname(A)])}${folderHints(bb, [B, path.dirname(B)])}`);
  }
  if (diff.length) { failed++; console.log(`FAIL  dist/: ${diff.length} of ${all.length} files differ`); for (const d of diff.slice(0, 20)) console.log(`        ${d}`); }
  else console.log(`PASS  dist/: ${all.length} of ${all.length} files identical (SHA-256)`);
}

// A tar.gz read into its gzip header and its entries, so a difference can be named.
function readTgz(file) {
  const gz = fs.readFileSync(file);
  const header = { mtime: gz.readUInt32LE(4), os: gz[9], flags: gz[3] };
  const tar = zlib.gunzipSync(gz);
  const entries = [];
  let longName = null;
  let pax = {};
  for (let off = 0; off + 512 <= tar.length;) {
    const h = tar.subarray(off, off + 512);
    if (h.every(x => x === 0)) break;
    const str = (a, n) => h.subarray(a, a + n).toString('utf8').replace(/\0.*$/s, '');
    const num = (a, n) => parseInt(str(a, n).trim() || '0', 8);
    const size = num(124, 12);
    const type = String.fromCharCode(h[156] || 48);
    const body = tar.subarray(off + 512, off + 512 + size);
    off += 512 + Math.ceil(size / 512) * 512;
    if (type === 'L') { longName = body.toString('utf8').replace(/\0.*$/s, ''); continue; }
    if (type === 'x' || type === 'g') {
      // Extended headers: "<length> key=value\n" records (a long path, a precise time, file attributes).
      for (const m of body.toString('utf8').matchAll(/\d+ ([^=]+)=([^\n]*)\n/g)) { if (m[1] === 'path') longName = m[2]; else pax[m[1]] = m[2]; }
      continue;
    }
    const prefix = str(345, 155);
    const name = longName ?? (prefix ? `${prefix}/${str(0, 100)}` : str(0, 100));
    longName = null;
    entries.push({ name, type, mode: num(100, 8) & 0o7777, uid: num(108, 8), gid: num(116, 8), uname: str(265, 32), gname: str(297, 32), mtime: num(136, 12), pax, sha: sha(body), body });
    pax = {};
  }
  return { gzSha: sha(gz), header, tarSha: sha(tar), entries };
}

function compareArchive(label, fa, fb, dirs) {
  const a = readTgz(fa), b = readTgz(fb);
  if (a.gzSha === b.gzSha) { console.log(`PASS  ${label}: identical (SHA-256 ${a.gzSha.slice(0, 16)}...)`); return; }
  failed++;
  const causes = [];
  if (a.header.mtime !== b.header.mtime) causes.push(`the gzip header holds the time it was compressed (${a.header.mtime} vs ${b.header.mtime})`);
  if (a.header.os !== b.header.os) causes.push('the gzip header names a different system');
  const na = a.entries.map(e => e.name), nb = b.entries.map(e => e.name);
  const onlyA = na.filter(n => !nb.includes(n)), onlyB = nb.filter(n => !na.includes(n));
  if (onlyA.length || onlyB.length) causes.push(`different files: only in copy 1: ${onlyA.slice(0, 5).join(', ') || 'none'}; only in copy 2: ${onlyB.slice(0, 5).join(', ') || 'none'}`);
  const common = na.filter(n => nb.includes(n));
  if (onlyA.length === 0 && onlyB.length === 0 && na.join('\n') !== nb.join('\n')) causes.push('the same files in a different order');
  const byName = (list, n) => list.find(e => e.name === n);
  const count = (pred) => common.filter(n => pred(byName(a.entries, n), byName(b.entries, n))).length;
  const mt = count((x, y) => x.mtime !== y.mtime);
  if (mt) causes.push(`${mt} of ${common.length} entries carry different file times (the time each copy was made, not the commit's)`);
  const own = count((x, y) => x.uid !== y.uid || x.gid !== y.gid || x.uname !== y.uname || x.gname !== y.gname);
  if (own) causes.push(`${own} entries carry different owners`);
  const md = count((x, y) => x.mode !== y.mode);
  if (md) causes.push(`${md} entries carry different permissions`);
  const paxKeys = new Set();
  for (const n of common) { const x = byName(a.entries, n).pax, y = byName(b.entries, n).pax; for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) if (x[k] !== y[k]) paxKeys.add(k); }
  if (paxKeys.size) causes.push(`extended headers differ in: ${[...paxKeys].slice(0, 6).join(', ')}`);
  const content = common.filter(n => byName(a.entries, n).sha !== byName(b.entries, n).sha);
  if (content.length) causes.push(`${content.length} files have different contents: ${content.slice(0, 5).map(n => `${n}${folderHints(byName(a.entries, n).body, dirs.a)}${folderHints(byName(b.entries, n).body, dirs.b)}`).join(', ')}`);
  else causes.push('every file\'s contents are identical');
  console.log(`FAIL  ${label}: the archives differ (${a.entries.length} and ${b.entries.length} entries)`);
  for (const c of causes) console.log(`        ${c}`);
}

const one = d => { const f = fs.readdirSync(d).filter(n => n.endsWith('.tgz') || n.endsWith('.tar.gz')); if (f.length !== 1) throw new Error(`expected one archive in ${d}, found ${f.length}`); return path.join(d, f[0]); };
const dirs = { a: [A, path.dirname(A)], b: [B, path.dirname(B)] };
compareArchive('npm pack', one(`${A}.pack`), one(`${B}.pack`), dirs);
compareArchive('release archive (scripts/package-release.sh)', one(path.join(A, 'build', 'release')), one(path.join(B, 'build', 'release')), dirs);

// The bill of materials: identical apart from the two fields CycloneDX wants unique per document (its serial number and
// the time it was made).
if (fs.existsSync(`${A}.sbom.cdx.json`) && fs.existsSync(`${B}.sbom.cdx.json`)) {
  const norm = f => { const j = JSON.parse(fs.readFileSync(f, 'utf8')); delete j.serialNumber; if (j.metadata) delete j.metadata.timestamp; return JSON.stringify(j); };
  const x = norm(`${A}.sbom.cdx.json`), y = norm(`${B}.sbom.cdx.json`);
  if (x === y) console.log('PASS  bill of materials: identical apart from its serial number and time (which CycloneDX wants unique)');
  else { failed++; console.log(`FAIL  bill of materials: differs${[A, B, path.basename(B)].some(d => x.includes(d) || y.includes(d)) ? ' (holds a build folder\'s name)' : ''}`); }
} else console.log('SKIP  bill of materials: scripts/sbom.mjs is not in this commit');
process.exit(failed ? 1 : 0);
EOF
