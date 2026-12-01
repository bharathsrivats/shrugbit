// Lanes on the person's pages (src/ui/share.ts, src/ui/recall.ts, the /api/lanes routes): the Share page groups connections
// by agent, says in one sentence why threads get lanes, adds a lane from a template and shows the address to paste; a
// locked area opens only for the lane it is for; taking one lane off leaves the others; and "who has read this" names the
// agent and the lane of every delivery. The page script is run in Node (helpers/page-vm.ts); how the page looks was checked
// in a browser.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { addItem } from '../src/context/vault.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordUser } from '../src/sentinel/state.js';
import { createGrant, loadGrants, type Grant } from '../src/connect/grants.js';
import { laneInput, softLanesInput } from '../src/connect/lanes.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { noteRecall } from '../src/connect/recall.js';
import { PRESETS } from '../src/connect/presets.js';
import { renderShare } from '../src/ui/share.js';
import { seenSection } from '../src/ui/recall.js';
import { createUiServer } from '../src/server.js';
import { press, runPage, stub } from './helpers/page-vm.js';
import { listenInRange } from './helpers/lane-ports.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-lanes-pages-'));
let server: http.Server;
let port = 0;
const MCP_PORT = 4123;

const post = (p: string, body: unknown) => new Promise<{ status: number; json: any; text: string }>((resolve, reject) => {
  const data = JSON.stringify(body);
  const r = http.request({ host: '127.0.0.1', port, method: 'POST', path: p, headers: { Host: `127.0.0.1:${port}`, Origin: `http://127.0.0.1:${port}`, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } }, res => {
    let t = ''; res.setEncoding('utf8'); res.on('data', c => { t += c; }); res.on('end', () => { let j: any = null; try { j = JSON.parse(t); } catch { /* page */ } resolve({ status: res.statusCode ?? 0, json: j, text: t }); });
  });
  r.on('error', reject); r.write(data); r.end();
});
const get = (p: string) => new Promise<{ status: number; text: string }>((resolve, reject) => {
  http.get({ host: '127.0.0.1', port, path: p, headers: { Host: `127.0.0.1:${port}` } }, res => { let t = ''; res.setEncoding('utf8'); res.on('data', c => { t += c; }); res.on('end', () => resolve({ status: res.statusCode ?? 0, text: t })); }).on('error', reject);
});

beforeAll(async () => {
  resetRateLimits();
  ({ server, port } = await listenInRange(p => createUiServer({ port: p, mcpPort: MCP_PORT, root })));
}, 60_000);
afterAll(() => { server?.close(); });

const view = (grants: Grant[], online: string | null = null) => renderShare({
  grants, access: [], mcpUrl: `http://127.0.0.1:${MCP_PORT}/mcp`, projectDir: '/p', home: root, counts: { shareable: 1, privateCount: 0, unreviewed: 0 },
  presets: PRESETS, slices: {}, lanes: { base: `http://127.0.0.1:${MCP_PORT}`, online },
}, 'nonce');

