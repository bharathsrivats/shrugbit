// Time matrix, part 7: "shrugbit backup --out-dir <folder> --keep N" removes the oldest dated backups. It chose the oldest by the stamp
// in the file name, so when the date was behind the stamps of older files (the date moved back, or an earlier run with the date far
// ahead) the backup it had just written sorted first and was deleted: the newest backup, gone, with the command saying it was saved.
// Run through the real command with the stamps of older files in the future, in the same minute, and in the past.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { addItem } from '../src/context/vault.js';
import { verifyBackup } from '../src/vault/backup.js';

const REPO = path.resolve(__dirname, '..');
const run = (vault: string, outDir: string, keep: number) => spawnSync(process.execPath, ['--import', 'tsx', path.join(REPO, 'src', 'index.ts'), 'backup', '--out-dir', outDir, '--keep', String(keep)],
  { cwd: REPO, env: { ...process.env, SHRUGBIT_HOME: vault, SHRUGBIT_BACKUP_PASSPHRASE: 'time matrix backup passphrase, long enough' }, encoding: 'utf8', timeout: 120_000 });
const name = (y: number, mo: number, d: number) => `shrugbit-backup-${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}T03-00-00Z.sbv`;

describe('backup --keep never removes the backup it just wrote', () => {
  it.each([
    ['older files stamped years ahead (the date was far ahead on earlier runs)', [name(2030, 1, 1), name(2030, 1, 2), name(2030, 1, 3)], 2],
    ['older files stamped a year ahead', [name(2027, 6, 1), name(2027, 6, 2), name(2027, 6, 3)], 3],
    ['older files all in the past (the usual case)', [name(2026, 1, 1), name(2026, 1, 2), name(2026, 1, 3)], 2],
  ] as const)('%s', (_n, olds, keep) => {
    const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-timebackup-v-'));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-timebackup-d-'));
    addItem({ kind: 'note', text: 'The spare key is under the blue pot.', share: 'personal' }, vault);
    for (const n of olds) fs.writeFileSync(path.join(dir, n), 'older backup');
    const r = run(vault, dir, keep);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    const left = fs.readdirSync(dir);
    expect(left.length).toBe(keep);
    const real = left.filter(n => fs.readFileSync(path.join(dir, n)).length > 100);
    expect(real.length, `files left: ${left}`).toBe(1); // the one just written
    const c = verifyBackup(new Uint8Array(fs.readFileSync(path.join(dir, real[0]))), 'time matrix backup passphrase, long enough');
    expect(c.manifest.files.length).toBeGreaterThan(0);
    fs.rmSync(vault, { recursive: true, force: true }); fs.rmSync(dir, { recursive: true, force: true });
  }, 150_000);
});
