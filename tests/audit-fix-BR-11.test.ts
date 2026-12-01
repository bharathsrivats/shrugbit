// BR-11 (audit 2026-11-19): a recovery key pasted from Word, Pages or a web page that turned its hyphens into look-alikes (en dash,
// non-breaking hyphen, minus sign) or added zero-width spaces read as invalid, so the person was locked out of a key they hold. These
// now read as the same key. Nothing else opens: one wrong character, or another key, is still refused.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { formatRecovery, parseRecovery } from '../src/secure/crypto.js';
import { encryptVault, forgetRoot, lock, registerRoot, unlock } from '../src/secure/vault-fs.js';
import { addItem } from '../src/context/vault.js';

const made: string[] = [];
afterEach(() => { for (const d of made.splice(0)) { forgetRoot(d); fs.rmSync(d, { recursive: true, force: true }); } });

describe('BR-11: a recovery key pasted with look-alike dashes', () => {
  const secret = Uint8Array.from({ length: 20 }, (_, i) => (i * 53 + 7) & 255);
  const key = formatRecovery(secret);
  it.each([
    ['hyphen U+2010', '‐'], ['non-breaking hyphen U+2011', '‑'], ['figure dash U+2012', '‒'], ['en dash U+2013', '–'],
    ['em dash U+2014', '—'], ['horizontal bar U+2015', '―'], ['minus sign U+2212', '−'], ['small hyphen-minus U+FE63', '﹣'],
    ['a zero-width space after each dash', '-​'], ['a zero-width joiner after each dash', '-‍'], ['a byte-order mark after each dash', '-﻿'],
  ])('%s', (_what, dash) => {
    expect(Buffer.from(parseRecovery(key.replace(/-/g, dash))!)).toEqual(Buffer.from(secret));
  });

  it('still refused: one wrong character, a key cut short, letters that are not in the key alphabet', () => {
    const last = key.slice(-1);
    expect(parseRecovery(key.replace(/-/g, '–').slice(0, -1) + (last === '0' ? '2' : '0'))).not.toEqual(secret);
    expect(parseRecovery(key.replace(/-/g, '–').slice(0, -2))).toBeNull();
    expect(parseRecovery(key.replace(/-/g, '–').slice(0, -1) + 'U')).toBeNull();
  });

  it('a vault opens with its own key pasted with en dashes, and not with another vault\'s key pasted the same way', () => {
    const mk = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-fix-br11-')); made.push(d); registerRoot(d); addItem({ kind: 'note', text: 'A made-up note.', share: 'personal' }, d); return { root: d, key: encryptVault(d, { keychain: false }).recoveryKey }; };
    const a = mk(); const b = mk();
    lock(a.root);
    expect(unlock(a.root, b.key.replace(/-/g, '–'))).toBe(false);
    expect(unlock(a.root, a.key.replace(/-/g, '–'))).toBe(true);
  });
});
