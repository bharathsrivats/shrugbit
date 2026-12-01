// 2026-11-26 (audit AUDF3-5): `shrugbit export` wrote before it logged, so a log that could not be written left an export with no record;
// --out followed a link, writing over whatever it pointed at, and kept an existing file's open permissions. Now the record comes first
// (no record, no export), a link or anything but an ordinary file is refused, and the file is written whole, readable only by its owner.
// Made-up notes and folders only.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { addItem } from '../src/context/vault.js';
import { readAccess } from '../src/connect/ledger.js';
import { ensureHome } from '../src/home.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordUser } from '../src/sentinel/state.js';
import { SUBS } from '../src/context/silo.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TSX = pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href;
const made: string[] = [];
afterAll(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = (tag: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-export-log-${tag}-`)); made.push(d); return d; };
const LINE = 'The public library on Dunmore Street opens at nine.';

function vault(): string {
  const root = path.join(tmp('vault'), 'vault');
  addItem({ kind: 'note', text: LINE, share: 'public' }, root);
  // Sorted by the person, so the line is one an export carries.
  for (const a of analyzeVault(root)) for (const s of a.spans) recordUser(root, a.file.id, s.key, { silo: 'other', sub: SUBS.other[0] });
  return root;
}
function run(root: string, cwd: string, args: string[]): Promise<{ code: number; out: string; err: string }> {
  const env = { ...process.env, HOME: tmp('home'), SHRUGBIT_HOME: root };
  return new Promise(res => execFile(process.execPath, ['--import', TSX, path.join(REPO, 'src', 'index.ts'), 'export', '--preset', 'device', ...args], { cwd, env, timeout: 40_000 },
    (e, out, err) => res({ code: e ? (typeof e.code === 'number' ? e.code : -1) : 0, out: String(out), err: String(err) })));
}
const exports = (root: string) => readAccess(root).filter(e => e.action === 'export device');
const mode = (f: string) => fs.statSync(f).mode & 0o777;

describe('export: the record first, and an ordinary file of its owner', () => {
  it('control: to the screen and to a new file, each recorded, the file readable only by its owner', async () => {
    const root = vault(), cwd = tmp('cwd');
    const screen = await run(root, cwd, []);
    expect(screen.code, screen.err).toBe(0);
    expect(screen.out).toContain(LINE);
    const file = await run(root, cwd, ['--out', 'a.md']);
    expect(file.code, file.err).toBe(0);
    expect(fs.readFileSync(path.join(cwd, 'a.md'), 'utf8')).toContain(LINE);
    expect(mode(path.join(cwd, 'a.md'))).toBe(0o600);
    expect(exports(root).map(e => e.outcome)).toEqual(['ok', 'ok']);
    expect(fs.readdirSync(cwd)).toEqual(['a.md']);
  }, 90_000);
  it('a log that cannot be written stops the export: nothing on the screen, no file', async () => {
    const root = vault(), cwd = tmp('cwd');
    const log = ensureHome(root).accessLog;
    fs.rmSync(log, { force: true });
    fs.mkdirSync(log, { recursive: true });
    for (const args of [[], ['--out', 'a.md']]) {
      const r = await run(root, cwd, args);
      expect(r.code, args.join(' ')).not.toBe(0);
      expect(r.out, args.join(' ')).not.toContain(LINE);
      expect(fs.readdirSync(cwd), args.join(' ')).toEqual([]);
    }
  }, 90_000);
  it('--out that is a link, to a file or to nothing, is refused: what it points at is not touched, nothing is recorded as exported', async () => {
    const root = vault(), cwd = tmp('cwd');
    fs.writeFileSync(path.join(cwd, 'victim.txt'), 'untouched', { mode: 0o644 });
    fs.symlinkSync('victim.txt', path.join(cwd, 'link.md'));
    fs.symlinkSync('not-there.txt', path.join(cwd, 'dangling.md'));
    fs.mkdirSync(path.join(cwd, 'folder.md'));
    for (const name of ['link.md', 'dangling.md', 'folder.md']) {
      const r = await run(root, cwd, ['--out', name]);
      expect(r.code, name).toBe(1);
      expect(r.err, name).toContain(name);
      expect(r.err, name).toContain('Nothing was written');
    }
    expect(fs.readFileSync(path.join(cwd, 'victim.txt'), 'utf8')).toBe('untouched');
    expect(fs.existsSync(path.join(cwd, 'not-there.txt'))).toBe(false);
    expect(fs.lstatSync(path.join(cwd, 'link.md')).isSymbolicLink()).toBe(true);
    expect(exports(root)).toEqual([]);
  }, 90_000);
  it('an existing file others can read is replaced by one only its owner can, and a second name of the old file keeps its old words', async () => {
    const root = vault(), cwd = tmp('cwd');
    fs.writeFileSync(path.join(cwd, 'old.md'), 'old words');
    fs.chmodSync(path.join(cwd, 'old.md'), 0o644);
    fs.linkSync(path.join(cwd, 'old.md'), path.join(cwd, 'second-name.md'));
    const r = await run(root, cwd, ['--out', 'old.md']);
    expect(r.code, r.err).toBe(0);
    expect(fs.readFileSync(path.join(cwd, 'old.md'), 'utf8')).toContain(LINE);
    expect(mode(path.join(cwd, 'old.md'))).toBe(0o600);
    expect(fs.readFileSync(path.join(cwd, 'second-name.md'), 'utf8')).toBe('old words');
  }, 60_000);
  it('a file that cannot be written after the record is said in the record too; a folder that is not there is not made', async () => {
    const root = vault(), cwd = tmp('cwd');
    const missing = await run(root, cwd, ['--out', path.join('no-such-folder', 'a.md')]);
    expect(missing.code).toBe(1);
    expect(fs.readdirSync(cwd)).toEqual([]);
    if (process.getuid?.() === 0) return; // an administrator writes everywhere
    const closed = path.join(cwd, 'closed');
    fs.mkdirSync(closed, { mode: 0o500 });
    const r = await run(root, cwd, ['--out', path.join('closed', 'a.md')]);
    fs.chmodSync(closed, 0o700);
    expect(r.code).toBe(1);
    expect(fs.readdirSync(closed)).toEqual([]);
    expect(exports(root).map(e => e.outcome).sort()).toEqual(['error', 'ok']);
    expect(exports(root).find(e => e.outcome === 'error')!.detail).toContain('not written');
  }, 90_000);
});
