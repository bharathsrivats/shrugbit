// BK-3 (2026-11-28): "backup --out-dir <folder> --keep N" removed older backups even when the one it had just made was missing a
// damaged file, so a note that stayed damaged aged every complete backup out. Run through the real command.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { addItem } from '../src/context/vault.js';

const REPO = path.resolve(__dirname, '..');
const run = (vault: string, outDir: string, keep: number) => spawnSync(process.execPath, ['--import', 'tsx', path.join(REPO, 'src', 'index.ts'), 'backup', '--out-dir', outDir, '--keep', String(keep)],
  { cwd: REPO, env: { ...process.env, SHRUGBIT_HOME: vault, SHRUGBIT_BACKUP_PASSPHRASE: 'keep test backup passphrase, long enough' }, encoding: 'utf8', timeout: 120_000 });
const older = ['shrugbit-backup-2026-01-01T03-00-00Z.sbv', 'shrugbit-backup-2026-01-02T03-00-00Z.sbv', 'shrugbit-backup-2026-01-03T03-00-00Z.sbv'];

describe('backup --keep never removes an older backup to make room for one missing damaged files (BK-3)', () => {
  it('a damaged file: every older backup is kept, and the command says so', () => {
    const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-keep-v-'));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-keep-d-'));
    addItem({ kind: 'note', text: 'The spare key is under the blue pot.', share: 'personal' }, vault);
    const bad = path.join(vault, 'made-up-settings.json');
    fs.writeFileSync(bad, '{}');
    fs.chmodSync(bad, 0o000); // cannot be read: listed as unreadable in the manifest
    for (const n of older) fs.writeFileSync(path.join(dir, n), 'older complete backup');
    const r = run(vault, dir, 1);
    fs.chmodSync(bad, 0o600);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(r.stdout).toMatch(/WARNING: 1 damaged file/);
    expect(r.stdout).toMatch(/No older backup was removed/);
    for (const n of older) expect(fs.existsSync(path.join(dir, n))).toBe(true);
    expect(fs.readdirSync(dir).length).toBe(older.length + 1);
    fs.rmSync(vault, { recursive: true, force: true }); fs.rmSync(dir, { recursive: true, force: true });
  }, 150_000);

  it('control: a complete backup still makes room', () => {
    const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-keep-v-'));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-keep-d-'));
    addItem({ kind: 'note', text: 'The spare key is under the blue pot.', share: 'personal' }, vault);
    for (const n of older) fs.writeFileSync(path.join(dir, n), 'older complete backup');
    const r = run(vault, dir, 2);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(fs.readdirSync(dir).length).toBe(2);
    fs.rmSync(vault, { recursive: true, force: true }); fs.rmSync(dir, { recursive: true, force: true });
  }, 150_000);
});
