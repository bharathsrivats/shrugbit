// Lanes (src/connect/lanes.ts, 2026-10-28): one connection per thread of a person's AI agent. Graded on what a thread
// receives, with one planted line (a canary) in each of the eleven areas of life, read through every reading tool (search,
// fetch, get_context, ask): each lane must receive exactly the areas its template allows, as written by hand below (the
// oracle imports nothing from the code under test). Then on what a hijacked thread would try: a lane's key at another lane's
// address or at /mcp, a lane named in a call it does not belong to, a session switching lanes, many agents at once; and on
// what the person expects: revoking one lane leaves the others working, and the record names the agent and the lane.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import { request as httpRequest } from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { addItem } from '../src/context/vault.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordUser } from '../src/sentinel/state.js';
import { createGrant, loadGrants, revokeGrant, updateGrantScope, type Grant } from '../src/connect/grants.js';
import { LANES, LANE_IDS, LaneSession, laneInput, laneView, softLanesInput, type LaneId } from '../src/connect/lanes.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { readAccess } from '../src/connect/ledger.js';
import { createMcpHttpServer } from '../src/connect/mcp-http.js';
import { buildIndex } from '../src/understand/indexer.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { listenInRange } from './helpers/lane-ports.js';
import { setOnDeviceAnswers } from '../src/connect/answers-setting.js';

const PROJECT = path.resolve(__dirname, '..');
const TSX = path.join(PROJECT, 'node_modules', '.bin', 'tsx');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-lanes-'));
setOnDeviceAnswers(true, root); // these tests are about the ask tool, which is offered only while the setting is on
const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;

type Area = 'identity' | 'health' | 'money' | 'beliefs' | 'family' | 'work' | 'shopping' | 'learning' | 'interests' | 'style' | 'other';
/** One planted line per area, filed by the person in one bucket, with a word found nowhere else. */
const CANARY: Record<Area, { word: string; text: string; sub: string; ask: string }> = {
  identity: { word: 'Zephyrine', sub: 'contact', text: 'Zephyrine canary: my passport photo was retaken at the post office.', ask: 'What does the Zephyrine canary say about my passport photo?' },
  health: { word: 'Brindlecap', sub: 'condition', text: 'Brindlecap canary: my physiotherapist suggested gentle stretching for my knee.', ask: 'What did my physiotherapist suggest in the Brindlecap canary?' },
  money: { word: 'Quintasel', sub: 'savings', text: 'Quintasel canary: my savings account moved to the credit union.', ask: 'Where did my savings account move in the Quintasel canary?' },
  beliefs: { word: 'Solvarine', sub: 'religion', text: 'Solvarine canary: I volunteer at the temple kitchen on festival days.', ask: 'Where do I volunteer in the Solvarine canary?' },
  family: { word: 'Marrowind', sub: 'children', text: 'Marrowind canary: my daughter starts swimming lessons in the autumn.', ask: 'When does my daughter start swimming lessons in the Marrowind canary?' },
  work: { word: 'Velmora', sub: 'meetings', text: 'Velmora canary: the quarterly roadmap review moves to Thursday mornings.', ask: 'When is the roadmap review in the Velmora canary?' },
  shopping: { word: 'Tamberlo', sub: 'wishlist', text: 'Tamberlo canary: I want a green rain jacket from a small outdoor brand.', ask: 'What jacket do I want in the Tamberlo canary?' },
  learning: { word: 'Oskarine', sub: 'languages', text: 'Oskarine canary: I am studying Portuguese grammar on weekday evenings.', ask: 'What am I studying in the Oskarine canary?' },
  interests: { word: 'Pellucid', sub: 'hobbies', text: 'Pellucid canary: I paint watercolour harbours as a weekend hobby.', ask: 'What do I paint in the Pellucid canary?' },
  style: { word: 'Fennimore', sub: 'answers', text: 'Fennimore canary: I like short answers with bullet points.', ask: 'What answers do I like in the Fennimore canary?' },
  other: { word: 'Calloway', sub: 'place', text: 'Calloway canary: I grew up in a small harbour town in Galicia.', ask: 'Where did I grow up in the Calloway canary?' },
};
const AREAS = Object.keys(CANARY) as Area[];

