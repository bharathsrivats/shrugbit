// A lock file in a bad state (green audit A5-2, 2026-11-28). When `grants.json.lock` was a folder, a file this account cannot read, or a
// link to nothing, the shared lock helper (sentinel/chain.ts withFileLock) read it as "just released" on every turn and looped for ever,
// ignoring its 5 s limit: `shrugbit panic` never returned and the app it was meant to stop kept reading. Now every failure to take a lock
// ends within the limit with an error that says what is wrong (the write does not happen), and panic keeps its stop in the mark beside
// the list, which takes no lock, so the app is refused. Each run is a child process killed at 15 s, so this test cannot hang.
// Made-up data, a scratch home, no network.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { addItem } from '../src/context/vault.js';
import { authenticate, createGrant, loadGrants, pauseAllPending } from '../src/connect/grants.js';
import { ensureHome } from '../src/home.js';

const REPO = path.join(import.meta.dirname, '..');
const made: string[] = [];
afterAll(() => { for (const d of made) { try { fs.chmodSync(d, 0o700); } catch { /* gone */ } fs.rmSync(d, { recursive: true, force: true }); } });

type Run = { code: number | null; signal: NodeJS.Signals | null; out: string; ms: number };
function run(args: string[], env: Record<string, string>): Promise<Run> {
  return new Promise(resolve => {
    const t0 = Date.now();
    const c = spawn(process.execPath, ['--import', 'tsx', ...args], { cwd: REPO, env: { ...process.env, SHRUGBIT_VAULT_KEY_FILE: '', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    c.stdout.on('data', d => { out += d; });
    c.stderr.on('data', d => { out += d; });
    const kill = setTimeout(() => c.kill('SIGKILL'), 15_000);
    c.on('close', (code, signal) => { clearTimeout(kill); resolve({ code, signal, out, ms: Date.now() - t0 }); });
  });
}

function world() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-a5-2-')); made.push(dir);
  const root = path.join(dir, 'home');
  addItem({ kind: 'note', text: 'Made-up note: the blue kettle is in the shed.', share: 'personal' }, root);
  const { grant, token } = createGrant({ vendor: 'Made Up App', kinds: ['note'] as never, shares: ['personal'] as never }, root);
  const script = path.join(dir, 'do.mts');
  fs.writeFileSync(script, `
const [op, root, id] = process.argv.slice(2);
const g = await import(${JSON.stringify(path.join(REPO, 'src/connect/grants.ts'))});
const l = await import(${JSON.stringify(path.join(REPO, 'src/connect/ledger.ts'))});
try {
  if (op === 'revoke') g.revokeGrant(id, root);
  else if (op === 'pause-all') g.pauseAllGrants(root);
  else if (op === 'append-access') l.appendAccess({ grantId: null, vendor: 'you', surface: 'export', action: 'probe', ids: [], bytes: 0, outcome: 'ok' }, root);
  console.log('WROTE');
  process.exit(0);
} catch (e) { console.log('THREW: ' + e.message); process.exit(3); }
`);
  return { root, grant, token, script };
}

const STATES: Array<[string, (lock: string, root: string) => void]> = [
  ['a folder', lock => fs.mkdirSync(lock)],
  ['an unreadable file (chmod 000)', lock => { fs.writeFileSync(lock, '999999:abcd'); fs.chmodSync(lock, 0o000); }],
  ['a link to nothing', (lock, root) => fs.symlinkSync(path.join(root, 'nowhere'), lock)],
];
const clear = (lock: string) => { try { fs.chmodSync(lock, 0o600); } catch { /* a link to nothing */ } fs.rmSync(lock, { recursive: true, force: true }); };

describe('a lock file in a bad state ends within its limit and panic still stops the app (A5-2)', () => {
  for (const [name, damage] of STATES) {
    it(`grants.json.lock is ${name}: revoke and pause-all throw within 6 s, nothing is written`, async () => {
      const w = world();
      const lock = `${ensureHome(w.root).grants}.lock`;
      const before = fs.readFileSync(ensureHome(w.root).grants);
      damage(lock, w.root);
      for (const op of ['revoke', 'pause-all']) {
        const r = await run([w.script, op, w.root, w.grant.id], { SHRUGBIT_HOME: w.root });
        expect(r.signal, `${op} was killed at 15 s: ${r.out}`).toBeNull();
        expect(r.code, r.out).toBe(3);
        expect(r.ms, r.out).toBeLessThan(6_000);
        expect(r.out).toMatch(/list of connections is busy/);
        expect(r.out).toMatch(/remove it and try again/);
      }
      expect(fs.readFileSync(ensureHome(w.root).grants).equals(before)).toBe(true);
      clear(lock);
      expect(authenticate(w.token, w.root)?.id).toBe(w.grant.id); // nothing was changed by the failed writes
    }, 40_000);

    it(`grants.json.lock is ${name}: shrugbit panic exits non-zero with a message, and the app is refused`, async () => {
      const w = world();
      const lock = `${ensureHome(w.root).grants}.lock`;
      damage(lock, w.root);
      const r = await run([path.join(REPO, 'src', 'index.ts'), 'panic'], { SHRUGBIT_HOME: w.root });
      expect(r.signal, `panic was killed at 15 s: ${r.out}`).toBeNull();
      expect(r.code, r.out).not.toBe(0);
      expect(r.ms, r.out).toBeLessThan(15_000);
      expect(r.out).toMatch(/could not be paused/);
      expect(r.out).toMatch(/The stop is kept/);
      expect(r.out).not.toMatch(/\b0 apps paused/);
      expect(pauseAllPending(w.root)).toBe(true);
      clear(lock);
      expect(authenticate(w.token, w.root)).toBeNull();
      expect(loadGrants(w.root).every(g => !!g.paused)).toBe(true);
    }, 40_000);
  }

  it('the lock still in its bad state: the app is refused anyway (the mark pauses what is read)', async () => {
    const w = world();
    const lock = `${ensureHome(w.root).grants}.lock`;
    fs.mkdirSync(lock);
    const r = await run([path.join(REPO, 'src', 'index.ts'), 'panic'], { SHRUGBIT_HOME: w.root });
    expect(r.code, r.out).not.toBe(0);
    const t0 = Date.now();
    expect(authenticate(w.token, w.root)).toBeNull();
    expect(Date.now() - t0).toBeLessThan(6_000);
    clear(lock);
  }, 40_000);

  it('a second lock site (the access log) with its lock a folder throws within 6 s and writes nothing', async () => {
    const w = world();
    const log = ensureHome(w.root).accessLog;
    const before = fs.existsSync(log) ? fs.readFileSync(log) : null;
    fs.mkdirSync(`${log}.lock`);
    const r = await run([w.script, 'append-access', w.root], { SHRUGBIT_HOME: w.root });
    expect(r.signal, r.out).toBeNull();
    expect(r.code, r.out).toBe(3);
    expect(r.ms, r.out).toBeLessThan(6_000);
    expect(r.out).toMatch(/is a folder/);
    const after = fs.existsSync(log) ? fs.readFileSync(log) : null;
    expect(after === null ? null : after.toString()).toBe(before === null ? null : before.toString());
    clear(`${log}.lock`);
  }, 40_000);

  it('control: a stale lock with a dead holder is still taken over at once', async () => {
    const w = world();
    const lock = `${ensureHome(w.root).grants}.lock`;
    fs.writeFileSync(lock, '999999:abcd');
    const r = await run([w.script, 'pause-all', w.root], { SHRUGBIT_HOME: w.root });
    expect(r.code, r.out).toBe(0);
    expect(r.out).toMatch(/WROTE/);
    expect(authenticate(w.token, w.root)).toBeNull();
  }, 40_000);
});
