// install.sh, run for real in a temporary home folder with stand-ins for node's version, npm, uname, xcode-select and swiftc, so nothing
// is downloaded or installed and nothing outside the temporary folder is touched. The cells, each one a way a first-time person meets it:
//   where the clone is relative to the install folder (same folder under another name, the folder itself, inside it, holding it, apart),
//   what the person is then told to open and type (the demo launcher, the command), the Touch ID helper (tools present, absent, failing,
//   not a Mac), and the Node version (the true minimum is 20.19).
import { describe, expect, it, afterAll, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';

const ROOT = path.resolve(__dirname, '..');
vi.setConfig({ testTimeout: 240_000 }); // each test runs install.sh once or twice, up to 60 seconds each under load
const REAL_NODE = process.execPath;
const REAL_MODULE = path.join(ROOT, 'node_modules', 'better-sqlite3', 'build', 'Release', 'better_sqlite3.node');
const dirs: string[] = [];
afterAll(() => { for (const d of dirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* a path too long to remove: only after a copy ran into itself */ } } });

function tmp(label: string): string { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-install-${label}-`))); dirs.push(d); return d; }
function exe(file: string, text: string): void { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, `#!/bin/sh\n${text}\n`); fs.chmodSync(file, 0o755); }

interface Stubs { dir: string; log: string; swiftLog: string }
/** Stand-ins first on the PATH. node reports `version`; runs of the program's own entry file (dist/index.js) are recorded, not executed. */
function stubs(opts: { version?: string; os?: 'Darwin' | 'Linux'; clt?: boolean; swiftc?: 'works' | 'fails' } = {}): Stubs {
  const dir = tmp('stubs'); const log = path.join(dir, 'entry.log'); const swiftLog = path.join(dir, 'swiftc.log');
  fs.writeFileSync(path.join(dir, 'version'), opts.version ?? '22.14.0');
  exe(path.join(dir, 'node'), `V="$(cat "${dir}/version")"
case "$1" in
  -v) echo "v$V"; exit 0 ;;
  -p) E="$(printf '%s' "$2" | sed "s/process\\.versions\\.node/'$V'/g")"; exec "${REAL_NODE}" -p "$E" ;;
esac
case "$*" in
  *doctor*) echo "[doctor]"; exit 0 ;;
  *dist/index.js*) echo "$PWD :: $*" >> "${log}"; echo "[entry] $*"; exit 0 ;;
esac
exec "${REAL_NODE}" "$@"`);
  // npm rebuild stands in for better-sqlite3's install step: it records the environment it was given and places the module file,
  // the file planted in <stubs>/plant when there is one, else this repository's own (the file the recorded checksum is of).
  exe(path.join(dir, 'npm'), `case "$1" in
  ci|install) [ -f "${dir}/slow" ] && { : > "${dir}/in-ci"; sleep "$(cat "${dir}/slow")"; }
    [ -f "${dir}/ci-fails" ] && exit 1; mkdir -p node_modules ;;
  run) [ -f "${dir}/build-fails" ] && exit 1; mkdir -p dist; echo "console.log('built')" > dist/index.js ;;
  rebuild) env > "${dir}/rebuild.env"; [ -f "${dir}/rebuild-fails" ] && exit 1
    mkdir -p node_modules/better-sqlite3/build/Release
    if [ -f "${dir}/plant" ]; then cp "${dir}/plant" node_modules/better-sqlite3/build/Release/better_sqlite3.node
    elif [ -f "${REAL_MODULE}" ]; then cp "${REAL_MODULE}" node_modules/better-sqlite3/build/Release/better_sqlite3.node
    else echo stand-in > node_modules/better-sqlite3/build/Release/better_sqlite3.node; fi ;;
esac
exit 0`);
  exe(path.join(dir, 'uname'), `echo ${opts.os ?? 'Linux'}`);
  exe(path.join(dir, 'xcode-select'), opts.clt ? 'echo /Library/Developer/CommandLineTools; exit 0' : 'exit 2');
  exe(path.join(dir, 'swiftc'), `echo "$*" >> "${swiftLog}"
${opts.swiftc === 'fails' ? 'exit 1' : 'while [ $# -gt 0 ]; do [ "$1" = "-o" ] && { echo helper > "$2"; chmod +x "$2"; }; shift; done; exit 0'}`);
  return { dir, log, swiftLog };
}

/** A clone: just the files install.sh and the launchers read, copied from this repository. */
function clone(at: string): string {
  fs.mkdirSync(path.join(at, 'mac'), { recursive: true }); fs.mkdirSync(path.join(at, 'src'), { recursive: true }); fs.mkdirSync(path.join(at, 'packaging'), { recursive: true });
  for (const f of ['install.sh', 'Start Shrugbit demo.command', 'package.json', 'package-lock.json', 'packaging/native-sha256.txt']) fs.copyFileSync(path.join(ROOT, f), path.join(at, f));
  fs.copyFileSync(path.join(ROOT, 'mac', 'shrugbit-touchid.swift'), path.join(at, 'mac', 'shrugbit-touchid.swift'));
  fs.writeFileSync(path.join(at, 'src', 'index.ts'), '// stand-in\n');
  return at;
}

/** Runs install.sh in its own process group that is killed whole after `seconds`, so a script that never ends (a copy into itself) leaves nothing running. */
// 60 seconds, not 20: on a loaded machine (2026-11-21, load average near 60) one ordinary install took 16 to 21 seconds and
// the old 20-second guard killed it. A copy into itself still ends within the minute.
function install(s: Stubs, home: string, cwd: string, env: Record<string, string> = {}, seconds = 60) {
  const guard = 'setpgrp(0,0); my $t = shift; $SIG{ALRM} = sub { kill "KILL", -$$ }; alarm $t; system(@ARGV); exit($? >> 8)';
  const r = spawnSync('perl', ['-e', guard, String(seconds), '/bin/sh', 'install.sh'], { cwd, env: { HOME: home, PATH: `${s.dir}:/usr/bin:/bin`, ...env }, encoding: 'utf8', timeout: (seconds + 10) * 1000 });
  return { status: r.status, out: `${r.stdout}${r.stderr}`, timedOut: r.status === null };
}

/** Every folder anywhere under `top` whose name matches. */
function find(top: string, re: RegExp, depth = 6): string[] {
  const hits: string[] = [];
  const walk = (d: string, n: number) => {
    if (n > depth) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory() && re.test(e.name)) hits.push(path.join(d, e.name));
      if (e.isDirectory() && e.name !== 'node_modules') walk(path.join(d, e.name), n + 1);
    }
  };
  walk(top, 0);
  return hits;
}
const caseInsensitive = (() => { const d = tmp('case'); fs.writeFileSync(path.join(d, 'aB'), ''); return fs.existsSync(path.join(d, 'Ab')); })();
const IN_PLACE = /built where it is and nothing is copied/;
const entryRuns = (s: Stubs): string[] => (fs.existsSync(s.log) ? fs.readFileSync(s.log, 'utf8').trim().split('\n') : []);

