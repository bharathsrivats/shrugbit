// BR-9 (audit 2026-11-19), the backup command as a real process.
// BR-9: two scheduled backups in the same second (the dated name has one-second resolution) replaced the first without a word; the
//       second now says a backup with that name exists and saves nothing, and the first is kept byte for byte.
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { addItem } from '../src/context/vault.js';
import { forgetRoot, registerRoot } from '../src/secure/vault-fs.js';
import { makeBackup, verifyBackup } from '../src/vault/backup.js';

const REPO = path.resolve(import.meta.dirname, '..');
const PRELOAD = path.join(REPO, 'tests', 'helpers', 'preload-dataless-and-clock.mjs');
const FAST = { t: 1, m: 8192, p: 1 };
const PASS = 'made-up words lantern harbor meadow';
const made: string[] = [];
const tmp = (tag: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), `sb-fix-br89-${tag}-`)); made.push(d); return d; };
afterAll(() => { for (const d of made) { forgetRoot(d); fs.rmSync(d, { recursive: true, force: true }); } });
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const noTrace = (s: string) => !/\n\s+at [\w.<]/.test(s);

function run(args: string[], vault: string, env: Record<string, string>): Promise<{ code: number | null; out: string; err: string }> {
  return new Promise(resolve => {
    const home = tmp('home');
    const child = spawn(process.execPath, ['--import', 'tsx', '--import', PRELOAD, path.join(REPO, 'src', 'index.ts'), ...args], {
      cwd: REPO, env: { ...process.env, HOME: home, SHRUGBIT_HOME: vault, SHRUGBIT_VAULT_KEY_FILE: '', SHRUGBIT_DEBUG: '', SHRUGBIT_BACKUP_PASSPHRASE: PASS, ...env }, stdio: ['pipe', 'pipe', 'pipe'],
    });
    let out = ''; let err = '';
    child.stdout.on('data', d => { out += String(d); });
    child.stderr.on('data', d => { err += String(d); });
    child.stdin.on('error', () => { /* gone */ });
    child.stdin.end('');
    const timer = setTimeout(() => child.kill('SIGKILL'), 110_000);
    child.on('exit', code => { clearTimeout(timer); resolve({ code, out, err }); });
  });
}

let vault = '';
let blob: Uint8Array;
// Each test gets its own vault (two notes) and its own blob, so neither depends on the other having run.
beforeEach(() => {
  vault = tmp('vault');
  registerRoot(vault);
  addItem({ kind: 'note', text: 'Made-up first note.', share: 'personal' }, vault);
  addItem({ kind: 'note', text: 'Made-up second note.', share: 'personal' }, vault);
  blob = makeBackup(vault, PASS, { kdf: FAST }).blob;
});

describe('BR-9: two scheduled backups in the same second', () => {
  it('the second saves nothing and says so; the first is kept byte for byte', async () => {
    const dir = tmp('out');
    const clock = { SHRUGBIT_TEST_NOW: '2026-11-19T10:00:00.000Z' };
    const stamp = 'shrugbit-backup-2026-11-19T10-00-00Z.sbv';
    const first = await run(['backup', '--out-dir', dir, '--keep', '5'], vault, clock);
    expect(first.code, first.err).toBe(0);
    const before = sha(fs.readFileSync(path.join(dir, stamp)));
    addItem({ kind: 'note', text: 'Made-up third note, between the two runs.', share: 'personal' }, vault);
    const second = await run(['backup', '--out-dir', dir, '--keep', '5'], vault, clock);
    expect(second.code).toBe(1);
    expect(second.err).toMatch(/A backup named .*shrugbit-backup-2026-11-19T10-00-00Z\.sbv already exists.*Nothing was saved/);
    expect(noTrace(second.err), second.err).toBe(true);
    expect(fs.readdirSync(dir)).toEqual([stamp]);
    expect(sha(fs.readFileSync(path.join(dir, stamp)))).toBe(before);
    expect(verifyBackup(new Uint8Array(fs.readFileSync(path.join(dir, stamp))), PASS).counts.notes).toBe(2);
  }, 200_000);

  it('an explicit --out still replaces the file at that name, as before (control)', async () => {
    const out = path.join(tmp('out2'), 'garden.sbv');
    fs.writeFileSync(out, blob);
    // The third note is this test's own, so the control does not depend on the test above having run first (test order is shuffled in the determinism matrix).
    addItem({ kind: 'note', text: 'Made-up third note, added by the control itself.', share: 'personal' }, vault);
    const r = await run(['backup', '--out', out], vault, {});
    expect(r.code, r.err).toBe(0);
    expect(verifyBackup(new Uint8Array(fs.readFileSync(out)), PASS).counts.notes).toBeGreaterThanOrEqual(3);
  }, 200_000);
});
