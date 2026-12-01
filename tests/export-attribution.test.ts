// The public archive leaves out the files that exist only for the tools that built the project, and removes any author-model field from
// the benchmark set files in the exported copy only (2026-11-14). Real runs of scripts/package-release.sh: one in a small temporary
// repository with a planted field (so the strip is seen at work), one on this repository (so the real archive is listed).
// The names of the tool's files are put together here from two halves, so this file, which ships, does not contain them.
import { describe, it, expect, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const REPO = path.resolve(__dirname, '..');
const C = 'Clau' + 'de';
const INSTRUCTIONS = 'CLAUD' + 'E.md', FOLDER = '.' + C.toLowerCase(), WORKFLOW = `.github/workflows/${C.toLowerCase()}.yml`;
const dirs: string[] = [];
afterAll(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const sha = (f: string) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const git = (cwd: string, ...a: string[]) => spawnSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...a], { cwd, encoding: 'utf8' });
const tmp = (p: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); dirs.push(d); return d; };

/** Runs the release script in `root` and returns the names in the archive and a folder with it unpacked. */
function build(root: string) {
  // This repository may have uncommitted work while it is developed: the script then still cuts from the commit. Scratch repositories are clean.
  const dev: Record<string, string> = root === REPO ? { SHRUGBIT_RELEASE_ALLOW_DIRTY: '1' } : {};
  const r = spawnSync('sh', ['scripts/package-release.sh'], { cwd: root, encoding: 'utf8', env: { ...process.env, SOURCE_DATE_EPOCH: '1760000000', ...dev } });
  expect(r.status, `${r.stdout}${r.stderr}`).toBe(0);
  const newest = (n: string) => fs.statSync(path.join(root, 'build/release', n)).mtimeMs;
  const archive = fs.readdirSync(path.join(root, 'build/release')).filter(n => n.endsWith('.tar.gz')).sort((a, b) => newest(b) - newest(a))[0];
  const out = tmp('shrugbit-export-unpacked-');
  expect(spawnSync('tar', ['-xzf', path.join(root, 'build/release', archive), '-C', out]).status).toBe(0);
  const top = fs.readdirSync(out)[0];
  const names: string[] = [];
  const walk = (d: string) => { for (const e of fs.readdirSync(path.join(out, top, d), { withFileTypes: true })) { const rel = d ? `${d}/${e.name}` : e.name; if (e.isDirectory()) walk(rel); else names.push(rel); } };
  walk('');
  return { names, dir: path.join(out, top) };
}

const SET_WITH_FIELD = { author: 'a model', model: 'a model name', person: 'P', rules: 'R', pairs: [], tags: [{ id: 't', name: 'T' }], items: [{ title: 'x', text: 'a sentence', facet: 'f', kind: 'clear', tags: ['t'] }] };
const SET_CLEAN = { person: 'P', rules: 'R', pairs: [], tags: [], items: [{ title: 'y', text: 'another', facet: 'f', kind: 'clear', tags: [] }] };

function smallRepo() {
  const root = tmp('shrugbit-export-repo-');
  const put = (f: string, c: string) => { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), c); };
  put('package.json', '{"name":"x","version":"0.0.1"}\n');
  put('README.md', 'x\n'); put('src/a.ts', 'export const a = 1;\n');
  put('.github/workflows/ci.yml', 'name: ci\n');
  put(INSTRUCTIONS, 'instructions\n'); put(WORKFLOW, 'name: helper\n');
  put(`${FOLDER}/skills/x/SKILL.md`, 'a shortcut\n'); put(`${FOLDER}/launch.json`, '{}\n'); put(`docs/${INSTRUCTIONS}`, 'a nested one\n');
  put('Start Shrugbit demo.command', '#!/bin/sh\n');
  const withField = JSON.stringify(SET_WITH_FIELD, null, 1) + '\n', clean = JSON.stringify(SET_CLEAN, null, 1) + '\n';
  put('bench/sets/tags-v1.json', withField); put('bench/sets/tags-v1.sha256', `${crypto.createHash('sha256').update(withField).digest('hex')}  tags-v1.json\n`);
  put('bench/sets/tags-v2.json', clean); put('bench/sets/tags-v2.sha256', `${crypto.createHash('sha256').update(clean).digest('hex')}  tags-v2.json\n`);
  fs.mkdirSync(path.join(root, 'scripts'));
  for (const f of ['package-release.sh', 'export-rules.sh', 'export-filter.mjs']) if (fs.existsSync(path.join(REPO, 'scripts', f))) fs.copyFileSync(path.join(REPO, 'scripts', f), path.join(root, 'scripts', f));
  git(root, 'init', '-q'); git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'first');
  return root;
}

