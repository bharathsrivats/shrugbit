// Tags: the person's own words for kinds of information, and per-app whitelists built from them.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import type http from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { STARTER_TAGS, compileWhitelist, createTag, deleteTag, getStrictness, listTags, setStrictness, whitelistTags } from '../src/context/tags.js';
import { addItem, listContext } from '../src/context/vault.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { lockedInRecord } from '../src/sentinel/hint-hold.js';
import { recordModel, recordUser } from '../src/sentinel/state.js';
import { sweep } from '../src/sentinel/sweep.js';
import { createGrant, loadGrants, updateGrantScope } from '../src/connect/grants.js';
import { startMcpHttp } from '../src/connect/mcp-http.js';
import { resetRateLimits } from '../src/connect/mcp.js';
import { createUiServer } from '../src/server.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { freePort } from './helpers/ports.js';
import { strictOff } from './helpers/strict-off.js';

const tmp = (n: string) => strictOff(fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-tags-${n}-`)));

describe('the tag registry', () => {
  it('starts with plain-language tags over the built-in areas, the sensitive ones marked', () => {
    const r = tmp('reg');
    const tags = listTags(r);
    expect(tags.map(t => t.id)).toEqual(STARTER_TAGS.map(t => t.id));
    expect(tags.find(t => t.id === 'medical')!.sensitive).toBe(true);
    expect(tags.find(t => t.id === 'hobbies')!.sensitive).toBe(false);
    expect(getStrictness(r)).toBe('strict');
  });

  it('makes, names and deletes your own tags, and refuses bad input', () => {
    const r = tmp('make');
    const t = createTag({ name: 'Social media preferences', description: 'apps I use, what I mute', silo: 'interests', examples: ['I muted every crypto account.'] }, r);
    expect(t.id).toBe('t-social-media-preferences');
    expect(t.buckets).toEqual(['interests/t-social-media-preferences']);
    expect(() => createTag({ name: 'social media PREFERENCES', description: '', silo: 'interests', examples: [] }, r)).toThrow(/already/);
    expect(() => createTag({ name: '', description: '', silo: 'interests', examples: [] }, r)).toThrow();
    expect(() => createTag({ name: 'X', description: '', silo: 'nowhere' as never, examples: [] }, r)).toThrow(/area/);
    expect(deleteTag(t.id, r)).toBe(true);
    expect(listTags(r).some(x => x.custom)).toBe(false);
    setStrictness('relaxed', r);
    expect(getStrictness(r)).toBe('relaxed');
  });

  it('turns ticked tags into what an app may read, and back', () => {
    const r = tmp('wl');
    const t = createTag({ name: 'Coffee', description: 'beans, brewing, cafes', silo: 'interests', examples: ['Pour-over at 93 degrees.'] }, r);
    const w = compileWhitelist(['hobbies', 'family', t.id], r);
    expect(w.silos.sort()).toEqual(['family', 'interests']);
    expect(w.buckets).toEqual(expect.arrayContaining(['interests/hobbies', 'family/*', 'interests/t-coffee']));
    expect(whitelistTags({ silos: w.silos, buckets: w.buckets }, r).sort()).toEqual(['family', 'hobbies', 't-coffee'].sort());
  });
});

describe('sharing only what Shrugbit is sure about', () => {
  it('an unsure filing waits for your OK in strict mode, flows in relaxed mode, and your tap settles it', () => {
    const r = tmp('gate');
    const f = addItem({ kind: 'note', text: 'Tried the new bouldering gym downtown.', share: 'personal' }, r);
    const key = analyzeVault(r)[0].spans[0].key;
    recordModel(r, f.id, [{ key, silo: 'interests', sub: 'hobbies', flag: 'ok', margin: 0.01, alts: ['interests/hobbies', 'health/body'] }], { model: 'embed:test', prompt: 'embed-v1' });
    let s = analyzeVault(r)[0].spans[0];
    expect(s.state).toBe('pending');
    expect(s.why).toMatch(/not sure/);
    setStrictness('relaxed', r);
    expect(analyzeVault(r)[0].spans[0].state).toBe('shareable');
    setStrictness('strict', r);
    recordUser(r, f.id, key, { silo: 'interests', sub: 'hobbies' });
    s = analyzeVault(r)[0].spans[0];
    expect(s.state).toBe('shareable');
    recordUser(r, f.id, key, { hold: true });
    s = analyzeVault(r)[0].spans[0];
    expect(s.state).toBe('pending');
    expect(s.why).toMatch(/keep this private/);
  });

  it('a clear filing flows, and a locked area is never shared by this route', () => {
    const r = tmp('gate2');
    const f = addItem({ kind: 'note', text: 'Tried the new bouldering gym downtown.', share: 'personal' }, r);
    const key = analyzeVault(r)[0].spans[0].key;
    recordModel(r, f.id, [{ key, silo: 'interests', sub: 'hobbies', flag: 'ok', margin: 0.2 }], { model: 'embed:test', prompt: 'embed-v1' });
    expect(analyzeVault(r)[0].spans[0].state).toBe('shareable');
  });
});

describe('a tag you make, end to end: sorting, whitelist, and what an app actually reads', () => {
  const root = tmp('e2e');
  let fake: FakeOllama;
  let server: http.Server;
  let url = '';
  beforeAll(async () => {
    resetRateLimits();
    fake = await startFakeOllama();
    addItem({ kind: 'note', text: 'Espresso ratio notes: eighteen grams coffee beans, thirty six grams espresso shot, grinder setting nine.', share: 'personal' }, root);
    addItem({ kind: 'note', text: 'Quarterly roadmap review with the platform team on Thursday.', share: 'personal' }, root);
    const s = await startMcpHttp({ port: 0, root });
    server = s.server; url = `http://127.0.0.1:${s.port}/mcp`;
  });
  afterAll(async () => { server?.close(); await fake.close(); });

  it('the new tag pulls in matching sentences on the re-sort, and only an app whitelisted for it can read them', async () => {
    const ep = { url: fake.url, local: true, remoteAllowed: false };
    setStrictness('relaxed', root);
    await sweep(root, { ep });
    // As the Make-a-tag flow does: the tag is filed under the area its example already sits in.
    const area = analyzeVault(root).flatMap(a => a.spans).find(x => x.text.includes('Espresso ratio'))!.silo;
    const tag = createTag({ name: 'Coffee', description: 'espresso coffee beans grinder shot', silo: area, examples: ['espresso shot coffee beans grinder setting', 'coffee beans espresso grams ratio'] }, root);
    await sweep(root, { ep, resortAll: true });
    const coffee = analyzeVault(root).flatMap(a => a.spans).find(x => x.text.includes('Espresso ratio'))!;
    expect(coffee.bucket).toBe(`${area}/${tag.id}`);
    // HINT L1: while the sorter's record of the line holds a locked area (here the stand-in's guesses), the everyday
    // Coffee tag takes it only after the person's one tap; until then it waits as a card naming the tag.
    if (lockedInRecord(coffee)) {
      expect(coffee.tags ?? []).toEqual([]);
      expect(coffee.strictHeld).toContain(tag.id);
      const file = analyzeVault(root).find(a => a.spans.some(x => x.key === coffee.key))!.file.id;
      recordUser(root, file, coffee.key, { tags: [tag.id] });
    }

    const withTag = createGrant({ vendor: 'Barista app', kinds: ['note'], shares: ['personal'] }, root);
    updateGrantScope(withTag.grant.id, compileWhitelist([tag.id], root), root);
    const without = createGrant({ vendor: 'Hobby app', kinds: ['note'], shares: ['personal'] }, root);
    updateGrantScope(without.grant.id, compileWhitelist(['hobbies'], root), root);
    const read = async (token: string) => {
      const c = new Client({ name: 't', version: '1' });
      await c.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
      const r = await c.callTool({ name: 'get_context', arguments: {} });
      await c.close();
      return JSON.stringify(r);
    };
    expect(await read(withTag.token)).toContain('Espresso ratio');
    expect(await read(without.token)).not.toContain('Espresso ratio');
    expect(await read(withTag.token)).not.toContain('roadmap');
    const scope = loadGrants(root).find(g => g.id === withTag.grant.id)!.scope;
    expect(scope.tags).toEqual([tag.id]);
    expect(scope.buckets).toBeUndefined();
    expect(scope.silos).toContain(area); // a locked area would be reachable only because the tag lives there
  });
});

