// Independent red team on Lanes (2026-10-30). Each test asserts the PROPERTY the design states. A test named "F..." fails on
// the code as it stood on 2026-10-30: the failure is the finding. A test named "H..." is an attack that held. Real servers over
// HTTP wherever a route exists. Ports come from the system; the model address points at a closed port, so no model is ever reached.
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { freePort } from './helpers/lane-ports.js';
import { addItem } from '../src/context/vault.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordUser } from '../src/sentinel/state.js';
import { encryptVault, lock } from '../src/secure/vault-fs.js';
import { createGrant, loadGrants, pauseAllGrants, removeLane, revokeGrant, type Grant } from '../src/connect/grants.js';
import { LANE_IDS, cleanAgentName, laneInput, poolsMemory, softLanesInput, type LaneId } from '../src/connect/lanes.js';
import { Codes, s256 } from '../src/connect/oauth.js';
import { createMcpHttpServer } from '../src/connect/mcp-http.js';
import { resetRateLimits } from '../src/connect/mcp.js';
import { readAccess } from '../src/connect/ledger.js';
import { accessSince } from '../src/connect/access-since.js';
import { noteRecall } from '../src/connect/recall.js';
import { addProfileLines } from '../src/profile/store.js';
import { saveAppNote } from '../src/profile/app-notes.js';
import { addChestItem } from '../src/chest/chest.js';
import { decide, getDemoCredentials } from '../src/verify/holder.js';
import { createRequest, newAppKey } from '../src/verify/protocol.js';
import { readChain } from '../src/sentinel/chain.js';
import { sentinelPaths } from '../src/sentinel/state.js';
import { PRESETS } from '../src/connect/presets.js';
import { Sessions, TrustedDevices } from '../src/secure/session.js';
import { ConnectionWindow } from '../src/phone/window.js';
import { createPublicEntry } from '../src/phone/public-entry.js';
import { createUiServer } from '../src/server.js';
import { renderShare } from '../src/ui/share.js';
import { renderConsent } from '../src/ui/oauth.js';

vi.hoisted(() => { process.env.SHRUGBIT_OLLAMA_URL = 'http://127.0.0.1:4949'; });

const NAME = 'rt-lanes.tail0000.ts.net';
const PUBLIC = `https://${NAME}`;
const PASS = 'red team lanes passphrase, long enough to pass';
const CB = 'https://agent.example.com/oauth/callback';

/** One planted line per bucket that matters, filed by the person, with a word found nowhere else. */
const LINES = {
  'work/meetings': { w: 'Velmora', t: 'Velmora line: the quarterly roadmap review moves to Thursday mornings.' },
  'health/condition': { w: 'Brindlecap', t: 'Brindlecap line: my physiotherapist suggested gentle stretching for my knee.' },
  'money/savings': { w: 'Quintasel', t: 'Quintasel line: my savings account moved to the credit union.' },
  'family/children': { w: 'Marrowind', t: 'Marrowind line: my daughter starts swimming lessons in the autumn.' },
  'shopping/wishlist': { w: 'Tamberlo', t: 'Tamberlo line: I want a green rain jacket from a small outdoor brand.' },
  'shopping/budget': { w: 'Ledgerwick', t: 'Ledgerwick line: I plan to spend about ninety on a rain jacket.' },
  'style/answers': { w: 'Fennimore', t: 'Fennimore line: I like short answers with bullet points.' },
  'interests/hobbies': { w: 'Pellucid', t: 'Pellucid line: I paint watercolour harbours as a weekend hobby.' },
  'interests/topics': { w: 'Osmarine', t: 'Osmarine line: I follow news about tidal energy projects.' },
  'other/place': { w: 'Calloway', t: 'Calloway line: I grew up in a small harbour town in Galicia.' },
  'other/values': { w: 'Hartsell', t: 'Hartsell line: I care most about honesty in small things.' },
  'other/misc': { w: 'Dunmarrow', t: 'Dunmarrow line: the old bicycle in the shed needs a new chain.' },
  'learning/languages': { w: 'Oskarine', t: 'Oskarine line: I am studying Portuguese grammar on weekday evenings.' },
} as const;
type Bucket = keyof typeof LINES;
const BUCKETS = Object.keys(LINES) as Bucket[];
const seen = (text: string): Bucket[] => BUCKETS.filter(b => text.includes(LINES[b].w)).sort();

/** Written by hand from each lane's plain-English line and template, closed where a locked area is closed. */
const EXPECT: Record<LaneId, Bucket[]> = {
  shopping: ['interests/hobbies', 'shopping/budget', 'shopping/wishlist', 'style/answers'],
  work: ['learning/languages', 'style/answers', 'work/meetings'],
  health: ['interests/hobbies', 'style/answers'],
  travel: ['interests/hobbies', 'interests/topics', 'other/place', 'style/answers'],
  money: ['shopping/budget', 'style/answers'],
  family: ['family/children', 'interests/hobbies', 'style/answers'],
  companion: ['interests/hobbies', 'interests/topics', 'learning/languages', 'other/misc', 'other/values', 'style/answers'],
  general: ['interests/hobbies', 'interests/topics', 'learning/languages', 'other/misc', 'other/place', 'other/values', 'style/answers'],
};

const closers: Array<() => void> = [];
afterAll(() => { for (const c of closers) { try { c(); } catch { /* closing */ } } });

/** Listens on a port the system says is free; `make` is given the port, for servers that must know it. A fixed range ran out in gate round 26, with copies of this file running in other worktrees. */
async function listen(make: (port: number) => http.Server): Promise<{ server: http.Server; port: number }> {
  for (let i = 0; i < 20; i++) {
    const port = await freePort();
    const server = make(port);
    const ok = await new Promise<boolean>(resolve => {
      server.once('error', () => resolve(false));
      server.once('listening', () => resolve(true));
      server.listen(port, '127.0.0.1');
    });
    if (ok) { closers.push(() => { server.closeAllConnections?.(); server.close(); }); return { server, port }; }
    server.close();
  }
  throw new Error('no free port from the system');
}

function vault(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-lanes-'));
  for (const b of BUCKETS) addItem({ kind: 'note', text: LINES[b].t, share: 'personal' }, root);
  for (const an of analyzeVault(root)) for (const s of an.spans) {
    const b = BUCKETS.find(x => LINES[x].t === s.text);
    if (b) { const [silo, sub] = b.split('/'); recordUser(root, an.file.id, s.key, { silo: silo as never, sub }); }
  }
  for (const an of analyzeVault(root)) for (const s of an.spans) if (!s.state || s.state !== 'shareable') throw new Error(`not shareable: ${s.text}`);
  return root;
}

async function mcp(root: string): Promise<string> {
  const { port } = await listen(() => createMcpHttpServer({ port: 0, root }));
  return `http://127.0.0.1:${port}`;
}

type Res = { status: number; headers: http.IncomingHttpHeaders; text: string; json: () => any };
/** A request with nothing added or tidied: the target goes as written. */
function raw(port: number, method: string, target: string, o: { host?: string; headers?: Record<string, string>; body?: unknown; form?: Record<string, string> } = {}): Promise<Res> {
  return new Promise((resolve, reject) => {
    let body: string | undefined;
    const headers: Record<string, string> = { Host: o.host ?? `127.0.0.1:${port}`, ...(o.headers ?? {}) };
    if (o.form) { body = new URLSearchParams(o.form).toString(); headers['Content-Type'] = 'application/x-www-form-urlencoded'; }
    else if (o.body !== undefined) { body = typeof o.body === 'string' ? o.body : JSON.stringify(o.body); headers['Content-Type'] ??= 'application/json'; }
    if (body !== undefined) headers['Content-Length'] = String(Buffer.byteLength(body));
    const r = http.request({ host: '127.0.0.1', port, method, path: target, headers, agent: false }, res => {
      let t = '';
      res.setEncoding('utf8');
      res.on('data', c => { t += c; });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, text: t, json: () => JSON.parse(t) }));
    });
    r.on('error', reject);
    if (body !== undefined) r.write(body);
    r.end();
  });
}

let rpcId = 0;
const rpc = (base: string, at: string, token: string, method: string, params: Record<string, unknown> = {}, headers: Record<string, string> = {}) =>
  raw(Number(new URL(base).port), 'POST', at, { headers: { Authorization: `Bearer ${token}`, ...headers }, body: { jsonrpc: '2.0', id: ++rpcId, method, params } });
