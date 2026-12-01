// A command that never needs to ask for anything exits, even when its input stays open (an automation runner's pipe):
// `shrugbit backup verify` with SHRUGBIT_BACKUP_PASSPHRASE set used to wait on that input for ever (seen 2026-10-02).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { addItem } from '../src/context/vault.js';
import { makeBackup } from '../src/vault/backup.js';

const REPO = path.join(import.meta.dirname, '..');
const PASS = 'backup test words harbor lantern meadow';

describe('the command line', () => {
  it('"shrugbit backup verify" with the passphrase in the environment exits while its input is still open', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-cli-exit-'));
    addItem({ kind: 'note', text: 'A note for the backup.', share: 'personal' }, root);
    const file = path.join(root, 'test.sbv');
    fs.writeFileSync(file, makeBackup(root, PASS, { withConnections: false }).blob);
    const child = spawn(process.execPath, ['--import', 'tsx', path.join(REPO, 'src', 'index.ts'), 'backup', 'verify', file], { cwd: REPO, env: { ...process.env, SHRUGBIT_BACKUP_PASSPHRASE: PASS }, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', d => { out += String(d); });
    const code = await new Promise<number | null>(res => {
      const t = setTimeout(() => { child.kill(); res(null); }, 20_000);
      child.on('exit', c => { clearTimeout(t); res(c); });
    });
    expect(out).toContain('every checksum matches');
    expect(code).toBe(0); // null: still waiting on its input after 20 s
  }, 40_000);
});
