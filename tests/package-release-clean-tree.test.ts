// scripts/package-release.sh cuts the archive from the committed tree and refuses a tree that differs from it. Scratch repository only.
//   cells: clean tree (archive made, content = commit), a tracked file deleted, a tracked file edited, a staged-only change,
//   the development override (archive from the COMMIT, never the edited disk), no git checkout.
import { describe, expect, it, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const REPO = path.resolve(__dirname, '..');
const dirs: string[] = [];
afterAll(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const git = (cwd: string, ...a: string[]) => spawnSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...a], { cwd, encoding: 'utf8' });

function repo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-pr-clean-')); dirs.push(root);
  const put = (f: string, c: string) => { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), c); };
  put('package.json', '{"name":"x","version":"0.0.1"}\n'); put('src/a.ts', 'export const a = 1;\n'); put('src/b.ts', 'export const b = 2;\n');
  for (const f of ['package-release.sh', 'export-rules.sh', 'export-filter.mjs']) put(`scripts/${f}`, fs.readFileSync(path.join(REPO, 'scripts', f), 'utf8'));
  git(root, 'init', '-q'); git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'first');
  return root;
}
const run = (root: string, env: Record<string, string> = {}) => spawnSync('sh', ['scripts/package-release.sh'], { cwd: root, encoding: 'utf8', env: { ...process.env, SOURCE_DATE_EPOCH: '1760000000', ...env } });
const archive = (root: string) => path.join(root, 'build/release/shrugbit-0.0.1.tar.gz');
const list = (root: string) => spawnSync('tar', ['-tzf', archive(root)], { encoding: 'utf8' }).stdout;
const content = (root: string, name: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-pr-un-')); dirs.push(d); spawnSync('tar', ['-xzf', archive(root), '-C', d]); return fs.readFileSync(path.join(d, 'shrugbit-0.0.1', name), 'utf8'); };

describe('package-release.sh: committed tree only, dirty tree refused', () => {
  it('clean tree: archive made, with both files', () => {
    const root = repo(); const r = run(root);
    expect(r.status, r.stderr).toBe(0);
    expect(list(root)).toContain('src/a.ts'); expect(list(root)).toContain('src/b.ts');
  }, 60_000);
  it('a rebuild puts a whole new file in place and never rewrites the existing one (a reader cannot see half an archive)', () => {
    const root = repo(); expect(run(root).status).toBe(0);
    const keep = `${archive(root)}.held`; fs.linkSync(archive(root), keep);
    const before = fs.statSync(keep).ino;
    expect(run(root).status).toBe(0);
    expect(fs.statSync(archive(root)).ino).not.toBe(before);
    expect(fs.readdirSync(path.dirname(archive(root))).filter((n) => n.includes('.part.'))).toEqual([]);
  }, 60_000);
  it('a deleted tracked file: nonzero exit, no archive, the file is named', () => {
    const root = repo(); fs.rmSync(path.join(root, 'src/a.ts'));
    const r = run(root);
    expect(r.status).not.toBe(0); expect(`${r.stderr}`).toContain('src/a.ts');
    expect(fs.existsSync(archive(root))).toBe(false); expect(fs.existsSync(archive(root) + '.sha256')).toBe(false);
  }, 60_000);
  it('an edited tracked file: nonzero exit, no archive', () => {
    const root = repo(); fs.writeFileSync(path.join(root, 'src/b.ts'), 'export const b = 999;\n');
    const r = run(root);
    expect(r.status).not.toBe(0); expect(fs.existsSync(archive(root))).toBe(false);
  }, 60_000);
  it('a deleted file and an edited file together (the auditor\'s probe): nonzero, no archive', () => {
    const root = repo(); fs.rmSync(path.join(root, 'src/a.ts')); fs.writeFileSync(path.join(root, 'src/b.ts'), 'edited\n');
    expect(run(root).status).not.toBe(0); expect(fs.existsSync(archive(root))).toBe(false);
  }, 60_000);
  it('a staged-only change: refused', () => {
    const root = repo(); fs.writeFileSync(path.join(root, 'src/b.ts'), 'staged\n'); git(root, 'add', 'src/b.ts');
    expect(run(root).status).not.toBe(0); expect(fs.existsSync(archive(root))).toBe(false);
  }, 60_000);
  it('development override: the archive holds the COMMITTED content, never the edited disk', () => {
    const root = repo(); fs.writeFileSync(path.join(root, 'src/b.ts'), 'export const b = 999;\n');
    const r = run(root, { SHRUGBIT_RELEASE_ALLOW_DIRTY: '1' });
    expect(r.status, r.stderr).toBe(0);
    expect(content(root, 'src/b.ts')).toBe('export const b = 2;\n');
  }, 60_000);
  it('override with a deleted file still comes from the commit (file present)', () => {
    const root = repo(); fs.rmSync(path.join(root, 'src/a.ts'));
    expect(run(root, { SHRUGBIT_RELEASE_ALLOW_DIRTY: '1' }).status).toBe(0);
    expect(content(root, 'src/a.ts')).toBe('export const a = 1;\n');
  }, 60_000);
});