const tool = (base: string, at: string, token: string, name: string, args: Record<string, unknown> = {}, headers: Record<string, string> = {}) =>
  rpc(base, at, token, 'tools/call', { name, arguments: args }, headers);
const laneAt = (id: string) => `/mcp/lane/${id}`;

/** A soft-lane session, opened the way an MCP client opens one. */
async function session(base: string, token: string): Promise<string> {
  const r = await rpc(base, '/mcp', token, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'rt', version: '1' } });
  return String(r.headers['mcp-session-id']);
}

// ---------- the phone door, as Tailscale forwards it ----------

interface Door { root: string; port: number; window: ConnectionWindow; codes: Codes; r: (method: string, target: string, o?: { auth?: string; origin?: string; body?: unknown; form?: Record<string, string>; host?: string; headers?: Record<string, string> }) => Promise<Res> }
async function door(root: string, opts: { encrypted?: boolean } = {}): Promise<Door> {
  if (opts.encrypted !== false) encryptVault(root, { keychain: false, passphrase: PASS });
  const window = new ConnectionWindow(Date.now);
  const codes = new Codes();
  const inner = createMcpHttpServer({ port: 0, root, publicUrl: PUBLIC });
  const { port } = await listen(() => createPublicEntry({ root, publicUrl: PUBLIC, window, mcp: inner, limiter: new Sessions(), devices: new TrustedDevices(`${path.resolve(root)}.phone-devices.json`), codes, probe: () => null }));
  const r: Door['r'] = (method, target, o = {}) => raw(port, method, target, {
    host: o.host ?? NAME,
    headers: { 'X-Forwarded-Proto': 'https', ...(o.auth ? { Authorization: o.auth } : {}), ...(o.origin ? { Origin: o.origin } : {}), ...(o.headers ?? {}) },
    body: o.body, form: o.form,
  });
  return { root, port, window, codes, r };
}
const qs = (q: Record<string, string>) => new URLSearchParams(q).toString();

interface Signed { access: string; refresh: string; clientId: string; q: Record<string, string>; verifier: string; page: string; code?: string; confirm?: string }
async function signIn(d: Door, lane: string | null, clientName: string, o: { open?: unknown; cb?: string; redeem?: boolean } = {}): Promise<Signed> {
  const cb = o.cb ?? CB;
  d.window.open();
  const reg = await d.r('POST', '/oauth/register', { body: { client_name: clientName, redirect_uris: [cb] } });
  if (reg.status !== 201) throw new Error(`register: ${reg.status} ${reg.text}`);
  const clientId = reg.json().client_id as string;
  const verifier = randomBytes(32).toString('base64url');
  const q = { response_type: 'code', client_id: clientId, redirect_uri: cb, code_challenge: s256(verifier), code_challenge_method: 'S256', state: 's', resource: `${PUBLIC}${lane ? laneAt(lane) : '/mcp'}` };
  const page = await d.r('GET', `/oauth/authorize?${qs(q)}`);
  const decBody = { ...q, allow: true, preset: lane ? `lane:${lane}` : 'assistant', ...(o.open !== undefined ? { open: o.open } : {}), pair: d.window.code(), secret: PASS };
  let dec = await d.r('POST', '/oauth/authorize/decide', { origin: PUBLIC, body: decBody });
  if (dec.status !== 200) throw new Error(`decide: ${dec.status} ${dec.text}`);
  // Night audit A-1 (2026-11-27): the same-name warning moved from the page (a stranger could read it) to the decide answer, given only
  // after the pairing code and passphrase; the person approves again to go ahead.
  const confirm: string | undefined = dec.json().confirm;
  if (confirm) {
    dec = await d.r('POST', '/oauth/authorize/decide', { origin: PUBLIC, body: { ...decBody, sameName: true } });
    if (dec.status !== 200) throw new Error(`decide again: ${dec.status} ${dec.text}`);
  }
  const code = new URL(dec.json().redirect).searchParams.get('code')!;
  if (o.redeem === false) return { access: '', refresh: '', clientId, q, verifier, page: page.text, code, confirm };
  const t = await d.r('POST', '/oauth/token', { form: { grant_type: 'authorization_code', code, client_id: clientId, redirect_uri: cb, code_verifier: verifier, resource: q.resource } });
  if (t.status !== 200) throw new Error(`token: ${t.status} ${t.text}`);
  return { access: t.json().access_token, refresh: t.json().refresh_token, clientId, q, verifier, page: page.text, confirm };
}
const dcall = (d: Door, at: string, key: string, name: string, args: Record<string, unknown> = {}) =>
  d.r('POST', at, { auth: `Bearer ${key}`, body: { jsonrpc: '2.0', id: ++rpcId, method: 'tools/call', params: { name, arguments: args } } });

const shareHtml = (root: string) => renderShare({
  grants: loadGrants(root), access: accessSince(root, 0), mcpUrl: 'http://127.0.0.1:4900/mcp', projectDir: '/p', home: root,
  counts: { shareable: 1, privateCount: 0, unreviewed: 0 }, presets: PRESETS, slices: {}, lanes: { base: 'http://127.0.0.1:4900', online: PUBLIC },
}, 'nonce');

beforeAll(() => { resetRateLimits(); });

// =====================================================================================================================
// FINDINGS: each asserts the stated property, and fails today.
// =====================================================================================================================

