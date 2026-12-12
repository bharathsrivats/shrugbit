// The standby copy's second line (src/standby/pack.ts `clean`): even if the gate let an Iron Chest value through, the Iron Chest's
// last check on the Mac keeps it out of the copy. The gate is made to fail here on purpose (its result is given the value), because
// with the real gate the value never reaches this check, so no ordinary vault can show the second line working.
import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const CHEST = '987-65-4320';
vi.mock('../src/sentinel/policy.js', async (orig) => {
  const real = await orig<typeof import('../src/sentinel/policy.js')>();
  return { ...real, viewFor: (...a: Parameters<typeof real.viewFor>) => { const v = real.viewFor(...a); return v.text.trim() ? { ...v, text: `${v.text} The SSN is ${CHEST}.` } : v; } };
});

const { addItem } = await import('../src/context/vault.js');
const { encryptVault } = await import('../src/secure/vault-fs.js');
const { addChestItem } = await import('../src/chest/chest.js');
const { createGrant } = await import('../src/connect/grants.js');
const { KINDS } = await import('../src/context/doc.js');
const { SILOS, SUBS } = await import('../src/context/silo.js');
const { recordUser } = await import('../src/sentinel/state.js');
const { analyzeVault } = await import('../src/sentinel/analyze.js');
const { buildPack } = await import('../src/standby/pack.js');

describe('the Iron Chest check behind the gate', () => {
  it('a piece the gate wrongly passed with a chest value is left out of the copy and counted', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-standby-chest2-'));
    addItem({ kind: 'note', text: 'Vault for the second-line test.', share: 'personal' }, root);
    encryptVault(root, { keychain: false, passphrase: 'second line test passphrase' });
    addChestItem({ label: 'SSN', value: CHEST, kind: 'id' }, root);
    addItem({ kind: 'note', text: 'My dentist is Dr Quillfeather on Larch Street.', share: 'personal' }, root);
    for (const a of analyzeVault(root)) for (const s of a.spans) if (s.unit !== 'heading') recordUser(root, a.file.id, s.key, { silo: 'style', sub: SUBS.style[0] });
    const g = createGrant({ vendor: 'Example App', kinds: [...KINDS], shares: ['personal'], silos: [...SILOS] }, root).grant;
    const { pack, withheldByChest } = buildPack(root, [{ id: 'sb_test', grantId: g.id, label: 'test', created: new Date().toISOString() }], [], { seq: 1 });
    expect(withheldByChest).toBeGreaterThan(0);
    expect(JSON.stringify(pack)).not.toContain(CHEST);
    // The control: the mock really did put the value into the gate's result (so the check above had something to stop).
    expect(pack.slots[0].docs.length).toBe(0);
  });
});