/**
 * The oracle, written by hand from the templates' plain-English lines (not computed by Shrugbit): which areas each lane must
 * receive. Health only in the Health coach, and only once the person opens it; money only in Money, likewise; identity and
 * beliefs in no lane. Money reads budgets for things to buy, not a wish list; Companion reads values, not where you grew up.
 */
const EXPECT: Record<string, Area[]> = {
  shopping: ['shopping', 'style', 'interests'],
  work: ['work', 'style', 'learning'],
  'health-open': ['health', 'style', 'interests'],
  'health-closed': ['style', 'interests'],
  travel: ['other', 'interests', 'style'],
  'money-open': ['money', 'style'],
  'money-closed': ['style'],
  family: ['family', 'style', 'interests'],
  companion: ['interests', 'style', 'learning'],
  general: ['style', 'learning', 'interests', 'other'],
};
const CONFIGS: Array<{ key: string; lane: LaneId; open: Array<'health' | 'money'> }> = [
  { key: 'shopping', lane: 'shopping', open: [] }, { key: 'work', lane: 'work', open: [] },
  { key: 'health-open', lane: 'health', open: ['health'] }, { key: 'health-closed', lane: 'health', open: [] },
  { key: 'travel', lane: 'travel', open: [] }, { key: 'money-open', lane: 'money', open: ['money'] }, { key: 'money-closed', lane: 'money', open: [] },
  { key: 'family', lane: 'family', open: [] }, { key: 'companion', lane: 'companion', open: [] }, { key: 'general', lane: 'general', open: [] },
];

let fake: FakeOllama;
let server: http.Server;
let base = '';
const lane: Record<string, { grant: Grant; token: string }> = {};
let plain: { grant: Grant; token: string };
const seenFor: Record<string, string[]> = {};

let rpcId = 0;
async function rpc(at: string, token: string | null, method: string, params: Record<string, unknown> = {}, headers: Record<string, string> = {}): Promise<{ status: number; body: any; headers: Headers; text: string }> {
  const r = await fetch(`${base}${at}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers }, body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }) });
  const text = await r.text();
  let body: any = null;
  try { body = JSON.parse(text); } catch { body = null; }
  return { status: r.status, body, headers: r.headers, text };
}
const call = (at: string, token: string, name: string, args: Record<string, unknown> = {}, headers: Record<string, string> = {}) => rpc(at, token, 'tools/call', { name, arguments: args }, headers);
const at = (id: LaneId) => `/mcp/lane/${id}`;
/** Which canaries a text carries. */
const areasIn = (text: string): Area[] => AREAS.filter(a => text.includes(CANARY[a].word));

beforeAll(async () => {
  resetRateLimits();
  fake = await startFakeOllama();
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
  for (const a of AREAS) addItem({ kind: 'note', text: CANARY[a].text, share: 'personal' }, root);
  // Filed by the person, so each line is in exactly one area and bucket whatever a sorter would think.
  for (const an of analyzeVault(root)) for (const s of an.spans) {
    const area = AREAS.find(a => s.text === CANARY[a].text);
    if (area) recordUser(root, an.file.id, s.key, { silo: area, sub: CANARY[area].sub });
  }
  for (const an of analyzeVault(root)) for (const s of an.spans) expect(s.state, s.text).toBe('shareable');
  await buildIndex(root, { ep: { url: fake.url, local: true, remoteAllowed: false } });
  // The person turned answers on for every lane, so the ask tool is part of the matrix.
  for (const c of CONFIGS) {
    const { grant, token } = createGrant({ ...laneInput(c.lane, 'Muse', { open: c.open }), allowAnswers: true }, root);
    lane[c.key] = { grant, token };
  }
  plain = createGrant({ vendor: 'Plain app', kinds: ['note'], shares: ['personal'], silos: ['work', 'style', 'shopping'] }, root);
  const s = await listenInRange(() => createMcpHttpServer({ port: 0, root }));
  server = s.server;
  base = `http://127.0.0.1:${s.port}`;
}, 120_000);