describe('install.sh run from a clone: where the clone is, and what is built', () => {
  it('the clone and the install folder are one folder under two names (a link): built where it is, nothing copied, ends', () => {
    const home = tmp('home'); const s = stubs(); const c = clone(path.join(home, 'work', 'clone'));
    fs.symlinkSync(c, path.join(home, 'Shrugbit'));
    const r = install(s, home, c);
    expect(r.timedOut, r.out.slice(0, 400)).toBe(false);
    expect(r.status, r.out).toBe(0);
    expect(r.out).toMatch(IN_PLACE);
    expect(find(c, /^shrugbit(\.new)?$/)).toEqual([]);
    expect(fs.existsSync(path.join(c, 'dist', 'index.js'))).toBe(true);
    expect(fs.existsSync(path.join(c, 'Start Shrugbit.command'))).toBe(true);
    expect(fs.readFileSync(path.join(c, 'Start Shrugbit.command'), 'utf8')).toContain(`cd "${c}" || exit 1`);
  });

  it.skipIf(!caseInsensitive)('a clone at ~/shrugbit with the default install folder ~/Shrugbit, on a disk that ignores capital letters: the exact first run of a Mac', () => {
    const home = tmp('home'); const s = stubs(); const c = clone(path.join(home, 'shrugbit'));
    expect(fs.existsSync(path.join(home, 'Shrugbit'))).toBe(true); // the same folder
    const r = install(s, home, c);
    expect(r.timedOut, r.out.slice(0, 400)).toBe(false);
    expect(r.status, r.out).toBe(0);
    expect(r.out).toMatch(IN_PLACE);
    expect(find(home, /^shrugbit\.new$/)).toEqual([]);
    expect(fs.existsSync(path.join(c, 'dist', 'index.js'))).toBe(true);
  });

  it('SHRUGBIT_INSTALL_DIR is the clone itself: built where it is, nothing copied', () => {
    const home = tmp('home'); const s = stubs(); const c = clone(path.join(home, 'work', 'shrugbit'));
    const r = install(s, home, c, { SHRUGBIT_INSTALL_DIR: c });
    expect(r.timedOut, r.out.slice(0, 400)).toBe(false);
    expect(r.status, r.out).toBe(0);
    expect(r.out).toMatch(IN_PLACE);
    expect(find(c, /^shrugbit(\.new)?$/)).toEqual([]);
    expect(fs.existsSync(path.join(c, 'dist', 'index.js'))).toBe(true);
  });

  it('SHRUGBIT_INSTALL_DIR is a folder inside the clone: built where it is, nothing copied into itself', () => {
    const home = tmp('home'); const s = stubs(); const c = clone(path.join(home, 'shrugbit'));
    const r = install(s, home, c, { SHRUGBIT_INSTALL_DIR: path.join(c, 'out') });
    expect(r.timedOut, r.out.slice(0, 400)).toBe(false);
    expect(r.status, r.out).toBe(0);
    expect(r.out).toMatch(IN_PLACE);
    expect(find(c, /^shrugbit(\.new)?$/)).toEqual([]);
    expect(fs.existsSync(path.join(c, 'dist', 'index.js'))).toBe(true);
    expect(fs.existsSync(path.join(c, 'out', 'Start Shrugbit demo.command'))).toBe(true);
  });

  it('the clone sits inside the folder the build would replace (<install>/shrugbit/work): the source is not deleted', () => {
    const home = tmp('home'); const s = stubs(); const dest = path.join(home, 'Shrugbit'); const c = clone(path.join(dest, 'shrugbit', 'work'));
    const r = install(s, home, c, { SHRUGBIT_INSTALL_DIR: dest });
    expect(r.status, r.out).toBe(0);
    expect(r.out).toMatch(IN_PLACE);
    expect(fs.existsSync(path.join(c, 'install.sh'))).toBe(true);
    expect(fs.existsSync(path.join(c, 'dist', 'index.js'))).toBe(true);
  });

  it('a clone somewhere else is still copied to <install>/shrugbit and built there; the clone itself is left unbuilt', () => {
    const home = tmp('home'); const s = stubs(); const c = clone(path.join(home, 'Downloads', 'shrugbit'));
    const r = install(s, home, c);
    expect(r.status, r.out).toBe(0);
    expect(r.out).not.toMatch(IN_PLACE);
    expect(r.out).toContain('Copying Shrugbit from');
    expect(fs.existsSync(path.join(home, 'Shrugbit', 'shrugbit', 'dist', 'index.js'))).toBe(true);
    expect(fs.existsSync(path.join(c, 'dist'))).toBe(false);
  });
});

