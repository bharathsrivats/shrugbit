// Runs the real `sh scripts/package-release.sh`
// (it writes build/release/, which git ignores), unpacks the archive into a temporary folder, and reads every file in it
// and every file `git ls-files` names, with their names: the home folder's path, the account name (`id -un`), the git
// identity's email and name, the machine's host name, and email addresses outside the example domains.
// A found value is never printed: only its first two characters and its length, with counts and file names.
// The personal values are read from this machine when the test runs; none is written in this file.
import { describe, it, expect, beforeAll } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { masked } from './helpers.js';

const ROOT = path.join(__dirname, '..', '..');
const run = (cmd: string, args: string[], cwd = ROOT) => { try { return execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; } };
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The values that name this person or this machine, read now. Short or generic ones are left out (they would match ordinary words). */
function personal(): Array<{ what: string; re: RegExp; value: string }> {
  const out: Array<{ what: string; re: RegExp; value: string }> = [];
  const add = (what: string, value: string, word = true) => { if (value && value.length >= 4) out.push({ what, value, re: new RegExp(word ? `(?<![A-Za-z0-9])${esc(value)}(?![A-Za-z0-9])` : esc(value), 'gi') }); };
  add('home folder path', os.homedir(), false);
  // A GitHub runner's account is the ordinary word "runner", which names nobody and stands in many files.
  const account = run('id', ['-un']);
  if (!(process.env.GITHUB_ACTIONS && account === 'runner')) add('account name (id -un)', account);
  const host = os.hostname();
  add('host name', host);
  const short = host.replace(/\.(local|lan|home)$/i, '').split('.')[0];
  if (short !== host) add('host name (short)', short);
  add('computer name', run('scutil', ['--get', 'ComputerName']));
  add('local host name', run('scutil', ['--get', 'LocalHostName']));
  add('git email', run('git', ['config', 'user.email']), false);
  add('git name', run('git', ['config', 'user.name']), false);
  const seen = new Set<string>();
  return out.filter(p => { const k = p.value.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
}

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
const exampleDomain = (d: string) => /(^|\.)(example|test|invalid|localhost)$/i.test(d) || /(^|\.)example\.(com|org|net)$/i.test(d);

/**
 * The owner's public byline, by a design decision: the licensor and copyright lines of LICENSE and NOTICE, the author
 * names in CITATION.cff, the README's credit and citation lines, and the whitepaper's author line carry his name by design (the clean
 * export's scan, scripts/clean-scan.mjs, allows the same lines). Only those exact lines are set aside, and only for the name values;
 * the home path, host names, the git email and any other place the name appears still fail.
 */
const NAME_KINDS = new Set(['account name (id -un)', 'git name']);
function bylineLine(file: string, line: string): boolean {
  const t = line.trim();
  const base = file.replace(/^shrugbit-[^/]+\//, '').replace(/^publish\/clean\//, '');
  if ((base === 'LICENSE' || base === 'NOTICE') && /^(?:Licensor:|(?:Required Notice: )?Copyright \([cC]\) 20\d\d)/.test(t)) return true;
  if (base === 'CITATION.cff' && /^(?:-\s*)?(?:given-names|family-names):/.test(t)) return true;
  if (base === 'README.md' && (/^Conceived, designed and built by [A-Z][a-z]+ [A-Z][a-z]+\.$/.test(t) || /^Cite: /.test(t))) return true;
  if (base === 'docs/WHITEPAPER.md' && /^[A-Z][a-z]+ [A-Z][a-z]+$/.test(t)) return true;
  return false;
}
function withoutByline(file: string, text: string): string { return text.split('\n').filter(l => !bylineLine(file, l)).join('\n'); }
/** The exact byline lines of the tracked files, to set aside in the archive's raw bytes. */
function bylineLines(): string[] {
  const out: string[] = [];
  for (const name of run('git', ['ls-files', '-z']).split('\0').filter(Boolean)) {
    if (!/(^|\/)(LICENSE|NOTICE|CITATION\.cff|README\.md|WHITEPAPER\.md)$/.test(name)) continue;
    try { for (const l of fs.readFileSync(path.join(ROOT, name), 'utf8').split('\n')) if (l.trim() && bylineLine(name, l)) out.push(l); } catch { /* absent */ }
  }
  return out;
}

type Finding = { what: string; file: string; count: number; value: string };
/** Every file under `dir` (or the given list), read as text, with its own path checked too. */
function scan(files: Array<{ name: string; abs: string }>, values: ReturnType<typeof personal>): { findings: Finding[]; emails: Finding[]; files: number } {
  const findings: Finding[] = [];
  const emails: Finding[] = [];
  let n = 0;
  for (const f of files) {
    let text = '';
    try { const st = fs.lstatSync(f.abs); if (!st.isFile()) continue; text = fs.readFileSync(f.abs).toString('latin1'); } catch { continue; }
    n++;
    const both = `${f.name}\n${text}`;
    const bothNoByline = `${f.name}\n${withoutByline(f.name, text)}`;
    for (const v of values) { const c = (NAME_KINDS.has(v.what) ? bothNoByline : both).match(v.re)?.length ?? 0; if (c) findings.push({ what: v.what, file: f.name, count: c, value: v.value }); }
    const perFile = new Map<string, number>();
    for (const m of both.matchAll(EMAIL)) { const d = m[0].split('@')[1]; if (!exampleDomain(d)) perFile.set(m[0].toLowerCase(), (perFile.get(m[0].toLowerCase()) ?? 0) + 1); }
    for (const [value, count] of perFile) emails.push({ what: 'email outside the example domains', file: f.name, count, value });
  }
  return { findings, emails, files: n };
}
function walk(dir: string, base = dir): Array<{ name: string; abs: string }> {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const abs = path.join(dir, e.name);
    return e.isDirectory() ? walk(abs, base) : [{ name: path.relative(base, abs), abs }];
  });
}
const summary = (label: string, r: ReturnType<typeof scan>) => {
  const by = new Map<string, Finding[]>();
  for (const f of [...r.findings, ...r.emails]) by.set(f.what, [...(by.get(f.what) ?? []), f]);
  const lines = [`area 5, ${label}: ${r.files} files read`];
  for (const [what, fs_] of by) {
    const values = [...new Set(fs_.map(f => f.value))];
    const files = [...new Set(fs_.map(f => f.file))];
    lines.push(`  ${what}: ${fs_.reduce((s, f) => s + f.count, 0)} occurrences of ${values.length} value(s) [${values.map(masked).join('; ')}] in ${files.length} file(s): ${files.join(', ')}`);
  }
  if (by.size === 0) lines.push('  nothing found');
  console.log(lines.join('\n'));
};

describe('5. personal data in what would be published', () => {
  let values: ReturnType<typeof personal>;
  let unpacked = '';
  let archivePath = '';
  beforeAll(() => {
    values = personal();
    const r = spawnSync('sh', [path.join(ROOT, 'scripts', 'package-release.sh')], { cwd: ROOT, encoding: 'utf8', timeout: 240_000, env: { ...process.env, SHRUGBIT_RELEASE_ALLOW_DIRTY: '1' } }); // development tree: the script still cuts from the commit
    expect(r.status, `${r.stdout}${r.stderr}`).toBe(0);
    const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version as string;
    unpacked = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-verify-release-'));
    archivePath = path.join(ROOT, 'build', 'release', `shrugbit-${version}.tar.gz`);
    execFileSync('tar', ['-xzf', archivePath, '-C', unpacked]);
  }, 300_000);

  it('the personal values to look for were read from this machine (so a clean result is not an empty search)', () => {
    const kinds = values.map(v => v.what);
    console.log(`area 5: looking for ${values.length} values: ${values.map(v => `${v.what} ${masked(v.value)}`).join('; ')}`);
    expect(kinds).toContain('home folder path');
    if (!process.env.GITHUB_ACTIONS) expect(kinds).toContain('account name (id -un)');
    expect(kinds.some(k => k.startsWith('host name') || k.includes('computer name'))).toBe(true);
  });

  it('the release archive holds no home folder path, account name, git identity or host name', () => {
    const r = scan(walk(unpacked), values);
    summary('the release archive', r);
    expect(r.files).toBeGreaterThan(300);
    expect(r.findings.map(f => `${f.what}: ${f.file} (${f.count})`)).toEqual([]);
  });

  it('the archive\'s own bytes (gzip header, every tar header: names, owners, groups, times) hold none of them either', () => {
    const gz = fs.readFileSync(archivePath);
    expect(gz[3] & 0x08, 'the gzip header names no file').toBe(0);
    const tar = zlib.gunzipSync(gz);
    const text = tar.toString('latin1');
    let textNoByline = text;
    for (const l of bylineLines()) textNoByline = textNoByline.split(l).join('');
    const found = values.filter(v => { v.re.lastIndex = 0; const hit = v.re.test(NAME_KINDS.has(v.what) ? textNoByline : text); v.re.lastIndex = 0; return hit; }).map(v => v.what);
    // Owner and group names in every ustar header (bytes 265 to 328) are empty.
    const owners = new Set<string>();
    // Walk the real headers one after another, skipping each file's content by its size: scanning every 512-byte block for the word
    // would also read a file's own text that happens to put "ustar" at that offset (this test's own comment did).
    for (let off = 0; off + 512 <= tar.length;) {
      const h = tar.subarray(off, off + 512);
      if (h.every(b => b === 0)) break;
      const size = parseInt(h.subarray(124, 136).toString('latin1').replace(/\0.*$/s, '').trim() || '0', 8);
      if (h.subarray(257, 262).toString('latin1') === 'ustar') owners.add(`${h.subarray(265, 297).toString('latin1').replace(/\0+$/, '')}:${h.subarray(297, 329).toString('latin1').replace(/\0+$/, '')}`);
      off += 512 + Math.ceil(size / 512) * 512;
    }
    console.log(`area 5, the archive's raw bytes: ${tar.length} bytes; personal values found: ${found.length}; owner:group names in the headers: ${[...owners].map(o => (o === ':' ? '(empty)' : masked(o))).join(', ')}`);
    expect(found).toEqual([]);
    expect([...owners]).toEqual([':']);
  });

  it('the files git tracks hold no home folder path, account name, git identity or host name', () => {
    const list = run('git', ['ls-files', '-z']).split('\0').filter(Boolean).map(name => ({ name, abs: path.join(ROOT, name) }));
    const r = scan(list, values);
    summary('git ls-files', r);
    expect(r.files).toBeGreaterThan(300);
    expect(r.findings.map(f => `${f.what}: ${f.file} (${f.count})`)).toEqual([]);
  });

  // scripts/package-release.sh: "The archive holds the source, the lockfile and the deploy kit; not node_modules, builds,
  // demo data or test results." It archives the working folder minus a fixed list, so files git ignores because they "may
  // hold personal data" (.gitignore: local vaults *.sbv, sim.json, determinism-results/, *.log.env) go into the archive
  // when they are present. The release workflow builds from a clean checkout, where they are absent; a person running the
  // script on their own Mac (as this test, and the docs' reproducible-build check, do) gets them in. P2.
  it('a file git ignores as personal or test output (.env, *.sbv, sim.json, determinism-results/, *.log) is not in the archive (P2)', () => {
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-verify-release-copy-'));
    for (const name of run('git', ['ls-files', '-z']).split('\0').filter(Boolean)) {
      const from = path.join(ROOT, name);
      if (!fs.existsSync(from)) continue;
      fs.mkdirSync(path.dirname(path.join(copy, name)), { recursive: true });
      fs.copyFileSync(from, path.join(copy, name));
    }
    const planted = ['.env', 'my-vault.sbv', 'sim.json', 'determinism-results/run.json', 'serve.log', '.env.local'];
    for (const p of planted) { fs.mkdirSync(path.dirname(path.join(copy, p)), { recursive: true }); fs.writeFileSync(path.join(copy, p), 'SAMPLE_ONLY=planted by the verification test\n'); }
    // A real checkout of the copy, as the release is built: until package-release.sh refused a folder with no tracked
    // files, this test packaged a plain folder, got an EMPTY archive and passed because nothing at all was inside it.
    const git = (args: string[]) => execFileSync('git', args, { cwd: copy, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 'test', GIT_AUTHOR_EMAIL: 'test@example.invalid', GIT_COMMITTER_NAME: 'test', GIT_COMMITTER_EMAIL: 'test@example.invalid' } });
    git(['init', '-q']);
    // Git's own background housekeeping (gc --auto, started by a commit) can still be writing into the copy when it is removed, and under load
    // it outlasted every retry (ENOTEMPTY in rounds 54 and 56): it is switched off for this throwaway repository.
    git(['config', 'gc.auto', '0']); git(['config', 'maintenance.auto', 'false']);
    git(['add', '-A']); git(['commit', '-q', '-m', 'copy']);
    const r = spawnSync('sh', [path.join(copy, 'scripts', 'package-release.sh')], { cwd: copy, encoding: 'utf8', timeout: 240_000 });
    expect(r.status, `${r.stdout}${r.stderr}`).toBe(0);
    const archive = fs.readdirSync(path.join(copy, 'build', 'release')).find(f => f.endsWith('.tar.gz'))!;
    const entries = execFileSync('tar', ['-tzf', path.join(copy, 'build', 'release', archive)], { encoding: 'utf8' }).split('\n').map(e => e.replace(/^[^/]+\//, ''));
    expect(entries.filter(e => e.startsWith('src/')).length, 'the archive holds the product').toBeGreaterThan(50);
    const inside = planted.filter(p => entries.includes(p));
    console.log(`area 5: files git ignores that went into the archive: ${inside.length} of ${planted.length} (${inside.join(', ')})`);
    // What this test checks is the list above, so it is asserted first. Removing the copy is housekeeping and is best effort: a process
    // of the build can still be writing into it (with retries of 2 and then 20 seconds
    // that did not help); the run's own temporary folder is removed whole when the run ends (tests/helpers/global-setup.ts).
    expect(inside).toEqual([]);
    try { fs.rmSync(copy, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { /* removed with the run's folder */ }
  }, 300_000);
});
