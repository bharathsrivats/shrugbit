// A damaged list of connections on a plain (unencrypted) vault (green audit A5-3, 2026-11-28). A grants.json that did not parse read as
// "no connections": panic paused nothing, kept no stop and said "0 apps paused", a new connection was saved over the damaged file, and
// putting the file back (Time Machine, Finder) let the app read again. Now a damaged file refuses every app, panic keeps its stop in the
// mark beside the list, and nothing is written over the file. Made-up data, a scratch home, no network.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { addItem } from '../src/context/vault.js';
import { ConnectionsDamaged, authenticate, createGrant, loadGrants, pauseAllGrantsCounted, pauseAllPending } from '../src/connect/grants.js';
import { ensureHome } from '../src/home.js';

const REPO = path.join(import.meta.dirname, '..');
const made: string[] = [];
afterAll(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
const sha = (f: string) => createHash('sha256').update(fs.readFileSync(f)).digest('hex');

function world() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-a5-3-')); made.push(dir);
  const root = path.join(dir, 'home');
  addItem({ kind: 'note', text: 'Made-up note: the spare bulbs are in the hall cupboard.', share: 'personal' }, root);
  const { grant, token } = createGrant({ vendor: 'Made Up App', kinds: ['note'] as never, shares: ['personal'] as never }, root);
  const file = ensureHome(root).grants;
  const good = fs.readFileSync(file);
  return { root, grant, token, file, good };
}
const DAMAGES: Array<[string, (f: string, good: Buffer) => void]> = [
  ['cut short', (f, good) => fs.writeFileSync(f, good.subarray(0, 100))],
  ['not a list', f => fs.writeFileSync(f, '{"v":1}')],
];

function panicCli(root: string): Promise<{ code: number | null; out: string }> {
  return new Promise(resolve => {
    const c = spawn(process.execPath, ['--import', 'tsx', path.join(REPO, 'src', 'index.ts'), 'panic'], { cwd: REPO, env: { ...process.env, SHRUGBIT_HOME: root, SHRUGBIT_VAULT_KEY_FILE: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    c.stdout.on('data', d => { out += d; });
    c.stderr.on('data', d => { out += d; });
    const kill = setTimeout(() => c.kill('SIGKILL'), 15_000);
    c.on('close', code => { clearTimeout(kill); resolve({ code, out }); });
  });
}

describe('a damaged connections file on a plain vault refuses every app and keeps panic (A5-3)', () => {
  for (const [name, damage] of DAMAGES) {
    it(`${name}: every token is refused, pause-all throws, a new connection is not saved over it`, () => {
      const w = world();
      damage(w.file, w.good);
      const h = sha(w.file);
      expect(() => loadGrants(w.root)).toThrow(ConnectionsDamaged);
      expect(() => authenticate(w.token, w.root)).toThrow(ConnectionsDamaged);
      expect(() => pauseAllGrantsCounted(w.root)).toThrow(ConnectionsDamaged);
      expect(() => createGrant({ vendor: 'Another Made Up App', kinds: ['note'] as never, shares: ['personal'] as never }, w.root)).toThrow(ConnectionsDamaged);
      expect(sha(w.file)).toBe(h);
    });

    it(`${name}: shrugbit panic keeps the stop, and the restored file does not let the app back in`, async () => {
      const w = world();
      damage(w.file, w.good);
      const r = await panicCli(w.root);
      expect(r.code, r.out).not.toBe(0);
      expect(r.out).not.toMatch(/\b0 apps paused/);
      expect(r.out).toMatch(/The stop is kept/);
      expect(pauseAllPending(w.root)).toBe(true);
      fs.writeFileSync(w.file, w.good); // put back, as Time Machine or Finder would
      expect(authenticate(w.token, w.root)).toBeNull();
      expect(loadGrants(w.root).find(g => g.id === w.grant.id)?.paused).toBeTruthy();
    }, 30_000);
  }

  it('control: an intact file still pauses and says how many', async () => {
    const w = world();
    const r = await panicCli(w.root);
    expect(r.code, r.out).toBe(0);
    expect(r.out).toMatch(/1 app paused/);
    expect(authenticate(w.token, w.root)).toBeNull();
  }, 30_000);
});
