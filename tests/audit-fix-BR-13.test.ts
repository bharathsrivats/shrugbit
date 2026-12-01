// BR-13 (audit 2026-11-19): the 30-day wait on new Verify questions counts from the "restored on" time a restore writes into the wallet.
// It was the clock alone, so a clock 40 days behind wrote a time before the backup existed and the wait ended 10 days before the backup
// was made. The restore now writes the later of the clock and the backup's own date.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { forgetRoot, registerRoot } from '../src/secure/vault-fs.js';
import { addItem } from '../src/context/vault.js';
import { getDemoCredentials } from '../src/verify/holder.js';
import { makeBackup, restoreBackup } from '../src/vault/backup.js';

const FAST = { t: 1, m: 8192, p: 1 };
const PASS = 'made-up backup words for a test';
const made: string[] = [];
const tmp = (tag: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), `sb-fix-br13-${tag}-`)); made.push(d); return d; };
afterEach(() => { for (const d of made.splice(0)) { forgetRoot(d); fs.rmSync(d, { recursive: true, force: true }); } });

describe('BR-13: "restored on" is never before the backup was made', () => {
  const created = new Date('2026-11-19T12:00:00Z');
  it.each([
    ['a clock 40 days behind', new Date(created.getTime() - 40 * 86_400_000), created.toISOString()],
    ['a clock one second behind', new Date(created.getTime() - 1000), created.toISOString()],
    ['a clock 5 days ahead (the clock is used)', new Date(created.getTime() + 5 * 86_400_000), new Date(created.getTime() + 5 * 86_400_000).toISOString()],
  ])('%s', (_what, now, want) => {
    const root = tmp('src');
    registerRoot(root);
    addItem({ kind: 'note', text: 'A made-up note.', share: 'personal' }, root);
    getDemoCredentials(root, { region: 'US', balance: 5200 }, 3, created);
    const { blob } = makeBackup(root, PASS, { kdf: FAST, now: created });
    const target = path.join(tmp('to'), 'restored');
    restoreBackup(blob, PASS, target, { now });
    const w = JSON.parse(fs.readFileSync(path.join(target, 'verify', 'wallet.json'), 'utf8')) as { restored?: string };
    expect(w.restored).toBe(want);
  });
});
