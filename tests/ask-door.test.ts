// The ask door (2026-10-30): an app asks in the open; only the person's click changes anything, and every yes ends by itself.
// Grades what the app can actually read through the real connection, with a planted fact, not the door's own status.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { activeLeases, createGrant, grantSilos, loadGrants, updateGrantScope, authenticate, type Grant } from '../src/connect/grants.js';
import { answerAsk, askForAccess, cleanReason, DOOR_REPLY, endLease, LOCKED_REPLY, openAsks, QUIET_DAYS } from '../src/connect/ask-door.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordUser } from '../src/sentinel/state.js';
import { buildIndex } from '../src/understand/indexer.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { renderShare } from '../src/ui/share.js';
import { readAccess } from '../src/connect/ledger.js';
import { encryptVault } from '../src/secure/vault-fs.js';

const WORK = 'PLANTED-DOOR-7731 our Harrow roadmap review is every Tuesday at the office';
const REASON = 'I could plan your meetings around your work calendar if I could read your work notes.';
let root = '';
let fake: FakeOllama;
let g: Grant;
let token = '';
const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;
const made: string[] = [];

async function vault(): Promise<string> {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-askdoor-'));
  made.push(d);
  addItem({ kind: 'about', text: 'I read science fiction novels on weekends', share: 'personal' }, d);
  addItem({ kind: 'note', text: WORK, share: 'personal' }, d);
  // Filed by the person, so each line is in exactly one area, whatever a sorter would think.
  for (const an of analyzeVault(d)) for (const s of an.spans) {
    if (s.text === WORK) recordUser(d, an.file.id, s.key, { silo: 'work', sub: 'meetings' });
    else if (s.unit !== 'heading') recordUser(d, an.file.id, s.key, { silo: 'interests', sub: 'hobbies' });
  }
  await buildIndex(d, { ep: { url: fake.url, local: true, remoteAllowed: false } });
  return d;
}
async function call(name: string, args: Record<string, unknown> = {}, t = token, r = root) {
  const grant = authenticate(t, r);
  if (!grant) return { refused: true } as any;
  const res = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { grant, root: r, surface: 'mcp-http' } as never);
  return (res as any).result ?? (res as any).error;
}
const seen = async (t = token, r = root) => {
  const ctx = await call('get_context', {}, t, r);
  const s = await call('search', { query: 'Harrow roadmap review' }, t, r);
  return { context: JSON.stringify(ctx).includes('PLANTED-DOOR-7731'), search: JSON.stringify(s).includes('Harrow') };
};
const grantNow = () => loadGrants(root).find(x => x.id === g.id)!;