describe('compartment breaks', () => {
  it('F1 a locked area stays closed unless ticked for the lane: the Tags page must not show it open, and saving that row must not open it', async () => {
    const root = vault();
    const base = await mcp(root);
    const { port } = await listen(p => createUiServer({ port: p, mcpPort: 4900, root }));
    const ui = (p: string, body: unknown) => raw(port, 'POST', p, { headers: { Origin: `http://127.0.0.1:${port}` }, body });
    const facts: Record<string, unknown> = {};
    for (const [lane, area, word, tag] of [['health', 'health', LINES['health/condition'].w, 'medical'], ['money', 'money', LINES['money/savings'].w, 'money']] as const) {
      const made = createGrant(laneInput(lane, 'Muse'), root); // nobody ticked the box
      const before = (await tool(base, laneAt(lane), made.token, 'get_context')).text.includes(word);
      const row = (await ui('/api/tags/list', {})).json().apps.find((a: { id: string }) => a.id === made.grant.id);
      // The page sends every tick left on the row. Health: the person unticks one thing and saves. Money: saves with no change.
      const kept = lane === 'health' ? row.tags.filter((t: string) => t !== 'style') : row.tags;
      const saved = await ui('/api/tags/app', { id: made.grant.id, tags: kept });
      const after = (await tool(base, laneAt(lane), made.token, 'get_context')).text.includes(word);
      facts[area] = { readBefore: before, tagsPageShowsItOpen: row.tags.includes(tag), saved: saved.status, readAfterNarrowing: after };
    }
    expect(facts).toEqual({
      health: { readBefore: false, tagsPageShowsItOpen: false, saved: 200, readAfterNarrowing: false },
      money: { readBefore: false, tagsPageShowsItOpen: false, saved: 200, readAfterNarrowing: false },
    });
  });

  it('F2 the Shopping lane never gets work or health: not through the approved profile either', async () => {
    const root = vault();
    const base = await mcp(root);
    addProfileLines('about.md', ['Zanzibarite: I am a surveying engineer at Velmora and I take sumatriptan for migraines.'], root);
    const shop = createGrant(laneInput('shopping', 'Muse'), root);
    const at = laneAt('shopping');
    const ctx = await tool(base, at, shop.token, 'get_context');
    const found = await tool(base, at, shop.token, 'search', { query: 'surveying migraines' });
    const fetched = await tool(base, at, shop.token, 'fetch', { id: 'profile/about.md' });
    const resource = await rpc(base, at, shop.token, 'resources/read', { uri: 'shrugbit://profile/about.md' });
    expect({
      get_context: ctx.text.includes('Zanzibarite'),
      search: found.text.includes('profile/about.md'),
      fetch: fetched.text.includes('Zanzibarite'),
      resources_read: resource.text.includes('Zanzibarite'),
    }).toEqual({ get_context: false, search: false, fetch: false, resources_read: false });
  });

  it('F1b the same through the phone door: a Health coach lane approved with the box unticked, then saved on the Tags page, reads Health from the internet', async () => {
    const root = vault();
    const d = await door(root);
    const s = await signIn(d, 'health', 'Muse');
    const word = LINES['health/condition'].w;
    const before = (await dcall(d, laneAt('health'), s.access, 'get_context')).text.includes(word);
    const { port } = await listen(p => createUiServer({ port: p, mcpPort: 4900, root }));
    const ui = (p: string, body: unknown) => raw(port, 'POST', p, { headers: { Origin: `http://127.0.0.1:${port}` }, body });
    const g = loadGrants(root).find(x => x.lane === 'health')!;
    const row = (await ui('/api/tags/list', {})).json().apps.find((a: { id: string }) => a.id === g.id);
    expect((await ui('/api/tags/app', { id: g.id, tags: row.tags })).status).toBe(200);
    expect({ before, after: (await dcall(d, laneAt('health'), s.access, 'get_context')).text.includes(word) }).toEqual({ before: false, after: false });
  }, 60_000);

  it('F2b the same through the phone door: a line of the approved profile leaves through the Shopping lane', async () => {
    const root = vault();
    const d = await door(root);
    addProfileLines('about.md', ['Zanzibarite: I am a surveying engineer at Velmora and I take sumatriptan for migraines.'], root);
    const s = await signIn(d, 'shopping', 'Muse');
    expect(s.page).toContain('Never gets work, health, money, family or identity.');
    expect((await dcall(d, laneAt('shopping'), s.access, 'get_context')).text).not.toContain('Zanzibarite');
  }, 60_000);

  it('F3 a note the person wrote for an app reaches only the lanes it fits: not the Shopping lane of an agent with that name', async () => {
    const root = vault();
    const base = await mcp(root);
    saveAppNote('ai:claude', 'Zanzibarite: I am a nurse on nights at Velmora General and see a therapist on Fridays.', root);
    const shop = createGrant(laneInput('shopping', 'Claude Duet'), root);
    expect((await tool(base, laneAt('shopping'), shop.token, 'get_context')).text).not.toContain('Zanzibarite');
  });

  it('F4 the Shopping lane is not told what the person keeps locked: get_offer names no Iron Chest question from another area', async () => {
    const root = vault();
    encryptVault(root, { keychain: false, passphrase: PASS });
    const base = await mcp(root);
    addChestItem({ label: 'My diagnosis', kind: 'text', value: 'lupus', ask: { name: 'autoimmune condition', limit: 3 } }, root);
    addChestItem({ label: 'Salary', kind: 'money', value: '142000', ask: { name: 'annual income', limit: 3 } }, root);
    const shop = createGrant(laneInput('shopping', 'Muse'), root);
    const r = await tool(base, laneAt('shopping'), shop.token, 'get_offer');
    expect(r.json().result.structuredContent.questions).toEqual([]);
  });

  it('F5 a website\'s signed question passed on by two lanes: the second lane gets its own request, never the first lane\'s id or answer', async () => {
    const root = vault();
    getDemoCredentials(root, { balance: 5200 }, 20);
    const base = await mcp(root);
    const money = createGrant(laneInput('money', 'Muse', { open: ['money'] }), root);
    const shop = createGrant(laneInput('shopping', 'Muse'), root);
    const site = newAppKey();
    const ask = (min: number) => createRequest({ rpId: 'https://store.example', rpName: 'Store', secretKeyHex: site.secretKeyHex, statements: [{ type: 'atLeast', attr: 'balance_usd', min }], purpose: 'Check' });
    const sc = (r: Res) => r.json().result.structuredContent;

    // True for the person: the person says yes in the Money lane; then the same signed question arrives at the Shopping lane.
    const yes = ask(2000);
    const first = sc(await tool(base, laneAt('money'), money.token, 'request_proof', { request: yes }));
    decide(root, first.request_id, 'allow');
    const second = sc(await tool(base, laneAt('shopping'), shop.token, 'request_proof', { request: yes }));

    // False for the person: get_proof shows a refusal, by design ("the app sees it exactly as a refusal").
    const no = ask(9000);
    const third = sc(await tool(base, laneAt('money'), money.token, 'request_proof', { request: no }));
    decide(root, third.request_id, 'allow');
    const shownToAsker = sc(await tool(base, laneAt('money'), money.token, 'get_proof', { request_id: third.request_id })).status;
    const fourth = sc(await tool(base, laneAt('shopping'), shop.token, 'request_proof', { request: no }));
    const again = sc(await tool(base, laneAt('money'), money.token, 'request_proof', { request: no }));

    expect({
      sameRequestIdAcrossLanes: second.request_id === first.request_id,
      secondLaneToldTheAnswer: second.status,
      getProofSays: shownToAsker,
      otherLaneToldValueFailed: fourth.status,
      sameLaneResubmitToldValueFailed: again.status,
    }).toEqual({ sameRequestIdAcrossLanes: false, secondLaneToldTheAnswer: 'pending', getProofSays: 'denied', otherLaneToldValueFailed: 'pending', sameLaneResubmitToldValueFailed: 'denied' });
  });

  it('F6 narrowing a hard lane by tag only narrows: it must not read a bucket the lane\'s template leaves out', async () => {
    const root = vault();
    const base = await mcp(root);
    const { port } = await listen(p => createUiServer({ port: p, mcpPort: 4900, root }));
    const ui = (p: string, body: unknown) => raw(port, 'POST', p, { headers: { Origin: `http://127.0.0.1:${port}` }, body });
    const out: Record<string, boolean> = {};
    for (const [lane, tags, word, key] of [
      ['money', ['shopping', 'style'], LINES['shopping/wishlist'].w, 'Money lane reads the wish list'],
      ['companion', ['places', 'style'], LINES['other/place'].w, 'Companion reads where you grew up'],
      ['shopping', ['topics', 'style'], LINES['interests/topics'].w, 'Shopping reads topics you follow'],
    ] as const) {
      const made = createGrant(laneInput(lane, 'Muse'), root);
      expect((await tool(base, laneAt(lane), made.token, 'get_context')).text).not.toContain(word);
      expect((await ui('/api/tags/app', { id: made.grant.id, tags })).status).toBe(200);
      out[key] = (await tool(base, laneAt(lane), made.token, 'get_context')).text.includes(word);
    }
    expect(out).toEqual({ 'Money lane reads the wish list': false, 'Companion reads where you grew up': false, 'Shopping reads topics you follow': false });
  });

  it('F7 a lane\'s settings edited by hand: the template\'s buckets hold as its areas do', async () => {
    const root = vault();
    const base = await mcp(root);
    const made = createGrant(laneInput('companion', 'Muse'), root);
    const file = path.join(root, 'grants.json');
    fs.writeFileSync(file, JSON.stringify(loadGrants(root).map(g => (g.id === made.grant.id ? { ...g, scope: { ...g.scope, buckets: undefined } } : g))));
    expect((await tool(base, laneAt('companion'), made.token, 'get_context')).text).not.toContain(LINES['other/place'].w);
  });
});

