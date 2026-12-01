// Audit 2026-11-19, Z-2, Z-3, Z-4 (SECURITY controls 12 and 51): a repeated question is refused before a card, a chest amount too
// large to prove is refused in plain words, and the Verify page counts only credentials a question can still use.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, afterAll } from 'vitest';
import { addChestItem } from '../src/chest/chest.js';
import { addItem } from '../src/context/vault.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { checkRequest, createRequest, newAppKey, type Statement } from '../src/verify/protocol.js';
import { decide, getDemoCredentials, pendingById, submitRequest, walletSummary } from '../src/verify/holder.js';

const NOW = new Date('2026-11-19T12:00:00.000Z');
const dirs: string[] = [];
const tmp = (t: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), `fix-${t}-`)); dirs.push(d); return d; };
afterAll(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const key = newAppKey();
const ask = (statements: Statement[]) => createRequest({ rpId: 'https://shop.example', rpName: 'Maple and Pine', secretKeyHex: key.secretKeyHex, statements, purpose: 'Member prices', now: NOW });
const vaultWith = (tag: string, item: Parameters<typeof addChestItem>[0]) => {
  const root = tmp(tag);
  addItem({ kind: 'note', text: 'A note so that the vault is not empty.', share: 'personal' }, root);
  encryptVault(root, { keychain: false, passphrase: `a long passphrase for the ${tag} fix vault` });
  addChestItem(item, root);
  return root;
};

describe('Z-2: a request that repeats one question', () => {
  const bal: Statement = { type: 'atLeast', attr: 'balance_usd', min: 1000 };
  it('is refused with a plain reason, for the same amount twice and for one set of regions in two orders', () => {
    for (const st of [[bal, bal], [{ type: 'inSet', attr: 'region', set: ['US', 'CA'] }, { type: 'inSet', attr: 'region', set: ['CA', 'US'] }]] as Statement[][]) {
      const r = checkRequest(ask(st), NOW);
      expect(r.ok).toBe(false);
      expect(!r.ok && r.error).toMatch(/same question appears twice/);
    }
  });
  it('still accepts two different questions', () => {
    expect(checkRequest(ask([bal, { type: 'atLeast', attr: 'balance_usd', min: 2000 }]), NOW).ok).toBe(true);
  });
});

describe('Z-3: an Iron Chest amount too large to prove', () => {
  for (const [name, value, min] of [['2,000,000,000,000 dollars', '$2,000,000,000,000', 1000], ['exactly 2^40 dollars', '$1099511627776', 0]] as const) {
    it(`${name}: the card ends in a plain refusal, nothing is thrown, the engine's words are not shown`, () => {
      const root = vaultWith('huge', { label: 'Trust fund', kind: 'money', value, ask: { name: 'trust value', limit: 4 } });
      const p = submitRequest(root, ask([{ type: 'chest', ask: 'trust value', op: 'atLeast', min }]), 'web', undefined, NOW);
      let done: ReturnType<typeof decide> | undefined;
      expect(() => { done = decide(root, p.id, 'allow', NOW); }).not.toThrow();
      expect(done?.status).toBe('failed');
      expect(done?.error ?? '').not.toMatch(/provable range|outside/i);
      expect(pendingById(root, p.id)?.status).toBe('failed');
    });
  }
});

describe('Z-4: the Verify page after every credential has ended', () => {
  const END = new Date('2027-05-01T00:00:00.000Z');
  it('counts and shows only credentials a question can still use', () => {
    const root = tmp('ended');
    getDemoCredentials(root, { birthDate: '1952-03-09' }, 5, NOW);
    const before = walletSummary(root, new Date(END.getTime() - 1));
    expect(before.unused.birth_date).toBe(5);
    expect(before.values.birth_date).toBe('19520309');
    const after = walletSummary(root, END);
    expect(after.unused.birth_date).toBe(0);
    expect(after.values.birth_date).toBeUndefined();
  });
});