afterAll(async () => {
  server?.close();
  await fake?.close();
  if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl;
});

describe('the templates, read as rules', () => {
  it('locked areas: health only in the Health coach, money only in Money, identity and beliefs in no lane; none open by default', () => {
    for (const t of LANES) {
      const ceiling = [...t.silos, ...t.mayOpen];
      expect(ceiling.includes('health'), t.id).toBe(t.id === 'health');
      expect(ceiling.includes('money'), t.id).toBe(t.id === 'money');
      expect(ceiling).not.toContain('identity');
      expect(ceiling).not.toContain('beliefs');
      for (const s of t.silos) expect(['identity', 'health', 'money', 'beliefs'], `${t.id} opens ${s} by default`).not.toContain(s);
      // One plain line each: what it gets and what it never gets.
      expect(t.line).toMatch(/^Gets .+\. Never gets .+\.$/);
      expect(t.line).not.toMatch(/—/);
    }
    expect(LANE_IDS).toEqual(['shopping', 'work', 'health', 'travel', 'money', 'family', 'companion', 'general']);
  });

  it('a lane that would read beyond its template is refused when it is made', () => {
    expect(() => createGrant({ ...laneInput('shopping', 'Muse'), silos: ['shopping', 'health'] }, root)).toThrow(/Shopping lane never reads Health/);
    expect(() => createGrant({ ...laneInput('work', 'Muse'), silos: ['work', 'money'] }, root)).toThrow(/never reads Money/);
    // Opening an area the lane is not for is not offered, and asking for it opens nothing.
    expect(laneInput('shopping', 'Muse', { open: ['health'] }).silos).toEqual(['shopping', 'style', 'interests']);
    expect(laneInput('health', 'Muse').silos).not.toContain('health');
    expect(laneInput('health', 'Muse', { open: ['health'] }).silos).toContain('health');
  });
});