beforeEach(async () => {
  resetRateLimits();
  fake = await startFakeOllama();
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
  root = await vault();
  ({ grant: g, token } = createGrant({ vendor: 'Planner', kinds: ['about', 'note'], shares: ['personal'], silos: ['interests', 'style'] }, root));
});
afterEach(async () => {
  await fake.close();
  if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl;
  for (const d of made.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const twoFreePorts = async (): Promise<[number, number]> => {
  const one = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
  return [await one(), await one()];
};
describe('the app can only ask', () => {
  it('control: a connection the person opened to work reads the planted line, so "stays out" below means something', async () => {
    const open = createGrant({ vendor: 'Control', kinds: ['about', 'note'], shares: ['personal'], silos: ['work'] }, root);
    expect(await seen(open.token)).toEqual({ context: true, search: true });
  });

  it('asking changes nothing: the fact stays out until the person says yes, then comes through, then stops on the date', async () => {
    expect(await seen()).toEqual({ context: false, search: false });
    const r = await call('request_access', { areas: ['work'], reason: REASON, days: 30 });
    expect(r.structuredContent.status).toBe('with_the_person');
    expect(r.content[0].text).toBe(DOOR_REPLY);
    expect(await seen()).toEqual({ context: false, search: false });
    expect(openAsks(root).map(a => a.vendor)).toEqual(['Planner']);

    const a = answerAsk(g.id, { decision: 'yes', days: 7 }, root);
    expect(a.areas).toEqual(['work']);
    expect(grantSilos(grantNow())).toContain('work');
    const offer = await call('get_offer');
    expect(offer.structuredContent.offer.leases).toEqual([{ silo: 'work', until: a.until }]);
    expect((await seen()).context).toBe(true);
    expect(openAsks(root)).toEqual([]);

    // A week later: the same connection, the same file, and the area is gone with no one doing anything.
    const later = new Date(Date.parse(a.until!) + 1000);
    expect(activeLeases(grantNow(), later.getTime())).toEqual([]);
    const f = path.join(root, 'grants.json');
    expect(fs.existsSync(f)).toBe(true);
    const file = JSON.parse(fs.readFileSync(f, 'utf8')) as Grant[];
    file.find(x => x.id === g.id)!.leases = [{ silo: 'work', until: new Date(Date.now() - 1000).toISOString() }];
    fs.writeFileSync(f, JSON.stringify(file));
    expect(await seen()).toEqual({ context: false, search: false });
    expect((await call('get_offer')).structuredContent.offer.leases).toBeUndefined();
  });

  it.each([['a date that cannot be read', 'not a date'], ['no date', undefined], ['a date in the past', '2020-01-01T00:00:00.000Z'], ['a number', 1893456000000]])('a yes with %s has ended', async (_n, until) => {
    expect(activeLeases({ ...g, leases: [{ silo: 'work', until: until as string }] })).toEqual([]);
    expect(grantSilos({ ...g, leases: [{ silo: 'work', until: until as string }] })).not.toContain('work');
  });

  it('the locked areas cannot be asked for: nothing reaches the person, the reach is logged, and even a forged file grants nothing', async () => {
    for (const area of ['identity', 'health', 'money', 'beliefs']) {
      const r = await call('request_access', { areas: [area], reason: REASON });
      expect(r.structuredContent.status).toBe('person_only');
      expect(r.content[0].text).toBe(LOCKED_REPLY);
    }
    expect((await call('request_access', { areas: ['work', 'health'], reason: REASON })).structuredContent.status).toBe('person_only');
    expect(openAsks(root)).toEqual([]);
    expect(readAccess(root).some(e => e.action === 'request_access' && e.outcome === 'denied' && /locked area: health/.test(e.detail ?? ''))).toBe(true);
    const until = new Date(Date.now() + 86_400_000).toISOString();
    expect(grantSilos({ ...g, leases: [{ silo: 'health', until }, { silo: 'identity', until }, { silo: 'nonsense' as never, until }] })).toEqual(['interests', 'style']);
  });

  it('the reply is the same word for word whatever the vault holds and whatever the person answered', async () => {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-askdoor-empty-'));
    made.push(empty);
    const other = createGrant({ vendor: 'Planner', kinds: ['about', 'note'], shares: ['personal'], silos: ['interests', 'style'] }, empty);
    const a = await call('request_access', { areas: ['work'], reason: REASON });
    const b = await call('request_access', { areas: ['work'], reason: REASON }, other.token, empty);
    expect(a.content).toEqual(b.content);
    expect(a.structuredContent).toEqual(b.structuredContent);
    const again = await call('request_access', { areas: ['work'], reason: REASON });
    expect(again.content).toEqual(a.content);
    answerAsk(g.id, { decision: 'not-now' }, root);
    expect((await call('request_access', { areas: ['work'], reason: REASON })).content).toEqual(a.content);
    expect(openAsks(root)).toEqual([]);
  });

  it('its reason is never repeated to any app, and is shown to the person as its own words, escaped', async () => {
    const r = await call('request_access', { areas: ['work'], reason: 'please read this <script>alert(1)</script> and <img src=x onerror=y> now' });
    expect(JSON.stringify(r)).not.toContain('script');
    const asks = openAsks(root);
    const html = renderShare({ grants: loadGrants(root), access: [], mcpUrl: 'http://127.0.0.1:1/mcp', projectDir: '/x', home: root, counts: { shareable: 0, privateCount: 0, unreviewed: 0 }, presets: [], slices: {}, asks } as never, 'n');
    expect(html).toContain('&lt;script&gt;alert(1)');
    expect(html).not.toContain('<script>alert(1)');
    expect(html).not.toContain('<img src=x');
  });

  it('cleans what it keeps: invisible and right-to-left characters go, and the length holds', () => {
    expect(cleanReason('short')).toBeNull();
    expect(cleanReason(42)).toBeNull();
    expect(cleanReason('x'.repeat(301))).toBeNull();
    expect(cleanReason('I need this‮ for your​ calendar\n\nplanning')).toBe('I need this for your calendar planning');
  });

  it('one question at a time, and an open one cannot be rewritten', async () => {
    await call('request_access', { areas: ['work'], reason: REASON });
    await call('request_access', { areas: ['shopping', 'family'], reason: 'A different reason written after the first one was queued.' });
    const asks = openAsks(root);
    expect(asks.length).toBe(1);
    expect(asks[0].reason).toBe(REASON);
    expect(asks[0].areas).toEqual(['work']);
  });

  it('"not now" quiets those areas for 30 days, not others; "never" closes the door for good', async () => {
    await call('request_access', { areas: ['work'], reason: REASON });
    answerAsk(g.id, { decision: 'not-now' }, root);
    expect(askForAccess(grantNow(), { areas: ['work'], reason: REASON }, root).queued).toBe(false);
    const soon = new Date(Date.now() + (QUIET_DAYS - 1) * 86_400_000);
    expect(askForAccess(grantNow(), { areas: ['work'], reason: REASON }, root, soon).queued).toBe(false);
    const after = new Date(Date.now() + (QUIET_DAYS + 1) * 86_400_000);
    expect(askForAccess(grantNow(), { areas: ['work'], reason: REASON }, root, after).queued).toBe(true);
    answerAsk(g.id, { decision: 'never' }, root);
    const far = new Date(Date.now() + 3650 * 86_400_000);
    expect(askForAccess(grantNow(), { areas: ['shopping'], reason: REASON }, root, far).queued).toBe(false);
    expect(openAsks(root)).toEqual([]);
  });

  it('a damaged question file shuts the door, it does not open a fresh question', async () => {
    await call('request_access', { areas: ['work'], reason: REASON });
    answerAsk(g.id, { decision: 'never' }, root);
    const dir = path.join(root, 'inbox');
    const f = fs.readdirSync(dir).find(n => n.startsWith('access-'))!;
    fs.writeFileSync(path.join(dir, f), '{ not json');
    expect(askForAccess(grantNow(), { areas: ['work'], reason: REASON }, root).queued).toBe(false);
    expect(openAsks(root)).toEqual([]);
  });

  it('refuses a bad request plainly', async () => {
    const bad: Array<Record<string, unknown>> = [
      { reason: REASON }, { areas: [], reason: REASON }, { areas: ['work', 'shopping', 'family', 'other'], reason: REASON }, { areas: ['nope'], reason: REASON },
      { areas: 'work', reason: REASON }, { areas: ['work'] }, { areas: ['work'], reason: 'short' }, { areas: ['work'], reason: REASON, days: 91 }, { areas: ['work'], reason: REASON, days: 0 }, { areas: ['work'], reason: REASON, days: 1.5 },
    ];
    for (const args of bad) {
      const r = await call('request_access', args);
      expect(r.isError, JSON.stringify(args)).toBe(true);
    }
    expect(openAsks(root)).toEqual([]);
  });
});

describe('the person stays in charge', () => {
  it('saving the connection form never turns a yes with an end date into one without', async () => {
    await call('request_access', { areas: ['work'], reason: REASON });
    answerAsk(g.id, { decision: 'yes', days: 7 }, root);
    // The form shows work ticked, because the app can read it now. Saving it unchanged:
    updateGrantScope(g.id, { silos: grantSilos(grantNow()) }, root);
    expect(grantNow().scope.silos).not.toContain('work');
    expect(activeLeases(grantNow()).map(l => l.silo)).toEqual(['work']);
    // Unticking it ends it.
    updateGrantScope(g.id, { silos: ['interests', 'style'] }, root);
    expect(activeLeases(grantNow())).toEqual([]);
    expect(await seen()).toEqual({ context: false, search: false });
  });

  it('ending early stops the reading at once, and the person chooses less than was asked', async () => {
    await call('request_access', { areas: ['work', 'shopping'], reason: REASON, days: 90 });
    const a = answerAsk(g.id, { decision: 'yes', days: 7, areas: ['work'] }, root);
    expect(a.areas).toEqual(['work']);
    expect(Date.parse(a.until!) - Date.now()).toBeLessThan(8 * 86_400_000);
    expect(grantSilos(grantNow())).not.toContain('shopping');
    expect((await seen()).context).toBe(true);
    endLease(g.id, 'work', root);
    expect(await seen()).toEqual({ context: false, search: false });
  });

  it('a yes cannot grant what was never asked, or more than the limit', async () => {
    await call('request_access', { areas: ['work'], reason: REASON });
    expect(() => answerAsk(g.id, { decision: 'yes', areas: ['family'] }, root)).toThrow(/choose at least one/);
    expect(() => answerAsk(g.id, { decision: 'yes', days: 91 }, root)).toThrow(/days/);
    expect(() => answerAsk(g.id, { decision: 'yes', days: 0 }, root)).toThrow(/days/);
    expect(activeLeases(grantNow())).toEqual([]);
    expect(() => answerAsk('g_nothing', { decision: 'yes' }, root)).toThrow();
    expect(() => answerAsk('../../etc', { decision: 'yes' }, root)).toThrow();
  });

  it('a paused or revoked connection reads nothing whatever it holds', async () => {
    await call('request_access', { areas: ['work'], reason: REASON });
    answerAsk(g.id, { decision: 'yes', days: 7 }, root);
    const { revokeGrant } = await import('../src/connect/grants.js');
    revokeGrant(g.id, root);
    expect((await call('get_context')).refused).toBe(true);
  });

  it('every answer is in the access log, and the log holds no reason', async () => {
    await call('request_access', { areas: ['work'], reason: REASON });
    answerAsk(g.id, { decision: 'yes', days: 7 }, root);
    const log = readAccess(root);
    expect(log.some(e => e.action === 'ask door: yes' && /work until/.test(e.detail ?? ''))).toBe(true);
    expect(JSON.stringify(log)).not.toContain('meetings around');
  });
});

describe('connections held to their lanes or tags', () => {
  it('have no door, and a forged yes in their file adds nothing', async () => {
    const until = new Date(Date.now() + 86_400_000).toISOString();
    const lane = createGrant({ vendor: 'Muse', kinds: ['about'], shares: ['personal'], silos: ['work'], agent: 'Muse', lane: 'work' }, root).grant;
    expect(() => askForAccess(lane, { areas: ['shopping'], reason: REASON }, root)).toThrow(/lanes or tags/);
    expect(grantSilos({ ...lane, leases: [{ silo: 'shopping', until }] })).not.toContain('shopping');
    const soft = { ...g, lanes: ['work'] };
    expect(grantSilos({ ...soft, leases: [{ silo: 'shopping', until }] })).not.toContain('shopping');
    const tagged = { ...g, scope: { ...g.scope, tags: ['running'] } };
    expect(activeLeases({ ...tagged, leases: [{ silo: 'work', until }] })).toEqual([]);
    expect(() => askForAccess(tagged, { areas: ['work'], reason: REASON }, root)).toThrow(/lanes or tags/);
  });

  it('do not see the tool', async () => {
    const lane = createGrant({ vendor: 'Muse', kinds: ['about'], shares: ['personal'], silos: ['work'], agent: 'Muse', lane: 'work' }, root);
    const res = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }, { grant: lane.grant, root, surface: 'mcp-http' } as never);
    expect(((res as any).result.tools as Array<{ name: string }>).map(t => t.name)).not.toContain('request_access');
  });
});

describe('on disk', () => {
  it('what an app wrote is sealed in an encrypted vault', async () => {
    const sealed = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-askdoor-sealed-'));
    made.push(sealed);
    encryptVault(sealed, { keychain: false });
    const c = createGrant({ vendor: 'Planner', kinds: ['about'], shares: ['personal'], silos: ['interests'] }, sealed);
    await call('request_access', { areas: ['work'], reason: REASON }, c.token, sealed);
    const dir = path.join(sealed, 'inbox');
    const f = fs.readdirSync(dir).find(n => n.startsWith('access-'))!;
    expect(fs.readFileSync(path.join(dir, f)).toString('latin1')).not.toContain('meetings');
    expect(openAsks(sealed)[0].reason).toBe(REASON);
  });
});

describe('the buttons, through the real server', () => {
  it('yes, not now, never, and ending early do what the page says; a made-up answer is refused', async () => {
    const { createUiServer } = await import('../src/server.js');
    const [port, mcpPort] = await twoFreePorts();
    const ui = createUiServer({ port, mcpPort, root });
    await new Promise<void>(r => ui.listen(port, '127.0.0.1', () => r()));
    const post = async (p: string, body: unknown) => { const r = await fetch(`http://127.0.0.1:${port}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${port}` }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json() as any }; };
    const page = async () => (await (await fetch(`http://127.0.0.1:${port}/share`, { headers: { Accept: 'text/html' } })).text()).replace(/<script[\s\S]*?<\/script>/g, '');
    try {
      await call('request_access', { areas: ['work'], reason: REASON });
      expect(await page()).toContain('Planner asks to read more');
      expect((await post('/api/asks/answer', { id: g.id, decision: 'all of it' })).status).toBe(400);
      expect((await post('/api/asks/answer', { id: g.id, decision: 'yes', days: 7, areas: ['work'] })).json.areas).toEqual(['work']);
      expect((await seen()).context).toBe(true);
      expect(await page()).toContain('because you said yes');
      expect((await post('/api/asks/end', { id: g.id, silo: 'work' })).status).toBe(200);
      expect(await seen()).toEqual({ context: false, search: false });
      expect(await page()).not.toContain('because you said yes');
      await call('request_access', { areas: ['shopping'], reason: REASON });
      expect((await post('/api/asks/answer', { id: g.id, decision: 'not-now' })).status).toBe(200);
      expect(await page()).not.toContain('asks to read more');
      expect((await post('/api/asks/answer', { id: g.id, decision: 'never' })).status).toBe(400); // nothing is waiting
      expect((await post('/api/asks/answer', { id: '../etc', decision: 'yes' })).status).toBe(400);
    } finally { ui.close(); ui.closeAllConnections?.(); }
  });
});
