import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem, listContext, updateItem } from '../src/context/vault.js';
import { createGrant, loadGrants, type Grant } from '../src/connect/grants.js';
import { handleMcp, publicId, resetRateLimits } from '../src/connect/mcp.js';
import { PRESETS, presetInput } from '../src/connect/presets.js';
import { previewScope } from '../src/connect/scope.js';
import { LOCKED_SILOS, SILOS } from '../src/context/silo.js';
import { buildIndex } from '../src/understand/indexer.js';
import { sweep } from '../src/sentinel/sweep.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { retrieve, deviceScope } from '../src/understand/retrieve.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { setOnDeviceAnswers } from '../src/connect/answers-setting.js';
import { strictOff } from './helpers/strict-off.js';

const root = strictOff(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-policy-')));
setOnDeviceAnswers(true, root); // the ask tool is offered only while the setting is on
let fake: FakeOllama;
const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;
const ID: Record<string, string> = {};
const G: Record<string, Grant> = {};

const P = {
  style: 'PLANTED-STYLE-1 I like TL;DR-first answers.',
  work: 'PLANTED-WORK-2 Team standup is at 9:30 every day.',
  health: 'PLANTED-HEALTH-3 I take metformin every morning.',
  email: 'PLANTED-EMAIL-4 Email me at maya@example.com',
  money: 'PLANTED-MONEY-5 My salary band is 180 to 200 thousand dollars.',
  secret: 'PLANTED-SECRET-6 The router password is hunter2',
  other: 'PLANTED-OTHER-7 Enjoys hiking on Sundays.',
  private: 'PLANTED-PRIVATE-8 a private thing',
  interests: 'PLANTED-INT-9 Follows storage systems.',
};
const TAGS = ['STYLE-1', 'WORK-2', 'HEALTH-3', 'EMAIL-4', 'MONEY-5', 'SECRET-6', 'OTHER-7', 'PRIVATE-8', 'INT-9'];

async function rpc(g: Grant, method: string, params: Record<string, unknown> = {}) {
  const r = await handleMcp({ jsonrpc: '2.0', id: 1, method, params }, { root, grant: g, surface: 'mcp-stdio' });
  return r as { result?: any; error?: { code: number; message: string } };
}
const tool = (g: Grant, name: string, args: Record<string, unknown> = {}) => rpc(g, 'tools/call', { name, arguments: args });
const tagsIn = (text: string) => TAGS.filter(t => text.includes(`PLANTED-${t}`));

beforeAll(async () => {
  resetRateLimits();
  fake = await startFakeOllama();
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
  const add = (key: keyof typeof P, share: 'personal' | 'private' = 'personal') => { ID[key] = addItem({ kind: 'about', text: P[key], share }, root).id; };
  add('style'); add('work'); add('health'); add('email'); add('money'); add('secret'); add('other'); add('private', 'private'); add('interests');
  updateItem(ID.style, { silo: 'style', siloBy: 'user' }, root);
  updateItem(ID.work, { silo: 'work', siloBy: 'model' }, root);
  updateItem(ID.health, { silo: 'health', siloBy: 'user' }, root);
  updateItem(ID.secret, { silo: 'style', siloBy: 'user' }, root); // user filed it as harmless; it is still a secret
  updateItem(ID.interests, { silo: 'interests', siloBy: 'user' }, root);
  const all = ['about', 'value', 'preference', 'skill', 'memory', 'note'] as const;
  // These connections may ask: since 2026-10-10 an app that reads notes gets the ask tool only when the person turns it on.
  const base = { kinds: [...all], shares: ['personal', 'public'] as Array<'personal' | 'public'>, allowAnswers: true };
  G.defaults = createGrant({ vendor: 'Defaults', ...base }, root).grant;
  G.styleOnly = createGrant({ vendor: 'Style only', ...base, silos: ['style'] }, root).grant;
  G.everything = createGrant({ vendor: 'Everything', ...base, silos: [...SILOS] }, root).grant;
  G.answers = createGrant({ vendor: 'Answers only', ...base, mode: 'answers' }, root).grant;
  const legacy = createGrant({ vendor: 'Legacy', ...base }, root).grant;
  // A connection created before silos existed: no silos, no mode on disk.
  const file = path.join(root, 'grants.json');
  const stored = JSON.parse(fs.readFileSync(file, 'utf8')) as Array<Record<string, any>>;
  const rec = stored.find(x => x.id === legacy.id)!;
  delete rec.scope.silos; delete rec.mode; delete rec.allowSlice;
  fs.writeFileSync(file, JSON.stringify(stored));
  G.legacy = loadGrants(root).find(x => x.id === legacy.id)!;
  // Before the local AI has sorted them, notes nobody filed are shared with no app at all.
  unsortedBefore = (await rpc(G.everything, 'tools/call', { name: 'get_context', arguments: {} })).result.content[0].text;
  const ep = { url: fake.url, local: true, remoteAllowed: false };
  // About the gate, given the language model's labels; the embedding sorter has its own tests.
  await sweep(root, { ep, embed: false, batch: 8 });
  await buildIndex(root, { ep });
});
let unsortedBefore = '';
afterAll(async () => {
  await fake.close();
  if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl;
});

describe('nothing is shared before it is sorted', () => {
  it('before the sweep, not even the notes you filed yourself reached an all-silo connection', () => {
    // A note you place whole under an area no longer shares a line by itself; before the sorter has read the lines, nothing reaches any app.
    expect(tagsIn(unsortedBefore).sort()).toEqual([]);
  });
  it('after the sweep, every sentence has a verdict and none is pending', () => {
    for (const a of analyzeVault(root)) for (const s of a.spans) if (s.state === 'pending') throw new Error(`still pending: ${s.text}`);
  });
});

describe('what each connection can see, on every path', () => {
  const expected: Record<string, string[]> = {
    defaults: ['STYLE-1', 'WORK-2', 'OTHER-7', 'INT-9'],
    // A connection with no area list on disk reads no area; before, it read the everyday ones.
    legacy: [],
    styleOnly: ['STYLE-1'],
    everything: ['STYLE-1', 'WORK-2', 'HEALTH-3', 'EMAIL-4', 'MONEY-5', 'OTHER-7', 'INT-9'],
  };
  for (const [name, want] of Object.entries(expected)) {
    describe(name, () => {
      it('get_context contains exactly the allowed notes', async () => {
        const r = await tool(G[name], 'get_context');
        expect(tagsIn(r.result.content[0].text).sort()).toEqual([...want].sort());
      });
      it('search lists exactly the allowed notes', async () => {
        const r = await tool(G[name], 'search', { query: '' });
        const ids = r.result.structuredContent.results.map((x: { id: string }) => x.id).sort();
        expect(ids).toEqual(want.map(t => publicId(G[name], ID[{ 'STYLE-1': 'style', 'WORK-2': 'work', 'HEALTH-3': 'health', 'EMAIL-4': 'email', 'MONEY-5': 'money', 'OTHER-7': 'other', 'INT-9': 'interests' }[t]!], root)).sort());
        // Apps never see a file id: it is made from the title.
        expect(JSON.stringify(r.result)).not.toMatch(new RegExp(Object.values(ID).map(x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')));
      });
      it('fetch returns allowed notes and Not found for everything else', async () => {
        for (const [key, id] of Object.entries(ID)) {
          const tag = { style: 'STYLE-1', work: 'WORK-2', health: 'HEALTH-3', email: 'EMAIL-4', money: 'MONEY-5', secret: 'SECRET-6', other: 'OTHER-7', private: 'PRIVATE-8', interests: 'INT-9' }[key]!;
          const r = await tool(G[name], 'fetch', { id: publicId(G[name], id, root) });
          expect(!r.result.isError, `${name} fetch ${key}`).toBe(want.includes(tag));
          // The raw file id opens nothing: it could be guessed from a title.
          expect((await tool(G[name], 'fetch', { id })).result.isError).toBe(true);
        }
      });
      it('resources list and read agree', async () => {
        const list = await rpc(G[name], 'resources/list');
        const ids = list.result.resources.filter((x: { uri: string }) => x.uri.startsWith('shrugbit://file/')).map((x: { name: string }) => x.name);
        expect(ids.length).toBe(want.length);
        for (const key of ['health', 'email', 'money', 'secret', 'private']) {
          const r = await rpc(G[name], 'resources/read', { uri: `shrugbit://file/${encodeURIComponent(publicId(G[name], ID[key], root))}` });
          const tag = { health: 'HEALTH-3', email: 'EMAIL-4', money: 'MONEY-5', secret: 'SECRET-6', private: 'PRIVATE-8' }[key]!;
          expect(!r.error, `${name} read ${key}`).toBe(want.includes(tag));
        }
      });
    });
  }

  it('a secret is never shared, even when the user filed it as harmless and gave the connection every silo', async () => {
    for (const g of [G.defaults, G.styleOnly, G.everything, G.legacy]) {
      const text = JSON.stringify([(await tool(g, 'get_context')).result, (await tool(g, 'search', { query: 'router password hunter2' })).result]);
      expect(text).not.toContain('hunter2');
    }
  });
  it('a note the detectors lock stays held back from default connections, whatever the local AI said', async () => {
    const email = analyzeVault(root).find(a => a.file.id === ID.email)!;
    expect(email.spans[0]).toMatchObject({ silo: 'identity', state: 'shareable' });
    expect(email.spans[0].model?.silo).not.toBe('identity'); // the fake model filed it as 'other'; the email detector tightened it
    expect(tagsIn((await tool(G.defaults, 'get_context')).result.content[0].text)).not.toContain('EMAIL-4');
  });
});

describe('answers-only connections', () => {
  it('list only the ask tool and refuse every raw read', async () => {
    const names = (await rpc(G.answers, 'tools/list')).result.tools.map((t: { name: string }) => t.name);
    expect(names).toEqual(['get_offer', 'ask', 'request_proof', 'get_proof', 'request_access']);
    for (const t of ['search', 'fetch', 'get_context']) {
      expect((await tool(G.answers, t, { query: '', id: ID.style })).error?.code, t).toBe(-32602);
    }
    expect((await rpc(G.answers, 'resources/list')).result.resources).toEqual([]);
    expect((await rpc(G.answers, 'resources/read', { uri: 'shrugbit://context' })).error).toBeTruthy();
  });
  it('still answers, from allowed notes only', async () => {
    fake.received.length = 0;
    const r = await tool(G.answers, 'ask', { question: 'When is the standup?' });
    expect(r.result.structuredContent.answer).toContain('9:30');
    expect(fake.received.join('\n')).not.toContain('PLANTED-HEALTH-3');
  });
  it('an answers-only connection gets the ask tool only when it says allowAnswers (it used to always get it)', () => {
    expect(createGrant({ vendor: 'x', kinds: ['about'], shares: ['personal'], mode: 'answers', allowAnswers: false }, root).grant.allowAnswers).toBe(false);
    expect(createGrant({ vendor: 'x2', kinds: ['about'], shares: ['personal'], mode: 'answers' }, root).grant.allowAnswers).toBe(false);
    expect(createGrant({ vendor: 'x3', kinds: ['about'], shares: ['personal'], mode: 'answers', allowAnswers: true }, root).grant.allowAnswers).toBe(true);
  });
});

describe('answers and meaning search obey the same silos', () => {
  it('the model prompt for a default connection never contains a locked, secret or private note', async () => {
    fake.received.length = 0;
    for (const q of ['How do I like answers formatted?', 'What is the salary?', 'What medication does the person take?', 'What is the email address?', 'What is the router password?', 'private thing']) {
      await tool(G.defaults, 'ask', { question: q });
    }
    const seen = fake.received.join('\n');
    // The model was reached (the setting is on), so "never contains" is a statement about a real prompt, not about nothing.
    expect(fake.received.length).toBeGreaterThan(0);
    expect(seen).toContain('PLANTED-STYLE-1');
    for (const t of ['HEALTH-3', 'MONEY-5', 'EMAIL-4', 'SECRET-6', 'PRIVATE-8']) expect(seen, t).not.toContain(`PLANTED-${t}`);
  });
  it('the same question reaches the locked note once the connection is given that silo, but never the secret or private one', async () => {
    fake.received.length = 0;
    const r = await tool(G.everything, 'ask', { question: 'What is the salary?' });
    expect(r.result.structuredContent.answer).toContain('180');
    await tool(G.everything, 'ask', { question: 'router password' });
    await tool(G.everything, 'ask', { question: 'private thing' });
    const seen = fake.received.join('\n');
    expect(seen).toContain('PLANTED-MONEY-5');
    expect(seen).not.toContain('PLANTED-SECRET-6');
    expect(seen).not.toContain('PLANTED-PRIVATE-8');
  });
  it('your own device search still finds a secret, because nothing leaves the device', async () => {
    const r = await retrieve(root, 'router password', { allow: deviceScope({ url: fake.url, local: true, remoteAllowed: false }), ep: { url: fake.url, local: true, remoteAllowed: false } });
    expect(r.hits.map(h => h.chunk.text).join('\n')).toContain('PLANTED-SECRET-6');
  });
});

describe('creating connections', () => {
  const base = { vendor: 'X', kinds: ['about' as const], shares: ['personal' as const] };
  it('new connections default to every silo except the locked ones', () => {
    const g = createGrant(base, root).grant;
    expect(g.scope.silos!.some(s => LOCKED_SILOS.includes(s))).toBe(false);
    expect(g.mode).toBe('read');
    expect(g.allowSlice).toBe(false);
  });
  it('rejects empty and unknown silos and modes', () => {
    expect(() => createGrant({ ...base, silos: [] }, root)).toThrow('at least one silo');
    expect(() => createGrant({ ...base, silos: ['secrets' as never] }, root)).toThrow('at least one silo');
    expect(() => createGrant({ ...base, mode: 'admin' as never }, root)).toThrow('mode');
  });
});

describe('presets', () => {
  it('no preset ever includes a locked silo', () => {
    for (const p of PRESETS) expect(p.silos.some(s => LOCKED_SILOS.includes(s)), p.id).toBe(false);
  });
  it('each preset says why it gets what it gets, in plain words with no price', () => {
    for (const p of PRESETS) {
      expect(p.why.length).toBeGreaterThan(10);
      expect(JSON.stringify(p)).not.toMatch(/Cents|paid|free|price/i);
    }
  });
  it('every preset produces a valid connection with the right tools', async () => {
    for (const p of PRESETS) {
      const g = createGrant(presetInput(p.id, `Test ${p.id}`), root).grant;
      const names = (await rpc(g, 'tools/list')).result.tools.map((t: { name: string }) => t.name);
      expect(names.includes('search'), p.id).toBe(p.mode === 'read');
      // No preset asks by default (the research preset used to); the setting is on in this file, so a connection made from a preset
      // still has no ask tool.
      expect(p.allowAnswers, p.id).toBe(false);
      expect(names.includes('ask'), p.id).toBe(false);
      expect(names.includes('update_slice'), p.id).toBe(p.allowSlice);
      expect(g.preset).toBe(p.id);
    }
  });
  it('a store or ad network is not offered to an app connecting from its own servers; the rest are', () => {
    const by = Object.fromEntries(PRESETS.map(p => [p.id, p.remote]));
    expect(by).toEqual({ assistant: true, coding: true, memory: true, shopping: false, research: true });
  });
});

describe('preview: what would this app get?', () => {
  const files = () => listContext(root);
  it('agrees with what a real connection sees, note by note, and explains what is held back', () => {
    const scope = { kinds: G.defaults.scope.kinds, shares: G.defaults.scope.shares, silos: G.defaults.scope.silos };
    const pv = previewScope(files(), scope, 'Defaults', root);
    expect(pv.visible).toBe(4);
    expect(pv.held).toEqual({ private: 1, secret: 1, silo: 3 });
    // Everything was sorted by the sweep, so no sentence is waiting.
    expect(pv.unsortedHeld).toBe(0);
    expect(pv.accounting.delivered + Object.values(pv.accounting.withheld).reduce((a, b) => a + (b ?? 0), 0)).toBe(pv.accounting.tokens);
    expect(pv.secretsVisible).toBe(0);
    expect(pv.markdown).toContain('PLANTED-STYLE-1');
    expect(pv.markdown).not.toContain('PLANTED-HEALTH-3');
    expect(pv.bySilo.find(s => s.silo === 'health')).toEqual({ silo: 'health', visible: 0, heldBySilo: 1 });
    expect(pv.bySilo.find(s => s.silo === 'identity')).toEqual({ silo: 'identity', visible: 0, heldBySilo: 1 });
  });
  it('an answers-only preview shows no file at all', () => {
    const pv = previewScope(files(), { kinds: ['about'], shares: ['personal'], mode: 'answers' }, 'x', root);
    expect(pv.markdown).toBeNull();
    expect(pv.mode).toBe('answers');
  });
  it('choosing a locked silo widens the preview, and secrets still never appear', () => {
    const pv = previewScope(files(), { kinds: ['about'], shares: ['personal'], silos: [...SILOS] }, 'x', root);
    expect(pv.visible).toBe(7);
    expect(pv.held.secret).toBe(1);
    expect(pv.markdown).not.toContain('hunter2');
  });
});