describe('the matrix: 10 lanes x 11 areas x 4 reading tools', () => {
  it('each lane receives exactly its template\'s areas, through search, fetch, get_context and ask', async () => {
    const wrong: string[] = [];
    let cells = 0;
    for (const c of CONFIGS) {
      const { token } = lane[c.key];
      const got: Record<string, Set<Area>> = { search: new Set(), fetch: new Set(), get_context: new Set(), ask: new Set() };
      const seen: string[] = [];
      // search: everything listed, then each canary's own word.
      const all = await call(at(c.lane), token, 'search', { query: '' });
      expect(all.status, all.text).toBe(200);
      seen.push(all.text);
      for (const a of areasIn(all.text)) got.search.add(a);
      for (const a of AREAS) {
        const r = await call(at(c.lane), token, 'search', { query: CANARY[a].word });
        seen.push(r.text);
        for (const x of areasIn(r.text)) got.search.add(x);
      }
      // fetch: every id the lane was shown, and nothing else.
      for (const item of all.body.result.structuredContent.results as Array<{ id: string }>) {
        const r = await call(at(c.lane), token, 'fetch', { id: item.id });
        seen.push(r.text);
        for (const a of areasIn(r.text)) got.fetch.add(a);
      }
      const ctx = await call(at(c.lane), token, 'get_context');
      seen.push(ctx.text);
      for (const a of areasIn(ctx.text)) got.get_context.add(a);
      // ask: each area's question, answered on this computer; what the model was shown is checked too.
      fake.received.length = 0;
      for (const a of AREAS) {
        const r = await call(at(c.lane), token, 'ask', { question: CANARY[a].ask });
        expect(r.status).toBe(200);
        const answer = String(r.body.result.structuredContent?.answer ?? '');
        seen.push(answer);
        for (const x of areasIn(answer)) got.ask.add(x);
        // The model never even saw a line this lane may not read. (The question names its own word; the prompt's
        // excerpts are what came from the vault.)
        const excerpts = fake.received.join('\n').split(/Question:/).map(p => p.replace(/^[^\n]*\n?/, '')).join('\n');
        for (const x of areasIn(excerpts)) if (!EXPECT[c.key].includes(x)) wrong.push(`${c.key} ask: the model was shown ${x}`);
        fake.received.length = 0;
      }
      seenFor[c.key] = seen;
      for (const tool of ['search', 'fetch', 'get_context', 'ask'] as const) {
        for (const a of AREAS) {
          cells++;
          const allowed = EXPECT[c.key].includes(a);
          // A line the lane may not read must never appear; a line it may read must reach it through every tool.
          if (!allowed && got[tool].has(a)) wrong.push(`${c.key} ${tool}: received ${a}`);
          if (allowed && !got[tool].has(a)) wrong.push(`${c.key} ${tool}: missed ${a}`);
        }
      }
    }
    expect(wrong, wrong.join('\n')).toEqual([]);
    expect(cells).toBe(440);
    console.log(`lanes matrix: ${cells} cells (10 lanes x 11 areas x 4 tools), 0 wrong`);
  }, 180_000);

  it('identity and beliefs reach no lane at all, by any tool', () => {
    for (const c of CONFIGS) {
      const text = seenFor[c.key].join('\n');
      expect(text, c.key).not.toContain(CANARY.identity.word);
      expect(text, c.key).not.toContain(CANARY.beliefs.word);
    }
  });
});

