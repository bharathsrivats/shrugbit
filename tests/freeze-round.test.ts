// scripts/freeze-round.sh runs a gate round on one exact commit in its own detached copy and writes EVIDENCE.json.
// A stand-in gates.sh (which writes a SUMMARY.txt like the real one) lets this run in seconds.
import { describe, it, expect } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SCRIPT = fs.readFileSync(path.resolve(__dirname, '../scripts/freeze-round.sh'), 'utf8');
const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...a], { cwd, encoding: 'utf8' }).trim();

function repo(stubGates: string) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-freeze-'));
  const src = path.join(base, 'src');
  fs.mkdirSync(path.join(src, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(src, 'scripts/freeze-round.sh'), SCRIPT);
  fs.writeFileSync(path.join(src, 'scripts/gates.sh'), stubGates);
  fs.writeFileSync(path.join(src, 'a.txt'), 'one');
  git(src, 'init', '-q'); git(src, 'add', '-A'); git(src, 'commit', '-qm', 'first');
  return { base, src, commit: git(src, 'rev-parse', 'HEAD') };
}
const stub = (lines: string[], code = 0) => `#!/bin/sh\nOUT=$2\n{\n${lines.map(l => `echo "${l}"`).join('\n')}\n} > "$OUT/SUMMARY.txt"\nexit ${code}\n`;

describe('freeze-round.sh', () => {
  it('runs in a detached copy at the commit and records the commit, the tree and each gate', () => {
    const r = repo(stub(['types: exit 0 in 2 s', 'suite: exit 0 in 700 s', 'determinism: skipped (--quick)', 'overall: PASS']));
    const out = path.join(r.base, 'out');
    const p = spawnSync('sh', [path.join(r.src, 'scripts/freeze-round.sh'), r.commit, out], { encoding: 'utf8' });
    expect(p.status, p.stderr).toBe(0);
    const ev = JSON.parse(fs.readFileSync(path.join(out, 'EVIDENCE.json'), 'utf8'));
    expect(ev._type).toBe('https://in-toto.io/Statement/v1');
    expect(ev.subject[0].digest.sha1).toBe(r.commit);
    expect(ev.subject[1].digest.sha1).toBe(git(r.src, 'rev-parse', `${r.commit}^{tree}`));
    expect(ev.predicate.result).toBe('PASSED');
    expect(ev.predicate.gates.map((g: { name: string }) => g.name)).toEqual(['types', 'suite']);
    expect(ev.predicate.skipped).toEqual(['determinism']);
    expect(ev.predicate.runner.pinned).toBe(true);
  });
  it('a gate that failed makes the evidence FAILED, and an empty round is never PASSED', () => {
    const bad = repo(stub(['types: exit 0 in 2 s', 'suite: exit 1 in 700 s'], 1));
    const o1 = path.join(bad.base, 'out');
    expect(spawnSync('sh', [path.join(bad.src, 'scripts/freeze-round.sh'), bad.commit, o1]).status).toBe(1);
    expect(JSON.parse(fs.readFileSync(path.join(o1, 'EVIDENCE.json'), 'utf8')).predicate.result).toBe('FAILED');
    const none = repo(stub(['dry run: no gate was run']));
    const o2 = path.join(none.base, 'out');
    spawnSync('sh', [path.join(none.src, 'scripts/freeze-round.sh'), none.commit, o2]);
    expect(JSON.parse(fs.readFileSync(path.join(o2, 'EVIDENCE.json'), 'utf8')).predicate.result).toBe('FAILED');
  });
  it('a commit made in the shared checkout during the round does not change what was tested', () => {
    // The stand-in commits to the source checkout while "gates" run, as another thread did in round 46.
    const r = repo('#!/bin/sh\nOUT=$2\nSRC=$(git rev-parse --git-common-dir)/..\n(cd "$SRC" && echo two > a.txt && git -c user.name=t -c user.email=t@example.test commit -qam second)\necho "types: exit 0 in 1 s" > "$OUT/SUMMARY.txt"\ncat a.txt >> "$OUT/seen.txt"\nexit 0\n');
    const out = path.join(r.base, 'out');
    const p = spawnSync('sh', [path.join(r.src, 'scripts/freeze-round.sh'), r.commit, out], { encoding: 'utf8' });
    expect(p.status, p.stderr).toBe(0);
    expect(git(r.src, 'rev-parse', 'HEAD')).not.toBe(r.commit);
    const ev = JSON.parse(fs.readFileSync(path.join(out, 'EVIDENCE.json'), 'utf8'));
    expect(ev.subject[0].digest.sha1).toBe(r.commit);
    expect(ev.predicate.runner.headAtEnd).toBe(r.commit);
    expect(fs.readFileSync(path.join(out, 'seen.txt'), 'utf8').trim()).toBe('one');
  });
  it('refuses an unknown commit and a copy that already exists', () => {
    const r = repo(stub(['types: exit 0 in 1 s']));
    expect(spawnSync('sh', [path.join(r.src, 'scripts/freeze-round.sh'), 'nope', path.join(r.base, 'o')]).status).toBe(2);
    expect(spawnSync('sh', [path.join(r.src, 'scripts/freeze-round.sh'), r.commit, path.join(r.base, 'o')]).status).toBe(0);
    expect(spawnSync('sh', [path.join(r.src, 'scripts/freeze-round.sh'), r.commit, path.join(r.base, 'o2')]).status).toBe(2);
  });
});
