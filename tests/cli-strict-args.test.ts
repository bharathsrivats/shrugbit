// 2026-11-26 (audit of 8799c1a): `shrugbit export` silently ignored a limit it did not understand and wrote personal notes:
// --preset=public, --presets public and `export public` all exported at the default level, and --out=f printed to the screen. Every
// command that writes or sends now refuses, before it touches anything, an argument it does not take. Made-up notes and folders only;
// no cell starts a server, rents anything or reaches a network.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { precheck } from '../src/cli-args.js';
import { addItem } from '../src/context/vault.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordUser } from '../src/sentinel/state.js';
import { SUBS } from '../src/context/silo.js';
import { createGrant, loadGrants, pauseAllGrants, grantActive } from '../src/connect/grants.js';
import { KINDS } from '../src/context/doc.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TSX = pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href;
const made: string[] = [];
afterAll(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = (tag: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-strict-${tag}-`)); made.push(d); return d; };

const PERSONAL = 'The corner bakery on Wexley Road opens at seven.';
const PUBLIC = 'The public library on Dunmore Street opens at nine.';

function vault(): string {
  const root = path.join(tmp('vault'), 'vault');
  const notes: Array<[string, 'personal' | 'public']> = [[PERSONAL, 'personal'], [PUBLIC, 'public']];
  for (const [text, share] of notes) addItem({ kind: 'note', text, share }, root);
  for (const a of analyzeVault(root)) for (const s of a.spans) if (notes.some(([t]) => t === s.text)) recordUser(root, a.file.id, s.key, { silo: 'other', sub: SUBS.other[0] });
  return root;
}

/** The real command, started in a folder of its own so anything it writes by default lands where the test can see it. */
function run(root: string, args: string[]): Promise<{ code: number; out: string; err: string; cwd: string }> {
  const cwd = tmp('cwd');
  const env = { ...process.env, HOME: tmp('home'), SHRUGBIT_HOME: root, SHRUGBIT_APP_CONFIGS: tmp('apps'), SHRUGBIT_BACKUP_PASSPHRASE: 'made up words for a test backup' };
  return new Promise(res => execFile(process.execPath, ['--import', TSX, path.join(REPO, 'src', 'index.ts'), ...args], { cwd, env, timeout: 40_000 },
    (e, out, err) => res({ code: e ? (typeof e.code === 'number' ? e.code : -1) : 0, out: String(out), err: String(err), cwd })));
}

describe('export refuses what it does not take', () => {
  const root = vault();
  it('controls: the default export carries the personal note, --preset public does not, and the summary names the preset', async () => {
    const all = await run(root, ['export']);
    expect(all.code, all.err).toBe(0);
    expect(all.out).toContain(PERSONAL);
    expect(all.err).toContain('preset shareable');
    const pub = await run(root, ['export', '--preset', 'public']);
    expect(pub.code, pub.err).toBe(0);
    expect(pub.out).toContain(PUBLIC);
    expect(pub.out).not.toContain(PERSONAL);
    expect(pub.err).toContain('preset public');
    const file = await run(root, ['export', '--preset', 'public', '--budget', '500', '--for', 'a made-up helper', '--out', 'f.md']);
    expect(file.code, file.err).toBe(0);
    expect(file.out).toBe('');
    expect(fs.readFileSync(path.join(file.cwd, 'f.md'), 'utf8')).not.toContain(PERSONAL);
  }, 90_000);

  const refused: Array<[string[], string]> = [
    [['--preset=public'], '--preset='], [['--presets', 'public'], '--presets'], [['public'], '"public"'],
    [['--out=f'], '--out='], [['--preset', 'public', '--out=f'], '--out='], [['--preset', 'public', 'extra'], '"extra"'],
    [['--preset', 'public', '--preset', 'device'], '--preset'], [['--preset', ''], '--preset'], [['--out', ''], '--out'],
    [['-preset', 'public'], '-preset'], [['--', '--preset', 'public'], '"--"'], [['--Preset', 'public'], '--Preset'],
  ];
  it.each(refused)('export %j: non-zero exit, nothing on the screen, nothing written, the argument named', async (args, named) => {
    const r = await run(root, ['export', ...args]);
    expect(r.code).toBe(1);
    expect(r.out).toBe('');
    expect(r.err).toContain(named);
    expect(r.err).toContain('Nothing was changed');
    expect(fs.readdirSync(r.cwd)).toEqual([]);
  }, 60_000);
});

describe('the other commands that write or send, run for real', () => {
  it('backup with a mistyped option writes no file; the right spelling does', async () => {
    const root = vault();
    for (const args of [['--out=x.sbv'], ['--ot', 'x.sbv'], ['--keep', '3'], ['x.sbv'], ['--out', 'x.sbv', '--with-connection']]) {
      const r = await run(root, ['backup', ...args]);
      expect(r.code, args.join(' ')).toBe(1);
      expect(fs.readdirSync(r.cwd), args.join(' ')).toEqual([]);
    }
    const ok = await run(root, ['backup', '--out', 'x.sbv']);
    expect(ok.code, ok.err).toBe(0);
    expect(fs.readdirSync(ok.cwd)).toEqual(['x.sbv']);
  }, 120_000);
  it('grant and resume: a mistyped limit makes no connection, a second id ends none, a mistyped selector resumes none', async () => {
    const root = vault();
    const make = (vendor: string) => createGrant({ vendor, kinds: [...KINDS], shares: ['public'], days: 1 }, root).grant.id;
    const a = make('Made-up one'), b = make('Made-up two');
    for (const args of [['grant', 'add', '--vendor', 'X', '--shares=public'], ['grant', 'add', '--vendor', 'X', '--share', 'public'], ['grant', 'revoke', a, b]]) {
      const r = await run(root, args);
      expect(r.code, args.join(' ')).toBe(1);
      expect(r.out, args.join(' ')).toBe('');
    }
    expect(loadGrants(root).map(g => [g.id, grantActive(g)])).toEqual([[a, true], [b, true]]);
    pauseAllGrants(root);
    for (const args of [['resume', `--only=${a}`], ['resume', '--dry-run'], ['resume', 'all', a]]) {
      const r = await run(root, args);
      expect(r.code, args.join(' ')).toBe(1);
    }
    expect(loadGrants(root).map(g => grantActive(g))).toEqual([false, false]);
  }, 120_000);
});

describe('the argument check, command by command', () => {
  const kind = (line: string[]) => precheck(line).kind;
  it('refuses a misspelled, joined, repeated or extra argument on every command that writes, sends or lets someone in', () => {
    const bad: string[][] = [
      ['backup', 'verfy', 'f.sbv'], ['backup', 'verify', 'f.sbv', '--quick'], ['backup', '--out', 'a', '--out-dir', 'd'], ['backup', '--out-dir', 'd', '--keep', 'seven'], ['backup', '--out-dir', 'd', '--keep', '0'], ['backup', '--with-connections=no'],
      ['restore', 'f.sbv', '--to', 'd', '--encrypted'], ['restore', 'f.sbv', 'g.sbv', '--to', 'd'],
      ['serve', '--workspace=Client'], ['serve', '--workspce', 'Client'], ['open', '--workspace=Client'], ['demo', '--pront'],
      ['mcp', '--http', '--host=127.0.0.1'], ['mcp', 'extra'],
      ['connect', 'Cursor', '--dryrun'], ['connect', 'Cursor', '--undo=1'], ['connect', 'Cursor', '--app', 'Cursor'],
      ['grant', 'revok', 'g_1'], ['grant', 'list', '--all'], ['grant', 'add', '--vendor', 'X', '--day', '1'], ['grant', '--days', '3', 'add'],
      ['guard', 'wrap', '--app', 'Cursor', '--yess'], ['guard', 'wrap', '--app', 'Cursor', '--config', 'f'], ['guard', 'unwrap', '--app', 'Cursor', '--dry-run'], ['guard', 'allow', '--name', 'M', '+1', '415'], ['guard', 'allow', '--name', 'M', 'a@b.example', '--domains'], ['guard', 'holds', '--clear'], ['guard', 'reset-guesses', '--nmae', 'M'],
      ['standby', 'on', '--server=x'], ['standby', 'add'.concat(''), 'g_1', 'phone', '--areas', 'health'], ['standby', 'remove', 'sb_1', 'sb_2'], ['standby', 'push', '--dry-run'],
      ['backup-server', 'push', 'f.sbv', 'g.sbv'], ['backup-server', 'restore', 'n', '--too', 'd'], ['backup-server', 'connect', '--location=nbg1'], ['backup-server', 'forget', '--yes'],
      ['phone', 'start', '--for=never'], ['phone', 'stop', '--workspace=Client'], ['phone', 'extend', '--for', '8h'], ['phone', 'allow', 'now'],
      ['workspace', 'create', 'A', '--colour', '#2563eb'], ['workspace', 'lsit'], ['vault-init', '--force'],
    ];
    expect(bad.filter(l => kind(l) === 'run').map(l => l.join(' '))).toEqual([]);
  });
  it('still runs every spelling the help, the documents and the menu-bar app use', () => {
    const good: string[][] = [
      ['export'], ['export', '--preset', 'device', '--budget', '4000', '--for', 'x', '--out', 'f'],
      ['backup'], ['backup', '--out', 'f.sbv', '--with-connections'], ['backup', '--out-dir', 'd', '--keep', '7'], ['backup', 'verify', 'f.sbv'],
      ['restore', 'f.sbv', '--to', 'd', '--encrypt', '--keychain'],
      ['serve'], ['serve', '3456'], ['serve', '5090', '--mcp-port', '5091', '--with-shops'], ['serve', '5090', '--workspace', 'Client A'], ['open'], ['open', '--print', '--workspace', 'A'], ['open', '--print', '3456'], ['demo'], ['demo', '--print'], ['mcp'], ['mcp', '--http', '--port', '5091', '--host', '127.0.0.1'],
      ['connect', 'Claude Desktop'], ['connect', 'Claude', 'Desktop', '--undo', '--dry-run'], ['connect', '--app', 'Cursor'],
      ['grant'], ['grant', 'list'], ['grant', 'revoke', 'g_1'], ['grant', 'revoke'], ['grant', 'add', '--vendor', 'X', '--kinds', 'note', '--shares', 'public', '--days', '3', '--proposals'],
      ['guard', 'wrap', '--app', 'Cursor', '--yes'], ['guard', 'unwrap', '--config', 'f'], ['guard', 'allow', '--name', 'M', 'a@b.example', '--domain'], ['guard', 'allow', '--name', 'M', 'other:some value'], ['guard', 'holds'], ['guard', 'reset-guesses'], ['guard', 'reset-guesses', '--name', 'M'],
      ['guard', '--name', 'M', '--no-ask', '--', 'server', '--any=thing'],
      ['standby', 'on'], ['standby', 'add', 'g_1', 'my', 'phone'], ['standby', 'list'], ['standby', 'remove', 'sb_1'], ['standby', 'push'], ['standby', 'pull-log'], ['standby', 'reset-log'], ['standby', 'off'],
      ['backup-server', 'connect', '--location', 'nbg1'], ['backup-server', 'push', 'f.sbv'], ['backup-server', 'list'], ['backup-server', 'restore', 'n', '--to', 'd', '--out', 'f'], ['backup-server', 'forget'], ['backup-server'],
      ['phone'], ['phone', 'start', '--for', '1h', '--workspace', 'A'], ['phone', 'status'], ['phone', 'stop'], ['phone', 'allow'], ['phone', 'extend'],
      ['resume'], ['resume', 'all'], ['resume', 'g_1', 'g_2'], ['workspace'], ['workspace', 'list'], ['workspace', 'create', 'Client', 'A', '--color', '#2563eb'], ['workspace', 'forget', 'Client', 'A'], ['vault-init'],
    ];
    expect(good.filter(l => kind(l) !== 'run').map(l => `${l.join(' ')}: ${(precheck(l) as { text?: string }).text}`)).toEqual([]);
  });
  it('a stop is never refused for an extra word: panic and standby off still run', () => {
    expect([['panic'], ['panic', '--now'], ['panic', 'please'], ['standby', 'off', '--force']].map(kind)).toEqual(['run', 'run', 'run', 'run']);
  });
});
