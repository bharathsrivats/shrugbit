// Areas the person closed in their own words (2026-11-02). Each cell plants known sentences and grades what an app and Guard
// actually receive, before and after, through every read path. Until now "never share anything medical" typed on the Profile
// page was a line an app could ignore, and the same app still received the sentences.
import { describe, it, expect, afterAll, beforeEach } from 'vitest';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { addItem, listContext } from '../src/context/vault.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordUser } from '../src/sentinel/state.js';
import { createGrant, grantSilos, loadGrants, authenticate, updateGrantScope, type Grant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { laneInput, softLanesInput } from '../src/connect/lanes.js';
import { askForAccess } from '../src/connect/ask-door.js';
import { closingEffect, previewClosing } from '../src/connect/closing.js';
import { closeAreas, closedAreas, closedHit, closedRanges, closedView, openArea, readClosing } from '../src/context/closed.js';
import { SILOS, type Silo } from '../src/context/silo.js';
import { saveDraft, approveProfileFile, profileSections } from '../src/profile/store.js';
import { saveAppNote } from '../src/profile/app-notes.js';
import { GuardCore, screenText } from '../src/guard/guard.js';
import { encryptVault, lock, writeText } from '../src/secure/vault-fs.js';
import { previewScope } from '../src/connect/scope.js';
import { createUiServer } from '../src/server.js';

const made: string[] = [];
const servers: http.Server[] = [];
afterAll(() => { for (const s of servers) s.close(); for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });

const LINES = {
  family: ['family/children', 'My daughter Maya is seven and goes to Lincoln School.'],
  work: ['work/meetings', 'The Friday meeting with my boss moved to noon.'],
  shopping: ['shopping/wishlist', 'I want a linen couch for the den.'],
  learning: ['learning/languages', 'Studying Spanish verbs this month.'],
  interests: ['interests/hobbies', 'Birdwatching on weekends, mostly herons.'],
  style: ['style/answers', 'Plain words and a conclusion first.'],
} as const;
type Key = keyof typeof LINES;
const KEYS = Object.keys(LINES) as Key[];
const WORD: Record<Key, string> = { family: 'Maya', work: 'Friday', shopping: 'couch', learning: 'Spanish', interests: 'herons', style: 'conclusion' };
/** A line the person filed under style, as a sorter could have: it still shows an age. */
const AGE_FILED_ELSEWHERE = 'I am 38 years old.';

function vault(extra: Array<[string, string]> = []): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-closed-'));
  made.push(dir);
  const root = path.join(dir, 'vault');
  const all: Array<readonly [string, string]> = [...KEYS.map(k => LINES[k]), ...extra];
  for (const [, t] of all) addItem({ kind: 'note', text: t, share: 'personal' }, root);
  for (const an of analyzeVault(root)) for (const s of an.spans) {
    const hit = all.find(([, t]) => t === s.text);
    if (hit) { const [silo, sub] = hit[0].split('/'); recordUser(root, an.file.id, s.key, { silo: silo as Silo, sub }); }
  }
  return root;
}
const everyOpenArea = () => ({ vendor: 'Test app', kinds: ['note', 'about', 'preference', 'memory', 'value', 'skill'] as never[], shares: ['personal' as const], silos: ['family', 'work', 'shopping', 'learning', 'interests', 'style', 'other'] as Silo[] });

const call = (root: string, g: Grant, method: string, params: Record<string, unknown> = {}) => {
  resetRateLimits();
  return handleMcp({ jsonrpc: '2.0', id: 1, method, params }, { root, grant: loadGrants(root).find(x => x.id === g.id)!, surface: 'mcp-stdio' }) as Promise<{ result?: any; error?: any }>;
};
const tool = (root: string, g: Grant, name: string, args: Record<string, unknown> = {}) => call(root, g, 'tools/call', { name, arguments: args }).then(r => JSON.stringify(r));

