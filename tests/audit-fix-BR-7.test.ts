// BR-7 (audit 2026-11-19): a backup made by a newer Shrugbit (payload version 3) was refused as "an older notes-only bundle (opens on
// the Share page)", which is untrue and points to the wrong page. It is now called newer, and nothing is written.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { restoreBackup, verifyBackup } from '../src/vault/backup.js';
import { sealPayload } from '../src/vault/seal.js';

const FAST = { t: 1, m: 8192, p: 1 };
const PASS = 'made-up backup words for a test';
const made: string[] = [];
afterEach(() => { for (const d of made.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
const message = (fn: () => unknown): string => { try { fn(); } catch (e) { return (e as Error).message; } return '<<did not throw>>'; };

describe('BR-7: a backup from a newer Shrugbit', () => {
  it.each([3, 4, 99])('version %i is called newer, with the way forward, and writes nothing', v => {
    const base = { format: 'shrugbit-backup', version: v, created: new Date(0).toISOString(), sourceEncrypted: false, withConnections: false, unreadable: [], files: [] };
    const blob = sealPayload({ version: v, manifest: base, files: [] }, PASS, FAST);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-fix-br7-'));
    made.push(dir);
    const target = path.join(dir, 'restored');
    for (const m of [message(() => restoreBackup(blob, PASS, target)), message(() => verifyBackup(blob, PASS))]) {
      expect(m).toMatch(/made by a newer Shrugbit\. Update Shrugbit to open it\./);
      expect(m).not.toMatch(/older notes-only bundle/);
    }
    expect(fs.existsSync(target)).toBe(false);
  });

  it('a payload of another kind (version 1, or no version) is still called not a whole-vault backup', () => {
    for (const p of [{ version: 1, notes: [] }, { notes: [] }, { version: '3', manifest: {}, files: [] }]) {
      expect(message(() => verifyBackup(sealPayload(p, PASS, FAST), PASS))).toMatch(/not a whole-vault backup/);
    }
  });
});
