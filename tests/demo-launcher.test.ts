// "Start Shrugbit demo.command": the file a person double-clicks on a Mac to see the demo, with no typed command and no port number.
// The launcher is run here for real (sh, its own folder, a free port found by the demo itself). What a signature would add (Gatekeeper
// on a downloaded file, the app bundle) is not covered here.
import { describe, expect, it, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { getOpen, letBrowserInByLink } from './helpers/own-host-open.js';

const ROOT = path.resolve(__dirname, '..');
const NAME = 'Start Shrugbit demo.command';
const SOURCE = path.join(ROOT, NAME);
const dirs: string[] = [];
afterAll(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });

function folder(): string { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-launcher-demo-')); dirs.push(d); return d; }
/** The launcher copied into a folder of its own, as it sits after a release is unpacked. */
function placed(d: string): string { const f = path.join(d, NAME); fs.copyFileSync(SOURCE, f); fs.chmodSync(f, 0o755); return f; }
/** A folder that looks set up: an entry point that records how it was started, and an installed-packages folder. */
function setUp(d: string, entry: string): void { fs.mkdirSync(path.join(d, 'dist'), { recursive: true }); fs.mkdirSync(path.join(d, 'node_modules')); fs.writeFileSync(path.join(d, 'dist', 'index.js'), entry); }
const NODE_DIR = path.dirname(process.execPath);

describe('the launcher file', () => {
  it('exists and parses as a shell script', () => {
    expect(fs.existsSync(SOURCE)).toBe(true);
    expect(spawnSync('/bin/sh', ['-n', SOURCE]).status).toBe(0);
  });
  it('has the executable bit on disk and in git, so an unpacked release can be double-clicked', () => {
    expect(fs.statSync(SOURCE).mode & 0o111).toBe(0o111);
    expect(execFileSync('git', ['ls-files', '-s', '--', NAME], { cwd: ROOT, encoding: 'utf8' })).toMatch(/^100755 /);
  });
  it('is in the release archive: git tracks it (package-release.sh archives exactly what git ls-files lists) and tar keeps its mode', () => {
    // The archive holds the tracked files except the few that exist only for the tools that built the project (scripts/export-rules.sh).
    expect(fs.readFileSync(path.join(ROOT, 'scripts', 'package-release.sh'), 'utf8')).toContain('exported_files');
    expect(fs.readFileSync(path.join(ROOT, 'scripts', 'export-rules.sh'), 'utf8')).toContain('ls-files');
    expect(spawnSync('sh', ['-c', '. scripts/export-rules.sh; export_excluded "$1"', 'x', NAME], { cwd: ROOT }).status, 'the launcher is not left out').toBe(1);
    const listed = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8' }).split('\0');
    expect(listed).toContain(NAME);
    const one = execFileSync('sh', ['-c', 'git ls-files -z -- "$1" | tar --null -T - -cf - | tar -tvf -', 'x', NAME], { cwd: ROOT, encoding: 'utf8' });
    expect(one).toMatch(/^-rwxr-xr-x/);
  });
  it('names no licence and does not use the words source-available or open source', () => {
    expect(fs.readFileSync(SOURCE, 'utf8')).not.toMatch(/licen[cs]e|source-available|open[- ]source|AGPL|BSL/i);
  });
  it('has the README step that tells a person to double-click it', () => {
    expect(fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8')).toContain(`double-click \`${NAME}\``);
  });
});

describe('when it cannot start, it says so in plain words and waits', () => {
  // Node is looked for on the path and in three usual places; the test empties both, so a Node installed on this computer is not found.
  const noNode = { PATH: '/nonexistent-bin', HOME: '/nonexistent-home', SHRUGBIT_NODE_DIRS: '' };

  it('Node.js is not installed: names Node.js 20.19, where to get it, and what to do next', () => {
    const d = folder(); setUp(d, 'throw new Error("must not run");');
    const r = spawnSync('/bin/sh', [placed(d)], { env: noNode, encoding: 'utf8', input: '\n', timeout: 20_000 });
    expect(r.status).toBe(1);
    expect(r.stdout).toMatch(/needs Node\.js \(version 20\.19 or newer\)/);
    expect(r.stdout).toContain('https://nodejs.org');
    expect(r.stdout).toMatch(/Press Return to close/);
    expect(`${r.stdout}${r.stderr}`).not.toMatch(/must not run|Error/);
  });

  // The true minimum is 20.19 (a dependency needs it): a stand-in Node that reports each version, and one that must never be asked to run the program.
  const withVersion = (version: string) => {
    const d = folder(); setUp(d, 'throw new Error("must not run");');
    const bin = path.join(d, 'bin'); fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, 'node'), `#!/bin/sh\ncase "$*" in *versions*) echo ${version};; *) echo "must not run" >&2; exit 9;; esac\n`); fs.chmodSync(path.join(bin, 'node'), 0o755);
    return spawnSync('/bin/sh', [placed(d)], { env: { ...noNode, PATH: bin }, encoding: 'utf8', input: '\n', timeout: 20_000 });
  };
  for (const v of ['18.20.4', '20.10.0', '20.18.9']) {
    it(`Node.js ${v} is too old: says so with the version, names 20.19, and starts nothing`, () => {
      const r = withVersion(v);
      expect(r.status).toBe(1);
      expect(r.stdout).toContain(`(version ${v})`);
      expect(r.stdout).toMatch(/too old.*20\.19 or newer/);
      expect(`${r.stdout}${r.stderr}`).not.toContain('must not run');
    });
  }
  for (const v of ['20.19.0', '22.14.0']) {
    it(`Node.js ${v} passes the version check (it then asks the program to run)`, () => {
      const r = withVersion(v);
      expect(r.stdout).not.toMatch(/too old/);
      expect(`${r.stdout}${r.stderr}`).toContain('must not run');
    });
  }

  it('the release has not been set up (no build): says so and names the one step that sets it up', () => {
    const d = folder();
    const r = spawnSync('/bin/sh', [placed(d)], { env: { PATH: `${NODE_DIR}:/usr/bin:/bin` }, encoding: 'utf8', input: '\n', timeout: 20_000 });
    expect(r.status).toBe(1);
    expect(r.stdout).toMatch(/has not been set up yet/);
    expect(r.stdout).toContain('sh install.sh');
    expect(r.stdout).toMatch(/install folder it named/);
    expect(r.stdout).toMatch(/Press Return to close/);
  });
});