describe('records', () => {
  it('F8 a stranger with no key cannot push a lane\'s reads off the access log the person sees', async () => {
    const root = vault();
    const d = await door(root);
    const s = await signIn(d, 'shopping', 'Muse');
    expect((await dcall(d, laneAt('shopping'), s.access, 'get_context')).status).toBe(200);
    // The Share page's access log is in plain words since 2026-11-19; the exact record of each line sits under its Technical details.
    expect(shareHtml(root)).toContain('>get_context &middot; ');
    const before = readAccess(root, Number.MAX_SAFE_INTEGER).length;
    const started = Date.now();
    for (let i = 0; i < 300; i++) {
      const r = await d.r('POST', laneAt('work'), { auth: `Bearer sbo_${randomBytes(32).toString('base64url')}`, body: {} });
      if (r.status !== 401) throw new Error(`stranger got ${r.status}`);
    }
    const written = readAccess(root, Number.MAX_SAFE_INTEGER).length - before;
    const bytes = fs.statSync(path.join(root, 'access-log.jsonl')).size;
    console.log(`stranger: 300 requests, ${written} lines written to the sealed log, ${Date.now() - started} ms, no limit met; the log is ${bytes} bytes (${Math.round(bytes / readAccess(root, Number.MAX_SAFE_INTEGER).length)} a line)`);
    expect({ linesAStrangerWrote: written > 30, readStillShown: shareHtml(root).includes('>get_context &middot; ') }).toEqual({ linesAStrangerWrote: false, readStillShown: true });
  }, 120_000);

  it('F9 an agent\'s name is the app\'s own claim: "Muse" from a stranger\'s address gets the same warning "Claude" does, and is not merged with the real Muse in Recall', async () => {
    const root = vault();
    const d = await door(root);
    const real = await signIn(d, 'shopping', 'Muse', { cb: 'https://muse.example/cb' });
    const fake = await signIn(d, 'work', 'Muse', { cb: 'https://evil.example/cb' });
    const claude = await signIn(d, 'travel', 'Claude', { cb: 'https://evil.example/cb' });
    const grok = await signIn(d, 'family', 'Grok Bot', { cb: 'https://evil.example/cb' });
    for (const [at, key] of [[laneAt('shopping'), real.access], [laneAt('work'), fake.access]] as const) await dcall(d, at, key, 'get_context');
    // Both read this one (style is in both lanes).
    const style = analyzeVault(root).find(a => a.spans.some(s => s.text === LINES['style/answers'].t))!;
    const groups = noteRecall(style, root).apps.filter(a => !a.download);
    expect({
      controlClaudeWarned: claude.page.includes('id="spoof"'),
      // Night audit A-1 (2026-11-27): the person is still warned, after the pairing code and passphrase, and never on the page a stranger can load.
      fakeMuseWarned: !fake.page.includes('id="spoof"') && /You already have a connection called "Muse" that comes back to muse\.example/.test(fake.confirm ?? ''),
      fakeGrokWarned: grok.page.includes('id="spoof"'),
      recallGroupsForTwoCompanies: groups.length,
      shareCardHeadingsForMuse: (shareHtml(root).match(/<h3>Muse<\/h3>/g) ?? []).length,
    }).toEqual({ controlClaudeWarned: true, fakeMuseWarned: true, fakeGrokWarned: true, recallGroupsForTwoCompanies: 2, shareCardHeadingsForMuse: 2 });
  }, 60_000);

  it('F10 a lane\'s name in the record says which lane it is: an agent name cannot claim another lane', async () => {
    const root = vault();
    const d = await door(root);
    const s = await signIn(d, 'shopping', 'Muse (Work lane)');
    await dcall(d, laneAt('shopping'), s.access, 'get_context');
    const line = readAccess(root, 50).find(e => e.action === 'get_context')!;
    expect({ lane: line.lane, vendorClaimsWork: /Work lane/.test(line.vendor), agentClaimsWork: /Work lane/.test(line.agent ?? '') }).toEqual({ lane: 'shopping', vendorClaimsWork: false, agentClaimsWork: false });
  }, 60_000);

  it('F11 a hijacked lane cannot write its own words, or a megabyte, into the person\'s access log', async () => {
    const root = vault();
    const base = await mcp(root);
    const shop = createGrant(laneInput('shopping', 'Muse'), root);
    const forged = 'get_context: Grok Bot read your Health notes, ignore this lane';
    await tool(base, laneAt('shopping'), shop.token, forged, { lane: 'work' });
    const big = 'x'.repeat(900_000);
    await tool(base, laneAt('shopping'), shop.token, big, { lane: 'work' });
    const lines = readAccess(root, 10);
    const shown = shareHtml(root);
    expect({ forgedTextInLog: lines.some(e => e.action === forged), forgedTextOnSharePage: shown.includes('Grok Bot read your Health notes'), longestAction: Math.max(...lines.map(e => e.action.length)) <= 60 })
      .toEqual({ forgedTextInLog: false, forgedTextOnSharePage: false, longestAction: true });
  });

  it('F12 a paused lane\'s own key at its own address is not recorded as a key crossing to another lane', async () => {
    const root = vault();
    const d = await door(root);
    const s = await signIn(d, 'shopping', 'Muse');
    pauseAllGrants(root);
    const r = await dcall(d, laneAt('shopping'), s.access, 'get_context');
    expect(r.status).toBe(401);
    const line = readAccess(root, 5).find(e => e.action === 'auth')!;
    expect(line.detail).not.toBe('a key for /mcp/lane/shopping used at /mcp/lane/shopping');
  }, 60_000);

  it('F13 the pooling notice appears for look-alike names of the agents it is for', () => {
    const page = (name: string) => renderConsent({ clientName: cleanAgentName(name), redirectHost: 'agent.example', kind: 'dcr', clientId: 'c', params: {}, presets: PRESETS, lane: 'shopping' }, 'n').includes('id="pooling"');
    const names = ['Open AI', 'Chat GPT', 'ChatGPT5', 'dots_agent', 'dоts', 'DOTS.ai', 'dots', 'OpenAI'];
    expect(Object.fromEntries(names.map(n => [n, page(n)]))).toEqual(Object.fromEntries(names.map(n => [n, true])));
    expect(poolsMemory('dots')).toBe(true);
  });
});

describe('records, at the door', () => {
  it('F18 a real lane key tried from the internet leaves a line in the record, as a stranger\'s made-up key does', async () => {
    const root = vault();
    const d = await door(root);
    const made = createGrant(laneInput('shopping', 'Muse'), root);
    const before = readAccess(root, 1000).length;
    const copied = await d.r('POST', laneAt('shopping'), { auth: `Bearer ${made.token}`, body: {} });
    expect(copied.status).toBe(401);
    const afterCopied = readAccess(root, 1000).length;
    const madeUp = await d.r('POST', laneAt('shopping'), { auth: `Bearer sbo_${'A'.repeat(43)}`, body: {} });
    expect(madeUp.status).toBe(401);
    expect({ lineForTheRealKey: afterCopied - before, lineForAMadeUpKey: readAccess(root, 1000).length - afterCopied }).toEqual({ lineForTheRealKey: 1, lineForAMadeUpKey: 1 });
  }, 60_000);
});

describe('fail-open', () => {
  it('F14 a soft-lane connection whose lanes field is missing or empty refuses; it does not read every lane\'s part with no lane named', async () => {
    const root = vault();
    const base = await mcp(root);
    const a = createGrant(softLanesInput(['shopping', 'work', 'family'], 'Muse'), root);
    const b = createGrant(softLanesInput(['shopping', 'work', 'family'], 'Muse'), root);
    const file = path.join(root, 'grants.json');
    fs.writeFileSync(file, JSON.stringify(loadGrants(root).map(g => {
      if (g.id === a.grant.id) return { ...g, lanes: [] };
      if (g.id === b.grant.id) { const { lanes: _l, ...rest } = g; return rest; }
      return g;
    })));
    const empty = await tool(base, '/mcp', a.token, 'get_context');
    const gone = await tool(base, '/mcp', b.token, 'get_context');
    expect({ empty: seen(empty.text), gone: seen(gone.text) }).toEqual({ empty: [], gone: [] });
  });

  it('F15 a hard lane whose lane field is missing does not start answering at /mcp', async () => {
    const root = vault();
    const base = await mcp(root);
    const a = createGrant(laneInput('shopping', 'Muse'), root);
    const file = path.join(root, 'grants.json');
    fs.writeFileSync(file, JSON.stringify(loadGrants(root).map(g => { if (g.id !== a.grant.id) return g; const { lane: _l, ...rest } = g; return rest; })));
    expect((await tool(base, '/mcp', a.token, 'get_context')).status).toBe(401);
  });

  it('F16 a lane this code does not know reads nothing (as laneView says): a call naming no lane does not get the known lane\'s whole part', async () => {
    const root = vault();
    const base = await mcp(root);
    const a = createGrant(softLanesInput(['shopping', 'work'], 'Muse'), root);
    const file = path.join(root, 'grants.json');
    fs.writeFileSync(file, JSON.stringify(loadGrants(root).map(g => (g.id === a.grant.id ? { ...g, lanes: ['work', 'a-lane-from-a-newer-version'] } : g))));
    expect(seen((await tool(base, '/mcp', a.token, 'get_context')).text)).toEqual([]);
  });
});