describe('the Share page', () => {
  it('groups lanes by agent, says why in one sentence, and shows each lane\'s address to paste', () => {
    const r = mkdir();
    const a = createGrant(laneInput('shopping', 'Muse'), r).grant;
    const b = createGrant(laneInput('work', 'Muse'), r).grant;
    const c = createGrant(laneInput('travel', 'Grok Bot'), r).grant;
    const d = createGrant(softLanesInput(['family', 'companion'], 'dots'), r).grant;
    const plain = createGrant({ vendor: 'Cursor', kinds: ['note'], shares: ['personal'] }, r).grant;
    const html = view([a, b, c, d, plain], 'https://shrugbit-x.tail1.ts.net');
    expect(html).toContain('Your agent has threads. Give each thread its own lane.');
    // One heading per agent, each lane under its agent.
    const card = html.slice(html.indexOf('id="lanes-card"'), html.indexOf('id="connect-card"'));
    for (const name of ['Muse', 'Grok Bot', 'dots']) expect(card.match(new RegExp(`<h3>${name}</h3>`, 'g'))?.length, name).toBe(1);
    const muse = card.slice(card.indexOf('<h3>Muse</h3>'), card.indexOf('<h3>', card.indexOf('<h3>Muse</h3>') + 5));
    expect(muse).toContain('<b>Shopping</b>');
    expect(muse).toContain('<b>Work</b>');
    expect(muse).not.toContain('<b>Travel</b>');
    // The address to paste, here and for an agent in the cloud, each with a copy button.
    expect(card).toContain(`<code>http://127.0.0.1:${MCP_PORT}/mcp/lane/shopping</code>`);
    expect(card).toContain('data-action="copy-lane" data-v="https://shrugbit-x.tail1.ts.net/mcp/lane/work"');
    // Soft lanes: one address, a row per lane, each with its own "Remove this lane".
    expect(card).toContain(`data-action="remove-lane" data-id="${d.id}" data-lane="family"`);
    expect(card).toContain(`data-action="remove-lane" data-id="${d.id}" data-lane="companion"`);
    // dots pools what it learns across threads: said under its name.
    expect(card).toContain('pools what it learns across its threads');
    // A connection without lanes stays in the table of connections, not in the lanes card.
    expect(card).not.toContain('Cursor');
    const table = html.slice(html.indexOf('id="connect-card"'));
    expect(table).toContain('<b>Cursor</b>');
    expect(table).not.toContain('Muse (Shopping lane)');
    // "Add a lane" with the eight templates, and the addresses for an agent that signs in by itself.
    expect(card.match(/<option value="[a-z]+">/g)?.length).toBe(8);
    expect(card).toContain('Addresses for an agent that signs in by itself');
    expect(card).not.toMatch(/—/);
  });

  it('without phone access, says how a cloud agent can reach it instead of listing addresses it cannot use', () => {
    const html = view([], null);
    expect(html).toContain('No lanes yet.');
    expect(html).toContain('turn on <a href="/phone">phone access</a> first');
    expect(html).not.toContain('Addresses for an agent that signs in by itself');
  });

  it('the page script: the template\'s line and its locked area, then "Add a lane" sends exactly what the person chose', async () => {
    const html = view([]);
    const p = runPage(html, { path: '/share', api: (pth, body) => (pth === '/api/lanes/create' ? { grant: { agent: body.agent, lane: body.lane, vendor: `${body.agent} (Health coach lane)` }, token: 'sbt_made_up_lane_key', url: `http://127.0.0.1:${MCP_PORT}/mcp/lane/${body.lane}`, online: null } : {}) });
    const form = p.el('lane-form');
    form.agent.value = 'Muse';
    form.lane.value = 'health';
    for (const f of form.lane.listeners.change ?? []) f({});
    expect(p.el('lane-line').textContent).toContain('Gets your health notes only if you open Health for it');
    expect(p.el('lane-open').innerHTML).toContain('name="open" value="health"');
    expect(p.el('lane-open').innerHTML).not.toContain('checked');
    form.lane.value = 'shopping';
    for (const f of form.lane.listeners.change ?? []) f({});
    expect(p.el('lane-open').innerHTML).toBe('');
    form.lane.value = 'health';
    await form.listeners.submit[0]({ preventDefault() {}, target: form });
    await p.settle();
    // The page helper also records request headers since 2026-11-19 (tests/helpers/page-vm.ts); this test is about what is sent.
    expect(p.calls.map(({ path, body }) => ({ path, body }))).toEqual([{ path: '/api/lanes/create', body: { agent: 'Muse', lane: 'health', open: [] } }]);
    const box = p.el('lane-result');
    expect(box.hidden).toBe(false);
    expect(box.innerHTML).toContain(`http://127.0.0.1:${MCP_PORT}/mcp/lane/health`);
    expect(box.innerHTML).toContain('sbt_made_up_lane_key');
    expect(box.innerHTML).toContain('Paste this address into Muse\'s Health coach thread');
    // Copy and remove go where they say.
    const copy = stub({ tagName: 'BUTTON', dataset: { action: 'copy-lane', v: 'http://x/mcp/lane/health' } }, p);
    copy.closest = () => copy;
    await press(p, copy);
    expect((p as any).copied).toBe('http://x/mcp/lane/health');
  });
});

