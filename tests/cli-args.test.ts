// The command line's mistakes (2026-11-18, hostile-user pass, persona C P2 items 1, 2, 4, 5, 6, 10, 16). Unit cells run the argument
// checker; process cells run the real command on a scratch home with SHRUGBIT_HOME and SHRUGBIT_APP_CONFIGS in temporary folders.
// A serve cell that could start a server uses a port in 5090 to 5099 only, and nothing here may ever bind 3456 or 3457: the typo
// cases that fall back to those ports are tested on the checker, never by running the command.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { checkArgs, commandHelp, COMMANDS, helpText, nearestCommand, parsePort, plainError, precheck, resumeOutcome, revokeOutcome, UsageError } from '../src/cli-args.js';
import { chooseRunner, connectApp, previewConnect } from '../src/connect/connect-app.js';
import { isOwnEntry } from '../src/guard/wrap.js';

const REPO = path.resolve(__dirname, '..');
const dirs: string[] = [];
afterAll(() => { for (const d of dirs) { try { fs.chmodSync(d, 0o700); } catch { /* gone */ } fs.rmSync(d, { recursive: true, force: true }); } });
const tmp = (p: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); dirs.push(d); return d; };

function run(args: string[], env: NodeJS.ProcessEnv = {}, killAfterMs = 25_000): Promise<{ out: string; err: string; code: number | null; timedOut: boolean }> {
  const home = tmp('shrugbit-cliargs-home-');
  const vault = tmp('shrugbit-cliargs-vault-');
  const e: NodeJS.ProcessEnv = { ...process.env, HOME: home, SHRUGBIT_HOME: vault, SHRUGBIT_APP_CONFIGS: tmp('shrugbit-cliargs-apps-'), ...env };
  return new Promise(res => {
    const c = spawn(process.execPath, ['--import', 'tsx', path.join(REPO, 'src', 'index.ts'), ...args], { cwd: REPO, env: e, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = ''; let err = ''; let timedOut = false;
    c.stdout.on('data', d => { out += String(d); }); c.stderr.on('data', d => { err += String(d); });
    const t = setTimeout(() => { timedOut = true; c.kill('SIGKILL'); }, killAfterMs);
    c.on('exit', code => { clearTimeout(t); res({ out, err, code, timedOut }); });
  });
}
const says = (fn: () => void): string => { try { fn(); } catch (e) { return (e as Error).message; } return ''; };

describe('1. ports', () => {
  it('serve with a port that is not a whole number from 1024 to 65535 stops and names what was typed', () => {
    for (const bad of ['abc', '0', '80', '1023', '65536', '3456x', '-5', '3.5', '']) {
      const m = says(() => checkArgs(['serve', bad]));
      expect(m, bad).toContain(`"${bad}" is not a port number`);
      expect(m).toContain('Nothing was started');
    }
    for (const ok of ['1024', '3456', '65534']) expect(says(() => checkArgs(['serve', ok]))).toBe('');
  });
  it('--mcp-port with no value, or a bad value, stops', () => {
    expect(says(() => checkArgs(['serve', '--mcp-port']))).toContain('--mcp-port needs a port number');
    expect(says(() => checkArgs(['serve', '5090', '--mcp-port']))).toContain('--mcp-port needs');
    expect(says(() => checkArgs(['serve', '5090', '--mcp-port', 'x']))).toContain('"x" is not a port number');
    expect(says(() => checkArgs(['serve', '5090', '--mcp-port', '0']))).toContain('"0" is not a port number');
    expect(says(() => checkArgs(['serve', '5090', '--mcp-port', '5091']))).toBe('');
  });
  it('a page port of 65535 leaves no next port and says so; a second word is refused', () => {
    expect(says(() => checkArgs(['serve', '65535']))).toContain('no next port');
    expect(says(() => checkArgs(['serve', '65535', '--mcp-port', '5091']))).toBe('');
    expect(says(() => checkArgs(['serve', '5090', 'abc']))).toContain('"abc" is a second word');
  });
  it('mcp --port and open <port> are checked the same way; parsePort is the one rule', () => {
    expect(says(() => checkArgs(['mcp', '--http', '--port', 'abc']))).toContain('"abc" is not a port number');
    expect(says(() => checkArgs(['open', 'abc']))).toContain('"abc" is not a port number');
    expect(says(() => checkArgs(['open', '--print', '3456']))).toBe('');
    expect(() => parsePort('99999999999', '')).toThrow(UsageError);
  });
  it('the real command refuses a bad port and a valueless option without starting anything (ports 5090 to 5099 only)', async () => {
    for (const args of [['serve', '5090', '--mcp-port'], ['serve', '5090', 'abc'], ['serve', '5090', '--mcp-port', 'abc'], ['serve', '0', '--mcp-port', '5091']]) {
      const r = await run(args, {}, 15_000);
      expect(r.timedOut, args.join(' ')).toBe(false);
      expect(r.code, args.join(' ')).toBe(1);
      expect(r.err).not.toContain('Shrugbit running');
    }
  }, 90_000);
});

describe('2. help, and unknown commands', () => {
  it('help, --help and -h list every command and are the same text; help <command> and <command> --help show that command', () => {
    for (const w of ['help', '--help', '-h']) { const p = precheck([w]); expect(p).toMatchObject({ kind: 'print', code: 0, stream: 'out' }); expect((p as { text: string }).text).toBe(helpText()); }
    for (const c of COMMANDS) {
      expect(helpText()).toContain(c.name);
      expect(c.usage.startsWith('shrugbit')).toBe(true);
      if (c.name === 'help') continue;
      const p = precheck([c.name, '--help']);
      expect(p, c.name).toMatchObject({ kind: 'print', code: 0 });
      expect((p as { text: string }).text).toContain(c.usage);
      expect(commandHelp(c.name)).toContain(c.usage);
    }
    expect((precheck(['help', 'serve']) as { text: string }).text).toContain('shrugbit serve [port]');
  });
  it('the help lists exactly the commands the program has (read from the switch in src/index.ts)', () => {
    const src = fs.readFileSync(path.join(REPO, 'src', 'index.ts'), 'utf8');
    const cases = [...src.matchAll(/^ {4}case '([a-z-]+)':/gm)].map(m => m[1]);
    for (const c of cases) expect(COMMANDS.map(x => x.name), c).toContain(c);
    for (const c of COMMANDS.map(x => x.name)) if (!['help', 'version'].includes(c)) expect(cases, c).toContain(c);
  });
  it('a server command after -- is never read as help: guard ... -- tool --help runs Guard', () => {
    expect(precheck(['guard', '--name', 'X', '--', 'some-tool', '--help']).kind).toBe('run');
  });
  it('an unknown command says so, offers the nearest real one when close, and exits non-zero; no arguments still runs', () => {
    expect(precheck(['servee'])).toEqual({ kind: 'print', text: expect.stringContaining('Unknown command: servee\nDid you mean serve?'), code: 1, stream: 'err' });
    const b = precheck(['bogus']) as { text: string; code: number };
    expect(b.text).toContain('Unknown command: bogus'); expect(b.text).not.toContain('Did you mean'); expect(b.code).toBe(1);
    expect(nearestCommand('conect')).toBe('connect');
    expect(nearestCommand('bakcup')).toBe('backup');
    expect(precheck([]).kind).toBe('run');
    expect(precheck(['status']).kind).toBe('run');
    expect(precheck(['--version']).kind).toBe('run');
    expect(precheck(['--bogus'])).toMatchObject({ kind: 'print', code: 1 });
  });
  it('--help with no SHRUGBIT_HOME touches no vault: a home folder with a vault in it is left exactly as it was, and exit is 0', async () => {
    const home = tmp('shrugbit-cliargs-realhome-');
    fs.mkdirSync(path.join(home, '.shrugbit', 'context'), { recursive: true });
    const before = JSON.stringify(fs.readdirSync(home, { recursive: true }).sort());
    const env = { ...process.env, HOME: home }; delete env.SHRUGBIT_HOME;
    for (const a of [['--help'], ['help'], ['-h'], ['serve', '--help']]) {
      const r = await new Promise<{ out: string; code: number | null }>(res => { const c = spawn(process.execPath, ['--import', 'tsx', path.join(REPO, 'src', 'index.ts'), ...a], { cwd: REPO, env, stdio: ['ignore', 'pipe', 'pipe'] }); let out = ''; c.stdout.on('data', d => { out += String(d); }); c.on('exit', code => res({ out, code })); });
      expect(r.code, a.join(' ')).toBe(0);
      expect(r.out).toContain('Usage:');
      expect(r.out).not.toContain('Vault:');
      expect(r.out).not.toContain('notes,');
    }
    expect(JSON.stringify(fs.readdirSync(home, { recursive: true }).sort())).toBe(before);
  }, 60_000);
  it('the real command: servee and bogus exit 1 with the words; shrugbit alone shows the status and exits 0', async () => {
    const a = await run(['servee']); expect(a.code).toBe(1); expect(a.err).toContain('Unknown command: servee'); expect(a.err).toContain('Did you mean serve?');
    const b = await run(['bogus']); expect(b.code).toBe(1); expect(b.err).toContain('Unknown command: bogus'); expect(b.out).not.toContain('Vault');
    const c = await run([]); expect(c.code).toBe(0); expect(c.out).toContain('Shrugbit v');
  }, 60_000);
});

describe('3. missing values and names that do not exist', () => {
  it('every option that needs a value stops when it has none', () => {
    const cases: string[][] = [['export', '--out'], ['export', '--preset'], ['backup', '--out'], ['backup', '--out-dir', '--keep', '3'], ['restore', 'f.sbv', '--to'], ['grant', 'add', '--vendor'], ['phone', 'start', '--for'], ['workspace', 'create', 'x', '--color'], ['connect', '--app'], ['guard', 'wrap', '--config'], ['guard', 'wrap', '--app'], ['guard', 'allow', '--name'], ['serve', '--workspace']];
    for (const c of cases) expect(says(() => checkArgs(c)), c.join(' ')).toContain('needs');
    expect(says(() => checkArgs(['export', '--out', 'f.md']))).toBe('');
  });
  it('the real command: export --out with no file exits 1 and writes nothing to the screen', async () => {
    const r = await run(['export', '--out']);
    expect(r.code).toBe(1);
    expect(r.err).toContain('--out needs a file name');
    expect(r.out).toBe('');
  }, 40_000);
  it('resume with an id that does not exist says so and exits non-zero; grant revoke with no id or a missing id too', async () => {
    expect(resumeOutcome(['nonexist'], ['g1'], () => 0)).toMatchObject({ code: 1, stream: 'err', text: expect.stringContaining('No connection with the id nonexist') });
    expect(resumeOutcome(['g1'], ['g1'], () => 1)).toMatchObject({ code: 0, text: '1 app resumed.' });
    expect(resumeOutcome([], ['g1'], () => 0)).toMatchObject({ code: 0, text: '0 apps resumed.' });
    expect(revokeOutcome(undefined, () => true)).toMatchObject({ code: 1, text: expect.stringContaining('Which connection?') });
    expect(revokeOutcome('nope', () => false)).toMatchObject({ code: 1, text: expect.stringContaining('No active connection with the id nope') });
    expect(revokeOutcome('g1', () => true)).toEqual({ text: 'Revoked g1', code: 0, stream: 'out' });
    const a = await run(['resume', 'nonexist']); expect(a.code).toBe(1); expect(a.err).toContain('No connection with the id nonexist');
    const b = await run(['grant', 'revoke']); expect(b.code).toBe(1); expect(b.err).toContain('Which connection?');
    const c = await run(['grant', 'revoke', 'nonexist']); expect(c.code).toBe(1); expect(c.err).toContain('No active connection with the id nonexist');
    const d = await run(['resume']); expect(d.code).toBe(0); expect(d.out).toContain('0 apps resumed.');
  }, 90_000);
});

describe('4. plain sentences for system errors', () => {
  const sys = (code: string, p?: string) => Object.assign(new Error(`${code}: raw text`), { code, ...(p ? { path: p } : {}) });
  it('each system error says what is wrong, names the path and what to do', () => {
    expect(plainError(sys('EISDIR', '/a/b'))).toMatch(/\/a\/b is a folder.*Give the path of a file/);
    expect(plainError(sys('ENOENT', '/a/c.sbv'))).toContain('/a/c.sbv');
    expect(plainError(sys('ENOSPC', '/a/d'))).toMatch(/disk is full.*\/a\/d.*Free some space/);
    const ro = plainError(sys('EACCES', '/v/serve.lock.tmp-81180-8f93e54b'))!;
    expect(ro).toContain('/v/serve.lock'); expect(ro).not.toContain('tmp-81180'); expect(ro).toMatch(/read-only/); expect(ro).toContain('SHRUGBIT_HOME');
    expect(plainError(new SyntaxError('Unexpected end of JSON input'), '/x/c.json')).toMatch(/\/x\/c.json is not a valid settings file: it is empty/);
    expect(plainError(new SyntaxError('Unexpected token } in JSON at position 3'), '/x/c.json')).toContain('not valid JSON');
    expect(plainError(new Error('a sentence already'))).toBeNull();
  });
  it('guard wrap --config on an empty file and on a non-JSON file names the file, exits 1 and shows no raw text', async () => {
    const d = tmp('shrugbit-cliargs-cfg-');
    const empty = path.join(d, 'empty.json'); fs.writeFileSync(empty, '');
    const junk = path.join(d, 'junk.json'); fs.writeFileSync(junk, 'not json {');
    for (const f of [empty, junk]) {
      const r = await run(['guard', 'wrap', '--config', f]);
      expect(r.code).toBe(1);
      expect(r.err).toContain(f);
      expect(r.err).not.toContain('Unexpected');
      expect(r.err).toContain('Nothing was changed');
    }
    expect(fs.readFileSync(empty, 'utf8')).toBe('');
  }, 60_000);
  it('backup verify <directory> and <missing file> say so, name the path, and exit 1', async () => {
    const d = tmp('shrugbit-cliargs-dir-');
    const a = await run(['backup', 'verify', d], { SHRUGBIT_BACKUP_PASSPHRASE: 'a long enough passphrase here' });
    expect(a.code).toBe(1); expect(a.err).toContain(d); expect(a.err).toContain('is a folder'); expect(a.err).not.toContain('EISDIR');
    const m = path.join(d, 'nope.sbv');
    const b = await run(['backup', 'verify', m], { SHRUGBIT_BACKUP_PASSPHRASE: 'a long enough passphrase here' });
    expect(b.code).toBe(1); expect(b.err).toContain(m); expect(b.err).not.toContain('ENOENT');
  }, 60_000);
  it.skipIf(process.getuid?.() === 0)('serve on a read-only vault folder says the folder is read-only, names it and exits 1 (ports 5092, 5093)', async () => {
    const v = tmp('shrugbit-cliargs-ro-');
    fs.chmodSync(v, 0o500);
    const r = await run(['serve', '5092', '--mcp-port', '5093'], { SHRUGBIT_HOME: v }, 25_000);
    expect(r.timedOut).toBe(false);
    expect(r.code).toBe(1);
    expect(r.err).toContain(v);
    expect(r.err).toMatch(/read-only/);
    expect(r.err).not.toContain('EACCES');
    expect(r.err).not.toContain('tmp-');
  }, 60_000);
});

describe('5. connect writes the built program when it is fresh', () => {
  /** An installation folder: node_modules/.bin/tsx, src/index.ts, and optionally dist/index.js, with set ages (seconds before now). */
  function install(o: { dist?: number | null; src?: number; tsx?: boolean; srcFile?: boolean }) {
    const root = tmp('shrugbit-cliargs-install-');
    const t = (age: number) => new Date(Date.now() - age * 1000);
    if (o.srcFile !== false) { fs.mkdirSync(path.join(root, 'src', 'deep'), { recursive: true }); fs.writeFileSync(path.join(root, 'src', 'index.ts'), '//'); fs.writeFileSync(path.join(root, 'src', 'deep', 'x.ts'), '//'); fs.utimesSync(path.join(root, 'src', 'index.ts'), t(o.src ?? 500), t(o.src ?? 500)); fs.utimesSync(path.join(root, 'src', 'deep', 'x.ts'), t(o.src ?? 500), t(o.src ?? 500)); }
    if (o.tsx !== false) { fs.mkdirSync(path.join(root, 'node_modules', '.bin'), { recursive: true }); fs.writeFileSync(path.join(root, 'node_modules', '.bin', 'tsx'), '#!/bin/sh\n', { mode: 0o755 }); }
    if (o.dist !== null && o.dist !== undefined) { fs.mkdirSync(path.join(root, 'dist')); fs.writeFileSync(path.join(root, 'dist', 'index.js'), '//'); fs.utimesSync(path.join(root, 'dist', 'index.js'), t(o.dist), t(o.dist)); }
    return root;
  }
  it('chooses the built program only when it exists and no source file is newer', () => {
    expect(chooseRunner(install({ dist: 100, src: 500 }))).toEqual({ kind: 'built', stale: false });
    expect(chooseRunner(install({ dist: 500, src: 100 }))).toEqual({ kind: 'development', stale: true });
    expect(chooseRunner(install({ dist: null }))).toEqual({ kind: 'development', stale: false });
    expect(chooseRunner(install({ dist: 500, srcFile: false, tsx: false }))).toEqual({ kind: 'built', stale: false });
    expect(() => chooseRunner(install({ dist: null, tsx: false }))).toThrow(/no program an app could start/);
  });
  const settings = (): { dir: string; file: string; raw: string } => { const dir = tmp('shrugbit-cliargs-app-'); const file = path.join(dir, 'claude_desktop_config.json'); const raw = '{\n  "mcpServers": {}\n}\n'; fs.writeFileSync(file, raw); return { dir, file, raw }; };
  it('connect with a fresh build writes node dist/index.js mcp, says which, and the entry is still recognised as Shrugbit\'s own', () => {
    const root = install({ dist: 100, src: 500 }); const vault = tmp('shrugbit-cliargs-vault-'); const s = settings();
    const r = connectApp('Claude Desktop', s.file, { root: vault, installRoot: root });
    expect(r.runner).toBe('built');
    const e = JSON.parse(fs.readFileSync(s.file, 'utf8')).mcpServers.shrugbit as { command: string; args: string[] };
    expect(e.args.slice(-2)).toEqual([path.join(root, 'dist', 'index.js'), 'mcp']);
    expect(e.args.join(' ')).not.toContain('tsx');
    expect(isOwnEntry(e, root)).toBe(true);
  }, 30_000);
  it('connect with an out-of-date build writes the development runner and says so', () => {
    const root = install({ dist: 500, src: 100 }); const vault = tmp('shrugbit-cliargs-vault-'); const s = settings();
    const r = connectApp('Claude Desktop', s.file, { root: vault, installRoot: root });
    expect(r.runner).toBe('development');
    const e = JSON.parse(fs.readFileSync(s.file, 'utf8')).mcpServers.shrugbit as { command: string; args: string[] };
    expect(e.command).toBe(path.join(root, 'node_modules', '.bin', 'tsx'));
  }, 30_000);
  it('--dry-run writes nothing: the settings are unchanged, there is no vault, no backup; it prints the program it would use', async () => {
    const root = install({ dist: 100, src: 500 }); const s = settings();
    const p = previewConnect('Claude Desktop', s.file, { installRoot: root });
    expect(p.runner).toBe('built'); expect(p.args).toContain(path.join(root, 'dist', 'index.js'));
    expect(fs.readFileSync(s.file, 'utf8')).toBe(s.raw);
    expect(fs.readdirSync(s.dir)).toEqual(['claude_desktop_config.json']);
    // the real command, with the app settings and the vault in scratch folders
    const apps = tmp('shrugbit-cliargs-apps-'); fs.writeFileSync(path.join(apps, 'claude_desktop_config.json'), s.raw);
    const vault = path.join(tmp('shrugbit-cliargs-v-'), 'vault');
    const r = await run(['connect', 'Claude Desktop', '--dry-run'], { SHRUGBIT_APP_CONFIGS: apps, SHRUGBIT_HOME: vault });
    expect(r.code).toBe(0); expect(r.out).toContain('Dry run: nothing was written'); expect(r.out).toMatch(/development runner|built program/);
    expect(fs.readFileSync(path.join(apps, 'claude_desktop_config.json'), 'utf8')).toBe(s.raw);
    expect(fs.readdirSync(apps)).toEqual(['claude_desktop_config.json']);
    expect(fs.existsSync(vault)).toBe(false);
  }, 60_000);
});
