// Audit 2026-11-19, IC-9: two processes adding chest items at the same moment. Each read the chest, added its item and wrote the whole chest
// back, so one save dropped the other's item although that item had been reported saved: its value was then shared again. Every change now
// runs under one lock that every Shrugbit process honours. Made-up values in a temporary vault; the processes are real (spawned).
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { addItem } from '../src/context/vault.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { listChest } from '../src/chest/chest.js';

const REPO = path.resolve(import.meta.dirname, '..');
const PASS = 'a made-up passphrase for this test only';
const made: string[] = [];
afterAll(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });

type Line = { ok: boolean; value: string; error?: string };
const addIn = (root: string, base: number, goAt: number) => new Promise<Line[]>((resolve, reject) => {
  const src = `
    import { unlock } from ${JSON.stringify(path.join(REPO, 'src/secure/vault-fs.ts'))};
    import { addChestItem } from ${JSON.stringify(path.join(REPO, 'src/chest/chest.ts'))};
    const root = ${JSON.stringify(root)};
    if (!unlock(root, ${JSON.stringify(PASS)})) process.exit(3);
    const wait = ${goAt} - Date.now(); if (wait > 0) await new Promise(r => setTimeout(r, wait));
    for (let i = 0; i < 6; i++) {
      const value = String(${base} + i * 7919);
      try { addChestItem({ label: 'n' + i, kind: 'id', value }, root); process.stdout.write(JSON.stringify({ ok: true, value }) + '\\n'); }
      catch (e) { process.stdout.write(JSON.stringify({ ok: false, value, error: e.message }) + '\\n'); }
    }`;
  const c = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', src], { cwd: REPO, env: { PATH: process.env.PATH ?? '', HOME: root, SHRUGBIT_HOME: root, TMPDIR: os.tmpdir() }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; let err = '';
  c.stdout.on('data', d => { out += d; });
  c.stderr.on('data', d => { err += d; });
  c.on('error', reject);
  c.on('exit', code => (code === 0 ? resolve(out.trim().split('\n').filter(Boolean).map(l => JSON.parse(l) as Line)) : reject(new Error(`child exited ${code}: ${err.slice(0, 400)}`))));
});

describe('IC-9: two processes changing the chest at once', () => {
  it('every item either process was told was saved is in the chest afterwards', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'audit-fix-ic9-')); made.push(root);
    addItem({ kind: 'note', text: 'A first ordinary note so the vault exists.', share: 'personal' }, root);
    encryptVault(root, { keychain: false, passphrase: PASS });
    // Both start at the same wall-clock moment, once both have loaded (loading tsx takes a few seconds).
    const goAt = Date.now() + 8000;
    const [a, b] = await Promise.all([addIn(root, 710_000_000, goAt), addIn(root, 720_000_000, goAt)]);
    const told = [...a, ...b].filter(x => x.ok).map(x => x.value);
    for (const r of [...a, ...b].filter(x => !x.ok)) expect(r.error, 'a refused save says why in words').toMatch(/busy|try again/);
    expect(told.length, 'most saves go through').toBeGreaterThanOrEqual(10);
    const have = new Set(listChest(root).map(i => i.value));
    expect(told.filter(v => !have.has(v)), 'reported saved but gone').toEqual([]);
    expect(fs.existsSync(path.join(root, 'chest', 'chest.json.lock')), 'the lock is released').toBe(false);
  }, 120_000);
});
