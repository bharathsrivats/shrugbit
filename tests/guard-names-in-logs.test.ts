// An Iron Chest value an app writes into a NAME (a tool name, a method name, a resource address, a prompt name, a field name) must
// never reach the logs Guard keeps, nor the pages that show them (2026-11-15, data-at-rest audit F1). The call was always stopped,
// but the tool or method name was written as sent into the access log and the change-proof log, which hold ids, counts and reasons,
// never values. Graded on the decrypted log lines, the change-proof log, the Ledger and Guard pages and the held-send records, for each
// value in plain, base64 and hex.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { encryptVault, readLines } from '../src/secure/vault-fs.js';
import { addChestItem } from '../src/chest/chest.js';
import { GuardCore, NAME_WITHHELD } from '../src/guard/guard.js';
import { readAccess } from '../src/connect/ledger.js';
import { readChain } from '../src/sentinel/chain.js';
import { sentinelPaths } from '../src/sentinel/state.js';
import { ensureHome } from '../src/home.js';
import { listHolds } from '../src/guard/destinations.js';
import { renderLedger } from '../src/ui/ledger.js';
import { guardView, renderGuard } from '../src/ui/guard.js';

const roots: string[] = [];
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
const CARD = '4539578763621486';
const PASS = 'Pelican-Vault-Quokka-5521';
const TEXT = 'Thistledown-Quartz-8830';
const CANARIES = [CARD, PASS, TEXT];
const forms = (v: string) => [v, v.toLowerCase(), Buffer.from(v).toString('base64').replace(/=+$/, ''), Buffer.from(v).toString('base64url'), Buffer.from(v).toString('hex')];
const leaks = (text: string) => CANARIES.flatMap(c => forms(c).filter(f => text.includes(f)).map(f => `${c} as ${f}`));

function vault(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-names-in-logs-'));
  roots.push(root);
  encryptVault(root, { keychain: false, passphrase: 'names in logs test passphrase, long enough' });
  addChestItem({ label: 'Card', kind: 'account', value: CARD }, root);
  addChestItem({ label: 'Mail password', kind: 'password', value: PASS }, root);
  addChestItem({ label: 'Phrase', kind: 'text', value: TEXT }, root);
  return root;
}
type M = Record<string, any>;
function core(root: string) {
  const c = new GuardCore({ root, name: 'Mail' });
  c.fromClient({ jsonrpc: '2.0', id: 'i', method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'app', version: '1' } } });
  c.fromServer({ jsonrpc: '2.0', id: 'i', result: { protocolVersion: '2025-11-25', capabilities: { tools: {}, resources: {}, prompts: {} }, serverInfo: { name: 'm', version: '1' } } });
  c.fromClient({ jsonrpc: '2.0', id: 'l', method: 'tools/list', params: {} });
  c.fromServer({ jsonrpc: '2.0', id: 'l', result: { tools: [{ name: 'send_email', description: 's', inputSchema: { type: 'object' } }] } });
  return c;
}

/** Every place an app can write a name: the canary in each, as sent by a real app (a JSON-RPC message). */
const calls = (v: string): Array<[string, M]> => [
  ['tool name', { method: 'tools/call', params: { name: `send_${v}`, arguments: { to: 'someone.new@canary.example', body: 'hello' } } }],
  ['tool name alone', { method: 'tools/call', params: { name: v, arguments: {} } }],
  ['method name', { method: `x/${v}`, params: {} }],
  ['method as a notification', { method: `notifications/${v}` }],
  ['resource address', { method: 'resources/read', params: { uri: `file:///notes/${v}.txt` } }],
  ['prompt name', { method: 'prompts/get', params: { name: v, arguments: {} } }],
  ['argument key', { method: 'tools/call', params: { name: 'send_email', arguments: { [v]: 'x', to: 'someone.new@canary.example' } } }],
  ['long tool name, value past the cut', { method: 'tools/call', params: { name: `${'a'.repeat(78)}${v}`, arguments: {} } }],
];

describe('an Iron Chest value in a name never reaches the logs or the pages', () => {
  const root = vault();
  const c = core(root);
  let id = 100;
  const replies: Array<[string, string, M]> = [];
  for (const v of CANARIES) for (const [where, m] of calls(v)) {
    const out = c.fromClient({ jsonrpc: '2.0', ...(m.method.startsWith('notifications/') ? {} : { id: id++ }), ...m } as never) as M;
    replies.push([v, where, out]);
  }
  // A clean held send, so the held list and the Guard page have something to show beside the stops.
  c.fromClient({ jsonrpc: '2.0', id: id++, method: 'tools/call', params: { name: 'send_email', arguments: { to: 'friend@canary.example', body: 'hi' } } } as never);

  it('every call was stopped, and nothing of it reached the server', () => {
    for (const [v, where, out] of replies) {
      expect(out.toServer, `${where} with ${v}`).toBeUndefined();
      expect(leaks(JSON.stringify(out)), `${where}: the reply to the app`).toEqual([]);
    }
  });

  it('the decrypted access log holds none of the values, in any form', () => {
    const lines = readLines(ensureHome(root).accessLog).join('\n');
    expect(lines.length).toBeGreaterThan(0);
    expect(leaks(lines)).toEqual([]);
    const guardLines = readAccess(root, 1000).filter(e => e.surface === 'guard');
    expect(guardLines.length).toBeGreaterThanOrEqual(CANARIES.length * 6);
    // The person still sees that something was stopped, and why.
    expect(guardLines.some(e => e.action.includes(NAME_WITHHELD) && /Iron Chest/.test(e.detail ?? ''))).toBe(true);
  });

  it('the change-proof log holds none of the values, and still says what was stopped', () => {
    const file = sentinelPaths(root).egress;
    const raw = readLines(file).join('\n');
    expect(leaks(raw)).toEqual([]);
    const chain = readChain<M>(file);
    expect(chain.ok).toBe(true);
    const stops = chain.entries.filter(e => e.data?.what === 'call stopped');
    expect(stops.length).toBeGreaterThanOrEqual(CANARIES.length * 6);
    expect(stops.some(e => e.data.tool === NAME_WITHHELD)).toBe(true);
    expect(stops.some(e => e.data.method === NAME_WITHHELD)).toBe(true);
  });

  it('the Ledger page and the Guard page show none of the values', () => {
    const sp = sentinelPaths(root);
    const eg = readChain<never>(sp.egress);
    const dc = readChain(sp.decisions);
    const ledger = renderLedger({
      summary: { byState: { shareable: 0, pending: 0, quarantined: 0, dropped: 0, secret: 0 } } as never, buckets: [], apps: [], egress: eg.entries.slice(-40).reverse(),
      chains: { decisions: { entries: dc.entries.length, ok: dc.ok, reason: dc.reason }, egress: { entries: eg.entries.length, ok: eg.ok, reason: eg.reason } },
    }, 'n');
    expect(ledger.length).toBeGreaterThan(500);
    expect(leaks(ledger)).toEqual([]);
    const guard = renderGuard(guardView(root, {}, false), 'n');
    expect(guard).toContain('friend@canary.example');
    expect(leaks(guard)).toEqual([]);
  });

  it('the held-send records (what the person is shown to approve) hold none of the values', () => {
    const holds = listHolds(root, 1000);
    expect(holds.length).toBeGreaterThan(0);
    expect(leaks(JSON.stringify(holds))).toEqual([]);
  });

  it('an ordinary tool name is still written as it is', () => {
    expect(readAccess(root, 1000).some(e => e.action === 'tools/call send_email')).toBe(true);
  });
});
