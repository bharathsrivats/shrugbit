// What apps looked for orders the review (2026-10-11). Two people's real reviews answered 264 and 299 questions before a
// connected app was useful; most were about lines no app ever asked for. An app's search or question that matches lines
// still waiting for the person's OK puts those lines first, saying which app looked. The app learns nothing: its words are
// only queued in memory when its reply is made, matched minutes later, and never written; the lines stay held.
// Every test below builds its own vault and server: the order check (gate round 13) caught the first version, whose tests
// leaned on one shared vault, failing when they were shuffled.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import type http from 'node:http';
import { addItem } from '../src/context/vault.js';
import { KINDS } from '../src/context/doc.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordModel, recordUser, sentinelPaths } from '../src/sentinel/state.js';
import { createGrant, loadGrants, revokeGrant, type Grant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { createUiServer } from '../src/server.js';
import { matchWaiting, queuedLooks, readWanted, settleLooks } from '../src/review/wanted.js';

type Item = { fileId: string; key: string; text: string; lines?: Array<{ key: string; text: string }>; wanted?: { count: number; apps: string[] } };

// One vault, one server, two connected apps, for the test that is running.
let root = '';
let server: http.Server;
let origin = '';
let FIT: Grant, SHOP: Grant;
beforeEach(async () => {
  resetRateLimits();
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-review-wanted-'));
  const port = await new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
  origin = `http://127.0.0.1:${port}`;
  server = createUiServer({ port, mcpPort: port + 1, root });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  FIT = createGrant({ vendor: 'FitApp', kinds: [...KINDS], shares: ['personal'] }, root).grant;
  SHOP = createGrant({ vendor: 'ShopBot', kinds: [...KINDS], shares: ['personal'] }, root).grant;
});
afterEach(() => { settleLooks(root); server.close(); fs.rmSync(root, { recursive: true, force: true }); });

const post = async (p: string, body: unknown) => { const r = await fetch(`${origin}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json() as any }; };
const review = async () => (await post('/api/review/list', {})).json as { items: Item[]; total: number; wantedTotal: number };
const search = async (g: Grant, query: string) => JSON.stringify(await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search', arguments: { query } } }, { root, grant: loadGrants(root).find(x => x.id === g.id)!, surface: 'mcp-http' }));
const wantedFile = () => path.join(sentinelPaths(root).dir, 'wanted.json');

/** A note whose one line the sorter filed by a small margin: it waits for the person's OK. Returns its key. */
function unsure(title: string, text: string, silo = 'interests', sub = 'hobbies'): { fileId: string; key: string } {
  const n = addItem({ kind: 'note', title, text, share: 'personal' }, root);
  const sp = analyzeVault(root).find(a => a.file.id === n.id)!.spans.find(s => s.unit !== 'heading')!;
  recordModel(root, n.id, [{ key: sp.key, silo: silo as never, sub, flag: 'ok', margin: 0.001, alts: [`${silo}/${sub}`, 'shopping/groceries'] }], { model: 'embed:test', prompt: 'embed-v1' });
  return { fileId: n.id, key: sp.key };
}

describe('matching a search to waiting lines', () => {
  const lines = [
    { key: 'a', text: 'Pilates class moved to Thursday 7pm.' },
    { key: 'b', text: 'Buy oat milk and eggs.' },
    { key: 'c', text: 'Call the plumber about the kitchen tap.' },
    { key: 'd', text: 'Book club meets on the first Monday.' },
    { key: 'e', text: 'Renew the car insurance in March.' },
    { key: 'f', text: 'Mochi refused the salmon cat food again.' },
  ];
  it('finds a line by a rarer word, in any form', () => {
    expect(matchWaiting('pilates schedule', lines)).toEqual(['a']);
    expect(matchWaiting('When does my book club meet?', lines)).toEqual(['d']);
    expect(matchWaiting('insurance renewal', lines)).toEqual(['e']);
  });
  it('matches nothing on words that say nothing, an empty search, or no waiting lines', () => {
    expect(matchWaiting('what is the', lines)).toEqual([]);
    expect(matchWaiting('', lines)).toEqual([]);
    expect(matchWaiting('pilates', [])).toEqual([]);
    expect(matchWaiting('quantum chromodynamics', lines)).toEqual([]);
  });
  it('leaves out a word most waiting lines share', () => {
    const notes = Array.from({ length: 10 }, (_, i) => ({ key: `n${i}`, text: `Weekly note ${i} about the garden.` }));
    expect(matchWaiting('garden', notes)).toEqual([]);
    expect(matchWaiting('garden', [...notes, ...lines.map(l => ({ ...l })), ...Array.from({ length: 40 }, (_, i) => ({ key: `x${i}`, text: `Item ${i}.` }))]).length).toBe(5);
  });
  it('marks only lines that match at least half as well as the best, so one shared word does not mark a line', () => {
    const notes = [
      { key: 'tom', text: 'Tom sends the competitor price table by Friday.' },
      { key: 'fri', text: 'Every Friday afternoon.' },
      { key: 'priya', text: 'Priya thinks support matters more than price.' },
      ...Array.from({ length: 12 }, (_, i) => ({ key: `x${i}`, text: `Errand number ${i} for the week.` })),
    ];
    expect(matchWaiting('price table due Friday', notes)).toEqual(['tom']);
  });
  it('handles a very large vault: 300,000 waiting lines in one call', () => {
    const lines = Array.from({ length: 300_000 }, (_, i) => ({ key: `k${i}`, text: i === 7 ? 'Kayak rental opens at 8.' : `Errand ${i % 97} for week ${i % 53}.` }));
    expect(matchWaiting('kayak rental', lines)).toEqual(['k7']);
  });
  it('reads Japanese and Chinese', () => {
    const cjk = [{ key: 'j', text: '東京で会議があります' }, { key: 'k', text: '牛乳を買う' }, { key: 'l', text: 'ピラティスは木曜日' }, { key: 'm', text: '歯医者の予約' }, { key: 'n', text: '本を返す' }];
    expect(matchWaiting('会議', cjk)).toEqual(['j']);
    expect(matchWaiting('歯医者', cjk)).toEqual(['m']);
  });
});

describe('an app\'s search', () => {
  it('is only queued when its reply is made: nothing on disk, the reply the same, the line still held', async () => {
    const pilates = unsure('Gym', 'Pilates class moved to Thursday 7pm.');
    unsure('Errands', 'Return the library books by Friday.', 'learning', 'reading');
    const before = queuedLooks();
    const reply = await search(FIT, 'pilates class');
    expect(queuedLooks()).toBe(before + 1);
    expect(fs.existsSync(wantedFile())).toBe(false);
    expect(reply).not.toContain('Thursday 7pm');
    // A search that matches nothing waiting is queued the same way: the same small step either way.
    await search(FIT, 'quantum chromodynamics');
    expect(queuedLooks()).toBe(before + 2);
    expect(fs.existsSync(wantedFile())).toBe(false);
    settleLooks(root);
    expect(queuedLooks()).toBe(before);
    const marks = readWanted(root);
    expect(Object.keys(marks)).toEqual([pilates.key]);
    expect(marks[pilates.key]).toMatchObject({ count: 1, apps: [FIT.id] });
    // Keys and counts only: none of the app's words, none of the line's.
    const raw = fs.readFileSync(wantedFile(), 'utf8');
    expect(raw).not.toMatch(/pilat|quantum|thursday/i);
    // Marked is not shared: the line is still held from the app that looked.
    expect(await search(FIT, 'pilates class')).not.toContain('Thursday 7pm');
  });

  it('puts what apps looked for first in the review, saying which app and how often', async () => {
    const pilates = unsure('Gym', 'Pilates class moved to Thursday 7pm.');
    const quiet = await review();
    const pottery = unsure('Weekend', 'Pottery workshop moved to the 14th.', 'interests', 'hobbies');
    const after = await review();
    expect(after.total).toBe(quiet.total + 1);
    const plain = after.items.findIndex(x => x.key === pottery.key);
    expect(plain).toBeGreaterThan(-1);
    expect(after.items[plain].wanted).toBeUndefined();
    await search(FIT, 'pilates class');
    await search(SHOP, 'pottery workshop');
    await search(FIT, 'pottery');
    // Opening the review matches what is queued.
    const r = await review();
    expect(r.items[0].key).toBe(pottery.key);
    expect(r.items[0].wanted).toEqual({ count: 2, apps: ['ShopBot', 'FitApp'] });
    // The pilates line, looked for once, comes next; the rest keep their order and are not marked.
    expect(r.items[1].key).toBe(pilates.key);
    expect(r.items[1].wanted).toEqual({ count: 1, apps: ['FitApp'] });
    expect(r.wantedTotal).toBe(2);
    expect(r.total).toBe(after.total);
    expect(r.items.slice(2).every(x => !x.wanted)).toBe(true);
  });

  it('marks only lines that wait for that app: not a line it can read, a decided line, a private note or a removed app', async () => {
    const decided = unsure('Plants', 'Repot the monstera in spring.');
    recordUser(root, decided.fileId, decided.key, { silo: 'interests', sub: 'hobbies' } as never);
    const privateNote = addItem({ kind: 'note', title: 'Diary', text: 'Monstera cutting rooted in water.', share: 'private' }, root);
    const gone = createGrant({ vendor: 'GoneApp', kinds: [...KINDS], shares: ['personal'] }, root).grant;
    const kept = unsure('Balcony', 'Monstera cutting needs a bigger pot.');
    // Sorted with a clear margin: FitApp can read it already, so it waits for nobody.
    const clear = addItem({ kind: 'note', title: 'Garden', text: 'Monstera leaves turning yellow at the edges.', share: 'personal' }, root);
    const clearKey = analyzeVault(root).find(a => a.file.id === clear.id)!.spans.find(s => s.unit !== 'heading')!.key;
    recordModel(root, clear.id, [{ key: clearKey, silo: 'interests' as never, sub: 'hobbies', flag: 'ok', margin: 0.5 }], { model: 'embed:test', prompt: 'embed-v1' });
    await search(gone, 'monstera');
    revokeGrant(gone.id, root);
    settleLooks(root);
    expect(readWanted(root)[kept.key]).toBeUndefined();
    expect(await search(FIT, 'leaves turning yellow at the edges')).toContain('turning yellow');
    await search(FIT, 'monstera');
    settleLooks(root);
    const marks = readWanted(root);
    expect(marks[kept.key]).toMatchObject({ count: 1, apps: [FIT.id] });
    expect(marks[decided.key]).toBeUndefined();
    expect(marks[clearKey]).toBeUndefined();
    const priv = analyzeVault(root).find(a => a.file.id === privateNote.id)!.spans.map(s => s.key);
    expect(priv.some(k => marks[k])).toBe(false);
  });

  it('names an app once, however many of its connections looked', async () => {
    const twin = createGrant({ vendor: 'FitApp', kinds: [...KINDS], shares: ['personal'] }, root).grant;
    const line = unsure('Studio', 'Rowing machine slots open at noon.');
    await search(FIT, 'rowing machine');
    await search(twin, 'rowing machine slots');
    const r = await review();
    expect(r.items.find(x => x.key === line.key)?.wanted).toEqual({ count: 2, apps: ['FitApp'] });
  });

  it("matches when the app's endpoint names no vault folder and the review page names its path, as shrugbit serve does", async () => {
    const hike = unsure('Weekend plans', 'Kayak rental opens at 8 on Saturdays.');
    const prev = process.env.SHRUGBIT_HOME;
    process.env.SHRUGBIT_HOME = root;
    try {
      await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search', arguments: { query: 'kayak rental' } } }, { root: undefined, grant: loadGrants(undefined).find(x => x.id === FIT.id)!, surface: 'mcp-http' });
    } finally {
      if (prev === undefined) delete process.env.SHRUGBIT_HOME; else process.env.SHRUGBIT_HOME = prev;
    }
    // Opening the review matches it at once, not minutes later.
    const r = await review();
    expect(r.items.find(x => x.key === hike.key)?.wanted).toEqual({ count: 1, apps: ['FitApp'] });
  });

  it('an app cannot make a line look wanted that it could never read, nor by asking again and again (red-team, 2026-10-20)', async () => {
    const shop = createGrant({ vendor: 'ShopBot only', kinds: [...KINDS], shares: ['personal'], silos: ['shopping'] }, root).grant;
    // A line the sorter guessed is about work (an everyday area this shopping app may not read), and one it locked on a close call.
    const work = unsure('Office', 'Quarterly Keller review moved to Monday.', 'work', 'projects');
    const locked = unsure('Clinic', 'Keller appointment about lithium dose.', 'health', 'conditions');
    for (let i = 0; i < 7; i++) await search(shop, 'Keller lithium review');
    settleLooks(root);
    const marks = readWanted(root);
    expect(marks[work.key]).toBeUndefined();
    expect(marks[locked.key]).toBeUndefined();
    // A line it could read once answered is marked, once a day however often it asks.
    const mine = unsure('Shopping', 'Keller brand blender on the wish list.', 'shopping', 'wishlist');
    for (let i = 0; i < 7; i++) await search(shop, 'Keller blender');
    settleLooks(root);
    expect(readWanted(root)[mine.key]).toMatchObject({ count: 1, apps: [shop.id] });
  });

  it('a damaged marks file loses only the order, never a question', async () => {
    const line = unsure('Gym', 'Pilates class moved to Thursday 7pm.');
    await search(FIT, 'pilates class');
    expect((await review()).wantedTotal).toBe(1);
    const n = (await review()).total;
    fs.writeFileSync(wantedFile(), '{ not json');
    const r = await review();
    expect(r.total).toBe(n);
    expect(r.wantedTotal).toBe(0);
    expect(r.items.some(x => x.key === line.key)).toBe(true);
  });
});