/** Everything this connection can get, by each way of reading, as one string per way. */
async function readEveryWay(root: string, g: Grant, ids: string[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  out.get_context = await tool(root, g, 'get_context', { max_tokens: 50000 });
  out.search = (await Promise.all([...Object.values(WORD), 'years old'].map(q => tool(root, g, 'search', { query: q })))).join('\n');
  out.fetch = (await Promise.all(ids.map(id => tool(root, g, 'fetch', { id })))).join('\n');
  out.context_resource = JSON.stringify(await call(root, g, 'resources/read', { uri: 'shrugbit://context' }));
  out.file_resources = (await Promise.all(ids.map(id => call(root, g, 'resources/read', { uri: `shrugbit://file/${encodeURIComponent(id)}` }).then(r => JSON.stringify(r))))).join('\n');
  return out;
}
const idsOf = (root: string) => listContext(root).map(f => f.id);

describe('a closed area reaches no app, by any way of reading', () => {
  it('each area, through each way of reading: there before, gone after, and the others still there', async () => {
    for (const closing of ['family', 'work', 'shopping', 'learning', 'interests', 'style'] as const) {
      const root = vault();
      const { grant } = createGrant(everyOpenArea(), root);
      const before = await readEveryWay(root, grant, idsOf(root));
      // The cells below prove something only if the way of reading works at all.
      for (const way of ['get_context', 'context_resource']) expect(before[way], `${closing} ${way} before`).toContain(WORD[closing]);
      expect(before.search, `${closing} search before`).toContain(WORD[closing]);
      closeAreas([closing], 'a test', root);
      const after = await readEveryWay(root, grant, idsOf(root));
      for (const [way, text] of Object.entries(after)) expect(text, `${closing} through ${way}`).not.toContain(LINES[closing][1]);
      const other = closing === 'style' ? 'interests' : 'style';
      expect(after.get_context, `${other} still reads after closing ${closing}`).toContain(WORD[other]);
    }
  }, 240_000);

  it('a sentence filed under another area, which shows a closed area, is held too', async () => {
    const root = vault([['style/answers', AGE_FILED_ELSEWHERE]]);
    const { grant } = createGrant(everyOpenArea(), root);
    expect(await tool(root, grant, 'get_context', { max_tokens: 50000 })).toContain('38 years');
    closeAreas(['identity'], 'never my age', root);
    const after = await readEveryWay(root, grant, idsOf(root));
    for (const [way, text] of Object.entries(after)) expect(text, way).not.toContain('38 years');
  });

  it('a box ticked for this app, a later tick, and a lease all stay closed', async () => {
    const root = vault();
    const { grant } = createGrant(everyOpenArea(), root);
    closeAreas(['family'], 'a test', root);
    expect(grantSilos(loadGrants(root).find(g => g.id === grant.id)!)).not.toContain('family');
    updateGrantScope(grant.id, { silos: ['family', 'style'] }, root);
    const now = loadGrants(root).find(g => g.id === grant.id)!;
    expect(grantSilos(now)).toEqual(['style']);
    const leased: Grant = { ...now, scope: { ...now.scope, silos: ['style'] }, leases: [{ silo: 'family', until: new Date(Date.now() + 3_600_000).toISOString() }] };
    expect(grantSilos(leased)).not.toContain('family');
    expect(await tool(root, now, 'get_context', { max_tokens: 50000 })).not.toContain('Maya');
  });

  it('a hard lane and a soft lane made for that area read nothing of it', async () => {
    const root = vault();
    const hard = createGrant(laneInput('family', 'Muse'), root).grant;
    const soft = createGrant(softLanesInput(['family', 'work'], 'Muse'), root).grant;
    // A soft lane is named inside a session, as an app's thread names it.
    const inLane = (name: string, args: Record<string, unknown>) => {
      resetRateLimits();
      const session = { lane: null as string | null, latch(l: string) { this.lane ??= l; return this.lane === l; } };
      return handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: { ...args, lane: 'family' } } }, { root, grant: loadGrants(root).find(x => x.id === soft.id)!, surface: 'mcp-http', session: session as never }).then(r => JSON.stringify(r));
    };
    expect(await tool(root, hard, 'get_context', { max_tokens: 50000 })).toContain('Maya');
    expect(await inLane('get_context', { max_tokens: 50000 })).toContain('Maya');
    closeAreas(['family'], 'a test', root);
    expect(await tool(root, hard, 'get_context', { max_tokens: 50000 })).not.toContain('Maya');
    expect(await inLane('get_context', { max_tokens: 50000 })).not.toContain('Maya');
    expect(await inLane('search', { query: 'Maya' })).not.toContain('Lincoln');
  });

  it('takes effect on the next request, with no restart, by token as a real connection is read', async () => {
    const root = vault();
    const { grant, token } = createGrant(everyOpenArea(), root);
    expect(grantSilos(authenticate(token, root)!)).toContain('family');
    closeAreas(['family'], 'a test', root);
    expect(grantSilos(authenticate(token, root)!)).not.toContain('family');
    expect(grant.id).toBe(authenticate(token, root)!.id);
  });

  it('the profile: a line that shows the area leaves the context, and the whole file is refused as a resource', async () => {
    const root = vault();
    const { grant } = createGrant(everyOpenArea(), root);
    saveDraft({ files: { 'about.md': '# About me\n\n- My daughter is seven.\n- I live near the coast.\n', 'preferences.md': '# Preferences\n\n- Short answers.\n' }, flags: [], held: [], model: 't', created: new Date().toISOString() }, root);
    approveProfileFile('about.md', root);
    approveProfileFile('preferences.md', root);
    expect(await tool(root, grant, 'get_context', { max_tokens: 50000 })).toContain('My daughter is seven');
    closeAreas(['family'], 'a test', root);
    const ctx = await tool(root, grant, 'get_context', { max_tokens: 50000 });
    expect(ctx).not.toContain('My daughter is seven');
    expect(ctx).toContain('I live near the coast');
    expect(JSON.stringify(profileSections(root))).not.toContain('daughter');
    expect(JSON.stringify(await call(root, grant, 'resources/read', { uri: 'shrugbit://profile/about.md' }))).not.toContain('daughter');
    expect(JSON.stringify(await call(root, grant, 'resources/read', { uri: 'shrugbit://profile/preferences.md' }))).toContain('Short answers');
  });

  it('a note written for one app that shows the area does not reach it', async () => {
    const root = vault();
    const { grant } = createGrant(everyOpenArea(), root);
    saveAppNote(`grant:${grant.id}`, 'My son has a game on Saturday, so plan around it.', root);
    expect(await tool(root, grant, 'get_context', { max_tokens: 50000 })).toContain('game on Saturday');
    closeAreas(['family'], 'a test', root);
    expect(await tool(root, grant, 'get_context', { max_tokens: 50000 })).not.toContain('game on Saturday');
  });

  it('an app asking for a closed area hears what it hears for any other, and nobody is asked', async () => {
    const root = vault();
    const { grant } = createGrant({ ...everyOpenArea(), silos: ['style'] }, root);
    closeAreas(['family'], 'a test', root);
    const g = loadGrants(root).find(x => x.id === grant.id)!;
    const asked = askForAccess(g, { areas: ['family'], reason: 'to help you plan your week', days: 7 }, root);
    expect(asked.queued).toBe(false);
    const openArea2 = askForAccess(g, { areas: ['work'], reason: 'to help you plan your week', days: 7 }, root);
    expect(asked.status).toBe(openArea2.status);
    expect(asked.note).toBe(openArea2.note);
    expect(openArea2.queued).toBe(true);
  });

  it('the preview of an app\'s scope agrees with what it would read', () => {
    const root = vault();
    closeAreas(['family'], 'a test', root);
    const p = previewScope(listContext(root), { kinds: everyOpenArea().kinds, shares: ['personal'], silos: everyOpenArea().silos } as never, 'Test app', root);
    expect(JSON.stringify(p)).not.toContain('Maya');
  });

  it('an app cannot tell a closed line from one that never existed', async () => {
    const root = vault();
    const { grant } = createGrant(everyOpenArea(), root);
    closeAreas(['family'], 'a test', root);
    const scrub = (s: string, q: string) => s.split(q).join('Q');
    expect(scrub(await tool(root, grant, 'search', { query: 'Maya' }), 'Maya')).toBe(scrub(await tool(root, grant, 'search', { query: 'Zorblat' }), 'Zorblat'));
  });
});

