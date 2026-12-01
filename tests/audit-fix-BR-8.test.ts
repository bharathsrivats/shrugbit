// BR-8 (audit 2026-11-19), the backup and restore commands as real processes.
// BR-8: a backup file that is an iCloud placeholder (not on this computer yet) answered "EDEADLK: resource deadlock avoided"; it now says
//       the file is in iCloud and how to get it, for `backup verify` and `restore`, with exit 1, no stack trace and no folder made.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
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
beforeAll(() => {
  vault = tmp('vault');
  registerRoot(vault);
  addItem({ kind: 'note', text: 'Made-up first note.', share: 'personal' }, vault);
  addItem({ kind: 'note', text: 'Made-up second note.', share: 'personal' }, vault);
  blob = makeBackup(vault, PASS, { kdf: FAST }).blob;
});

describe('BR-8: a backup file that is an iCloud placeholder', () => {
  it('verify and restore say the file is in iCloud and how to get it, exit 1, no trace, no folder', async () => {
    const file = path.join(tmp('files'), 'in-the-cloud.sbv');
    fs.writeFileSync(file, blob);
    const dataless = { SHRUGBIT_TEST_DATALESS: file };
    const v = await run(['backup', 'verify', file], vault, dataless);
    const dest = path.join(tmp('dest'), 'never');
    const r = await run(['restore', file, '--to', dest], vault, dataless);
    for (const x of [v, r]) {
      expect(x.code).toBe(1);
      expect(x.err).toMatch(/in iCloud and not on this computer yet\. Open it in Finder to download it, then try again\./);
      expect(x.err).not.toMatch(/EDEADLK|deadlock/i);
      expect(noTrace(x.err), x.err).toBe(true);
    }
    expect(fs.existsSync(dest)).toBe(false);
    const ok = await run(['backup', 'verify', file], vault, {});
    expect(ok.code, ok.err).toBe(0);
  }, 200_000);
});
