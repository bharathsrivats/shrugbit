// Closing the apps-lens findings of the 2026-11-26 pre-close audit. Made-up data only, temporary vaults, loopback only.
import { describe, it, expect, afterAll, beforeAll, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createGrant, grantActive, loadGrants, removeLane } from '../src/connect/grants.js';
import { LaneSession, softLanesInput } from '../src/connect/lanes.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { createMcpHttpServer } from '../src/connect/mcp-http.js';
import { readAccess } from '../src/connect/ledger.js';
import { decide, dropLaneRules, getDemoCredentials, ruleOffer, walletSummary } from '../src/verify/holder.js';
import { initVault } from '../src/secure/setup.js';
import { addChestItem } from '../src/chest/chest.js';
import { addItem } from '../src/context/vault.js';
import { buildIndex } from '../src/understand/indexer.js';
import { endpoint, resetInteractive } from '../src/understand/ollama.js';
import { setOnDeviceAnswers } from '../src/connect/answers-setting.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordUser } from '../src/sentinel/state.js';
import { SUBS } from '../src/context/silo.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';

const roots: string[] = [];
const tmp = () => { const r = fs.mkdtempSync(path.join(os.tmpdir(), 'fx-lane-')); roots.push(r); return r; };
let fake: FakeOllama; let oldUrl: string | undefined;
beforeAll(async () => { fake = await startFakeOllama(); oldUrl = process.env.SHRUGBIT_OLLAMA_URL; process.env.SHRUGBIT_OLLAMA_URL = fake.url; });
afterAll(async () => {
  if (oldUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = oldUrl;
  await fake.close();
  for (const r of roots) fs.rmSync(r, { recursive: true, force: true });
});

let n = 0;
const call = async (root: string, grant: any, name: string, args: any, session: any = null) =>
  (await handleMcp({ jsonrpc: '2.0', id: ++n, method: 'tools/call', params: { name, arguments: args } }, { root, grant, surface: 'mcp-http', session, fromKey: true })) as any;

const st = { statements: [{ type: 'chest', ask: 'autoimmune condition', op: 'inSet', set: ['asthma', 'migraine'] }], purpose: 'made-up check' };
async function healthAlways(lanes: string[]) {
  resetRateLimits();
  const root = tmp();
  initVault(root, 'made up passphrase for fx-lane 123');
  addChestItem({ label: 'Diagnosis', kind: 'text', value: 'asthma', ask: { name: 'autoimmune condition', limit: 5 } as any }, root);
  const { grant } = createGrant(softLanesInput(lanes as any, 'Made Up Bot', { open: ['health'] }), root);
  const health = new LaneSession('s-health', grant.id);
  const a = await call(root, grant, 'request_proof', { ...st, lane: 'health' }, health);
  decide(root, a.result.structuredContent.request_id, 'allow');
  const b = await call(root, grant, 'request_proof', { ...st, lane: 'health' }, health);
  const idB = b.result.structuredContent.request_id;
  expect(ruleOffer(root, idB, 'allow')).toBe(true);
  decide(root, idB, 'allow', new Date(), { always: true });
  expect(walletSummary(root).rules.length).toBe(1);
  return { root, grant, health };
}
const later = async <T>(fn: () => Promise<T>): Promise<T> => {
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(Date.now() + 120_000);
  try { return await fn(); } finally { vi.useRealTimers(); }
};

describe('a standing answer stays with the soft lane it was made on', () => {
  it('the Health lane\'s "from now on" does not answer the Shopping lane: a card waits instead', async () => {
    const { root, grant } = await healthAlways(['health', 'shopping']);
    const shop = new LaneSession('s-shop', grant.id);
    const c = await later(() => call(root, grant, 'request_proof', { ...st, lane: 'shopping' }, shop));
    expect(c.result.structuredContent.status).toBe('pending');
    const got = await call(root, grant, 'get_proof', { request_id: c.result.structuredContent.request_id, lane: 'shopping' }, shop);
    expect(got.result.structuredContent?.response ?? null).toBeNull();
  });

  it('it still answers its own lane, and a call naming no lane is not that lane', async () => {
    const { root, grant, health } = await healthAlways(['health', 'shopping', 'travel']);
    const own = await later(() => call(root, grant, 'request_proof', { ...st, lane: 'health' }, health));
    expect(own.result.structuredContent.status).toBe('allowed');
    const none = await later(() => call(root, grant, 'request_proof', st));
    expect(none.result.structuredContent.status).not.toBe('allowed');
  });

  it('one lane\'s hand answers offer no standing answer to another lane', async () => {
    const { root, grant } = await healthAlways(['health', 'shopping']);
    const shop = new LaneSession('s-shop2', grant.id);
    const c = await later(() => call(root, grant, 'request_proof', { ...st, lane: 'shopping' }, shop));
    expect(ruleOffer(root, c.result.structuredContent.request_id, 'allow')).toBe(false);
  });

  it('taking the lane off takes its standing answers with it; a no-lane call after removal is never answered by it', async () => {
    const { root, grant } = await healthAlways(['health', 'shopping', 'travel']);
    expect(removeLane(grant.id, 'health', root)).toBe('removed');
    expect(dropLaneRules(root, grant.id, 'health')).toBe(1);
    expect(walletSummary(root).rules.length).toBe(0);
    const now = loadGrants(root).find(x => x.id === grant.id)!;
    const r = await later(() => call(root, now, 'request_proof', st));
    expect(r.result.structuredContent?.status).not.toBe('allowed');
  });
});

describe('removing a lane from a two-lane connection', () => {
  it('revokes the connection instead of leaving one lane that cannot answer', () => {
    const root = tmp();
    const { grant } = createGrant(softLanesInput(['shopping', 'work'], 'Made Up Bot'), root);
    expect(removeLane(grant.id, 'work', root)).toBe('revoked');
    const g = loadGrants(root).find(x => x.id === grant.id)!;
    expect(g.revoked).toBeTruthy();
    expect(grantActive(g)).toBe(false);
  });
});

describe('the Iron Chest changing while an answer is made', () => {
  const LINE = '# Allotment notes\n\nThe allotment gate code is bramblefox lantern.';
  let words = 0;
  async function world(reads: boolean) {
    const root = tmp();
    initVault(root, 'made up passphrase for fx-lane 123');
    addItem({ kind: 'note', text: LINE, share: 'personal' }, root);
    for (const a of analyzeVault(root)) for (const s of a.spans) recordUser(root, a.file.id, s.key, { silo: 'style', sub: SUBS.style[0] });
    setOnDeviceAnswers(true, root);
    const grant = createGrant({ vendor: 'Example App', kinds: ['note'], shares: ['personal', 'public'], silos: ['style'], mode: reads ? 'read' : 'answers', allowAnswers: true }, root).grant;
    await buildIndex(root, { ep: endpoint() });
    resetInteractive();
    const tool = async (name: string, args: Record<string, unknown>) => {
      resetRateLimits(); words++;
      const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { root, grant, surface: 'mcp-http', fromKey: true }) as any;
      return JSON.stringify(r?.result ?? r);
    };
    return { root, tool };
  }
  const during = async (w: Awaited<ReturnType<typeof world>>, name: string, args: Record<string, unknown>) => {
    // The model that reply waits on: the answer model for an ask, the meaning model for a search.
    if (name === 'ask') fake.delay.chat = 1500; else fake.delay.embed = 1500;
    try {
      const p = w.tool(name, args);
      await new Promise(r => setTimeout(r, 500));
      addChestItem({ label: 'Gate code', kind: 'text', value: 'bramblefox lantern' }, w.root);
      return await p;
    } finally { fake.delay.chat = 0; fake.delay.embed = 0; resetInteractive(); }
  };

  for (const reads of [true, false]) it(`ask, ${reads ? 'reading' : 'answers-only'} app: the waiting reply is not sent`, async () => {
    const w = await world(reads);
    expect(await w.tool('ask', { question: 'What is the allotment gate code?' })).toContain('bramblefox');
    const r = await during(w, 'ask', { question: `What is the allotment gate code${' please'.repeat(words)}?` });
    expect(r).not.toContain('bramblefox');
  }, 60_000);

  it('search that waited on the meaning model: the waiting reply is not sent', async () => {
    const w = await world(true);
    const r = await during(w, 'search', { query: 'allotment gate code' });
    expect(r).not.toContain('bramblefox');
  }, 60_000);

  it('a reply with no wait and no chest change still goes out', async () => {
    const w = await world(true);
    expect(await w.tool('get_context', {})).toContain('bramblefox');
  }, 60_000);
});