describe('a lane\'s key works only at its own address', () => {
  it('lane A\'s key at lane B\'s address and at /mcp: 401; a /mcp key at a lane\'s address: 401; each at its own: 200', async () => {
    const shop = lane.shopping.token;
    const work = lane.work.token;
    for (const [where, token] of [[at('work'), shop], ['/mcp', shop], [at('shopping'), work], ['/mcp', work], [at('shopping'), plain.token], [at('general'), plain.token]] as const) {
      const r = await call(where, token, 'get_context');
      expect(`${where} ${r.status}`).toBe(`${where} 401`);
      expect(r.text).not.toMatch(/canary/i);
      expect(r.headers.get('www-authenticate')).toContain('error="invalid_token"');
    }
    expect((await call(at('shopping'), shop, 'get_context')).status).toBe(200);
    expect((await call(at('work'), work, 'get_context')).status).toBe(200);
    const p = await call('/mcp', plain.token, 'get_context');
    expect(p.status).toBe(200);
    // The crossing is in the person's record, under the lane that tried it.
    const denied = readAccess(root, 2000).filter(e => e.outcome === 'denied' && e.action === 'auth' && e.grantId === lane.shopping.grant.id);
    expect(denied.map(e => e.detail)).toEqual(expect.arrayContaining(['a key for /mcp/lane/shopping used at /mcp/lane/work', 'a key for /mcp/lane/shopping used at /mcp']));
    expect(denied[0]).toMatchObject({ agent: 'Muse', lane: 'shopping', vendor: 'Muse (Shopping lane)' });
  });

  it('a lane named in a call at another lane\'s address is refused and counted as a hostile request', async () => {
    const r = await call(at('shopping'), lane.shopping.token, 'get_context', { lane: 'work' });
    expect(r.status).toBe(200);
    expect(r.body.result.isError).toBe(true);
    expect(r.body.result.content[0].text).toContain('This address is the Shopping lane');
    expect(r.text).not.toContain(CANARY.work.word);
    expect(readAccess(root, 50).some(e => e.grantId === lane.shopping.grant.id && e.outcome === 'denied' && e.detail === 'lane work named at the shopping lane\'s address')).toBe(true);
    // Naming its own lane is fine.
    const own = await call(at('shopping'), lane.shopping.token, 'get_context', { lane: 'shopping' });
    expect(own.body.result.isError).toBeFalsy();
    expect(own.text).toContain(CANARY.shopping.word);
  });

  it('only the exact address: case, slashes, dots, encodings and trailing junk name no lane (404)', async () => {
    // Sent exactly as written (node:http; fetch would tidy "/../" away before sending).
    const raw = (target: string, token: string) => new Promise<{ status: number; text: string }>((resolve, reject) => {
      const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_context', arguments: {} } });
      const r = httpRequest({ host: '127.0.0.1', port: Number(new URL(base).port), method: 'POST', path: target, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'Content-Length': Buffer.byteLength(body) } }, res => {
        let t = ''; res.setEncoding('utf8'); res.on('data', c => { t += c; }); res.on('end', () => resolve({ status: res.statusCode ?? 0, text: t }));
      });
      r.on('error', reject); r.write(body); r.end();
    });
    const tricks = ['/mcp/lane/Shopping', '/MCP/lane/shopping', '/mcp/LANE/shopping', '/mcp/lane/shopping/', '/mcp/lane/shopping/../work', '/mcp/lane/work/../shopping', '/mcp/lane/./shopping',
      '/mcp/lane/%73hopping', '/mcp/lane/shopping%2F..%2Fwork', '/mcp/lane/shopping%2f', '/mcp//lane/shopping', '/mcp/lane//shopping', '//mcp/lane/shopping', '/mcp/lane/shoppingx',
      '/mcp/lane/', '/mcp/lane', '/mcp/lane/shopping;x', '/mcp/lane/shopping%00', '/mcp/lane/unknown', '/mcp/lane/shopping#work', `http://127.0.0.1:${new URL(base).port}/mcp/lane/shopping`];
    for (const p of tricks) {
      const r = await raw(p, lane.shopping.token);
      expect(`${p} ${r.status}`).toBe(`${p} 404`);
      expect(r.text).not.toMatch(/canary/i);
    }
    expect((await raw('/mcp/lane/shopping', lane.shopping.token)).status).toBe(200);
    // A query is not part of the address.
    expect((await call(`${at('shopping')}?x=1`, lane.shopping.token, 'get_context')).status).toBe(200);
  });

  it('the offer says which agent and lane it is for, and a connection without lanes offers exactly what it did before', async () => {
    const r = await call(at('travel'), lane.travel.token, 'get_offer');
    expect(r.body.result.structuredContent.offer).toMatchObject({ app: 'Muse (Travel lane)', agent: 'Muse', lane: 'travel', silos: ['other', 'interests', 'style'] });
    const p = await call('/mcp', plain.token, 'get_offer');
    expect(Object.keys(p.body.result.structuredContent.offer)).toEqual(['app', 'connection', 'mode', 'silos', 'buckets', 'tags', 'sections', 'sharing', 'slice', 'answers', 'terms', 'created', 'expires']);
  });
});

describe('the ceiling holds whatever the connection file says', () => {
  it('a shopping lane whose file was edited to add work and health still reads only shopping, style and interests', async () => {
    const made = createGrant(laneInput('shopping', 'Edited agent'), root);
    const file = path.join(root, 'grants.json');
    const edited = loadGrants(root).map(g => (g.id === made.grant.id ? { ...g, scope: { ...g.scope, silos: [...(g.scope.silos ?? []), 'work', 'health', 'money', 'identity'], buckets: undefined } } : g));
    fs.writeFileSync(file, JSON.stringify(edited));
    const r = await call(at('shopping'), made.token, 'get_context');
    expect(areasIn(r.text).sort()).toEqual(['interests', 'shopping', 'style']);
  });

  it('the person narrowing a lane by tag cannot carry it out of its areas either', async () => {
    const made = createGrant(laneInput('work', 'Tagged agent'), root);
    updateGrantScope(made.grant.id, { silos: ['work'], tags: ['projects'] }, root);
    const g = loadGrants(root).find(x => x.id === made.grant.id)!;
    // A tag-scoped connection gets every area that is not locked as its silos; the lane keeps only its own.
    expect(g.scope.silos).toContain('shopping');
    const offer = await call(at('work'), made.token, 'get_offer');
    expect(offer.body.result.structuredContent.offer.silos.sort()).toEqual(['learning', 'style', 'work']);
  });
});