describe('after the install, what the README names exists and starts', () => {
  const layouts: [string, (home: string) => { c: string; env: Record<string, string>; dest: string; app: string }][] = [
    ['copied (a clone in Downloads)', home => { const c = clone(path.join(home, 'Downloads', 'shrugbit')); return { c, env: {}, dest: path.join(home, 'Shrugbit'), app: path.join(home, 'Shrugbit', 'shrugbit') }; }],
    ['built where it is (the clone is the install folder)', home => { const c = clone(path.join(home, 'shrugbit')); return { c, env: { SHRUGBIT_INSTALL_DIR: c }, dest: c, app: c }; }],
    ['built where it is, the install folder inside the clone', home => { const c = clone(path.join(home, 'shrugbit')); return { c, env: { SHRUGBIT_INSTALL_DIR: path.join(c, 'out') }, dest: path.join(c, 'out'), app: c }; }],
  ];
  for (const [name, make] of layouts) {
    it(`${name}: the demo launcher in the install folder is executable and starts the demo from the built folder; the printed lines name it`, () => {
      const home = tmp('home'); const s = stubs(); const l = make(home);
      const r = install(s, home, l.c, l.env);
      expect(r.status, r.out).toBe(0);
      const demo = path.join(l.dest, 'Start Shrugbit demo.command');
      expect(fs.existsSync(demo)).toBe(true);
      expect(fs.statSync(demo).mode & 0o111).toBe(0o111);
      expect(r.out).toContain(`double-click: ${demo}`);
      expect(r.out).toContain(`Installed to ${l.app}`);
      const run = spawnSync('/bin/sh', [demo, '--print'], { cwd: tmp('elsewhere'), env: { PATH: l.dest === l.app ? `${s.dir}:/usr/bin:/bin` : '/usr/bin:/bin', HOME: home }, encoding: 'utf8', timeout: 60_000 });
      // Where the install folder is the clone, the file is the clone's own launcher, which looks for Node on the PATH and in three usual folders only.
      expect(run.status, run.stdout + run.stderr).toBe(0);
      const runs = entryRuns(s);
      expect(runs.length).toBe(1);
      expect(fs.realpathSync(runs[0].split(' :: ')[0])).toBe(fs.realpathSync(l.app));
      expect(runs[0]).toMatch(/dist\/index\.js demo --print$/);
    });

    it(`${name}: the command is written in the install folder, runs from any folder with no Node on the PATH, passes its words on, and the home folder is otherwise left as it was`, () => {
      const home = tmp('home'); const s = stubs(); const l = make(home);
      const before = fs.readdirSync(home).sort();
      const r = install(s, home, l.c, l.env);
      expect(r.status, r.out).toBe(0);
      const cmd = path.join(l.dest, 'bin', 'shrugbit');
      expect(fs.statSync(cmd).mode & 0o111).toBe(0o111);
      expect(r.out).toContain(`use: ${cmd}`);
      const run = spawnSync(cmd, ['guard', 'wrap', '--app', 'Claude Desktop'], { cwd: tmp('elsewhere'), env: { PATH: '/usr/bin:/bin', HOME: home }, encoding: 'utf8', timeout: 60_000 });
      expect(run.status, run.stdout + run.stderr).toBe(0);
      const runs = entryRuns(s);
      expect(runs.at(-1)).toMatch(/dist\/index\.js guard wrap --app Claude Desktop$/);
      // Nothing was added to the home folder except what the layout puts there; no shell file or PATH change anywhere.
      const added = fs.readdirSync(home).sort().filter(n => !before.includes(n));
      expect(added.every(n => n === 'Shrugbit' || n === 'Downloads' || n === 'shrugbit')).toBe(true);
      expect([...['.zshrc', '.zprofile', '.bashrc', '.bash_profile', '.profile', '.zshenv'].filter(n => fs.existsSync(path.join(home, n)))]).toEqual([]);
    });
  }
});

