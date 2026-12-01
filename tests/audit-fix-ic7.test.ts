// Audit 2026-11-19, IC-7: the last check before something leaves (guardEgress) read only string values. A chest value used as an object key,
// kept as a JSON number, or nested deeper than twelve levels passed in silence. A check that cannot read something refuses it (rule 2).
// Made-up values in a temporary vault.
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { addChestItem, guardEgress, ChestBlocked } from '../src/chest/chest.js';
import { readChain } from '../src/sentinel/chain.js';
import { sentinelPaths } from '../src/sentinel/state.js';

let root = '';
beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'audit-fix-ic7-'));
  addItem({ kind: 'note', text: 'A first ordinary note so the vault exists.', share: 'personal' }, root);
  encryptVault(root, { keychain: false, passphrase: 'a made-up passphrase for this test only' });
  addChestItem({ label: 'Social', kind: 'id', value: '532-71-9046' }, root);
  addChestItem({ label: 'Salary', kind: 'money', value: '$87,250' }, root);
}, 60_000);

const blocked = (v: unknown) => { try { guardEgress(v, 'audit fix ic7', root); return false; } catch (e) { if (e instanceof ChestBlocked) return true; throw e; } };
const nest = (v: unknown, levels: number) => { let d = v; for (let i = 0; i < levels; i++) d = { n: d }; return d; };

describe('IC-7: the last check reads keys, numbers and every level, or refuses', () => {
  it('a value used as an object key is stopped', () => {
    expect(blocked({ '532-71-9046': 'present' })).toBe(true);
  });
  it('a value fourteen levels down is stopped, and the stop is written down without the value', () => {
    expect(blocked(nest('your social is 532-71-9046', 14))).toBe(true);
    // Too deep to read is refused whole even with nothing secret in it: the check cannot say it is clean.
    expect(blocked(nest('a plain sentence about tea', 14))).toBe(true);
    const log = readChain(sentinelPaths(root).egress);
    expect(log.ok).toBe(true);
    const last = log.entries.filter(e => e.type === 'chest-block').at(-1)!;
    expect(JSON.stringify(last.data)).toMatch(/too deep/);
    expect(JSON.stringify(log.entries)).not.toContain('9046');
  });
  it('a value kept as a JSON number is stopped', () => {
    expect(blocked({ n: 532719046 })).toBe(true);
    expect(blocked({ salary: 87250 })).toBe(true);
  });
  it('ordinary replies still pass: twelve levels of plain text, ordinary keys and other numbers', () => {
    expect(blocked(nest('a plain sentence about tea', 12))).toBe(false);
    expect(blocked({ jsonrpc: '2.0', id: 7, result: { content: [{ type: 'text', text: 'Tea on Friday at four.' }], count: 3, total: 41 } })).toBe(false);
  });
  it('a value split between two string fields is still found when joined, as before', () => {
    expect(blocked({ a: 'the first half is 532-71', b: '-9046 and that is all' })).toBe(true);
  });
});
