// One exit point for an app's reply (2026-10-10). The reply's records (its access-log line and the entry saying what left)
// were written while the reply was being built, before the Iron Chest's last check. When that check stopped the reply, the
// Ledger still showed the read as served and the egress log said its text had left. (Until 2026-10-27 a simulated bill was
// a third record; Shrugbit moves no money now.)
// Now the records are held until the reply passes, then written before it is sent; a stopped reply leaves one "denied" line.
// Found while closing the uncovered list of the 2026-10-10 improvement pass. The same change found that an answer in
// several parts skipped the last check altogether (it looked for sources only at the top level).
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem, listContext } from '../src/context/vault.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import * as chest from '../src/chest/chest.js';
import { addProfileLines } from '../src/profile/store.js';
import { createGrant, loadGrants, type Grant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { readAccess } from '../src/connect/ledger.js';
import { readChain } from '../src/sentinel/chain.js';
import { sentinelPaths, recordUser } from '../src/sentinel/state.js';
import { analyzeFile } from '../src/sentinel/analyze.js';
import { buildIndex } from '../src/understand/indexer.js';
import { resetInteractive } from '../src/understand/ollama.js';
import { SILOS } from '../src/context/silo.js';
import { KINDS } from '../src/context/doc.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { setOnDeviceAnswers } from '../src/connect/answers-setting.js';

vi.mock('../src/chest/chest.js', async importOriginal => {
  const real = await importOriginal<typeof import('../src/chest/chest.js')>();
  return { ...real, guardEgress: vi.fn(real.guardEgress) };
});

/** An app on a vault whose approved profile carries a gate code split over two lines; with `chestIt`, the code is in the chest. */
function setup(chestIt: boolean) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-exit-records-'));
  setOnDeviceAnswers(true, root); // these tests are about the ask tool, which is offered only while the setting is on
  addItem({ kind: 'note', text: 'Vault for the exit records test.', share: 'personal' }, root);
  encryptVault(root, { keychain: false, passphrase: 'exit records passphrase long enough' });
  addProfileLines('about.md', ['Side gate code is 4096', '7731, the keypad by the bins.', 'Works the morning shift at the bakery.'], root);
  if (chestIt) chest.addChestItem({ label: 'Gate code', value: '4096 7731', kind: 'number' }, root);
  const app = createGrant({ vendor: 'An app', kinds: [...KINDS], shares: ['personal'], silos: [...SILOS] }, root).grant;
  const rpc = (method: string, params: Record<string, unknown> = {}) => {
    resetRateLimits();
    return handleMcp({ jsonrpc: '2.0', id: 1, method, params }, { root, grant: loadGrants(root).find(x => x.id === app.id)!, surface: 'mcp-stdio' }) as Promise<{ result?: any; error?: any }>;
  };
  const records = () => ({
    access: readAccess(root, 1000).filter(a => a.grantId === app.id),
    egress: readChain<{ grant?: string; tool?: string }>(sentinelPaths(root).egress).entries.filter(e => e.type === 'egress' && e.data.grant === app.id),
  });
  return { root, app, rpc, records };
}

describe("a reply the last check stops leaves no record of a read", () => {
  it('get_context and resources/read: one "denied" line each, nothing in the egress log', async () => {
    const v = setup(true);
    const ctx = await v.rpc('tools/call', { name: 'get_context', arguments: { max_tokens: 50000 } });
    expect(JSON.stringify(ctx.result)).not.toMatch(/7731/);
    expect(ctx.result.content[0].text).toBe('Not available.');
    const res = await v.rpc('resources/read', { uri: 'shrugbit://context' });
    expect(res.result).toBeUndefined();
    const r = v.records();
    expect(r.access.filter(a => a.outcome === 'ok')).toEqual([]);
    expect(r.access.filter(a => a.outcome === 'denied' && a.detail === 'withheld by the Iron Chest check').map(a => a.action).sort()).toEqual(['get_context', 'resources/read']);
    expect(r.egress).toEqual([]);
    // The check's own record of the stop is still there.
    expect(readChain(sentinelPaths(v.root).egress).entries.filter(e => e.type === 'chest-block').length).toBe(2);
  });
  it('the control: without the code in the chest, the same reads are served, logged and recorded as having left', async () => {
    const v = setup(false);
    const ctx = await v.rpc('tools/call', { name: 'get_context', arguments: { max_tokens: 50000 } });
    expect(ctx.result.content[0].text).toContain('7731, the keypad by the bins.');
    expect((await v.rpc('resources/read', { uri: 'shrugbit://context' })).result.contents[0].text).toContain('7731');
    const r = v.records();
    expect(r.access.filter(a => a.outcome === 'ok').map(a => a.action).sort()).toEqual(['get_context', 'resources/read context']);
    expect(r.egress.map(e => e.data.tool).sort()).toEqual(['get_context', 'resources/read']);
  });
});

describe('an answer in several parts passes the last check like any other', () => {
  let fake: FakeOllama;
  const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;
  beforeAll(async () => { fake = await startFakeOllama(); process.env.SHRUGBIT_OLLAMA_URL = fake.url; });
  afterAll(async () => { await fake.close(); if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl; });

  it("the check reads every part's sources", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-exit-parts-'));
    setOnDeviceAnswers(true, root); // the ask tool is offered only while the setting is on
    for (const text of ['Tobias lands Thu Nov 12 at 3:40pm.', 'Tobias stays until Sunday the 22nd.']) {
      const n = addItem({ kind: 'note', text, share: 'personal' }, root);
      for (const s of analyzeFile(listContext(root).find(f => f.id === n.id)!, root).spans) recordUser(root, n.id, s.key, { silo: 'family', sub: 'relatives' });
    }
    resetInteractive();
    await buildIndex(root, {});
    const g: Grant = createGrant({ vendor: 'Parts test', kinds: [...KINDS], shares: ['personal'], silos: ['family'], mode: 'read', allowAnswers: true }, root).grant;
    const pick = (prompt: string, needle: string, answer: string) => { const m = new RegExp(`\\[(\\d+)\\] \\([^)]*\\)\\n[^\\n]*${needle}`).exec(prompt); return m ? `${answer} [${m[1]}]` : 'NOT IN MY NOTES'; };
    fake.answer = p => (/Question: When does Tobias land/.test(p) ? pick(p, 'Tobias lands', 'Tobias lands Thu Nov 12 at 3:40pm.') : pick(p, 'stays until', 'Tobias stays until Sunday the 22nd.'));
    const spy = vi.mocked(chest.guardEgress);
    spy.mockClear();
    resetRateLimits();
    const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ask', arguments: { question: 'When does Tobias land, and how long is he staying?' } } }, { root, grant: loadGrants(root).find(x => x.id === g.id)!, surface: 'mcp-http' }) as { result: { structuredContent: { parts: Array<{ sources: unknown[] }> } } };
    fake.answer = undefined;
    const parts = r.result.structuredContent.parts;
    expect(parts.length).toBe(2);
    expect(parts.every(p => p.sources.length > 0)).toBe(true);
    const checked = spy.mock.calls.filter(c => c[1] === 'mcp ask').map(c => c[0]);
    expect(checked).toEqual([parts.map(p => p.sources)]);
  }, 60_000);
});