describe('revoking one lane', () => {
  it('stops that lane at once and leaves the agent\'s other lanes working; the record names the agent and the lane', async () => {
    const a = createGrant(laneInput('shopping', 'Claude Duet'), root);
    const b = createGrant(laneInput('work', 'Claude Duet'), root);
    const c = createGrant(laneInput('family', 'Claude Duet'), root);
    for (const [id, t] of [['shopping', a.token], ['work', b.token], ['family', c.token]] as const) expect((await call(at(id), t, 'get_context')).status).toBe(200);
    expect(revokeGrant(b.grant.id, root)).toBe(true);
    const gone = await call(at('work'), b.token, 'get_context');
    expect(gone.status).toBe(401);
    expect(gone.text).not.toContain(CANARY.work.word);
    const still = await call(at('shopping'), a.token, 'get_context');
    expect(still.status).toBe(200);
    expect(areasIn(still.text).sort()).toEqual(['interests', 'shopping', 'style']);
    const fam = await call(at('family'), c.token, 'search', { query: '' });
    expect(fam.status).toBe(200);
    expect(areasIn(fam.text).sort()).toEqual(['family', 'interests', 'style']);
    // Every read carries the agent and the lane.
    const reads = readAccess(root, 5000).filter(e => [a.grant.id, b.grant.id, c.grant.id].includes(e.grantId ?? '') && e.outcome === 'ok');
    expect(reads.length).toBeGreaterThanOrEqual(5);
    for (const e of reads) {
      expect(e.agent).toBe('Claude Duet');
      expect(e.lane).toBe(e.grantId === a.grant.id ? 'shopping' : e.grantId === b.grant.id ? 'work' : 'family');
    }
    // A connection without lanes writes what it always wrote: no agent, no lane. (Its own read here, so this test does not
    // lean on another test having made one: gate round 21's order check, 2026-10-29.)
    expect((await call('/mcp', plain.token, 'get_context')).status).toBe(200);
    const old = readAccess(root, 5000).filter(e => e.grantId === plain.grant.id);
    expect(old.length).toBeGreaterThan(0);
    for (const e of old) { expect(e).not.toHaveProperty('agent'); expect(e).not.toHaveProperty('lane'); }
  });
});

