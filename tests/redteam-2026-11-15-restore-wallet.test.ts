// Red team 2026-11-15, F1: a whole-vault backup carries the Verify wallet, and restoring it wrote the wallet back as it was
// when the backup was made. Credentials spent since then were unused again (two sites could see the same single-use
// credential and link the person), and the 30-day count of questions lost every question asked since (a site could ask its
// ladder again from the start). Now a restore marks every held credential used (new ones are fetched from the issuer) and
// treats every fact's and every Iron Chest item's count as at its limit until 30 days after the restore: questions already
// answered with a proof can be answered again; a new question waits.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { registerRoot, encryptVault } from '../src/secure/vault-fs.js';
import { addItem } from '../src/context/vault.js';
import { addChestItem, setChestAsk } from '../src/chest/chest.js';
import { makeBackup, restoreBackup } from '../src/vault/backup.js';
import { createRequest, newAppKey, type Statement } from '../src/verify/protocol.js';
import { BUDGET_LIMIT, decide, getDemoCredentials, setSelfValue, submitRequest, unusedCredentials, walletSummary } from '../src/verify/holder.js';

const FAST = { t: 1, m: 8192, p: 1 };
const PASS = 'a long backup passphrase';
const tmp = (tag: string) => fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-rt1115-${tag}-`));
const DAY = 86_400_000;

const ask = (root: string, key: ReturnType<typeof newAppKey>, site: string, st: Statement, decision: 'allow' | 'deny', now: Date) =>
  decide(root, submitRequest(root, createRequest({ rpId: site, rpName: site, secretKeyHex: key.secretKeyHex, statements: [st], purpose: 'Check', now }), 'web', undefined, now).id, decision, now);

function vault(kind: 'plain' | 'encrypted') {
  const root = tmp(kind);
  registerRoot(root);
  addItem({ kind: 'note', text: 'A note so the vault is not empty.', share: 'personal' }, root);
  if (kind === 'encrypted') encryptVault(root, { keychain: false, passphrase: 'restore wallet passphrase long' });
  // The Iron Chest opens only on an encrypted vault.
  if (kind === 'encrypted') setChestAsk(addChestItem({ label: 'Salary', value: '$213,750', kind: 'money' }, root).id, { name: 'annual income', limit: 3 }, root);
  getDemoCredentials(root, { region: 'US', balance: 5200 }, 3);
  setSelfValue(root, 'budget_usd', 300);
  return root;
}

describe.each(['plain', 'encrypted'] as const)('restoring a backup of a %s vault never hands back spent credentials or a fresh question count', kind => {
  it('a credential spent after the backup cannot be presented again, and the question count is not refreshed', () => {
    const t0 = new Date();
    const root = vault(kind);
    const shop = newAppKey();
    // One question answered with a proof before the backup: asking it again later reveals nothing new.
    expect(ask(root, shop, 'https://shop.example', { type: 'atLeast', attr: 'budget_usd', min: 100 }, 'allow', t0).status).toBe('allowed');
    const { blob } = makeBackup(root, PASS, { kdf: FAST });

    // After the backup: one region credential is spent at one site, and a ladder of balance questions uses up the month.
    const spent = ask(root, newAppKey(), 'https://first.example', { type: 'inSet', attr: 'region', set: ['US', 'CA'] }, 'allow', t0);
    expect(spent.status, spent.error).toBe('allowed');
    const spentCommitment = spent.response!.presentations[0].credential!.commitment;
    const ladder = newAppKey();
    for (const min of [9000, 8000, 7000, 6000]) ask(root, ladder, 'https://ladder.example', { type: 'atLeast', attr: 'balance_usd', min }, 'deny', t0);
    expect(walletSummary(root, t0).budget.balance_usd.used).toBe(BUDGET_LIMIT);

    const target = path.join(tmp('to'), 'restored');
    const restoredAt = new Date(t0.getTime() + 60_000);
    restoreBackup(blob, PASS, target, { encrypt: kind === 'encrypted', passphrase: 'the restored vault passphrase', now: restoredAt });
    const later = new Date(restoredAt.getTime() + 60_000);

    // Every credential the backup held is spent: none can be presented a second time, whichever was used since.
    expect(unusedCredentials(target, 'region', 'US', later)).toBe(0);
    expect(unusedCredentials(target, 'balance_usd', '5200', later)).toBe(0);
    const other = ask(target, newAppKey(), 'https://second.example', { type: 'inSet', attr: 'region', set: ['US', 'CA'] }, 'allow', later);
    expect(other.response?.presentations.map(p => p.credential?.commitment) ?? []).not.toContain(spentCommitment);
    expect(other.status).toBe('failed');

    // The count is at its limit: the ladder cannot start again, at any site.
    expect(walletSummary(target, later).budget.balance_usd.used).toBe(BUDGET_LIMIT);
    getDemoCredentials(target, { balance: 5200 }, 3, later);
    const again = ask(target, ladder, 'https://ladder.example', { type: 'atLeast', attr: 'balance_usd', min: 5000 }, 'allow', later);
    expect(again.status).toBe('failed');
    expect(again.error).toMatch(/restored from a backup/);
    const elsewhere = ask(target, newAppKey(), 'https://elsewhere.example', { type: 'atLeast', attr: 'balance_usd', min: 5100 }, 'allow', later);
    expect(elsewhere.status).toBe('failed');
    // Iron Chest items too.
    if (kind === 'encrypted') {
      const chest = ask(target, newAppKey(), 'https://chest.example', { type: 'chest', ask: 'annual income', op: 'atLeast', min: 100000 }, 'allow', later);
      expect(chest.status).toBe('failed');
      expect(chest.error).toMatch(/restored from a backup/);
    }

    // Still usable: a question already answered with a proof is answered again, and sign-in works.
    expect(ask(target, shop, 'https://shop.example', { type: 'atLeast', attr: 'budget_usd', min: 100 }, 'allow', later).status).toBe('allowed');
    expect(ask(target, newAppKey(), 'https://signin.example', { type: 'signin' }, 'allow', later).status).toBe('allowed');
    expect(ask(target, newAppKey(), 'https://new.example', { type: 'atLeast', attr: 'budget_usd', min: 200 }, 'allow', later).status).toBe('failed');

    // Thirty days after the restore, new questions are counted as usual again.
    const month = new Date(restoredAt.getTime() + 31 * DAY);
    expect(ask(target, newAppKey(), 'https://new.example', { type: 'atLeast', attr: 'budget_usd', min: 200 }, 'allow', month).status).toBe('allowed');
    getDemoCredentials(target, { region: 'US' }, 3, month);
    expect(ask(target, newAppKey(), 'https://third.example', { type: 'inSet', attr: 'region', set: ['US', 'CA'] }, 'allow', month).status).toBe('allowed');
  }, 60_000);
});

describe('a wallet a restore cannot read stays as it was: damaged, and Verify refuses', () => {
  it('a damaged wallet in a backup is restored unchanged, never replaced with a fresh one', () => {
    const root = vault('plain');
    fs.writeFileSync(path.join(root, 'verify', 'wallet.json'), '{ not json');
    const { blob } = makeBackup(root, PASS, { kdf: FAST });
    const target = path.join(tmp('dmg'), 'restored');
    restoreBackup(blob, PASS, target);
    expect(fs.readFileSync(path.join(target, 'verify', 'wallet.json'), 'utf8')).toBe('{ not json');
    expect(() => walletSummary(target)).toThrow(/damaged/);
  });
});
