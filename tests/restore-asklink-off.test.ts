// sec-2 (audit 1127): a restore never turns the phone ask-link switch on. On only when the backup AND the vault in use now both have it on.
import { it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { makeBackup, restoreBackup } from '../src/vault/backup.js';
import { askLinkOn, setAskLink } from '../src/phone/ask-link.js';
const roots: string[] = [];
const FAST = { t: 1, m: 8192, p: 1 };
const PASS = 'a long backup passphrase';
const plain = (tag: string, on: boolean | null) => { const r = fs.mkdtempSync(path.join(os.tmpdir(), `sec2-${tag}-`)); roots.push(r); addItem({ kind: 'note', text: 'Made-up note: the kettle is blue.', share: 'personal' }, r); if (on !== null) setAskLink(on, r); return r; };
const fresh = (tag: string) => { const d = path.join(fs.mkdtempSync(path.join(os.tmpdir(), `sec2-r-${tag}-`)), 'v'); roots.push(path.dirname(d)); return d; };
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

it('backup with the switch on: restored beside off, onto a new machine, and beside no file, it is off', () => {
  const { blob } = makeBackup(plain('made', true), PASS, { kdf: FAST });
  const a = fresh('beside-off'); restoreBackup(blob, PASS, a, { current: plain('now-off', false) });
  const b = fresh('new-mac'); restoreBackup(blob, PASS, b);
  const c = fresh('beside-none'); restoreBackup(blob, PASS, c, { current: plain('now-none', null) });
  expect([askLinkOn(a), askLinkOn(b), askLinkOn(c)]).toEqual([false, false, false]);
});

it('stricter of the two: on in both stays on; off in the backup stays off beside an on vault', () => {
  const { blob } = makeBackup(plain('made2', true), PASS, { kdf: FAST });
  const a = fresh('both-on'); restoreBackup(blob, PASS, a, { current: plain('now-on', true) });
  expect(askLinkOn(a)).toBe(true);
  const { blob: off } = makeBackup(plain('made3', false), PASS, { kdf: FAST });
  const b = fresh('bk-off'); restoreBackup(off, PASS, b, { current: plain('now-on2', true) });
  expect(askLinkOn(b)).toBe(false);
});