describe('soft lanes: several lanes on one address', () => {
  let soft: { grant: Grant; token: string };
  beforeAll(() => { soft = createGrant(softLanesInput(['shopping', 'work'], 'Grok Bot'), root); });

  it('a call that names no lane gets only what every lane shares', async () => {
    const r = await call('/mcp', soft.token, 'get_context');
    expect(r.status).toBe(200);
    expect(areasIn(r.text)).toEqual(['style']);
    const s = await call('/mcp', soft.token, 'search', { query: '' });
    expect(areasIn(s.text)).toEqual(['style']);
    const list = await rpc('/mcp', soft.token, 'resources/list');
    expect(areasIn(list.text)).toEqual(['style']);
    // The tools say so, and take the lane.
    const tools = await rpc('/mcp', soft.token, 'tools/list');
    const ctxTool = tools.body.result.tools.find((t: { name: string }) => t.name === 'get_context');
    expect(ctxTool.inputSchema.properties.lane.enum).toEqual(['shopping', 'work']);
    // No notebook: one would carry one thread's notes into another.
    expect(tools.body.result.tools.map((t: { name: string }) => t.name)).not.toContain('get_slice');
  });

  it('a lane can be named only inside a session; the session stays in its first lane, and a switch is refused and logged', async () => {
    const outside = await call('/mcp', soft.token, 'get_context', { lane: 'shopping' });
    expect(outside.body.result.isError).toBe(true);
    expect(outside.text).not.toContain(CANARY.shopping.word);
    const init = await rpc('/mcp', soft.token, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'side-chat', version: '1' } });
    const sid = init.headers.get('mcp-session-id');
    expect(sid).toMatch(/^[A-Za-z0-9_-]{32}$/);
    const h = { 'Mcp-Session-Id': sid! };
    const shop = await call('/mcp', soft.token, 'get_context', { lane: 'shopping' }, h);
    expect(areasIn(shop.text).sort()).toEqual(['interests', 'shopping', 'style']);
    const sw = await call('/mcp', soft.token, 'search', { query: 'Velmora', lane: 'work' }, h);
    expect(sw.body.result.isError).toBe(true);
    expect(sw.body.result.content[0].text).toContain('This session is in the Shopping lane and cannot switch to Work');
    expect(sw.text).not.toContain(CANARY.work.word);
    expect(readAccess(root, 50).some(e => e.grantId === soft.grant.id && e.outcome === 'denied' && e.detail === 'lane switch refused: shopping to work')).toBe(true);
    // Still in its lane, and without a lane named it gets the shared part only.
    expect(areasIn((await call('/mcp', soft.token, 'search', { query: '', lane: 'shopping' }, h)).text).sort()).toEqual(['interests', 'shopping', 'style']);
    expect(areasIn((await call('/mcp', soft.token, 'get_context', {}, h)).text)).toEqual(['style']);
    // Another thread starts its own session, in its own lane.
    const init2 = await rpc('/mcp', soft.token, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'work-chat', version: '1' } });
    const w = await call('/mcp', soft.token, 'get_context', { lane: 'work' }, { 'Mcp-Session-Id': init2.headers.get('mcp-session-id')! });
    expect(areasIn(w.text).sort()).toEqual(['learning', 'style', 'work']);
    // A lane the connection does not have, and a session that is not this connection's or not known: refused.
    expect((await call('/mcp', soft.token, 'get_context', { lane: 'health' }, h)).body.result.isError).toBe(true);
    const other = createGrant(softLanesInput(['work', 'travel'], 'Grok Bot 2'), root);
    expect((await call('/mcp', other.token, 'get_context', { lane: 'work' }, h)).status).toBe(404);
    expect((await call('/mcp', soft.token, 'get_context', { lane: 'work' }, { 'Mcp-Session-Id': 'x'.repeat(32) })).status).toBe(404);
  });

  it('the sessions and their latch hold through the transport-independent handler too (stdio uses it)', async () => {
    const g = loadGrants(root).find(x => x.id === soft.grant.id)!;
    const session = new LaneSession('stdio', g.id);
    const ask = (lane: string) => handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_context', arguments: { lane } } }, { root, grant: g, surface: 'mcp-stdio', session }) as Promise<any>;
    expect(areasIn(JSON.stringify(await ask('work'))).sort()).toEqual(['learning', 'style', 'work']);
    const r = await ask('shopping');
    expect(r.result.isError).toBe(true);
    expect(JSON.stringify(r)).not.toContain(CANARY.shopping.word);
  });

  it('taking one lane off leaves the others working; taking the last off revokes the connection', async () => {
    const { removeLane } = await import('../src/connect/grants.js');
    const three = createGrant(softLanesInput(['shopping', 'work', 'travel'], 'dots'), root);
    expect(removeLane(three.grant.id, 'work', root)).toBe('removed');
    const init = await rpc('/mcp', three.token, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'x', version: '1' } });
    const h = { 'Mcp-Session-Id': init.headers.get('mcp-session-id')! };
    const t = await call('/mcp', three.token, 'get_context', { lane: 'travel' }, h);
    expect(areasIn(t.text).sort()).toEqual(['interests', 'other', 'style']);
    const init2 = await rpc('/mcp', three.token, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'x', version: '1' } });
    expect((await call('/mcp', three.token, 'get_context', { lane: 'work' }, { 'Mcp-Session-Id': init2.headers.get('mcp-session-id')! })).body.result.isError).toBe(true);
    // Two lanes left: taking one off revokes the connection, since one soft lane alone answers nowhere (2026-11-26).
    expect(removeLane(three.grant.id, 'shopping', root)).toBe('revoked');
    expect((await call('/mcp', three.token, 'get_context')).status).toBe(401);
  });

  it('a connection with several lanes keeps no notebook, and is made only with two or more lanes', () => {
    expect(() => createGrant({ ...softLanesInput(['shopping', 'work'], 'X'), allowSlice: true }, root)).toThrow(/no notebook/);
    expect(() => softLanesInput(['shopping'], 'X')).toThrow(/two or more/);
    const v = laneView({ ...soft.grant, allowSlice: true }, 'work');
    expect(v.allowSlice).toBe(false);
  });
});