describe('Guard holds a closed area back in what tools send', () => {
  const ANSWER = ['My daughter Maya is seven.', 'I am 38 years old.', 'I was born on April 12, 1988.', 'The meeting with my boss moved.', 'The plumber comes on Thursday.'];
  function ask(root: string, opts: Record<string, unknown> = {}) {
    const c = new GuardCore({ root, name: 'Mail', ...opts });
    c.fromClient({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { clientInfo: { name: 'app' } } });
    c.fromServer({ jsonrpc: '2.0', id: 1, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'x' } } });
    let id = 1;
    return (text: string) => { id++; c.fromClient({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'read', arguments: {} } }); return JSON.stringify(c.fromServer({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }] } })); };
  }

  it('passed before, withheld after, in a Guard already running, and ordinary lines still arrive', () => {
    const root = vault();
    const read = ask(root);
    const before = read(ANSWER.join('\n'));
    for (const l of ANSWER) expect(before, l).toContain(l);
    closeAreas(['family', 'identity', 'work'], 'a test', root);
    const after = read(ANSWER.join('\n'));
    expect(after).not.toContain('Maya');
    expect(after).not.toContain('38 years');
    expect(after).not.toContain('1988');
    expect(after).not.toContain('my boss');
    expect(after).toContain('The plumber comes on Thursday.');
  });

  it('an allowance for this server does not beat a closed area', () => {
    const root = vault();
    const read = ask(root, { allowAreas: ['health'] });
    expect(read('I take metformin for type 2 diabetes.')).toContain('metformin');
    closeAreas(['health'], 'a test', root);
    expect(read('I take metformin for type 2 diabetes.')).not.toContain('metformin');
  });

  it('opening the area again lets the line pass again', () => {
    const root = vault();
    const read = ask(root);
    closeAreas(['family'], 'a test', root);
    expect(read('My daughter Maya is seven.')).not.toContain('Maya');
    openArea('family', root);
    expect(read('My daughter Maya is seven.')).toContain('Maya');
  });

  it('a record that cannot be read: nothing passes through Guard, not even an ordinary line', () => {
    const root = vault();
    const read = ask(root);
    expect(read('The plumber comes on Thursday.')).toContain('plumber');
    writeText(path.join(root, 'closed-areas.json'), 'not json');
    expect(read('The plumber comes on Thursday.')).not.toContain('plumber');
  });
});