describe('the release archive leaves out the build tool\'s files and strips the author-model field (temporary repository)', () => {
  const root = smallRepo();
  const before = { v1: sha(path.join(root, 'bench/sets/tags-v1.json')), v1sha: sha(path.join(root, 'bench/sets/tags-v1.sha256')), v2: sha(path.join(root, 'bench/sets/tags-v2.json')) };
  const { names, dir } = build(root);
  it('(control) ordinary files, the other workflow and a file with a space in its name are in the archive', () => {
    for (const f of ['README.md', 'src/a.ts', '.github/workflows/ci.yml', 'Start Shrugbit demo.command', 'package.json']) expect(names, f).toContain(f);
  });
  it('the tool\'s instruction file (also nested), its folder and its repository workflow are not in the archive', () => {
    for (const f of [INSTRUCTIONS, `docs/${INSTRUCTIONS}`, WORKFLOW]) expect(names, f).not.toContain(f);
    expect(names.filter(n => n.startsWith(FOLDER) || n.includes(`/${FOLDER}/`))).toEqual([]);
    expect(names.filter(n => new RegExp(C, 'i').test(n))).toEqual([]);
  });
  it('a set file with an author-model field loses it in the archive, keeps its items, and its exported hash file matches the exported bytes', () => {
    const exported = JSON.parse(fs.readFileSync(path.join(dir, 'bench/sets/tags-v1.json'), 'utf8'));
    expect(Object.keys(exported)).not.toContain('author');
    expect(Object.keys(exported)).not.toContain('model');
    expect(exported.items).toEqual(SET_WITH_FIELD.items);
    expect(exported.person).toBe('P');
    expect(fs.readFileSync(path.join(dir, 'bench/sets/tags-v1.sha256'), 'utf8')).toBe(`${sha(path.join(dir, 'bench/sets/tags-v1.json'))}  tags-v1.json\n`);
  });
  it('the repository\'s set file and its hash file are byte for byte what they were, and still match each other', () => {
    expect(sha(path.join(root, 'bench/sets/tags-v1.json'))).toBe(before.v1);
    expect(sha(path.join(root, 'bench/sets/tags-v1.sha256'))).toBe(before.v1sha);
    expect(fs.readFileSync(path.join(root, 'bench/sets/tags-v1.sha256'), 'utf8').split(' ')[0]).toBe(sha(path.join(root, 'bench/sets/tags-v1.json')));
    expect(JSON.parse(fs.readFileSync(path.join(root, 'bench/sets/tags-v1.json'), 'utf8')).author).toBe('a model');
  });
  it('a set file with no such field is in the archive byte for byte', () => {
    expect(sha(path.join(dir, 'bench/sets/tags-v2.json'))).toBe(before.v2);
  });
});

describe('the release archive of this repository (real run)', () => {
  const { names, dir } = build(REPO);
  const tracked = spawnSync('git', ['ls-files'], { cwd: REPO, encoding: 'utf8' }).stdout.split('\n').filter(Boolean);
  it('holds none of the build tool\'s files', () => {
    expect(names).not.toContain(INSTRUCTIONS);
    expect(names).not.toContain(WORKFLOW);
    expect(names.filter(n => n.startsWith(FOLDER + '/'))).toEqual([]);
    expect(names.filter(n => /(^|\/)CLAUD[E]\.md$/.test(n))).toEqual([]);
  });
  it('holds every other tracked file (nothing else is dropped)', () => {
    // The project manager's notes (pm/, 2026-11-28) are internal too: left out, and checked to be left out.
    const notes = (f: string) => /(^|\/)pm\//.test(f);
    const want = tracked.filter(f => f !== INSTRUCTIONS && f !== WORKFLOW && !f.startsWith(FOLDER + '/') && !notes(f) && fs.existsSync(path.join(REPO, f)));
    expect(want.filter(f => !names.includes(f))).toEqual([]);
    expect(names.filter(notes)).toEqual([]);
  });
  it('every locked benchmark set and its hash file is in the archive and still matches its recorded SHA-256, and the repository copy is unchanged', () => {
    const sets = tracked.filter(f => /^bench\/sets\/.+\.json$/.test(f));
    expect(sets.length).toBeGreaterThan(3);
    for (const f of sets) {
      expect(sha(path.join(dir, f)), f).toBe(sha(path.join(REPO, f)));
      const h = f.replace(/\.json$/, '.sha256');
      if (tracked.includes(h)) expect(fs.readFileSync(path.join(REPO, h), 'utf8').split(' ')[0], h).toBe(sha(path.join(REPO, f)));
    }
  });
  it('the locked profile set names its labeller in the repository (unchanged, still matching profile-v4.sha256) and not in the archive, whose hash file matches the archive\'s copy', () => {
    const f = 'scripts/bench-profile-intents-v4.ts', h = 'bench/sets/profile-v4.sha256';
    expect(fs.readFileSync(path.join(REPO, h), 'utf8').split(' ')[0]).toBe(sha(path.join(REPO, f)));
    expect(fs.readFileSync(path.join(REPO, f), 'utf8')).toMatch(/labell?er \(\w+( \w+)?\)/);
    expect(fs.readFileSync(path.join(dir, f), 'utf8')).toContain('(an AI agent)');
    expect(fs.readFileSync(path.join(dir, f), 'utf8')).not.toMatch(new RegExp(`labell?er \\(${C}\\)`));
    expect(fs.readFileSync(path.join(dir, h), 'utf8')).toBe(`${sha(path.join(dir, f))}  ${f}\n`);
  });
  it('no set file carries a field that names who or what wrote it, in the repository or in the archive', () => {
    for (const f of tracked.filter(f => /^bench\/sets\/.+\.json$/.test(f))) {
      const j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
      if (j && typeof j === 'object' && !Array.isArray(j)) expect(Object.keys(j).filter(k => /^(author|authors|writer|written_?by|model|author_?model|generated_?by)$/i.test(k)), f).toEqual([]);
    }
  });
}, 600_000);
