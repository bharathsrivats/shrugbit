// The wallet, from an independent internal pre-audit of 2026-10-11 (an agent that read the code cold, separately from its
// authors; its probes are kept with the run notes). Each test is one of its findings, seen failing on the code before it.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { addChestItem, setChestAsk } from '../src/chest/chest.js';
import { createRequest, newAppKey, verifyResponse, type Statement } from '../src/verify/protocol.js';
import { assess, decide, demoIssuersPublic, getDemoCredentials, loadWallet, submitRequest } from '../src/verify/holder.js';

const NOW = new Date('2026-10-11T12:00:00Z');
const tmp = (t: string) => fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-preaudit-${t}-`));
const seen = () => ({ nonces: new Set<string>(), commitments: new Set<string>() });
const askAs = (site: number, statements: Statement[], key = newAppKey()) =>
  createRequest({ rpId: `https://site-${site}.example`, rpName: `Site ${site}`, secretKeyHex: key.secretKeyHex, statements, purpose: 'test', offerCents: 100, now: NOW });

describe('an Iron Chest item\'s limit across apps', () => {
  it('counts every question, refused or not true, so a ladder spread over many sites stops at the limit', () => {
    const root = tmp('chest');
    addItem({ kind: 'note', text: 'Vault for the chest ladder test.', share: 'personal' }, root);
    encryptVault(root, { keychain: false, passphrase: 'chest ladder test passphrase' });
    const item = addChestItem({ label: 'Salary', value: '$213,750', kind: 'money' }, root);
    setChestAsk(item.id, { name: 'annual income', limit: 3 }, root);
    // Three sites, three different questions, each not true, each allowed by the person: the app hears a refusal.
    const errors: string[] = [];
    for (const [i, min] of [900_000, 800_000, 700_000].entries()) {
      const p = submitRequest(root, askAs(i, [{ type: 'chest', ask: 'annual income', op: 'atLeast', min }]), 'web', undefined, NOW);
      errors.push(decide(root, p.id, 'allow', NOW).error ?? '');
    }
    expect(errors.every(e => /not true/.test(e))).toBe(true);
    // A fourth site, a fourth different question: the month's limit for the item is used up, whatever the value.
    const fourth = decide(root, submitRequest(root, askAs(3, [{ type: 'chest', ask: 'annual income', op: 'atLeast', min: 200_000 }]), 'web', undefined, NOW).id, 'allow', NOW);
    expect(fourth.status).toBe('failed');
    expect(fourth.error).toMatch(/budget reached/);
  });
  it('a question the person refused counts too, and its log entry names the item', () => {
    const root = tmp('chest-deny');
    addItem({ kind: 'note', text: 'Vault for the chest refusal test.', share: 'personal' }, root);
    encryptVault(root, { keychain: false, passphrase: 'chest refusal test passphrase' });
    const item = addChestItem({ label: 'Salary', value: '$213,750', kind: 'money' }, root);
    setChestAsk(item.id, { name: 'annual income', limit: 1 }, root);
    decide(root, submitRequest(root, askAs(0, [{ type: 'chest', ask: 'annual income', op: 'atLeast', min: 100_000 }]), 'web', undefined, NOW).id, 'deny', NOW);
    expect(loadWallet(root).log.at(-1)).toMatchObject({ decision: 'deny', chest: [item.id] });
    const next = decide(root, submitRequest(root, askAs(1, [{ type: 'chest', ask: 'annual income', op: 'atLeast', min: 50_000 }]), 'web', undefined, NOW).id, 'allow', NOW);
    expect(next.error).toMatch(/budget reached/);
  });
});

describe('the wallet\'s credentials', () => {
  const st: Statement = { type: 'atLeast', attr: 'balance_usd', min: 1000 };
  it('never presents an expired one, and uses the newest first', () => {
    const root = tmp('expired');
    getDemoCredentials(root, { balance: 5200 }, 2, new Date('2025-12-15T00:00:00Z'));
    getDemoCredentials(root, { balance: 5200 }, 2, NOW);
    for (let i = 0; i < 3; i++) {
      const req = askAs(10 + i, [st]);
      const d = decide(root, submitRequest(root, req, 'web', undefined, NOW).id, 'allow', NOW);
      if (i < 2) {
        expect(d.status).toBe('allowed');
        expect(verifyResponse(d.response!, req, { trustedIssuers: demoIssuersPublic(), seen: seen(), now: NOW }).ok).toBe(true);
      } else {
        // Only the two expired ones are left: the card says so, and nothing is logged as answered.
        expect(d.status).toBe('failed');
        expect(d.error).toMatch(/no credential/);
      }
    }
    expect(loadWallet(root).log.filter(e => e.decision === 'allow').length).toBe(2);
  });
  it('two questions about one fact with one credential left: the card says so, and nothing breaks', () => {
    const root = tmp('short');
    getDemoCredentials(root, { balance: 5200 }, 1, NOW);
    const p = submitRequest(root, askAs(20, [st, { type: 'atLeast', attr: 'balance_usd', min: 2000 }]), 'web', undefined, NOW);
    expect(assess(root, p, NOW).items.map(i => i.can)).toEqual([true, false]);
    const d = decide(root, p.id, 'allow', NOW);
    expect(d.status).toBe('failed');
    expect(d.error).toMatch(/not enough credentials/);
    expect(loadWallet(root).held.filter(h => !h.used).length).toBe(1);
  });
});