describe('the routes', () => {
  it('adds a lane, opens a locked area only for the lane it is for, and refuses everything else', async () => {
    const ok = await post('/api/lanes/create', { agent: 'Muse', lane: 'health', open: ['health'] });
    expect(ok.status, ok.text).toBe(200);
    expect(ok.json.url).toBe(`http://127.0.0.1:${MCP_PORT}/mcp/lane/health`);
    expect(ok.json.token).toMatch(/^sbt_/);
    expect(ok.json.grant).toMatchObject({ agent: 'Muse', lane: 'health', vendor: 'Muse (Health coach lane)' });
    expect(ok.json.grant.tokenHash).toBeUndefined();
    expect(ok.json.grant.scope.silos).toContain('health');
    const closed = await post('/api/lanes/create', { agent: 'Muse', lane: 'health' });
    expect(closed.json.grant.scope.silos).not.toContain('health');
    for (const [body, why] of [
      [{ agent: 'Muse', lane: 'shopping', open: ['health'] }, /no lane chosen here reads Health/],
      [{ agent: 'Muse', lane: 'work', open: ['identity'] }, /no lane chosen here reads Identity/],
      [{ agent: 'Muse', lane: 'nope' }, /unknown lane/],
      [{ agent: '', lane: 'work' }, /name the agent/],
      [{ agent: '​​', lane: 'work' }, /name the agent/],
      [{ agent: 'Muse', lanes: ['work'] }, /two or more lanes/],
      [{ agent: 'Muse', lanes: ['work', 'evil'] }, /unknown lane/],
      [{ agent: 'x'.repeat(41), lane: 'work' }, /too long/],
    ] as const) {
      const r = await post('/api/lanes/create', body);
      expect(`${JSON.stringify(body)} ${r.status}`).toBe(`${JSON.stringify(body)} 400`);
      expect(r.json.error).toMatch(why);
    }
  });

  it('soft lanes: one address for several threads; taking one lane off leaves the others, the last one revokes', async () => {
    const r = await post('/api/lanes/create', { agent: 'Grok Bot', lanes: ['shopping', 'travel', 'money'], open: ['money'] });
    expect(r.status, r.text).toBe(200);
    expect(r.json.url).toBe(`http://127.0.0.1:${MCP_PORT}/mcp`);
    expect(r.json.grant).toMatchObject({ agent: 'Grok Bot', lanes: ['shopping', 'travel', 'money'] });
    const id = r.json.grant.id;
    expect((await post('/api/lanes/remove', { id, lane: 'money' })).json).toEqual({ ok: true, revoked: false });
    const g = loadGrants(root).find(x => x.id === id)!;
    expect(g.lanes).toEqual(['shopping', 'travel']);
    expect(g.scope.silos).not.toContain('money');
    expect((await post('/api/lanes/remove', { id, lane: 'money' })).status).toBe(400);
    // Two lanes left: taking one off revokes the connection, since one soft lane alone answers nowhere (2026-11-26).
    expect((await post('/api/lanes/remove', { id, lane: 'shopping' })).json.revoked).toBe(true);
    expect(loadGrants(root).find(x => x.id === id)!.revoked).not.toBeNull();
  });

  it('the Share page served by Shrugbit shows the lanes it made', async () => {
    const page = await get('/share');
    expect(page.status).toBe(200);
    expect(page.text).toContain('Your agent has threads. Give each thread its own lane.');
    expect(page.text).toContain('<h3>Muse</h3>');
    expect(page.text).toContain(`http://127.0.0.1:${MCP_PORT}/mcp/lane/health`);
  });
});

describe('who has read this, by agent and lane', () => {
  it('one note read through two lanes of one agent: one card for the agent, each delivery with its lane', async () => {
    const r = mkdir();
    const text = 'Lanecheck line: I like short answers with bullet points.';
    addItem({ kind: 'note', text, share: 'personal' }, r);
    for (const an of analyzeVault(r)) for (const s of an.spans) if (s.text === text) recordUser(r, an.file.id, s.key, { silo: 'style', sub: 'answers' });
    const shop = createGrant(laneInput('shopping', 'Muse'), r).grant;
    const work = createGrant(laneInput('work', 'Muse'), r).grant;
    for (const g of [shop, work]) {
      const reply = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_context', arguments: {} } }, { root: r, grant: g, surface: 'mcp-http' });
      expect(JSON.stringify(reply)).toContain('Lanecheck');
    }
    const an = analyzeVault(r).find(a => a.spans.some(s => s.text === text))!;
    const seen = noteRecall(an, r);
    expect(seen.deliveries.map(d => [d.app, d.agent, d.lane]).sort()).toEqual([['Muse', 'Muse', 'shopping'], ['Muse', 'Muse', 'work']]);
    expect(seen.apps.length).toBe(1);
    expect(seen.apps[0].app).toBe('Muse');
    expect(seen.apps[0].draft.text).toContain('To: the privacy contact of Muse\n');
    const html = seenSection(seen, new Map(an.spans.map(s => [s.key, s.text])));
    expect(html).toContain('Shopping lane</span>');
    expect(html).toContain('Work lane</span>');
  });
});

function mkdir(): string { return fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-lanes-pages-one-')); }