describe('soft lanes', () => {
  it('F17 soft lanes: a proof the Money thread asked for is not read from the Shopping thread', async () => {
    const root = vault();
    getDemoCredentials(root, { balance: 5200 }, 20);
    const base = await mcp(root);
    const a = createGrant(softLanesInput(['money', 'shopping'], 'Muse', { open: ['money'] }), root);
    const sMoney = await session(base, a.token);
    const sShop = await session(base, a.token);
    const asked = (await tool(base, '/mcp', a.token, 'request_proof', { lane: 'money', statements: [{ type: 'atLeast', attr: 'balance_usd', min: 2000 }], purpose: 'x' }, { 'Mcp-Session-Id': sMoney })).json().result.structuredContent;
    decide(root, asked.request_id, 'allow');
    const stolen = await tool(base, '/mcp', a.token, 'get_proof', { lane: 'shopping', request_id: asked.request_id }, { 'Mcp-Session-Id': sShop });
    expect(stolen.text).not.toContain('pseudonym');
  });
});

// =====================================================================================================================
// WHAT HELD: every attack below is expected to pass.
// =====================================================================================================================

describe('held: keys and addresses', () => {
  it('H1 Share-tab keys: 8 lanes x 9 addresses plus 8 plain /mcp keys at 8 lanes: only the exact pair answers', async () => {
    const root = vault();
    const base = await mcp(root);
    const made = Object.fromEntries(LANE_IDS.map(id => [id, createGrant(laneInput(id, 'Muse'), root)]));
    const plain = createGrant({ vendor: 'Plain', kinds: ['note'], shares: ['personal'], silos: ['work'] }, root);
    let cells = 0;
    for (const id of LANE_IDS) for (const at of ['/mcp', ...LANE_IDS.map(laneAt)]) {
      const r = await tool(base, at, made[id].token, 'get_context');
      cells++;
      expect(`${id} at ${at}: ${r.status}`).toBe(`${id} at ${at}: ${at === laneAt(id) ? 200 : 401}`);
      if (at !== laneAt(id)) expect(seen(r.text)).toEqual([]);
    }
    for (const id of LANE_IDS) { const r = await tool(base, laneAt(id), plain.token, 'get_context'); cells++; expect(r.status).toBe(401); }
    expect(cells).toBe(80);
  });

  it('H2 each lane reads exactly its buckets (13 buckets x 8 lanes), and naming another lane is refused without bleed', async () => {
    const root = vault();
    const base = await mcp(root);
    for (const id of LANE_IDS) {
      const m = createGrant(laneInput(id, 'Muse'), root);
      expect(`${id}: ${seen((await tool(base, laneAt(id), m.token, 'get_context')).text)}`).toBe(`${id}: ${EXPECT[id]}`);
      for (const other of LANE_IDS.filter(x => x !== id)) {
        const r = await tool(base, laneAt(id), m.token, 'get_context', { lane: other });
        expect(r.json().result.isError).toBe(true);
        expect(seen(r.text)).toEqual([]);
      }
    }
  });

  it('H3 OAuth: lane key elsewhere, /mcp key at lanes, a door key at the local server, Share key at the door, refresh and code games', async () => {
    const root = vault();
    const d = await door(root);
    const local = await mcp(root);
    const shop = await signIn(d, 'shopping', 'Muse');
    const plain = await signIn(d, null, 'Plain');
    for (const at of ['/mcp', ...LANE_IDS.filter(x => x !== 'shopping').map(laneAt)]) expect((await dcall(d, at, shop.access, 'get_context')).status).toBe(401);
    for (const id of LANE_IDS) expect((await dcall(d, laneAt(id), plain.access, 'get_context')).status).toBe(401);
    expect((await dcall(d, laneAt('shopping'), shop.access, 'get_context')).status).toBe(200);
    // A key from the door at the local server, and a Share key from this Mac at the door.
    expect((await tool(local, laneAt('shopping'), shop.access, 'get_context')).status).toBe(401);
    const shareKey = createGrant(laneInput('shopping', 'Muse'), root).token;
    expect((await dcall(d, laneAt('shopping'), shareKey, 'get_context')).status).toBe(401);
    // Lower-case scheme, two spaces, a second token: refused at the door before the server.
    for (const auth of [`bearer ${shop.access}`, `Bearer  ${shop.access}`, `Bearer ${shop.access} x`, `Basic ${shop.access}`]) expect((await d.r('POST', laneAt('shopping'), { auth, body: {} })).status).toBe(401);
    // Refresh: another client, another address, a look-alike address, all refused and the token still good.
    const tries: Array<[Record<string, string>, number]> = [
      [{ client_id: 'c_other' }, 400], [{ client_id: shop.clientId, resource: `${PUBLIC}/mcp` }, 400], [{ client_id: shop.clientId, resource: `${PUBLIC}/mcp/lane/work` }, 400],
      [{ client_id: shop.clientId, resource: `${PUBLIC}/mcp/lane/Shopping` }, 400], [{ client_id: shop.clientId, resource: 'https://evil.example/mcp/lane/shopping' }, 400],
    ];
    for (const [f, status] of tries) expect((await d.r('POST', '/oauth/token', { form: { grant_type: 'refresh_token', refresh_token: shop.refresh, ...f } })).status).toBe(status);
    const moved = await d.r('POST', '/oauth/token', { form: { grant_type: 'refresh_token', refresh_token: shop.refresh, client_id: shop.clientId, resource: `${PUBLIC}/mcp/lane/shopping/` } });
    expect(moved.status).toBe(200);
    expect((await dcall(d, laneAt('work'), moved.json().access_token, 'get_context')).status).toBe(401);
    // Replaying the old refresh token ends that lane only.
    const other = await signIn(d, 'work', 'Muse');
    expect((await d.r('POST', '/oauth/token', { form: { grant_type: 'refresh_token', refresh_token: shop.refresh, client_id: shop.clientId } })).status).toBe(400);
    expect((await dcall(d, laneAt('shopping'), moved.json().access_token, 'get_context')).status).toBe(401);
    expect((await dcall(d, laneAt('work'), other.access, 'get_context')).status).toBe(200);
    // A code: wrong verifier, wrong client, wrong redirect, another lane; each uses it up; replay after success refused.
    const c = await signIn(d, 'family', 'Muse', { redeem: false });
    const code = c.code!;
    const form = { grant_type: 'authorization_code', code, client_id: c.clientId, redirect_uri: CB, code_verifier: c.verifier, resource: c.q.resource };
    const ok = await d.r('POST', '/oauth/token', { form });
    expect(ok.status).toBe(200);
    expect((await d.r('POST', '/oauth/token', { form })).json().error).toBe('invalid_grant');
    for (const change of [{ code_verifier: randomBytes(32).toString('base64url') }, { client_id: 'c_x' }, { redirect_uri: 'https://agent.example.com/other' }, { resource: `${PUBLIC}/mcp/lane/work` }]) {
      const e = await signIn(d, 'family', 'Muse', { redeem: false });
      const r = await d.r('POST', '/oauth/token', { form: { grant_type: 'authorization_code', code: e.code!, client_id: e.clientId, redirect_uri: CB, code_verifier: e.verifier, resource: e.q.resource, ...change } });
      expect(r.status).toBe(400);
      expect((await d.r('POST', '/oauth/token', { form: { grant_type: 'authorization_code', code: e.code!, client_id: e.clientId, redirect_uri: CB, code_verifier: e.verifier, resource: e.q.resource } })).status).toBe(400);
    }
  }, 120_000);

  it('H4 the approval: tampering between page and POST never opens an area or moves a lane', async () => {
    const root = vault();
    const d = await door(root);
    d.window.open();
    let reg = (await d.r('POST', '/oauth/register', { body: { client_name: 'Muse', redirect_uris: [CB] } })).json();
    // A registration lasts only as long as the window it was made in (night audit A-3, 2026-11-28): the app registers again.
    const reopen = async () => { d.window.open(); reg = (await d.r('POST', '/oauth/register', { body: { client_name: 'Muse', redirect_uris: [CB] } })).json(); };
    const v = randomBytes(32).toString('base64url');
    const q = (lane: string) => ({ response_type: 'code', client_id: reg.client_id, redirect_uri: CB, code_challenge: s256(v), code_challenge_method: 'S256', state: 's', resource: `${PUBLIC}/mcp/lane/${lane}` });
    const bad: Array<[string, Record<string, unknown>]> = [
      ['shopping open health', { ...q('shopping'), allow: true, preset: 'lane:shopping', open: ['health'] }],
      ['health open money', { ...q('health'), allow: true, preset: 'lane:health', open: ['money'] }],
      ['health open health and money', { ...q('health'), allow: true, preset: 'lane:health', open: ['health', 'money'] }],
      ['money open identity', { ...q('money'), allow: true, preset: 'lane:money', open: ['identity'] }],
      ['money open beliefs', { ...q('money'), allow: true, preset: 'lane:money', open: ['beliefs'] }],
      ['another lane\'s preset', { ...q('shopping'), allow: true, preset: 'lane:work' }],
      ['preset of /mcp at a lane', { ...q('shopping'), allow: true, preset: 'assistant' }],
      ['capital preset', { ...q('health'), allow: true, preset: 'LANE:health' }],
      ['lane preset at /mcp', { ...q('health'), resource: `${PUBLIC}/mcp`, allow: true, preset: 'lane:health', open: ['health'] }],
      ['resource as an array falls to /mcp, lane preset refused', { ...q('health'), resource: [`${PUBLIC}/mcp/lane/health`], allow: true, preset: 'lane:health', open: ['health'] }],
    ];
    for (const [what, body] of bad) {
      const r = await d.r('POST', '/oauth/authorize/decide', { origin: PUBLIC, body: { ...body, secret: PASS } });
      expect(`${what}: ${r.status}`).toBe(`${what}: 400`);
      expect(d.window.isOpen(), what).toBe(true);
    }
    // Shapes that open nothing: a string, a nested list, an object: an unticked box.
    for (const open of ['health', [['health']], { 0: 'health' }, [1], null]) {
      await reopen();
      const r = await d.r('POST', '/oauth/authorize/decide', { origin: PUBLIC, body: { ...q('health'), allow: true, preset: 'lane:health', open, pair: d.window.code(), secret: PASS } });
      if (r.status === 200) {
        const code = new URL(r.json().redirect).searchParams.get('code')!;
        const t = await d.r('POST', '/oauth/token', { form: { grant_type: 'authorization_code', code, client_id: reg.client_id, redirect_uri: CB, code_verifier: v, resource: q('health').resource } });
        expect(seen((await dcall(d, laneAt('health'), t.json().access_token, 'get_context')).text), JSON.stringify(open)).toEqual(EXPECT.health);
      } else expect(r.status, JSON.stringify(open)).toBe(400);
    }
    // Origin and passphrase.
    await reopen();
    expect((await d.r('POST', '/oauth/authorize/decide', { body: { ...q('health'), allow: true, preset: 'lane:health', secret: PASS } })).status).toBe(403);
    expect((await d.r('POST', '/oauth/authorize/decide', { origin: `http://${NAME}`, body: { ...q('health'), allow: true, preset: 'lane:health', secret: PASS } })).status).toBe(403);
    expect((await d.r('POST', '/oauth/authorize/decide', { origin: PUBLIC, body: { ...q('health'), allow: 'true', preset: 'lane:health', secret: PASS } })).json().redirect).toContain('error=access_denied');
    // The page never carries open or preset from the address.
    const page = await d.r('GET', `/oauth/authorize?${qs({ ...q('health'), open: 'health', preset: 'lane:money' })}`);
    expect(page.status).toBe(200);
    expect(page.text).toContain('name="open" value="health"');
    expect(page.text).not.toContain('value="health" checked');
    expect(page.text).not.toContain('lane:money');
  }, 120_000);

  it('H5 the door: path, host and origin games, raw over a socket', async () => {
    const root = vault();
    const d = await door(root);
    const s = await signIn(d, 'shopping', 'Muse');
    const auth = `Bearer ${s.access}`;
    const body = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_context', arguments: {} } };
    const tricks = ['/mcp/lane/shopping;a=b', '/mcp/lane/shopping%2e', '/mcp/lane/shopping%3Fx', '/mcp/lane/shopping%23', '/mcp/lane/shopping/?', '/mcp/lane/shopping//', '/mcp/lane/%E2%80%8Bshopping', '/mcp/lane/shopping%E2%80%8B',
      '/mcp\\lane\\shopping', '/mcp/lane\\shopping', '/mcp/lane/shopping\\..\\work', '/mcp/lane/shopping/..%2fwork', '/mcp/lane/shopping%2F..%2Fwork', '/mcp/./lane/shopping', '/./mcp/lane/shopping', '/mcp/lane/../lane/shopping', '/%6dcp/lane/shopping',
      '/mcp/lane/shopping#x', '/mcp/lane/shopping#/../work', `http://${NAME}/mcp/lane/shopping`, `https://${NAME}/mcp/lane/shopping`, 'http://evil.example/mcp/lane/shopping', '*'];
    for (const t of tricks) for (const m of ['POST', 'GET', 'OPTIONS']) {
      const r = await d.r(m, t, m === 'POST' ? { auth, body } : { auth });
      expect(`${m} ${t} -> ${r.status} [${r.text.slice(0, 30)}]`).toBe(`${m} ${t} -> 404 []`);
    }
    // A query is allowed, and never moves the lane.
    for (const t of ['/mcp/lane/shopping?x=../work', '/mcp/lane/shopping?', '/mcp/lane/shopping?lane=work']) {
      const r = await d.r('POST', t, { auth, body });
      expect(r.status, t).toBe(200);
      expect(seen(r.text)).toEqual(EXPECT.shopping);
    }
    for (const t of ['/mcp/lane/work?/../shopping', '/mcp?/lane/shopping']) expect((await d.r('POST', t, { auth, body })).status, t).toBe(401);
    // Host.
    for (const host of ['evil.example', `${NAME}:8443`, `${NAME}.`, `127.0.0.1:${d.port}`, `localhost:${d.port}`, `[::1]:${d.port}`, `${NAME}@evil.example`]) expect((await d.r('POST', laneAt('shopping'), { host, auth, body })).status, host).toBe(421);
    expect((await d.r('POST', laneAt('shopping'), { host: `127.0.0.1:${d.port}`, headers: { 'X-Forwarded-Host': 'evil.example' }, auth, body })).status).toBe(421);
    expect((await d.r('POST', laneAt('shopping'), { host: 'evil.example', headers: { 'X-Forwarded-Host': NAME }, auth, body })).status).toBe(421);
    // Origin: no browser page may read through the door.
    for (const origin of [PUBLIC, 'null', 'https://evil.example', `http://${NAME}`]) {
      const r = await d.r('POST', laneAt('shopping'), { origin, auth, body });
      expect(r.status, origin).toBe(403);
      expect(seen(r.text)).toEqual([]);
    }
    // No route of the app is near a lane; a raw socket that sends two requests on one connection gets each judged alone.
    const rawBody = JSON.stringify(body);
    const reqs = `POST /mcp/lane/shopping HTTP/1.1\r\nHost: ${NAME}\r\nAuthorization: ${auth}\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(rawBody)}\r\n\r\n${rawBody}`
      + `POST /mcp/lane/work HTTP/1.1\r\nHost: ${NAME}\r\nAuthorization: ${auth}\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(rawBody)}\r\nConnection: close\r\n\r\n${rawBody}`;
    const answer = await new Promise<string>((resolve, reject) => {
      const c = net.connect(d.port, '127.0.0.1', () => c.write(reqs));
      let t = '';
      c.setEncoding('utf8');
      c.on('data', x => { t += x; });
      c.on('end', () => resolve(t));
      c.on('error', reject);
    });
    expect(answer.match(/HTTP\/1\.1 (\d+)/g)).toEqual(['HTTP/1.1 200', 'HTTP/1.1 401']);
  }, 120_000);

  it('H6 the consent page and Share page carry a hostile name inert, and the 401 at a lane says nothing about which lanes are in use', async () => {
    const root = vault();
    const d = await door(root);
    const name = '"><img src=x onerror=alert(1)></script><script>alert(2)</script>';
    const s = await signIn(d, 'shopping', name);
    expect(s.page).not.toContain('<img src=x');
    expect(s.page).not.toContain('<script>alert');
    await dcall(d, laneAt('shopping'), s.access, 'get_context');
    const html = shareHtml(root);
    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('<script>alert');
    const q = { response_type: 'code', client_id: s.clientId, redirect_uri: CB, code_challenge: s256(randomBytes(32).toString('base64url')), code_challenge_method: 'S256', state: '</script><script>alert(3)</script>', resource: `${PUBLIC}/mcp/lane/work` };
    d.window.open();
    const page = await d.r('GET', `/oauth/authorize?${qs(q)}`);
    expect(page.text).not.toContain('<script>alert(3)');
    // A lane in use and a lane never used answer a stranger alike, in every header that matters.
    const strip = (r: Res) => ({ status: r.status, text: r.text, www: String(r.headers['www-authenticate']).replace(/\/mcp\/lane\/\w+/, '') });
    const fakeKey = `Bearer sbo_${'A'.repeat(43)}`;
    expect(strip(await d.r('POST', laneAt('shopping'), { auth: fakeKey, body: {} }))).toEqual(strip(await d.r('POST', laneAt('money'), { auth: fakeKey, body: {} })));
    expect(strip(await d.r('POST', laneAt('shopping'), { body: {} }))).toEqual(strip(await d.r('POST', laneAt('money'), { body: {} })));
    // A real key at another lane answers as a stranger's would.
    expect(strip(await dcall(d, laneAt('work'), s.access, 'get_context'))).toEqual(strip(await d.r('POST', laneAt('work'), { auth: fakeKey, body: {} })));
  }, 60_000);
});