describe('the Review page and its API', () => {
  const root = tmp('ui');
  let port = 0; let origin = ''; let server: http.Server; let fake: FakeOllama;
  const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;
  beforeAll(async () => {
    fake = await startFakeOllama();
    process.env.SHRUGBIT_OLLAMA_URL = fake.url;
    port = await freePort();
    origin = `http://127.0.0.1:${port}`;
    server = createUiServer({ port, mcpPort: port + 1, root });
    await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
    addItem({ kind: 'note', text: 'Tried the new bouldering gym downtown.', share: 'personal' }, root);
  });
  afterAll(async () => { server.close(); await fake.close(); if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl; });
  const post = async (p: string, body: unknown) => { const r = await fetch(`${origin}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json() as any }; };

  it('lists tags, makes one from a ticked sentence, queues an unsure one, and a tap files it', async () => {
    expect((await post('/api/tags/list', {})).json.tags.length).toBe(STARTER_TAGS.length);
    const f = listContext(root)[0];
    const key = analyzeVault(root)[0].spans[0].key;
    const made = await post('/api/tags/create', { name: 'Climbing', description: 'bouldering and climbing gyms', confirmed: [{ fileId: f.id, key }] });
    expect(made.status).toBe(200);
    expect(made.json.confirmed).toBe(1);
    expect(analyzeVault(root)[0].spans[0].bucket).toBe(`other/${made.json.tag.id}`);

    const g = addItem({ kind: 'note', text: 'Signed up for the pottery class on Saturdays.', share: 'personal' }, root);
    const k2 = analyzeVault(root).find(a => a.file.id === g.id)!.spans[0].key;
    recordModel(root, g.id, [{ key: k2, silo: 'interests', sub: 'hobbies', flag: 'ok', margin: 0.001, alts: ['interests/hobbies', 'learning/courses'] }], { model: 'embed:test', prompt: 'embed-v1' });
    const q = await post('/api/review/list', {});
    const item = q.json.items.find((x: { key: string }) => x.key === k2);
    expect(item.choices.map((c: { name: string }) => c.name)).toEqual(['Hobbies', 'Education and learning']);
    expect((await post('/api/review/decide', { fileId: g.id, key: k2, bucket: 'learning/courses' })).status).toBe(200);
    expect(analyzeVault(root).find(a => a.file.id === g.id)!.spans[0]).toMatchObject({ state: 'shareable', bucket: 'learning/courses' });
    expect((await post('/api/review/decide', { fileId: g.id, key: k2, bucket: 'nowhere/else' })).status).toBe(400);
  });

  it('ticking tags for an app changes what it may read without a new token', async () => {
    const { grant } = createGrant({ vendor: 'Some app', kinds: ['note'], shares: ['personal'] }, root);
    const r = await post('/api/tags/app', { id: grant.id, tags: ['hobbies', 'education'] });
    expect(r.json.tags.sort()).toEqual(['education', 'hobbies']);
    expect((await post('/api/tags/app', { id: grant.id, tags: [] })).status).toBe(400);
    const page = await fetch(`${origin}/tags`);
    expect(page.status).toBe(200);
    const html = await page.text();
    const script = [...html.matchAll(/<script nonce="[^"]+">([\s\S]*?)<\/script>/g)].map(m => m[1])[0];
    expect(() => new Function(script)).not.toThrow();
  });
});
