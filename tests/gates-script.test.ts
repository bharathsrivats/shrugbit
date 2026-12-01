// The release gates runner (scripts/gates.sh, 2026-10-29): it parses, explains itself, needs a folder for its logs, and
// refuses to run on battery (a round once lost a gate when the Mac slept on battery). It never runs a gate here.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';

const REPO = path.resolve(import.meta.dirname, '..');
const SCRIPT = path.join(REPO, 'scripts/gates.sh');
const PREP = path.join(REPO, 'scripts/gate-prep.sh');
const prep = (env: Record<string, string> = {}, args: string[] = []) => {
  const r = spawnSync('sh', [PREP, ...args], { encoding: 'utf8', env: { ...process.env, ...env }, timeout: 30_000 });
  const kv: Record<string, string> = {};
  for (const l of r.stdout.split('\n')) { const m = /^([a-z_]+)=(.*)$/.exec(l); if (m) kv[m[1]] = m[2]; }
  return { status: r.status, kv, out: r.stdout };
};
const onMains = spawnSync('sh', ['-c', 'pmset -g batt 2>/dev/null | grep -q "AC Power"']).status === 0;
const run = (args: string[], env: Record<string, string> = {}) => spawnSync('sh', [SCRIPT, ...args], { encoding: 'utf8', env: { ...process.env, ...env }, timeout: 20_000 });

/** A test or gate run on this Mac that is not an ancestor of this test, read from `ps` by the test itself. */
function otherRunSeen(): boolean {
  const rows = execFileSync('ps', ['-axo', 'pid=,ppid=,command='], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }).split('\n')
    .map(l => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(l)).filter(Boolean).map(m => ({ pid: Number(m![1]), ppid: Number(m![2]), cmd: m![3] }));
  const mine = new Set<number>();
  for (let p: number | undefined = process.pid; p && p > 1 && !mine.has(p); p = rows.find(r => r.pid === p)?.ppid) mine.add(p);
  return rows.some(r => !mine.has(r.pid) && /vitest run|scripts\/gates\.sh|determinism-matrix/.test(r.cmd));
}