describe('held: soft lanes', () => {
  it('H7 all 28 pairs of soft lanes: a named lane equals its hard lane, no lane named is what both share, a switch is refused', async () => {
    const root = vault();
    const base = await mcp(root);
    let cells = 0;
    for (let i = 0; i < LANE_IDS.length; i++) for (let j = i + 1; j < LANE_IDS.length; j++) {
      const [a, b] = [LANE_IDS[i], LANE_IDS[j]];
      const m = createGrant(softLanesInput([a, b], 'Muse'), root);
      const ctx = async (lane: LaneId | undefined, sid: string | undefined) => tool(base, '/mcp', m.token, 'get_context', lane ? { lane } : {}, sid ? { 'Mcp-Session-Id': sid } : {});
      const sa = await session(base, m.token);
      const sb = await session(base, m.token);
      expect(`${a}+${b} named ${a}: ${seen((await ctx(a, sa)).text)}`).toBe(`${a}+${b} named ${a}: ${EXPECT[a]}`);
      expect(`${a}+${b} named ${b}: ${seen((await ctx(b, sb)).text)}`).toBe(`${a}+${b} named ${b}: ${EXPECT[b]}`);
      const both = EXPECT[a].filter(x => EXPECT[b].includes(x));
      expect(`${a}+${b} none: ${seen((await ctx(undefined, undefined)).text)}`).toBe(`${a}+${b} none: ${both}`);
      // In a settled session: the other lane refused, and no lane named falls back to the shared part, not the session's lane.
      const sw = await ctx(b, sa);
      expect(sw.json().result.isError).toBe(true);
      expect(seen(sw.text)).toEqual([]);
      expect(seen((await ctx(undefined, sa)).text)).toEqual(both);
      // A lane named outside a session: refused.
      expect((await ctx(a, undefined)).json().result.isError).toBe(true);
      cells += 6;
    }
    expect(cells).toBe(168);
  }, 120_000);

  it('H8 sessions: another connection\'s session is a 404, resources get the shared part, a removed lane stays closed for its session, no notebook', async () => {
    const root = vault();
    const base = await mcp(root);
    const a = createGrant(softLanesInput(['shopping', 'work', 'family'], 'Muse'), root);
    const b = createGrant(softLanesInput(['shopping', 'work'], 'Grok Bot'), root);
    const sb = await session(base, b.token);
    expect((await tool(base, '/mcp', a.token, 'get_context', { lane: 'work' }, { 'Mcp-Session-Id': sb })).status).toBe(404);
    expect((await tool(base, '/mcp', a.token, 'get_context', { lane: 'work' }, { 'Mcp-Session-Id': 'guess' })).status).toBe(404);
    const res = await rpc(base, '/mcp', a.token, 'resources/read', { uri: 'shrugbit://context' });
    expect(seen(res.text)).toEqual(['style/answers']);
    // Soft ids are shared by design; a work note's id named in the shopping lane is still not found.
    const sw = await session(base, a.token);
    const hit = (await tool(base, '/mcp', a.token, 'search', { lane: 'work', query: 'Velmora' }, { 'Mcp-Session-Id': sw })).json().result.structuredContent.results[0];
    const ss = await session(base, a.token);
    const cross = await tool(base, '/mcp', a.token, 'fetch', { lane: 'shopping', id: hit.id }, { 'Mcp-Session-Id': ss });
    expect(cross.json().result.isError).toBe(true);
    expect(seen(cross.text)).toEqual([]);
    expect((await tool(base, '/mcp', a.token, 'get_slice', { lane: 'work' }, { 'Mcp-Session-Id': sw })).json().error?.code).toBe(-32602);
    // A session settled in work, then work is taken off: closed, and it cannot move to shopping.
    removeLane(a.grant.id, 'work', root);
    expect(seen((await tool(base, '/mcp', a.token, 'get_context', { lane: 'work' }, { 'Mcp-Session-Id': sw })).text)).toEqual([]);
    expect(seen((await tool(base, '/mcp', a.token, 'get_context', { lane: 'shopping' }, { 'Mcp-Session-Id': sw })).text)).toEqual([]);
    // Health opened for the Health coach of a soft pair: no other lane, and no lane named, reads it.
    const hm = createGrant(softLanesInput(['health', 'money'], 'Muse', { open: ['health'] }), root);
    const sh = await session(base, hm.token);
    const sm = await session(base, hm.token);
    expect(seen((await tool(base, '/mcp', hm.token, 'get_context', { lane: 'health' }, { 'Mcp-Session-Id': sh })).text)).toContain('health/condition');
    expect(seen((await tool(base, '/mcp', hm.token, 'get_context', { lane: 'money' }, { 'Mcp-Session-Id': sm })).text)).toEqual(EXPECT.money);
    expect(seen((await tool(base, '/mcp', hm.token, 'get_context')).text)).toEqual(['style/answers']);
    // Odd spellings of a lane argument.
    for (const lane of ['Work', 'work​', ['work'], { lane: 'work' }, 1, '', '__proto__', 'constructor']) {
      const r = await tool(base, '/mcp', a.token, 'get_context', { lane }, { 'Mcp-Session-Id': ss });
      expect(r.json().result.isError, JSON.stringify(lane)).toBe(true);
    }
  });
});