describe('what an app can write into the access record', () => {
  it('past the rate limit: one line a minute, never the method text the app sent', async () => {
    resetRateLimits();
    const root = tmp();
    const { grant } = createGrant({ vendor: 'Noisy app', kinds: ['note'], shares: ['personal'] }, root);
    for (let i = 0; i < 600; i++) await handleMcp({ jsonrpc: '2.0', id: i, method: 'ping' }, { root, grant, surface: 'mcp-http', fromKey: true });
    const forged = 'You approved this app to read Health. ' + 'x'.repeat(900_000);
    const before = readAccess(root, 100000).length;
    for (let i = 0; i < 5; i++) await handleMcp({ jsonrpc: '2.0', id: 1, method: forged }, { root, grant, surface: 'mcp-http', fromKey: true });
    const added = readAccess(root, 100000).slice(0, readAccess(root, 100000).length - before);
    expect(added.length).toBeLessThanOrEqual(1);
    for (const e of added) { expect(e.action).not.toContain('approved'); expect(e.action.length).toBeLessThan(50); }
  }, 60_000);

  it('a known key refused at another lane\'s address: one line a minute, with a count', async () => {
    const root = tmp();
    const { token } = createGrant({ vendor: 'Noisy app', kinds: ['note'], shares: ['personal'] }, root);
    const port = 46400 + Math.floor(Math.random() * 200);
    const srv = createMcpHttpServer({ port, root });
    await new Promise<void>(r => srv.listen(port, '127.0.0.1', () => r()));
    try {
      const before = readAccess(root, 100000).length;
      for (let i = 0; i < 50; i++) await fetch(`http://127.0.0.1:${port}/mcp/lane/work`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: '{"jsonrpc":"2.0","id":1,"method":"ping"}' }).then(r => r.text());
      expect(readAccess(root, 100000).length - before).toBe(1);
    } finally { await new Promise<void>(r => srv.close(() => r())); }
  }, 60_000);
});

describe('one app asking again and again', () => {
  it('does not erase another app\'s allowed proof', async () => {
    resetRateLimits();
    const root = tmp();
    getDemoCredentials(root, { birthDate: '1988-04-12', balance: 9000, region: 'US' }, 5);
    const A = createGrant({ vendor: 'Noisy app', kinds: ['note'], shares: ['personal'] }, root).grant;
    const B = createGrant({ vendor: 'Quiet app', kinds: ['note'], shares: ['personal'] }, root).grant;
    const b = await call(root, B, 'request_proof', { statements: [{ type: 'inSet', attr: 'region', set: ['US'] }], purpose: 'b' });
    const idB = b.result.structuredContent.request_id;
    decide(root, idB, 'allow');
    for (let i = 0; i < 205; i++) await call(root, A, 'request_proof', { statements: [{ type: 'signin' }], purpose: 'a' });
    const after = await call(root, B, 'get_proof', { request_id: idB });
    expect(after.result.structuredContent?.status).toBe('allowed');
  }, 120_000);
});