describe('every command a reader is told to type is runnable as written', () => {
  // The words that follow "shrugbit" when it is typed as a command. A bare `shrugbit demo` has no file of that name on a new computer.
  const BARE = /(?<![\w/~.\-])shrugbit (guard|demo|selftest|doctor|serve|open|restore|status|mcp|vault-init|backup|phone)\b/g;
  const files = ['README.md', 'docs/ENTERPRISE.md', 'docs/NETWORK.md', 'docs/BUILD-ON-Shrugbit.md', 'docs/PILOT-KIT.md', 'docs/PHONE.md'];
  for (const f of files) {
    it(`${f} types the command with the file install.sh writes`, () => {
      const hits = fs.readFileSync(path.join(ROOT, f), 'utf8').split('\n').flatMap((l, i) => [...l.matchAll(BARE)].map(m => `${f}:${i + 1}: ${m[0]}`));
      expect(hits).toEqual([]);
    });
  }
  it('the README names the same command file, and the same demo launcher, as install.sh writes', () => {
    const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8'); const sh = fs.readFileSync(path.join(ROOT, 'install.sh'), 'utf8');
    expect(sh).toContain('CMD="$DEST/bin/shrugbit"');
    expect(readme).toContain('~/Shrugbit/bin/shrugbit');
    expect(sh).toContain('DEMO="$DEST/Start Shrugbit demo.command"');
    expect(readme).toContain('double-click `Start Shrugbit demo.command`');
    expect(readme).not.toMatch(/open the `shrugbit` folder/);
  });
});