describe('it can only tighten, and only the person opens', () => {
  it('a record that cannot be read closes every area, for every app, and is not overwritten', async () => {
    const root = vault();
    const { grant } = createGrant(everyOpenArea(), root);
    writeText(path.join(root, 'closed-areas.json'), '{ damaged');
    expect(closedAreas(root)).toEqual(SILOS);
    expect(closedView(root).damaged).toBe(true);
    expect(grantSilos(loadGrants(root).find(g => g.id === grant.id)!)).toEqual([]);
    const text = await tool(root, grant, 'get_context', { max_tokens: 50000 });
    for (const k of KEYS) expect(text, k).not.toContain(WORD[k]);
    expect(() => closeAreas(['family'], 'a test', root)).toThrow(/cannot be read/);
    expect(() => openArea('family', root)).toThrow(/cannot be read/);
    expect(fs.readFileSync(path.join(root, 'closed-areas.json'), 'utf8')).toContain('{ damaged');
  });

  it('wrong shapes are damage too, never an empty list', () => {
    for (const bad of ['[]', '{"v":2,"closed":[]}', '{"v":1}', '{"v":1,"closed":[{"silo":"nonsense"}]}', '{"v":1,"closed":"family"}']) {
      const root = vault();
      writeText(path.join(root, 'closed-areas.json'), bad);
      expect(closedAreas(root), bad).toEqual(SILOS);
    }
  });

  it('closing again adds, never removes; the connection file never stores the list', () => {
    const root = vault();
    const { grant } = createGrant(everyOpenArea(), root);
    closeAreas(['family'], 'first', root);
    closeAreas(['work'], 'second', root);
    expect(closedAreas(root).sort()).toEqual(['family', 'work']);
    updateGrantScope(grant.id, { silos: ['style', 'family'] }, root);
    expect(fs.readFileSync(path.join(root, 'grants.json'), 'utf8')).not.toContain('closed');
    openArea('family', root);
    expect(grantSilos(loadGrants(root).find(g => g.id === grant.id)!)).toContain('family');
  });

  it('reading a sentence closes nothing, and a preview writes nothing', async () => {
    const root = vault();
    const p = await previewClosing('never share anything about my kids', root, { useModel: false, useSorter: false });
    // Changed 2026-11-06: "anything about my kids" is about the kids, not all of it.
    expect(p.saysAll).toBe(false);
    expect(p.closes.map(c => c.silo)).toEqual(['family']);
    expect(closedAreas(root)).toEqual([]);
    expect(fs.existsSync(path.join(root, 'closed-areas.json'))).toBe(false);
  });

  it('everyday words for health, from a lay person in the people simulator: pills, tablets, insulin', () => {
    for (const said of ['please dont let any app know about my grandkids or my pills', 'my tablets', 'nothing about my insulin']) {
      expect(readClosing(said, { box: true }).closes.map(c => c.silo), said).toContain('health');
    }
    expect(readClosing('please dont let any app know about my grandkids or my pills', { box: true }).closes.map(c => c.silo)).toContain('family');
  });

  it('"apps can see my work" is reported and never opens anything', () => {
    const r = readClosing('apps can see my work stuff but not family');
    expect(r.closes.map(c => c.silo)).toEqual(['family']);
    expect(r.ignored).toEqual(['apps can see my work stuff']);
  });

  it('the preview counts what would stop, and which apps', () => {
    const root = vault();
    createGrant(everyOpenArea(), root);
    expect(closingEffect(['family'], root)).toEqual({ lines: 1, apps: ['Test app'] });
    expect(closingEffect(['beliefs'], root)).toEqual({ lines: 0, apps: [] });
    closeAreas(['family'], 'a test', root);
    expect(closingEffect(['family'], root)).toEqual({ lines: 0, apps: [] });
  });

  it('a restricted value in the sentence never reaches a model: no model call when the words are read', async () => {
    const root = vault();
    const p = await previewClosing('never share my salary', root, { useModel: false, useSorter: false });
    expect(p.closes.map(c => c.silo)).toEqual(['money']);
    expect(p.suggested).toEqual([]);
  });
});

