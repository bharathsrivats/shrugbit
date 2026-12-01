// Internal working notes and workspace paths stay out of what is published (2026-11-28). The project manager's folder (pm/, at any
// depth) is never exported, and no exported file names the workspace folder those notes are written in. The workspace folder's name
// is put together here from two halves, so this file, which ships, does not contain it.
import { describe, it, expect, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const REPO = path.resolve(__dirname, '..');
const WORKSPACE = 'axi' + 'om-runs';
const dirs: string[] = [];
afterAll(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const git = (cwd: string, ...a: string[]) => spawnSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...a], { cwd, encoding: 'utf8' });
/** The list scripts/package-release.sh archives and scripts/publish-check.sh checks, taken from the shared rules in `root`. */
function exported(root: string): string[] {
  const r = spawnSync('sh', ['-c', '. scripts/export-rules.sh; exported_files'], { cwd: root, encoding: 'utf8' });
  expect(r.status, r.stderr).toBe(0);
  return r.stdout.split('\n').filter(Boolean);
}

describe('internal notes are not exported', () => {
  it('nothing under a pm/ folder is exported, at any depth; look-alike names still are (temporary repository)', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-export-pm-')); dirs.push(root);
    const out = ['pm/LEDGER.md', 'pm/reconcile/note with space.md', 'pm/a/b/c/d.json', 'docs/pm/notes.md'];
    const kept = ['README.md', 'src/pm.ts', 'docs/pm.md', 'npm/x.md', 'pmx/y.md'];
    for (const f of [...out, ...kept]) { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), 'x\n'); }
    fs.mkdirSync(path.join(root, 'scripts'), { recursive: true });
    fs.copyFileSync(path.join(REPO, 'scripts/export-rules.sh'), path.join(root, 'scripts/export-rules.sh'));
    git(root, 'init', '-q'); git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'first');
    const list = exported(root);
    for (const f of kept) expect(list, f).toContain(f);
    expect(list.filter(f => out.includes(f))).toEqual([]);
  });
  it('this repository exports nothing under pm/', () => {
    const list = exported(REPO);
    expect(list).toContain('README.md');
    expect(list.filter(f => /(^|\/)pm\//.test(f))).toEqual([]);
  });
  it('no exported file of this repository names the internal workspace folder', () => {
    const named = exported(REPO).filter(f => fs.existsSync(path.join(REPO, f)) && fs.readFileSync(path.join(REPO, f), 'latin1').toLowerCase().includes(WORKSPACE));
    expect(named).toEqual([]);
  });
});
