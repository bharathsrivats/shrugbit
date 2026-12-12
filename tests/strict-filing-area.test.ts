// A line whose area only the sorter chose (no tap of the person's) is not delivered
// into an everyday area while strict filing is on; it becomes a one-tap card. Locked-area filing is left as it is.
// (2) Turning strict filing off is a loosening: it takes the explicit confirmation and the owner's proof the app uses for loosening, is
// written to the decisions chain (shown on the Ledger page), and is refused on any error, leaving strict filing on.
// (3) The state and the switch are on the Review page in plain words, with what turning it off means.
// (4) A fresh vault holds no rule approval and no phone filing written before the markers.
// Simulated notes, temporary vaults, loopback only; no model is called.
import { describe, it, expect, afterAll, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { addItem } from '../src/context/vault.js';
import { setStrictFiling, getStrictFilingRaw } from '../src/context/tags.js';
import { analyzeVault, type SpanView } from '../src/sentinel/analyze.js';
import { loadState, recordModel, recordUser, sentinelPaths } from '../src/sentinel/state.js';
import { readChain } from '../src/sentinel/chain.js';
import { createGrant, loadGrants } from '../src/connect/grants.js';
import { KINDS } from '../src/context/doc.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { createUiServer } from '../src/server.js';
import { renderTags } from '../src/ui/tags.js';
import { runPage } from './helpers/page-vm.js';
import { freePort } from './helpers/ports.js';

process.env.CI = '1';
const roots: string[] = [];
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
const vault = (name: string) => { const r = fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-sfa-${name}-`)); roots.push(r); return r; };
const spanOf = (root: string, id: string, text: string): SpanView => analyzeVault(root).find(a => a.file.id === id)!.spans.find(s => s.text === text)!;
function note(root: string, text: string, silo: string, sub: string, title = 'Note'): string {
  const id = addItem({ kind: 'note', title, text, share: 'personal' }, root).id;
  const sents = analyzeVault(root).find(a => a.file.id === id)!.spans.filter(s => s.unit !== 'heading');
  recordModel(root, id, sents.map(s => ({ key: s.key, silo: silo as never, sub, flag: 'ok' as const, margin: 0.9, alts: [`${silo}/${sub}`] })), { model: 'embed:test', prompt: 'embed-v1' });
  return id;
}
async function reads(root: string, silos?: string[]): Promise<string> {
  resetRateLimits();
  const g = createGrant({ vendor: `App ${Math.random()}`, kinds: [...KINDS], shares: ['personal'], ...(silos ? { silos: silos as never } : {}) }, root).grant;
  const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_context', arguments: { max_tokens: 50000 } } }, { root, grant: loadGrants(root).find(x => x.id === g.id)!, surface: 'mcp-stdio' }) as { result: { content: Array<{ text: string }> } };
  return r.result.content[0].text;
}
let server: http.Server | null = null;
let origin = '';
async function serve(root: string) {
  const port = await freePort();
  origin = `http://127.0.0.1:${port}`;
  server = createUiServer({ port, mcpPort: port + 1, root, autoSweep: false });
  await new Promise<void>(r => server!.listen(port, '127.0.0.1', () => r()));
}
afterEach(() => { server?.close(); server = null; });
const post = async (p: string, body: unknown) => { const r = await fetch(`${origin}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json() as any }; };

const PLAIN = 'Sowed the broad beans by the shed.';
describe('(1) F6: strict filing covers apps granted by area', () => {
  it('strict on (as shipped): a line only the sorter placed in an everyday area reaches no app given every everyday area, and none given that area', async () => {
    const root = vault('f6');
    note(root, PLAIN, 'interests', 'hobbies');
    expect(await reads(root)).not.toContain(PLAIN);
    expect(await reads(root, ['interests'])).not.toContain(PLAIN);
  });
  it('it is a one-tap card; the tap delivers it to the area app', async () => {
    const root = vault('f6card');
    const id = note(root, PLAIN, 'interests', 'hobbies');
    const key = spanOf(root, id, PLAIN).key;
    await serve(root);
    const { items } = (await post('/api/review/list', { limit: 1000 })).json as { items: Array<{ fileId: string; key: string; suggest?: { tag: string; strict?: true } }> };
    const c = items.find(x => x.fileId === id && x.key === key);
    expect(c?.suggest).toMatchObject({ tag: 'hobbies', strict: true });
    expect((await post('/api/review/decide', { fileId: id, key, tags: ['hobbies'] })).status).toBe(200);
    expect(await reads(root)).toContain(PLAIN);
  });
  it('controls: strict off delivers it as before; the person\'s own area answer, or "Looks right" for the area, delivers it with strict on', async () => {
    const off = vault('f6off');
    setStrictFiling(false, off);
    note(off, PLAIN, 'interests', 'hobbies');
    expect(await reads(off)).toContain(PLAIN);
    for (const d of [{ silo: 'interests', sub: 'hobbies' }, { area: 'interests' }] as const) {
      const root = vault('f6own');
      const id = note(root, PLAIN, 'interests', 'hobbies');
      recordUser(root, id, spanOf(root, id, PLAIN).key, d as never);
      expect(await reads(root), JSON.stringify(d)).toContain(PLAIN);
    }
  });
  it('locked areas are left as they are: for a line the sorter placed in Health, an app given Health reads the same with strict on and off', async () => {
    const seen: boolean[] = [];
    for (const strict of [true, false]) {
      const root = vault('f6lock');
      setStrictFiling(strict, root);
      const T = 'Physio on Tuesday at nine.';
      const id = note(root, T, 'health', 'care');
      const sp = spanOf(root, id, T);
      expect(sp.silos).toEqual(['health']);
      seen.push((await reads(root, ['health'])).includes(T));
    }
    expect(seen[0]).toBe(seen[1]);
  });
});

describe('(2) turning strict filing off is a confirmed, logged loosening that fails closed', () => {
  it('off without the confirmation is refused and nothing changes; with it, it is off and the change is in the decisions chain; on needs no confirmation and is logged', async () => {
    const root = vault('route');
    await serve(root);
    const r1 = await post('/api/tags/strict-filing', { on: false });
    expect(r1.status).toBe(400);
    expect(getStrictFilingRaw(root)).toBe('unset');
    const r2 = await post('/api/tags/strict-filing', { on: false, confirm: 'turn off' });
    expect(r2.status).toBe(200);
    expect(r2.json.strictFiling).toEqual({ on: false, why: 'yours' });
    expect((await post('/api/tags/strict-filing', { on: true })).json.strictFiling).toEqual({ on: true, why: 'yours' });
    const log = readChain<{ on: boolean; was: boolean }>(sentinelPaths(root).decisions).entries.filter(e => e.type === 'strict-filing').map(e => e.data);
    expect(log).toEqual([{ on: false, was: true }, { on: true, was: false }]);
  });
  it('a change that cannot be recorded is refused and strict filing stays on', async () => {
    const root = vault('nolog');
    await serve(root);
    const dec = sentinelPaths(root).decisions;
    fs.rmSync(dec, { force: true, recursive: true });
    fs.mkdirSync(dec, { recursive: true });   // the chain cannot be appended to
    const r = await post('/api/tags/strict-filing', { on: false, confirm: 'turn off' });
    expect(r.status).toBe(503);
    expect(getStrictFilingRaw(root) === 'off').toBe(false);
    fs.rmSync(dec, { force: true, recursive: true });
  });
  it('the Ledger page lists the change', async () => {
    const root = vault('ledger');
    await serve(root);
    await post('/api/tags/strict-filing', { on: false, confirm: 'turn off' });
    const html = await (await fetch(`${origin}/ledger`)).text();
    expect(html).toContain('id="ledger-strict"');
    expect(html).toMatch(/Strict filing[\s\S]*turned off/);
  });
});

describe('(3) the Review page shows strict filing and its switch in plain words', () => {
  for (const yes of [true, false]) {
    it(yes ? 'on: says what it does and what turning it off means; Turn off asks first and sends the confirmation' : 'Turn off, answered No: nothing is sent and it stays on', async () => {
      const root = vault('page');
      await serve(root);
      const calls: Array<{ route: string; body: any }> = [];
      const api = async (route: string, body: any) => { calls.push({ route, body }); const r = await post(route, body ?? {}); if (r.status !== 200) throw new Error(r.json.error); return r.json; };
      const pg = runPage(renderTags('n'), { api, confirm: yes });
      await pg.settle();
      const card = pg.el('strict-filing-card').innerHTML;
      expect(card).toContain('Strict filing is on');
      expect(card).toMatch(/everyday/);
      expect(card).toMatch(/turning it off/i);
      await pg.handlers['strict-filing']({ dataset: { strictFiling: 'off' } });
      await pg.settle();
      expect(pg.confirms.length).toBe(1);
      const sent = calls.filter(c => c.route === '/api/tags/strict-filing');
      if (yes) {
        expect(sent.map(c => c.body)).toEqual([{ on: false, confirm: 'turn off' }]);
        expect(pg.el('strict-filing-card').innerHTML).toContain('Strict filing is off');
        expect(getStrictFilingRaw(root)).toBe('off');
      } else {
        expect(sent).toEqual([]);
        expect(pg.el('strict-filing-card').innerHTML).toContain('Strict filing is on');
        expect(getStrictFilingRaw(root)).toBe('unset');
      }
    });
  }
});

describe('(4) markers in a fresh vault', () => {
  it('a fresh vault holds no rule approval and no phone filing at all, so none without its marker', () => {
    const root = vault('fresh');
    note(root, PLAIN, 'interests', 'hobbies');
    const user = Object.values(loadState(root).state.user);
    expect(user.filter(d => d.tags?.length && !d.rule).length + user.filter(d => d.silo && !(d as { bulk?: true }).bulk).length).toBe(0);
    expect(user.length).toBe(0);
  });
});