describe('scripts/gates.sh', () => {
  it('parses, and is what `npm run gates` runs', () => {
    expect(spawnSync('sh', ['-n', SCRIPT]).status).toBe(0);
    expect(JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8')).scripts.gates).toBe('sh scripts/gates.sh');
  });

  it('--help explains it and runs nothing', () => {
    const r = run(['--help']);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('Usage: sh scripts/gates.sh --out <folder> [--quick]');
  });

  it('needs a folder for its logs, and refuses unknown options', () => {
    expect(run([]).status).toBe(2);
    expect(run(['--out']).status).toBe(2);
    expect(run(['--out', 'x', '--fast']).status).toBe(2);
  });

  it('refuses on battery, and says so in SUMMARY.txt', () => {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-gates-'));
    try {
      const r = run(['--out', out], { SHRUGBIT_GATES_POWER: 'battery' });
      expect(r.status).toBe(2);
      expect(fs.readFileSync(path.join(out, 'SUMMARY.txt'), 'utf8')).toMatch(/^refused .*: on battery; plug in and run again/);
      expect(fs.readdirSync(out)).toEqual(['SUMMARY.txt']);
    } finally { fs.rmSync(out, { recursive: true, force: true }); }
  });

  it('on battery runs only with --on-battery and at least 60%, and records the level', () => {
    const low = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-gates-'));
    const ok = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-gates-'));
    try {
      const r1 = run(['--out', low, '--on-battery', '--dry-run'], { SHRUGBIT_GATES_POWER: 'battery', SHRUGBIT_GATES_BATTERY: '40' });
      expect(r1.status).toBe(2);
      expect(fs.readFileSync(path.join(low, 'SUMMARY.txt'), 'utf8')).toMatch(/^refused .*: on battery at 40%; --on-battery needs at least 60%/);
      const r2 = run(['--out', ok, '--on-battery', '--dry-run'], { SHRUGBIT_GATES_POWER: 'battery', SHRUGBIT_GATES_BATTERY: '90' });
      const summary = fs.readFileSync(path.join(ok, 'SUMMARY.txt'), 'utf8');
      expect(summary).not.toMatch(/on battery; plug in/);
      if (r2.status === 0) expect(summary).toContain('power: on battery, 90% at the start (--on-battery)');
      const r3 = run(['--out', ok, '--on-battery', '--dry-run'], { SHRUGBIT_GATES_POWER: 'battery', SHRUGBIT_GATES_BATTERY: 'x' });
      expect(r3.status).toBe(2);
    } finally { fs.rmSync(low, { recursive: true, force: true }); fs.rmSync(ok, { recursive: true, force: true }); }
  });

  it('runs every gate the release needs, and marks the ones --quick skips as skipped, never as passed', () => {
    const text = fs.readFileSync(SCRIPT, 'utf8');
    for (const g of ['types', 'suite', 'sim', 'crash-self-check', 'life', 'license', 'audit', 'conformance', 'demo-journey']) expect(text).toMatch(new RegExp(`^gate ${g} `, 'm'));
    for (const g of ['crash-points', 'determinism', 'reproducible', 'stress-quick', 'fresh-install']) expect(text).toMatch(new RegExp(`^slow ${g} `, 'm'));
    expect(text).toContain('skipped (--quick)');
    expect(text).not.toMatch(/\/Users\//);
  });

  it('sizes the suite to the machine instead of a fixed three workers', () => {
    const text = fs.readFileSync(SCRIPT, 'utf8');
    expect(text).toContain('vitest run --maxWorkers="$WORKERS" --minWorkers=1');
    expect(text).not.toMatch(/--maxWorkers=\d/);
  });

  it('records the tree at the start and the end, and marks a round whose tree moved as failed', () => {
    const text = fs.readFileSync(SCRIPT, 'utf8');
    expect(text).toContain('tree at start: $TREE0');
    expect(text).toContain('CHANGED during the round');
    expect(text).toMatch(/FAILED="\$FAILED tree-changed"/);
  });
});

describe('scripts/gate-prep.sh (T43: the machine, as facts)', () => {
  it('parses, and prints the facts a round needs', () => {
    expect(spawnSync('sh', ['-n', PREP]).status).toBe(0);
    const { status, kv } = prep();
    expect(status).toBe(0);
    for (const k of ['cores', 'busy', 'workers', 'load', 'busy_names', 'power', 'other_runs', 'listeners', 'tree']) expect(kv[k], k).toBeDefined();
    expect(Number(kv.cores)).toBeGreaterThanOrEqual(1);
    expect(kv.tree).toMatch(/^[0-9a-f]{12}$/);
  });

  it('workers = cores - busy - 1, never below 2, whatever the machine is doing', () => {
    const { kv } = prep();
    expect(Number(kv.workers)).toBe(Math.max(2, Number(kv.cores) - Number(kv.busy) - 1));
  });

  it('an override can only claim MORE busy cores (fewer workers), never fewer', () => {
    const real = prep();
    const heavy = prep({ SHRUGBIT_GATES_BUSY: '99' });
    expect(Number(heavy.kv.busy)).toBe(99);
    expect(Number(heavy.kv.workers)).toBe(2);
    const light = prep({ SHRUGBIT_GATES_BUSY: '0' });
    expect(Number(light.kv.busy)).toBeGreaterThanOrEqual(0);
    expect(Number(light.kv.workers)).toBe(Math.max(2, Number(light.kv.cores) - Number(light.kv.busy) - 1));
    // zero does not push the count below what the machine really shows (a second sample, so allow the machine to have moved a little)
    expect(Number(light.kv.busy)).toBeGreaterThanOrEqual(Math.max(0, Number(real.kv.busy) - 4));
  });

  it('says what it sees of another run, and names no path and no command line', () => {
    const { kv, out } = prep({ SHRUGBIT_GATES_FAKE_RUNNING: '1' });
    expect(kv.other_runs.split(',')).toContain('fake');
    expect(out).not.toMatch(/\/Users\/|\/var\/|\.ts\b|--/);
  });

  it('the tree hash moves when a changed file moves and stays when nothing does', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-tree-'));
    try {
      fs.mkdirSync(path.join(dir, 'scripts'));
      fs.copyFileSync(PREP, path.join(dir, 'scripts/gate-prep.sh'));
      const git = (...a: string[]) => spawnSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { encoding: 'utf8' });
      git('init', '-q'); fs.writeFileSync(path.join(dir, 'a.txt'), 'one'); git('add', 'a.txt', 'scripts/gate-prep.sh'); git('commit', '-q', '-m', 'x');
      const hash = () => spawnSync('sh', [path.join(dir, 'scripts/gate-prep.sh'), '--tree-only'], { encoding: 'utf8' }).stdout.trim();
      const clean = hash();
      expect(clean).toMatch(/^[0-9a-f]{12}$/);
      expect(hash()).toBe(clean);
      fs.writeFileSync(path.join(dir, 'a.txt'), 'two, longer');
      const edited = hash();
      expect(edited).not.toBe(clean);
      expect(hash()).toBe(edited);
      fs.writeFileSync(path.join(dir, 'b.txt'), 'new file');
      expect(hash()).not.toBe(edited);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  it.skipIf(!onMains)('gates.sh --dry-run on mains: the guards run, the machine facts and the tree are written, no gate runs', ctx => {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-gates-'));
    try {
      const r = run(['--out', out, '--dry-run']);
      const sum = fs.readFileSync(path.join(out, 'SUMMARY.txt'), 'utf8');
      // Someone else's test run on this Mac makes the script refuse, as it should: this cell then has nothing to check.
      // Skipped only when this test finds that other run itself: a script that wrongly reports one still fails here (second referee).
      if (r.status === 2 && /another run is going on this Mac/.test(sum) && otherRunSeen()) ctx.skip();
      expect(r.status).toBe(0);
      expect(sum).toMatch(/^machine: cores \d+, busy \d+ \(.*\), suite workers \d+, power AC, load at start /m);
      expect(sum).toMatch(/^tree at start: [0-9a-f]{12}$/m);
      expect(sum).toContain('dry run: the guards and the machine facts only; no gate was run');
      expect(fs.readdirSync(out)).toEqual(['SUMMARY.txt']);
    } finally { fs.rmSync(out, { recursive: true, force: true }); }
  });

  it.skipIf(!onMains)('gates.sh refuses a round while another test or gate run is going, and says so', () => {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-gates-'));
    try {
      const r = run(['--out', out, '--dry-run'], { SHRUGBIT_GATES_FAKE_RUNNING: '1' });
      expect(r.status).toBe(2);
      expect(fs.readFileSync(path.join(out, 'SUMMARY.txt'), 'utf8')).toMatch(/^refused .*: another run is going on this Mac \((?:\w+,)*fake\)/);
      expect(fs.readdirSync(out)).toEqual(['SUMMARY.txt']);
    } finally { fs.rmSync(out, { recursive: true, force: true }); }
  });
});
