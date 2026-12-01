// A profile line that holds an Iron Chest value is held back on its own (2026-10-10). A person approves a profile, then puts a
// value from it in the Iron Chest (a gate code, say). The line reached the last check whole, and the last check stopped every
// app's entire context ("Not available.") until the person edited the profile: one line shut every app out. Now the line is
// held in the context, as a sentence holding a chest value is, and the rest of the profile and the notes still reach apps.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { addChestItem } from '../src/chest/chest.js';
import { addProfileLines } from '../src/profile/store.js';
import { createGrant, loadGrants, type Grant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { KINDS } from '../src/context/doc.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-profile-chest-'));
addItem({ kind: 'note', text: 'Vault for the profile test.', share: 'personal' }, root);
encryptVault(root, { keychain: false, passphrase: 'profile chest passphrase long enough' });
addProfileLines('about.md', ['Side gate code is 4096 7731, the keypad by the bins.', 'Works the morning shift at the bakery.'], root);
addChestItem({ label: 'Gate code', value: '4096 7731', kind: 'number' }, root);
const app = createGrant({ vendor: 'Reader app', kinds: [...KINDS], shares: ['personal'], silos: ['work', 'style'], days: null }, root).grant;
const rpc = (g: Grant, method: string, params: Record<string, unknown> = {}) =>
  handleMcp({ jsonrpc: '2.0', id: 1, method, params }, { root, grant: loadGrants(root).find(x => x.id === g.id)!, surface: 'mcp-stdio' }) as Promise<{ result?: any; error?: any }>;

describe('a profile line put in the Iron Chest later', () => {
  it('is held back on its own; the rest of the profile still reaches the app', async () => {
    resetRateLimits();
    const ctx = (await rpc(app, 'tools/call', { name: 'get_context', arguments: { max_tokens: 50000 } })).result;
    expect(ctx.isError).toBeFalsy();
    const text = ctx.content[0].text as string;
    expect(text).toContain('morning shift');
    expect(text).not.toMatch(/7731|keypad/);
  });
  it('the file read on its own, as a resource, is still refused whole: it is served as approved or not at all', async () => {
    resetRateLimits();
    const res = await rpc(app, 'resources/read', { uri: 'shrugbit://profile/about.md' });
    expect(res.result).toBeUndefined();
    expect(JSON.stringify(res)).not.toMatch(/7731|keypad/);
  });
});
