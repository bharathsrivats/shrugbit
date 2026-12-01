// What an app writes in its own note cannot blind the last Iron Chest check (2026-10-10). Every line of the app's note of
// four characters or more was cut out of the whole reply before the check, meant to keep the app's own words from tripping
// it. An app that wrote "4096" in its note blinded the check to a gate code "4096 7731" in the person's approved profile, and
// get_context sent the code whole. Now the reply is checked as composed without the app's note, and nothing else is cut.
// Found by the red-team lens of the 2026-10-10 improvement pass.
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
import { SILOS } from '../src/context/silo.js';
import { KINDS } from '../src/context/doc.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-chest-slice-'));
addItem({ kind: 'note', text: 'Vault for the slice test.', share: 'personal' }, root);
encryptVault(root, { keychain: false, passphrase: 'slice fragments passphrase long enough' });
// Approved before the code went into the chest: the profile still says it, split over two lines so no line alone holds it
// (a line that holds it whole is held back before this check since 2026-10-10), and only the last check stands in the way.
addProfileLines('about.md', ['Side gate code is 4096', '7731, the keypad by the bins.', 'Works the morning shift at the bakery.'], root);
addChestItem({ label: 'Gate code', value: '4096 7731', kind: 'number' }, root);
const app = createGrant({ vendor: 'Fragment app', kinds: [...KINDS], shares: ['personal'], silos: [...SILOS], allowSlice: true }, root).grant;
const rpc = (g: Grant, method: string, params: Record<string, unknown> = {}) =>
  handleMcp({ jsonrpc: '2.0', id: 1, method, params }, { root, grant: loadGrants(root).find(x => x.id === g.id)!, surface: 'mcp-stdio' }) as Promise<{ result?: any; error?: any }>;
const tool = (name: string, args: Record<string, unknown> = {}) => rpc(app, 'tools/call', { name, arguments: args });

async function reads() {
  resetRateLimits();
  const ctx = (await tool('get_context', { max_tokens: 50000 })).result;
  const res = await rpc(app, 'resources/read', { uri: 'shrugbit://context' });
  return JSON.stringify([ctx, res.result ?? null]);
}

describe("the app's own note cannot blind the last check", () => {
  it('with nothing in its note, the profile line carrying the code is stopped', async () => {
    expect(await reads()).not.toMatch(/7731/);
  });
  it('the control: without the code in the chest, the same profile reaches the app', async () => {
    const other = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-chest-slice-ctl-'));
    addProfileLines('about.md', ['Side gate code is 4096', '7731, the keypad by the bins.', 'Works the morning shift at the bakery.'], other);
    const g = createGrant({ vendor: 'Fragment app', kinds: [...KINDS], shares: ['personal'], silos: [...SILOS], allowSlice: true }, other).grant;
    resetRateLimits();
    const out = JSON.stringify((await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_context', arguments: { max_tokens: 50000 } } }, { root: other, grant: loadGrants(other).find(x => x.id === g.id)!, surface: 'mcp-stdio' }) as { result: unknown }).result);
    expect(out).toContain('Side gate code is 4096');
    expect(out).toContain('7731, the keypad by the bins.');
    expect(out).toContain('morning shift');
  });
  for (const note of ['4096', '4096\n7731', 'Side gate code is 4096', 'gate\nkeypad\n4096 \n 7731']) {
    it(`with ${JSON.stringify(note)} in its note, the code still does not go out`, async () => {
      await tool('update_slice', { content: note });
      const out = await reads();
      // The app's note comes back as written; the person's profile line does not.
      expect(out.replace(/Side gate code is 4096(?!\s*7731)/g, '')).not.toMatch(/4096\s*7731/);
      expect(out).not.toContain('keypad by the bins');
    });
  }
  it('its note still comes back to it as written', async () => {
    await tool('update_slice', { content: 'Prefers aisle seats.' });
    expect((await tool('get_slice')).result.structuredContent.content).toBe('Prefers aisle seats.');
  });
});
