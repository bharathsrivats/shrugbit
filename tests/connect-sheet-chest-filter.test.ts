// R1-T2 (army round 1): the connect sheet's belt-and-braces Iron Chest filter (src/server.ts, /api/grants/sheet: sees filtered by
// chestHits) was never exercised, because the gate already marks a chest sentence secret, so deleting the filter stayed green. Here the
// gate is made to let a chest line by (sheetExamples stubbed to add one, beside a harmless control line), and the route must drop it.
import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';

const CHEST_VALUE = '4417-2290-8813';
vi.mock('../src/connect/scope.js', async (orig) => {
  const m = await orig<typeof import('../src/connect/scope.js')>();
  return {
    ...m,
    sheetExamples: (...a: Parameters<typeof m.sheetExamples>) => {
      const ex = m.sheetExamples(...a);
      const base = ex.sees[0] ?? { text: '', area: 'Work', kind: 'Note' };
      return { ...ex, sees: [...ex.sees, { ...base, text: `The safe code is ${CHEST_VALUE}.` }, { ...base, text: 'CONTROL harmless line about tulips.' }] };
    },
  };
});

const { addItem } = await import('../src/context/vault.js');
const { encryptVault } = await import('../src/secure/vault-fs.js');
const { addChestItem } = await import('../src/chest/chest.js');
const { createUiServer } = await import('../src/server.js');
const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });

describe('the connect sheet drops a chest line even when the gate lets it by (R1-T2)', () => {
  it('the injected chest line is removed from what the app would see; the injected harmless line stays (the control)', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-sheet-chest-'));
    try {
      addItem({ kind: 'note', text: 'I work on the billing team.', share: 'personal' }, root);
      encryptVault(root, { keychain: false, passphrase: 'sheet chest filter passphrase' });
      addChestItem({ label: 'Safe code', kind: 'id', value: CHEST_VALUE }, root);
      const port = await freePort();
      const ui = createUiServer({ port, mcpPort: await freePort(), root });
      await new Promise<void>(r => ui.listen(port, '127.0.0.1', () => r()));
      try {
        const r = await fetch(`http://127.0.0.1:${port}/api/grants/sheet`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${port}` }, body: JSON.stringify({ preset: 'assistant' }) });
        expect(r.status).toBe(200);
        const j = await r.json() as { sees: Array<{ text: string }> };
        const text = JSON.stringify(j.sees);
        expect(text).toContain('CONTROL harmless line about tulips.');
        expect(text).not.toContain(CHEST_VALUE);
      } finally { ui.close(); }
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
});