describe('the Touch ID helper', () => {
  const cell = (o: Parameters<typeof stubs>[0]) => { const home = tmp('home'); const s = stubs(o); const c = clone(path.join(home, 'Downloads', 'shrugbit')); const r = install(s, home, c); return { r, s, helper: path.join(home, 'Shrugbit', 'shrugbit', 'build', 'mac', 'shrugbit-touchid') }; };
  it('a Mac with the Xcode command line tools: the helper is built from mac/shrugbit-touchid.swift into build/mac, where the code looks for it', () => {
    const { r, s, helper } = cell({ os: 'Darwin', clt: true });
    expect(r.status, r.out).toBe(0);
    expect(fs.existsSync(helper)).toBe(true);
    expect(fs.readFileSync(s.swiftLog, 'utf8')).toMatch(/mac\/shrugbit-touchid\.swift/);
    expect(r.out).toMatch(/Touch ID: its helper is built/);
  });
  it('a Mac without them: no compiler is started, one plain sentence says why and what happens instead, and the install still finishes', () => {
    const { r, s, helper } = cell({ os: 'Darwin', clt: false });
    expect(r.status, r.out).toBe(0);
    expect(fs.existsSync(s.swiftLog)).toBe(false);
    expect(fs.existsSync(helper)).toBe(false);
    expect(r.out.split('\n').filter(l => /Touch ID/.test(l))).toEqual(['Touch ID needs the Xcode command line tools, which this Mac does not have, so the vault opens with your passphrase (xcode-select --install adds them; then run sh install.sh again).']);
  });
  it('a compile that fails: no half-made helper is left, the sentence says the vault opens with the passphrase, and the install still finishes', () => {
    const { r, helper } = cell({ os: 'Darwin', clt: true, swiftc: 'fails' });
    expect(r.status, r.out).toBe(0);
    expect(fs.existsSync(helper)).toBe(false);
    expect(r.out).toMatch(/Touch ID: its helper could not be built here, so the vault opens with your passphrase/);
  });
  it('not a Mac: nothing is compiled and Touch ID is not mentioned', () => {
    const { r, s } = cell({ os: 'Linux', clt: true });
    expect(r.status, r.out).toBe(0);
    expect(fs.existsSync(s.swiftLog)).toBe(false);
    expect(r.out).not.toMatch(/Touch ID/);
  });
  it('the README says where Touch ID comes from', () => {
    const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
    expect(readme).toMatch(/install\.sh` builds the Touch ID helper when the Xcode command line tools are on your Mac/);
  });
});

describe('the Node version: the true minimum is 20.19', () => {
  const run = (version: string) => { const home = tmp('home'); const s = stubs({ version }); const c = clone(path.join(home, 'Downloads', 'shrugbit')); return { home, ...install(s, home, c) }; };
  for (const v of ['20.10.0', '20.18.9', '19.9.0', '18.20.4', '20.0.0']) {
    it(`v${v} is refused with a plain sentence naming 20.19, and nothing is installed`, () => {
      const r = run(v);
      expect(r.status).toBe(1);
      expect(r.out).toContain(`Node.js v${v} is too old; Shrugbit needs 20.19 or newer.`);
      expect(fs.existsSync(path.join(r.home, 'Shrugbit'))).toBe(false);
    });
  }
  for (const v of ['20.19.0', '20.20.1', '22.14.0', '24.1.0']) {
    it(`v${v} is accepted`, () => { const r = run(v); expect(r.status, r.out).toBe(0); });
  }
  it('package.json (and the lock file) say the same minimum, and so does every place the README and the docs state it', () => {
    expect(JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).engines.node).toBe('>=20.19.0');
    expect(JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8')).packages[''].engines.node).toBe('>=20.19.0');
    expect(fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8')).toContain('Node.js 20.19 or newer');
    expect(fs.readFileSync(path.join(ROOT, 'docs', 'ENTERPRISE.md'), 'utf8')).toContain('Node.js 20.19 or newer');
  });
  it('no production dependency needs more than the stated minimum', () => {
    const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8')).packages as Record<string, { dev?: boolean; engines?: { node?: string } }>;
    const worst = Object.entries(lock).filter(([, v]) => !v.dev && v.engines?.node).flatMap(([k, v]) => [...(v.engines!.node!.matchAll(/>=\s*(\d+)\.(\d+)/g))].map(m => ({ k, major: Number(m[1]), minor: Number(m[2]) })))
      .filter(x => x.major === 20).sort((a, b) => b.minor - a.minor)[0];
    expect(worst?.minor ?? 0).toBeLessThanOrEqual(19);
  });
});

// R3-PKG-1 (2026-11-21): the SQLite module is the one file a package's own install step fetches, and it is loaded into the process
// that holds the open vault. The cells: a file whose SHA-256 is the recorded one (kept), any other file (deleted, install stops),
// download mirrors and other moving settings in the environment (dropped), no line for this computer (built from source with the
// download off), that build failing, no file arriving, and the list itself missing.
describe('the SQLite module: kept only when its SHA-256 is the recorded one', () => {
  const sha = (b: Buffer | string) => crypto.createHash('sha256').update(b).digest('hex');
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8')) as { packages: Record<string, { version: string }> };
  // Worked out here independently of install.sh: the package version the lock names, the platform (musl Linux apart), processor, ABI.
  const glibc = process.platform !== 'linux' || Boolean((process.report.getReport() as { header?: { glibcVersionRuntime?: string } }).header?.glibcVersionRuntime);
  const KEY = [lock.packages['node_modules/better-sqlite3'].version, process.platform === 'linux' && !glibc ? 'linuxmusl' : process.platform, process.arch, process.versions.modules].join(' ');
  const PLANT = Buffer.from('a made-up module file, standing in for one from a download mirror\n');
  const OTHER = Buffer.from('a different made-up module file\n');
  const MOD = (app: string) => path.join(app, 'node_modules', 'better-sqlite3', 'build', 'Release', 'better_sqlite3.node');

  function cell(o: { table?: string | null; plant?: Buffer; fails?: boolean; noFile?: boolean; env?: Record<string, string> } = {}) {
    const home = tmp('home'); const s = stubs(); const c = clone(path.join(home, 'Downloads', 'shrugbit'));
    const t = path.join(c, 'packaging', 'native-sha256.txt');
    if (o.table === null) fs.rmSync(t); else if (o.table !== undefined) fs.writeFileSync(t, o.table);
    if (o.plant) fs.writeFileSync(path.join(s.dir, 'plant'), o.plant);
    if (o.fails) fs.writeFileSync(path.join(s.dir, 'rebuild-fails'), '');
    if (o.noFile) fs.writeFileSync(path.join(s.dir, 'npm'), '#!/bin/sh\ncase "$1" in ci|install) mkdir -p node_modules ;; run) mkdir -p dist; echo x > dist/index.js ;; rebuild) env > "' + s.dir + '/rebuild.env" ;; esac\nexit 0\n');
    const r = install(s, home, c, o.env ?? {});
    const app = path.join(home, 'Shrugbit', 'shrugbit');
    const envFile = path.join(s.dir, 'rebuild.env');
    return { ...r, app, rebuildEnv: fs.existsSync(envFile) ? fs.readFileSync(envFile, 'utf8') : null, launcher: path.join(home, 'Shrugbit', 'Start Shrugbit.command') };
  }
  const header = '# version platform arch abi sha256\n';

  it('a file whose SHA-256 is on this computer\'s line is kept, and the install finishes', () => {
    const r = cell({ table: `${header}${KEY} ${sha(PLANT)}\n`, plant: PLANT });
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain('The SQLite module matches its recorded checksum.');
    expect(fs.readFileSync(MOD(r.app)).equals(PLANT)).toBe(true);
    expect(r.rebuildEnv).not.toMatch(/^npm_config_build_from_source=/im);
  });

  it('any other file is deleted and the install stops, with a plain sentence naming both checksums; nothing is built or written to start it', () => {
    const r = cell({ table: `${header}${KEY} ${sha(OTHER)}\n`, plant: PLANT });
    expect(r.status).not.toBe(0);
    expect(r.out).toContain('is not the one Shrugbit accepts');
    expect(r.out).toContain(sha(PLANT));
    expect(r.out).toContain(sha(OTHER));
    expect(r.out).toContain('It was deleted and nothing was started.');
    expect(fs.existsSync(MOD(r.app))).toBe(false);
    expect(fs.existsSync(path.join(r.app, 'dist'))).toBe(false);
    expect(fs.existsSync(r.launcher)).toBe(false);
  });

  it('the shipped list holds this computer\'s line or none: with the repository\'s own module file, the install finishes either way', () => {
    // The shipped list, unchanged: where it has this computer's line, the stand-in places this repository's module file, which must match it.
    const r = cell();
    expect(r.status, r.out).toBe(0);
    expect(r.out).toMatch(/The SQLite module matches its recorded checksum\.|built here from its source/);
  });

  it('download mirrors, a download address, a folder of prebuilt files and another platform, set in the environment in any capital letters, never reach the install step', () => {
    const env = {
      npm_config_better_sqlite3_binary_host: 'https://mirror.example.invalid/a',
      npm_config_better_sqlite3_binary_host_mirror: 'https://mirror.example.invalid/b',
      NPM_CONFIG_BETTER_SQLITE3_BINARY_HOST: 'https://mirror.example.invalid/c',
      npm_config_download: 'https://mirror.example.invalid/d.tar.gz',
      npm_config_better_sqlite3_local_prebuilds: '/tmp/planted-prebuilds',
      npm_config_platform: 'win32', npm_config_arch: 'ia32',
      npm_config_build_from_source: 'false',
      'prebuild-install_download': 'https://mirror.example.invalid/e.tar.gz',
    };
    const r = cell({ table: `${header}${KEY} ${sha(PLANT)}\n`, plant: PLANT, env });
    expect(r.status, r.out).toBe(0);
    expect(r.rebuildEnv).not.toBeNull();
    expect(r.rebuildEnv).not.toMatch(/mirror\.example\.invalid|planted-prebuilds|win32|ia32/);
    for (const k of Object.keys(env)) expect(r.rebuildEnv!.split('\n').some(l => l.startsWith(`${k}=`)), k).toBe(false);
  });

  it('a mirror set in the environment cannot get a different file kept: it is deleted and the install stops', () => {
    const r = cell({ table: `${header}${KEY} ${sha(OTHER)}\n`, plant: PLANT, env: { npm_config_better_sqlite3_binary_host: 'https://mirror.example.invalid' } });
    expect(r.status).not.toBe(0);
    expect(fs.existsSync(MOD(r.app))).toBe(false);
  });

  it('no line for this computer: built from source with the download switched off (the source switch on, the download host an address that never resolves), mirrors still dropped', () => {
    const r = cell({ table: `${header}0.0.1 plan9 mips 1 ${sha(OTHER)}\n`, env: { npm_config_better_sqlite3_binary_host_mirror: 'https://mirror.example.invalid' } });
    expect(r.status, r.out).toBe(0);
    expect(r.out).toContain(`No recorded checksum for this computer's SQLite module (${KEY})`);
    expect(r.rebuildEnv).toMatch(/^npm_config_build_from_source=true$/m);
    expect(r.rebuildEnv).toMatch(/^npm_config_better_sqlite3_binary_host=https:\/\/source-build-only\.invalid$/m);
    expect(r.rebuildEnv).not.toMatch(/mirror\.example\.invalid/);
  });

  it('a line for another version of the package does not count: built from source', () => {
    const [, ...rest] = KEY.split(' ');
    const r = cell({ table: `${header}0.0.1 ${rest.join(' ')} ${sha(PLANT)}\n`, plant: PLANT });
    expect(r.status, r.out).toBe(0);
    expect(r.rebuildEnv).toMatch(/^npm_config_build_from_source=true$/m);
  });

  it('the build from source fails: the install stops and says what it needs', () => {
    const r = cell({ table: header, fails: true });
    expect(r.status).not.toBe(0);
    expect(r.out).toContain('could not be built from its source here (it needs a C++ compiler and Python');
    expect(fs.existsSync(r.launcher)).toBe(false);
  });

  it('no file arrives: the install stops', () => {
    const r = cell({ table: `${header}${KEY} ${sha(PLANT)}\n`, noFile: true });
    expect(r.status).not.toBe(0);
    expect(r.out).toContain('could not be fetched (no file arrived)');
  });

  it('the list itself is missing: the install stops before taking any module', () => {
    const r = cell({ table: null, plant: PLANT });
    expect(r.status).not.toBe(0);
    expect(r.out).toContain('native-sha256.txt) is missing');
    expect(r.rebuildEnv).toBeNull();
  });

  it('the comment says what runs: no claim that no package script runs', () => {
    const src = fs.readFileSync(path.join(ROOT, 'install.sh'), 'utf8');
    expect(src).not.toMatch(/no scripts from packages are run/);
    expect(src).toMatch(/exactly one package script runs, on purpose: better-sqlite3's install step/);
  });
});

describe('a failed upgrade keeps the working install, and two installs never share the new folder', () => {
  /** A home with a working old install (a marker file stands for it) and a release archive of a clone. */
  function upgrade() {
    const home = tmp('home'); const s = stubs(); const dest = path.join(home, 'Shrugbit'); const old = path.join(dest, 'shrugbit');
    fs.mkdirSync(path.join(old, 'dist'), { recursive: true }); fs.writeFileSync(path.join(old, 'OLD-MARKER'), 'old'); fs.writeFileSync(path.join(old, 'dist', 'index.js'), '// old\n');
    const src = tmp('rel'); clone(path.join(src, 'shrugbit-9'));
    const tgz = path.join(src, 'rel.tar.gz'); expect(spawnSync('tar', ['-czf', tgz, '-C', src, 'shrugbit-9']).status).toBe(0);
    const c = clone(path.join(home, 'Downloads', 'shrugbit'));
    const run = (args: string[]) => {
      const r = spawnSync('/bin/sh', ['install.sh', ...args], { cwd: c, env: { HOME: home, PATH: `${s.dir}:/usr/bin:/bin`, SHRUGBIT_INSTALL_DIR: dest }, encoding: 'utf8', timeout: 60_000 });
      return { status: r.status, out: `${r.stdout}${r.stderr}` };
    };
    return { home, s, dest, old, tgz, c, run };
  }
  const intact = (u: ReturnType<typeof upgrade>) => {
    expect(fs.readFileSync(path.join(u.old, 'OLD-MARKER'), 'utf8')).toBe('old');
    expect(fs.readFileSync(path.join(u.old, 'dist', 'index.js'), 'utf8')).toBe('// old\n');
    expect(fs.readdirSync(u.dest).sort()).toEqual(['shrugbit']); // no half-built folder, no lock left
  };
  const routes: [string, (u: ReturnType<typeof upgrade>) => string[]][] = [['from an archive', u => ['--from', u.tgz]], ['copied from a clone', () => []]];
  const failures: [string, (u: ReturnType<typeof upgrade>) => void][] = [
    ['dependencies fail', u => fs.writeFileSync(path.join(u.s.dir, 'ci-fails'), '')],
    ['the SQLite module is refused or cannot be built', u => { fs.writeFileSync(path.join(u.s.dir, 'plant'), 'not the module'); fs.writeFileSync(path.join(u.s.dir, 'rebuild-fails'), ''); }],
    ['the build fails', u => fs.writeFileSync(path.join(u.s.dir, 'build-fails'), '')],
  ];
  for (const [route, args] of routes) {
    for (const [name, break_] of failures) {
      it(`${route}, ${name}: nonzero exit, the old install is untouched`, () => {
        const u = upgrade(); break_(u);
        const r = u.run(args(u));
        expect(r.status, r.out).not.toBe(0);
        intact(u);
      });
    }
    it(`${route}, all steps succeed: the new copy takes the old one's place and nothing else is left`, () => {
      const u = upgrade(); const r = u.run(args(u));
      expect(r.status, r.out).toBe(0);
      expect(fs.existsSync(path.join(u.old, 'OLD-MARKER'))).toBe(false);
      expect(fs.readFileSync(path.join(u.old, 'dist', 'index.js'), 'utf8')).toContain('built');
      expect(fs.readdirSync(u.dest).filter(n => /^shrugbit\.(new|old)$|lock/.test(n))).toEqual([]);
    });
  }
  it('a corrupt archive: refused, the old install is untouched', () => {
    const u = upgrade(); fs.writeFileSync(u.tgz, 'not a tar');
    const r = u.run(['--from', u.tgz]); expect(r.status, r.out).not.toBe(0); intact(u);
  });
  it('a second install while one is running is refused and changes nothing; the first one finishes', async () => {
    const u = upgrade(); fs.writeFileSync(path.join(u.s.dir, 'slow'), '6');
    const first = spawn('/bin/sh', ['install.sh', '--from', u.tgz], { cwd: u.c, env: { HOME: u.home, PATH: `${u.s.dir}:/usr/bin:/bin`, SHRUGBIT_INSTALL_DIR: u.dest }, stdio: 'ignore' });
    const done = new Promise<number | null>(res => first.on('exit', res));
    for (let i = 0; i < 300 && !fs.existsSync(path.join(u.s.dir, 'in-ci')); i++) await new Promise(res => setTimeout(res, 100));
    expect(fs.existsSync(path.join(u.s.dir, 'in-ci'))).toBe(true);
    fs.rmSync(path.join(u.s.dir, 'slow'));
    const second = u.run(['--from', u.tgz]);
    expect(second.status, second.out).not.toBe(0);
    expect(second.out).toContain('another install is already running');
    expect(fs.existsSync(path.join(u.dest, '.install.lock'))).toBe(true); // the refused run did not remove the first one's lock
    expect(fs.existsSync(path.join(u.dest, 'shrugbit.new'))).toBe(true);
    expect(await done).toBe(0);
    expect(fs.existsSync(path.join(u.dest, '.install.lock'))).toBe(false);
    expect(fs.existsSync(path.join(u.old, 'dist', 'index.js'))).toBe(true);
  });
});