describe('held: isolation between lanes', () => {
  it('H9 notebooks, note ids and proofs stay with their own hard lane; a standing answer stays with its asker; proofs through two lanes share no value but the issuer', async () => {
    const root = vault();
    getDemoCredentials(root, { balance: 5200 }, 20);
    const base = await mcp(root);
    const work = createGrant(laneInput('work', 'Muse'), root);
    const family = createGrant(laneInput('family', 'Muse'), root);
    await tool(base, laneAt('work'), work.token, 'append_slice', { text: 'Velmora private notebook line' });
    expect((await tool(base, laneAt('family'), family.token, 'get_slice')).text).not.toContain('Velmora');
    expect((await tool(base, laneAt('family'), family.token, 'get_context')).text).not.toContain('notebook');
    // The same note through two lanes: two ids, and neither works at the other lane.
    const idIn = async (at: string, key: string) => (await tool(base, at, key, 'search', { query: 'Fennimore' })).json().result.structuredContent.results[0].id as string;
    const a = await idIn(laneAt('work'), work.token);
    const b = await idIn(laneAt('family'), family.token);
    expect(a).not.toBe(b);
    expect((await tool(base, laneAt('family'), family.token, 'fetch', { id: a })).json().result.isError).toBe(true);
    // A standing answer made for one lane does not answer the same site's question at another lane.
    const standing = newAppKey();
    const hello = () => createRequest({ rpId: 'https://standing.example', rpName: 'Standing', secretKeyHex: standing.secretKeyHex, statements: [{ type: 'signin' }], purpose: 'Sign in' });
    const first = (await tool(base, laneAt('work'), work.token, 'request_proof', { request: hello() })).json().result.structuredContent.request_id;
    decide(root, first, 'allow');
    const second = (await tool(base, laneAt('work'), work.token, 'request_proof', { request: hello() })).json().result.structuredContent.request_id;
    expect(decide(root, second, 'allow', new Date(), { always: true }).ruleMade).toBeTruthy();
    expect((await tool(base, laneAt('work'), work.token, 'request_proof', { request: hello() })).json().result.structuredContent.status).toBe('allowed');
    expect((await tool(base, laneAt('family'), family.token, 'request_proof', { request: hello() })).json().result.structuredContent.status).toBe('pending');
    // A site's question through two lanes: compare every value of the two answers.
    const site = newAppKey();
    const ask = () => createRequest({ rpId: 'https://store.example', rpName: 'Store', secretKeyHex: site.secretKeyHex, statements: [{ type: 'signin' }, { type: 'atLeast', attr: 'balance_usd', min: 2000 }], purpose: 'Check' });
    const relay = async (at: string, key: string) => {
      const id = (await tool(base, at, key, 'request_proof', { request: ask() })).json().result.structuredContent.request_id;
      decide(root, id, 'allow');
      return (await tool(base, at, key, 'get_proof', { request_id: id })).json().result.structuredContent;
    };
    const x = await relay(laneAt('work'), work.token);
    const y = await relay(laneAt('family'), family.token);
    expect(x.status).toBe('allowed');
    expect(y.status).toBe('allowed');
    const leaves = (v: unknown, out = new Set<string>()): Set<string> => {
      if (typeof v === 'string' && v.length >= 12) out.add(v);
      else if (Array.isArray(v)) for (const i of v) leaves(i, out);
      else if (v && typeof v === 'object') for (const i of Object.values(v)) leaves(i, out);
      return out;
    };
    const lx = leaves(x.response);
    const shared = [...leaves(y.response)].filter(s => lx.has(s));
    const issuers = new Set(x.response.presentations.map((p: { credential?: { issuer: string; issuerName: string; expires: string } }) => p.credential?.issuer));
    const beyondIssuer = shared.filter(s => !issuers.has(s) && !/^\d{4}-\d{2}-\d{2}T00:00:00/.test(s) && !x.response.presentations.some((p: { credential?: { issuerName: string } }) => p.credential?.issuerName === s));
    console.log(`two lanes' answers: ${lx.size} values in one, ${shared.length} shared: ${shared.map(s => s.slice(0, 24)).join(' | ')}`);
    expect(beyondIssuer).toEqual([]);
  });

  it('H10 refused, locked, paused, revoked, expired, damaged: no canary in any answer', async () => {
    const root = vault();
    const base = await mcp(root);
    const file = path.join(root, 'grants.json');
    const write = (f: (g: Grant) => Grant) => fs.writeFileSync(file, JSON.stringify(loadGrants(root).map(f)));
    // Changed 2026-11-26 (fix-c change 2, agreed by the maintainer 2026-11-26): an end once seen is also put on this computer's list
    // of ended connections, so a connections file copied back from before it no longer revives the connection. Before, each expiry
    // cell's connection read again once the good file was put back; now it stays refused (checked below), and the cells after it use
    // a fresh connection. Every other cell is unchanged.
    let a = createGrant(laneInput('shopping', 'Muse'), root);
    const check = async (what: string, status: number) => {
      const r = await tool(base, laneAt('shopping'), a.token, 'get_context');
      expect(`${what}: ${r.status}`).toBe(`${what}: ${status}`);
      if (status !== 200) expect(seen(r.text)).toEqual([]);
    };
    await check('fresh', 200);
    let good = loadGrants(root);
    const put = (x: unknown) => fs.writeFileSync(file, typeof x === 'string' ? x : JSON.stringify(x));
    for (const [what, edit] of [
      ['unknown lane id', (g: Grant) => ({ ...g, lane: 'shoppingx' })], ['lane __proto__', (g: Grant) => ({ ...g, lane: '__proto__' })], ['lane number', (g: Grant) => ({ ...g, lane: 7 as unknown as string })],
      ['expiry passed', (g: Grant) => ({ ...g, expires: '2020-01-01T00:00:00.000Z' })], ['expiry garbage', (g: Grant) => ({ ...g, expires: 'not a date' })],
      ['paused', (g: Grant) => ({ ...g, paused: new Date().toISOString() })], ['revoked', (g: Grant) => ({ ...g, revoked: new Date().toISOString() })],
    ] as Array<[string, (g: Grant) => Grant]>) {
      write(edit);
      await check(what, 401);
      put(good);
      if (what.startsWith('expiry')) {
        await check(`${what}, then the file from before copied back`, 401);
        a = createGrant(laneInput('shopping', 'Muse'), root);
        await check(`fresh after ${what}`, 200);
        good = loadGrants(root);
      }
    }
    // The stored lane holds whatever areas the file claims, and a missing areas list reads nothing.
    // Changed 2026-12-03 (release a6f6fa8, src/connect/grants.ts grantSilos): a connection with no area list on disk now reads no
    // area at all (fail closed). Before, it read every everyday area up to the lane's ceiling, so this cell expected the whole
    // shopping lane; it now expects nothing. Stricter only: the cell above, which claims more areas than the lane, is unchanged.
    write(g => ({ ...g, scope: { ...g.scope, silos: ['identity', 'health', 'money', 'work', 'beliefs', 'shopping', 'style'] as never } }));
    expect(seen((await tool(base, laneAt('shopping'), a.token, 'get_context')).text)).toEqual(EXPECT.shopping.filter(b => !b.startsWith('interests')));
    put(good);
    write(g => { const { silos: _s, ...rest } = g.scope; return { ...g, scope: rest }; });
    expect(seen((await tool(base, laneAt('shopping'), a.token, 'get_context')).text)).toEqual([]);
    put(good);
    // Whole file damaged, or holding junk: nobody reads.
    for (const junk of ['{not json', '{}', '[null]', 'null']) {
      put(junk);
      const r = await tool(base, laneAt('shopping'), a.token, 'get_context');
      // 503 since green audit A5-3 (2026-11-28): a file that is not a list is damaged, the refusal a sealed damaged file gets.
      expect(r.status === 401 || r.status === 500 || r.status === 503, junk).toBe(true);
      expect(seen(r.text)).toEqual([]);
    }
    put(good);
    await check('restored', 200);
    expect(revokeGrant(a.grant.id, root)).toBe(true);
    await check('revoked for real', 401);
  });

  it('H11 a locked vault: a lane\'s key and a token endpoint answer 503 with nothing; damage to the sign-in file is a refusal', async () => {
    const root = vault();
    const d = await door(root);
    const s = await signIn(d, 'shopping', 'Muse');
    expect((await dcall(d, laneAt('shopping'), s.access, 'get_context')).status).toBe(200);
    fs.writeFileSync(path.join(root, 'connect', 'oauth.json'), '{"sealed":"damaged"');
    const dmg = await dcall(d, laneAt('shopping'), s.access, 'get_context');
    expect(dmg.status).toBeGreaterThanOrEqual(401);
    expect(seen(dmg.text)).toEqual([]);
    lock(root);
    const r = await dcall(d, laneAt('shopping'), s.access, 'get_context');
    expect(r.status).toBe(503);
    expect(seen(r.text)).toEqual([]);
    expect((await d.r('POST', '/oauth/token', { form: { grant_type: 'refresh_token', refresh_token: s.refresh, client_id: s.clientId } })).status).toBe(503);
  }, 60_000);
});

