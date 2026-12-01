// Every Iron Chest question an app asks counts against that app, whatever the answer (2026-10-10). Only
// answered questions counted: an app asking "annual income at least $300,000? $280,000? $260,000?" was refused for free each
// time a guess was too high, then answered once, and knew the income to within $20,000. Now each app has the item's monthly
// number of different questions, whatever the answers; a refusal by the person counts like a false answer; asking again is
// free; another app keeps its own.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequest, newAppKey, type Statement } from '../src/verify/protocol.js';
import { decide, submitRequest } from '../src/verify/holder.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { addItem } from '../src/context/vault.js';
import { addChestItem, setChestAsk } from '../src/chest/chest.js';

function vault() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-chest-asks-'));
  addItem({ kind: 'note', text: 'Vault for the chest question test.', share: 'personal' }, root);
  encryptVault(root, { keychain: false, passphrase: 'chest asks passphrase long enough' });
  const item = addChestItem({ label: 'Salary', value: '$213,750', kind: 'money' }, root);
  setChestAsk(item.id, { name: 'annual income', limit: 3 }, root);
  return root;
}
const asker = () => { const key = newAppKey(); const site = `https://${key.publicKeyHex.slice(0, 8)}.example`; return { key, site }; };
const ask = (root: string, a: ReturnType<typeof asker>, min: number, decision: 'allow' | 'deny' = 'allow') => {
  const st: Statement = { type: 'chest', ask: 'annual income', op: 'atLeast', min };
  return decide(root, submitRequest(root, createRequest({ rpId: a.site, rpName: 'Prober', secretKeyHex: a.key.secretKeyHex, statements: [st], purpose: 'Check', offerCents: 100 }), 'web').id, decision);
};

describe('an app cannot read an Iron Chest value from the questions it was refused', () => {
  it('a ladder of false questions uses up the app\'s questions, so the true one is refused too', () => {
    const root = vault();
    const app = asker();
    expect([300000, 280000, 260000].map(min => ask(root, app, min).status)).toEqual(['failed', 'failed', 'failed']);
    const fourth = ask(root, app, 200000);
    expect(fourth.status).toBe('failed');
    expect(fourth.error).toMatch(/this app has already asked/);
  });
  it('the person\'s refusals count the same as false answers, for that app and across all apps', () => {
    const root = vault();
    const [a, b] = [asker(), asker()];
    expect([ask(root, a, 300000).status, ask(root, a, 100000, 'deny').status, ask(root, a, 280000).status]).toEqual(['failed', 'denied', 'failed']);
    expect(ask(root, a, 200000).error).toMatch(/this app has already asked/);
    // Across all apps too (2026-10-11, from a pre-audit; since that day refusals count in the
    // limit across all apps): the item's month is used up, so another app's new question is refused as well.
    // Until then it was answered: eight sites asking three questions each read a salary to within $1,000.
    expect(ask(root, b, 200000).error).toMatch(/budget reached/);
  });
  it('another app keeps its own questions while the item\'s month lasts', () => {
    const root = vault();
    const [a, b] = [asker(), asker()];
    expect(ask(root, a, 300000).status).toBe('failed');
    expect(ask(root, b, 200000).status).toBe('allowed');
  });
  it('asking again what it already asked is free', () => {
    const root = vault();
    const app = asker();
    expect([200000, 300000, 100000].map(min => ask(root, app, min).status)).toEqual(['allowed', 'failed', 'allowed']);
    expect(ask(root, app, 200000).status).toBe('allowed');
    expect(ask(root, app, 150000).error).toMatch(/this app has already asked/);
  });
});