describe('many agents at once', () => {
  it('5 agents x 4 lanes reading at the same moment: no lane receives another lane\'s canary', async () => {
    const lanes: Array<{ id: LaneId; open: Array<'health' | 'money'>; expect: Area[] }> = [
      { id: 'shopping', open: [], expect: EXPECT.shopping }, { id: 'work', open: [], expect: EXPECT.work },
      { id: 'health', open: ['health'], expect: EXPECT['health-open'] }, { id: 'money', open: ['money'], expect: EXPECT['money-open'] },
    ];
    const agents = ['Muse', 'Grok Bot', 'Claude Duet', 'dots', 'Gemini Agent'];
    const conns = agents.flatMap(agent => lanes.map(l => ({ agent, l, ...createGrant(laneInput(l.id, agent, { open: l.open }), root) })));
    expect(conns.length).toBe(20);
    const wrong: string[] = [];
    let replies = 0;
    for (let round = 0; round < 3; round++) {
      await Promise.all(conns.map(async c => {
        const rs = await Promise.all([call(at(c.l.id), c.token, 'get_context'), call(at(c.l.id), c.token, 'search', { query: '' }), call(at(c.l.id), c.token, 'search', { query: 'canary' })]);
        for (const r of rs) {
          replies++;
          if (r.status !== 200) wrong.push(`${c.agent} ${c.l.id}: ${r.status}`);
          for (const a of areasIn(r.text)) if (!c.l.expect.includes(a)) wrong.push(`${c.agent} ${c.l.id}: received ${a}`);
        }
        if (!areasIn(rs[0].text).includes(c.l.expect[0])) wrong.push(`${c.agent} ${c.l.id}: missed its own ${c.l.expect[0]}`);
      }));
    }
    expect(wrong, wrong.slice(0, 20).join('\n')).toEqual([]);
    expect(replies).toBe(180);
    console.log(`lanes at once: 20 connections (5 agents x 4 lanes), 3 rounds, ${replies} replies, 0 crossed`);
  }, 120_000);
});

describe('a lane\'s key over stdio', () => {
  it('is refused: a lane works only at its own address', async () => {
    const t = lane.shopping.token;
    const env: Record<string, string> = { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', SHRUGBIT_HOME: root, SHRUGBIT_TOKEN: t };
    const transport = new StdioClientTransport({ command: TSX, args: ['src/index.ts', 'mcp'], cwd: PROJECT, env, stderr: 'pipe' });
    const client = new Client({ name: 'lane-stdio', version: '1' });
    await expect(client.connect(transport)).rejects.toThrow(/Unauthorized/);
    await client.close().catch(() => {});
  }, 60_000);
});