describe('when it starts', () => {
  it('works from the folder it sits in with no path typed: runs "demo" through that folder\'s own dist/index.js, from another working folder', () => {
    const d = folder(); const log = path.join(d, 'started.json');
    setUp(d, `require('node:fs').writeFileSync(${JSON.stringify(log)}, JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd() }));`);
    const elsewhere = folder();
    const r = spawnSync('/bin/sh', [placed(d)], { cwd: elsewhere, env: { PATH: `${NODE_DIR}:/usr/bin:/bin` }, encoding: 'utf8', timeout: 20_000 });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    const got = JSON.parse(fs.readFileSync(log, 'utf8'));
    expect(got.argv).toEqual(['demo']);
    expect(fs.realpathSync(got.cwd)).toBe(fs.realpathSync(d));
    expect(r.stdout).toMatch(/made-up person/);
    expect(r.stdout).toMatch(/press Control-C/);
    expect(r.stdout).not.toMatch(/\b(port|npm|sudo)\b|[0-9]{4}/i);
  });

  it('passes extra words on to the demo', () => {
    const d = folder(); const log = path.join(d, 'started.json');
    setUp(d, `require('node:fs').writeFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(2)));`);
    spawnSync('/bin/sh', [placed(d), '--print'], { env: { PATH: `${NODE_DIR}:/usr/bin:/bin` }, timeout: 20_000 });
    expect(JSON.parse(fs.readFileSync(log, 'utf8'))).toEqual(['demo', '--print']);
  });

  it('starts the real demo (src/index.ts) on ports it found free itself, hands out the key link, and stops on the stop signal', async () => {
    // The shipped dist/ is built by install.sh and is not part of the checkout, so its entry point is stood in by a line that loads
    // this repository's source; tsx is loaded by an option the launcher's Node inherits. Nothing else is stood in.
    const d = folder();
    setUp(d, `import(${JSON.stringify(path.join(ROOT, 'src', 'index.ts'))});`);
    const tsx = 'file://' + path.join(ROOT, 'node_modules', 'tsx', 'dist', 'esm', 'index.mjs');
    const child = spawn('/bin/sh', [placed(d), '--print'], { cwd: ROOT, env: { PATH: `${NODE_DIR}:/usr/bin:/bin`, NODE_OPTIONS: `--import ${tsx}`, HOME: d }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = ''; child.stdout.on('data', x => { out += x; }); child.stderr.on('data', x => { out += x; });
    const closed = new Promise<number | null>(res => child.once('close', c => res(c)));
    try {
      const deadline = Date.now() + 60_000;
      while (!/The Shrugbit demo is running at http:\/\/\S+/.test(out) && Date.now() < deadline) await new Promise(r => setTimeout(r, 100));
      const link = /The Shrugbit demo is running at (http:\/\/\S+?)\.? Everything/.exec(out)?.[1];
      expect(link, out).toBeTruthy();
      expect(out).toMatch(/made-up person/);
      // The key cookie lives on Shrugbit's own host only (G4-1): on plain localhost the link sets no cookie and names that host, where
      // the same link sets it; plain localhost and a browser without the cookie get no page.
      const { plain, own, cookie } = await letBrowserInByLink(link!);
      expect(plain.status).toBe(200);
      expect(plain.setCookie.filter(c => !/Max-Age=0/i.test(c))).toEqual([]);
      expect(own.status).toBe(200);
      expect(cookie).toMatch(/^shrugbit_local_\d+=./);
      const u = new URL(link!);
      const ownHost = /data-host="([0-9a-f]{32}\.localhost:\d+)"/.exec(plain.body)![1];
      expect((await getOpen(Number(u.port), '/vault', ownHost, { Cookie: cookie })).status).toBe(200);
      expect((await getOpen(Number(u.port), '/vault', ownHost)).status).toBe(401);
      expect((await getOpen(Number(u.port), '/vault', u.host)).status).toBe(401);
    } finally { child.kill('SIGTERM'); }
    expect(await closed).toBe(0);
    expect(fs.existsSync(path.join(d, '.shrugbit'))).toBe(false);
  }, 90_000);
});