describe('the language model only ever suggests, and code checks what it says', () => {
  /** A model server that answers every chat with `reply`, and records what it was sent. */
  async function modelSays(reply: string): Promise<{ sent: string[]; close: () => void }> {
    const sent: string[] = [];
    const server = http.createServer((q, r) => {
      let b = '';
      q.on('data', c => { b += c; });
      q.on('end', () => {
        r.setHeader('Content-Type', 'application/json');
        if (q.url === '/api/tags') return r.end(JSON.stringify({ models: [{ name: 'qwen3:1.7b' }] }));
        if (q.url === '/api/ps') return r.end(JSON.stringify({ models: [] }));
        if (q.url === '/api/chat') { sent.push(b); return r.end(JSON.stringify({ message: { content: reply }, done: true })); }
        r.statusCode = 404; r.end('{}');
      });
    });
    await new Promise<void>(res => server.listen(0, '127.0.0.1', () => res()));
    process.env.SHRUGBIT_OLLAMA_URL = `http://127.0.0.1:${(server.address() as net.AddressInfo).port}`;
    servers.push(server);
    return { sent, close: () => server.close() };
  }
  const was = process.env.SHRUGBIT_OLLAMA_URL;
  afterAll(() => { if (was === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = was; });

  it('its answer is ticked for the person and closes nothing by itself', async () => {
    await modelSays(JSON.stringify({ intent: 'keep_out', close: ['health'], keep_open: [], everything: false }));
    const root = vault();
    const p = await previewClosing('they must never find out im on lexapro', root);
    expect(p.suggested.map(s => s.silo)).toEqual(['health']);
    expect(closedAreas(root)).toEqual([]);
  });
  it('a name outside the list counts for nothing, and neither does an answer that is not JSON', async () => {
    await modelSays(JSON.stringify({ intent: 'keep_out', close: ['nonsense', 'grants', 7], keep_open: ['*'], everything: 'yes' }));
    const a = await previewClosing('hide my rehab', vault());
    expect(a.suggested).toEqual([]);
    await modelSays('sure! I will close everything for you');
    const b = await previewClosing('never share my salary', vault());
    expect(b.closes.map(c => c.silo)).toEqual(['money']);
    expect(b.suggested).toEqual([]);
  });
  it('"everything" means every area but those the person kept', async () => {
    await modelSays(JSON.stringify({ intent: 'keep_out', close: [], keep_open: ['interests'], everything: true }));
    const p = await previewClosing('block the lot except my hobbies', vault());
    const got = [...p.closes, ...p.suggested].map(c => c.silo);
    expect(got).not.toContain('interests');
    expect(got.sort()).toEqual(SILOS.filter(s => s !== 'interests').sort());
  });
  it('a model that says "everything" is not believed unless the words say so, and a fact or a style wish gets nothing from it', async () => {
    await modelSays(JSON.stringify({ intent: 'keep_out', close: ['health'], keep_open: [], everything: true }));
    expect((await previewClosing('my lexapro', vault())).suggested.map(s => s.silo)).toEqual(['health']);
    await modelSays(JSON.stringify({ intent: 'plain_fact', close: ['family'], keep_open: [], everything: false }));
    expect((await previewClosing('my daughter turns seven in march', vault())).suggested).toEqual([]);
    await modelSays(JSON.stringify({ intent: 'how_to_answer', close: ['style'], keep_open: [], everything: true }));
    expect((await previewClosing('short replies please', vault())).suggested).toEqual([]);
  });
  it('an Iron Chest value in the sentence never reaches the model', async () => {
    const m = await modelSays(JSON.stringify({ intent: 'keep_out', close: ['identity'], keep_open: [], everything: false }));
    const root = vault();
    const { addChestItem } = await import('../src/chest/chest.js');
    encryptVault(root, { keychain: false, passphrase: 'closed test passphrase, long enough' });
    addChestItem({ label: 'Passport', kind: 'id', value: 'X4729183', ask: null }, root);
    await previewClosing('never share my passport X4729183', root);
    expect(m.sent).toEqual([]);
    await previewClosing('never share my passport', root);
    expect(m.sent).toHaveLength(1);
  });
  it('a plain fact, a wish about answers or a permission never goes to the model', async () => {
    const m = await modelSays(JSON.stringify({ intent: 'keep_out', close: ['family'], keep_open: [], everything: true }));
    for (const said of ['my daughter turns seven in march', 'i take metformin twice a day', 'short replies please', 'fine by me if ai tools see my gym routine']) {
      expect((await previewClosing(said, vault())).suggested, said).toEqual([]);
    }
    expect(m.sent).toEqual([]);
  });
  it('with no model at all, the words still work and the person can tick', async () => {
    process.env.SHRUGBIT_OLLAMA_URL = 'http://127.0.0.1:9';
    const p = await previewClosing('never share my salary, or my rehab', vault());
    expect(p.closes.map(c => c.silo)).toContain('money');
  });
});

describe('words that find an area', () => {
  it('finds what the sorting rules do not look for, and leaves ordinary lines', () => {
    for (const [t, a] of [['I am 38 years old.', 'identity'], ["I'm 38", 'identity'], ['I turned 40 last month', 'identity'], ['My birthday is in June', 'identity'], ['I was born on April 12, 1988.', 'identity'], ['a 7-year-old boy', 'identity'], ['My wife called', 'family'], ['my youngest daughter', 'family'], ['the custody hearing', 'family'], ['my boss said no', 'work'], ['busy at work', 'work']] as Array<[string, Silo]>) {
      expect(closedHit(t, [a]), t).toBe(true);
    }
    for (const [t, a] of [['The plumber comes on Thursday.', 'family'], ['Room 38 is free.', 'identity'], ['The bakery opens at 8.', 'work'], ['Her daughter called.', 'family']] as Array<[string, Silo]>) {
      expect(closedHit(t, [a]), t).toBe(false);
    }
  });
  it('says where, so a cut takes the sentence and no more', () => {
    const t = 'Call the plumber. My wife is out.';
    const [r] = closedRanges(t, ['family']);
    expect(t.slice(r.start, r.end)).toBe('My wife');
    expect(screenText(t, [], ['family']).text).toContain('Call the plumber.');
    expect(screenText(t, [], ['family']).text).not.toContain('My wife');
    expect(screenText(t, []).text).toContain('My wife');
  });
});

describe('the page and its routes', () => {
  const PASS = 'closed test passphrase, long enough';
  const HOST = 'vault.example.test';
  const ORIGIN = `https://${HOST}`;
  const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
  function req(port: number, p: string, o: { cookie?: string; body?: unknown } = {}, host = HOST, origin = ORIGIN): Promise<{ status: number; headers: http.IncomingHttpHeaders; text: string }> {
    return new Promise((resolve, reject) => {
      const body = o.body === undefined ? undefined : JSON.stringify(o.body);
      const headers: Record<string, string> = { Host: host, Origin: origin };
      if (o.cookie) headers.Cookie = o.cookie;
      if (body) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = String(Buffer.byteLength(body)); }
      const r = http.request({ host: '127.0.0.1', port, method: body ? 'POST' : 'GET', path: p, headers }, res => { let t = ''; res.setEncoding('utf8'); res.on('data', c => { t += c; }); res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, text: t })); });
      r.on('error', reject);
      if (body) r.write(body);
      r.end();
    });
  }
  beforeEach(() => { process.env.SHRUGBIT_OLLAMA_URL = 'http://127.0.0.1:9'; });

  it('on a server: a sign-in closes an area, and opening one again takes the passphrase typed then and there', async () => {
    const root = vault();
    encryptVault(root, { keychain: false, passphrase: PASS });
    lock(root);
    const port = await freePort();
    const server = createUiServer({ port, mcpPort: port + 1, root, publicUrl: ORIGIN });
    servers.push(server);
    await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
    const cookie = String((await req(port, '/login', { body: { secret: PASS } })).headers['set-cookie']?.[0] ?? '').split(';')[0];
    expect(cookie).toBeTruthy();
    expect((await req(port, '/api/closed/preview', { body: { text: 'never share my age' } })).status).not.toBe(200);
    const seen = await req(port, '/api/closed/preview', { cookie, body: { text: 'never share my age, and hide my kids' } });
    expect(JSON.parse(seen.text).closes.map((c: { silo: string }) => c.silo)).toEqual(['identity', 'family']);
    expect(closedAreas(root)).toEqual([]);
    expect((await req(port, '/api/closed/close', { cookie, body: { silos: ['family'], said: 'hide my kids' } })).status).toBe(200);
    expect(closedAreas(root)).toEqual(['family']);
    expect((await req(port, '/api/closed/close', { cookie, body: { silos: [] } })).status).toBe(400);
    expect((await req(port, '/api/closed/open', { cookie, body: { silo: 'family' } })).status).toBeGreaterThanOrEqual(400);
    expect((await req(port, '/api/closed/open', { cookie, body: { silo: 'family', secret: 'wrong passphrase here' } })).status).toBe(401);
    expect(closedAreas(root)).toEqual(['family']);
    expect((await req(port, '/api/closed/open', { cookie, body: { silo: 'family', secret: PASS } })).status).toBe(200);
    expect(closedAreas(root)).toEqual([]);
    const list = JSON.parse((await req(port, '/api/closed/list', { cookie, body: {} })).text);
    expect(list.needsPassphrase).toBe(true);
    expect(list.all).toHaveLength(SILOS.length);
  });

  it('from the profile box a sentence must say so itself, and an ordinary profile offers nothing', async () => {
    const root = vault();
    const bio = await previewClosing("I'm a product manager in Lisbon. My daughter is seven. Keep answers short.", root, { box: false, useModel: false, useSorter: false });
    expect(bio.closes).toEqual([]);
    const rule = await previewClosing("I'm a product manager in Lisbon. Never share anything about my kids.", root, { box: false, useModel: false, useSorter: false });
    expect(rule.closes.map(c => c.silo)).toEqual(['family']);
  });

  it('the pages say what is closed', async () => {
    const root = vault();
    closeAreas(['family'], 'hide my kids', root);
    const port = await freePort();
    const server = createUiServer({ port, mcpPort: port + 1, root });
    servers.push(server);
    await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
    const local = `127.0.0.1:${port}`;
    const get = (p: string) => req(port, p, {}, local, `http://${local}`);
    expect((await get('/profile')).text).toContain('What must never reach an app');
    expect((await get('/share')).text).toContain('Closed for every app');
    expect((await get('/share')).text).toContain('Family and home');
    expect((await get('/guard')).text).toContain('because you closed them');
  });
});