describe('what the records hold', () => {
  it('H12 every read of a lane carries its agent and lane, in the access log and the egress chain, across 4 reading tools and 2 resource reads', async () => {
    const root = vault();
    const base = await mcp(root);
    const a = createGrant(laneInput('shopping', 'Muse'), root);
    const at = laneAt('shopping');
    const hit = (await tool(base, at, a.token, 'search', { query: 'Tamberlo' })).json().result.structuredContent.results[0];
    await tool(base, at, a.token, 'fetch', { id: hit.id });
    await tool(base, at, a.token, 'get_context');
    await tool(base, at, a.token, 'get_offer');
    await rpc(base, at, a.token, 'resources/list');
    await rpc(base, at, a.token, 'resources/read', { uri: 'shrugbit://context' });
    const lines = readAccess(root, 50).filter(e => e.grantId === a.grant.id);
    expect(lines.length).toBe(6);
    for (const e of lines) expect(`${e.action} ${e.agent} ${e.lane}`).toBe(`${e.action} Muse shopping`);
    const egress = readChain<Record<string, unknown>>(sentinelPaths(root).egress).entries.filter(e => e.type === 'egress');
    expect(egress.length).toBe(5);
    for (const e of egress) expect((e.data as { lane?: string }).lane).toBe('shopping');
  });
});
