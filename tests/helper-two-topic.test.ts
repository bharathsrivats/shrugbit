// The helper's two-topic guard (src/connect/helper.ts, 3 December 2026): an agreement is kept only when the same model, asked what the
// sentence mentions, lists the suggested tag and nothing else. Graded on what the stand-in model server received, what was stored,
// what the Review page's own route returns and what an app's read returns. Made-up notes, a temp vault, loopback only.
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import type http from 'node:http';
import { addItem } from '../src/context/vault.js';
import { compileWhitelist, createTag } from '../src/context/tags.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordModel, recordTags } from '../src/sentinel/state.js';
import { createGrant, loadGrants, updateGrantScope } from '../src/connect/grants.js';
import { resetRateLimits } from '../src/connect/mcp.js';
import { viewFor } from '../src/sentinel/policy.js';
import { createUiServer } from '../src/server.js';
import { helperAgreement, helperAlsoSystem, helperPrompt, helperRun, helperSingleTopic, helperStored, parseHelperAlso, setHelper } from '../src/connect/helper.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { keepEnv } from './helpers/env.js';

const MODEL = 'helper-test:14b';
const restoreEnv = keepEnv(['SHRUGBIT_HELPER_DEFAULT', 'SHRUGBIT_OLLAMA_URL', 'SHRUGBIT_HELPER_MODEL', 'SHRUGBIT_REMOTE_MODEL_OK', 'SHRUGBIT_HELPER_TIMEOUT_MS']);
let fake: FakeOllama;
let root = '';
let server: http.Server;
let origin = '';
let appId = '';
let T: { garden: string; choir: string; debts: string };

beforeAll(async () => { fake = await startFakeOllama(['mxbai-embed-large:latest', MODEL]); });
afterAll(async () => { await fake.close(); restoreEnv(); });
beforeEach(async () => {
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
  process.env.SHRUGBIT_HELPER_MODEL = MODEL;
  delete process.env.SHRUGBIT_REMOTE_MODEL_OK;
  fake.requests.length = 0;
  fake.helperTags = undefined;
  fake.helperAlso = undefined;
  fake.fail.chat = false;
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-helper-two-'));
  T = {
    garden: createTag({ name: 'Allotment', description: 'my vegetable plot and what grows there', silo: 'interests', examples: ['Sowed the broad beans in row three.', 'The plot needs weeding again.'] }, root).id,
    choir: createTag({ name: 'Choir', description: 'rehearsals and concerts of the choir', silo: 'interests', examples: ['Rehearsal moved to Thursday.', 'We sing the Faure in March.'] }, root).id,
    debts: createTag({ name: 'Debts', description: 'what I owe and to whom', silo: 'money', examples: ['Owe Halvard two hundred.', 'The loan ends in May.'] }, root).id,
  };
  const app = createGrant({ vendor: 'Plot planner', kinds: ['note'], shares: ['personal'] }, root).grant;
  updateGrantScope(app.id, compileWhitelist([T.garden], root), root);
  appId = app.id;
  const port = await new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
  origin = `http://127.0.0.1:${port}`;
  server = createUiServer({ port, mcpPort: port + 1, root });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  setHelper(true, root);
});
afterEach(() => { server.close(); resetRateLimits(); fs.rmSync(root, { recursive: true, force: true }); });

const post = async (p: string, body: unknown) => { const r = await fetch(`${origin}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json() as any }; };
const spanOf = (id: string, text: string) => analyzeVault(root).find(a => a.file.id === id)!.spans.find(s => s.text.includes(text))!;
const chatBodies = () => fake.requests.filter(r => r.url === '/api/chat').map(r => JSON.parse(r.body) as { format: { properties: Record<string, unknown> }; messages: Array<{ role: string; content: string }> });
const guardBodies = () => chatBodies().filter(b => b.format.properties.mentions);
const target = (q: string) => /TARGET sentence: (.*)/.exec(q)?.[1] ?? '';
const delivered = () => analyzeVault(root).flatMap(a => viewFor(loadGrants(root).find(g => g.id === appId)!, a).delivered.map(d => d.text));

function note(lines: string[], opts: { title?: string } = {}) {
  const n = addItem({ kind: 'note', title: opts.title ?? 'Saturday list', text: lines.join('\n'), share: 'personal' }, root);
  const spans = lines.map(l => spanOf(n.id, l));
  recordModel(root, n.id, spans.map(s => ({ key: s.key, silo: 'interests' as never, sub: 'hobbies', flag: 'ok' as const, margin: 0.5, alts: ['interests/hobbies', 'interests/media'] })), { model: 'embed:test', prompt: 'embed-v1' });
  recordTags(root, n.id, spans.map(s => ({ key: s.key, tag: null, top: [T.garden, T.choir], margin: 0.01, second: 0.3 })), `sig-${n.id}`);
  return { fileId: n.id, keys: spans.map(s => s.key) };
}
const fitsAll = () => { fake.helperTags = user => ({ fits: true, evidence: target(user) }); };
const suggestions = async () => { const r = await post('/api/review/list', { limit: 100 }); return (r.json.items as Array<{ text: string; suggest?: { tag: string; helper?: boolean } }>).filter(i => i.suggest?.helper).map(i => i.text); };

describe('the two-topic guard', () => {
  it('the rule itself: only the plain answer "none" is one subject', () => {
    expect(helperSingleTopic({ mentions: ['t-a'] }, 't-a')).toBe(true);
    expect(helperSingleTopic({ mentions: ['t-a', 't-a'] }, 't-a')).toBe(true);
    for (const a of [null, undefined, { mentions: [] }, { mentions: ['t-b'] }, { mentions: ['t-a', 't-b'] }, { mentions: ['t-a', 'money'] }, { mentions: ['health'] }, { mentions: ['T-A'] }, { mentions: ['t-a '] }]) expect(helperSingleTopic(a as never, 't-a')).toBe(false);
    expect(helperSingleTopic({ mentions: [''] }, '')).toBe(false);
    expect(parseHelperAlso('{"mentions":["t-a"]}')).toEqual({ mentions: ['t-a'] });
    for (const raw of ['', 'none', '[]', '{"mentions":null}', '{"mentions":"t-a"}', '{"mentions":[1]}', '{"other":"none","evidence":""}', '{"fits":true,"evidence":"x"}']) expect(parseHelperAlso(raw)).toBeNull();
  });

  it('a sentence the model says also carries another tag, or a protected matter, is not offered and reaches no app; a one-subject sentence is offered (the control)', async () => {
    // One note each: alike lines of one note share a card only when every line has the suggestion.
    const ids = [note(['TWO-A Sowed the carrots before choir rehearsal.'], { title: 'List one' }), note(['TWO-B Sowed leeks, then the thing with Halvard.'], { title: 'List two' }), note(['ONE-C Sowed the parsnips in row four.'], { title: 'List three' })];
    const n = { fileId: '' };
    const spanOfAny = (text: string) => ids.map(x => analyzeVault(root).find(a => a.file.id === x.fileId)!.spans.find(sp => sp.text.includes(text))).find(Boolean)!;
    fitsAll();
    fake.helperAlso = user => (target(user).startsWith('TWO-A') ? { mentions: [T.garden, T.choir] } : target(user).startsWith('TWO-B') ? { mentions: [T.garden, 'money'] } : { mentions: [T.garden] });
    const r = await helperRun(root, { limit: 10 });
    expect(r).toMatchObject({ ok: true, looked: 3, offered: 1, failed: 0 });
    expect(helperStored(root)).toBe(1);
    const agreed = helperAgreement(root);
    expect(agreed(spanOfAny('TWO-A'))).toBeNull();
    expect(agreed(spanOfAny('TWO-B'))).toBeNull();
    expect(agreed(spanOfAny('ONE-C'))).toMatchObject({ tag: T.garden });
    expect(await suggestions()).toEqual(['ONE-C Sowed the parsnips in row four.']);
    // After a second subject nothing more is asked about the sentence: its second guess is never tried.
    expect(chatBodies().filter(b => b.format.properties.fits).map(b => target(b.messages[1].content).slice(0, 5)).sort()).toEqual(['ONE-C', 'TWO-A', 'TWO-B']);
    void n;
    // Nothing reached the app: an agreement, guarded or not, delivers nothing.
    expect(delivered()).toEqual([]);
  });

  it('a guard answer that is unreadable, of the wrong shape, or missing keeps nothing', async () => {
    note(['BAD-1 Sowed the carrots.', 'BAD-2 Sowed the beans.', 'BAD-3 Sowed the peas.', 'BAD-4 Sowed the kale.']);
    fitsAll();
    fake.helperAlso = user => ({ 'BAD-1': 'not json', 'BAD-2': { mentions: 7 }, 'BAD-3': { fits: true, evidence: 'Sowed' }, 'BAD-4': { mentions: [] } } as Record<string, unknown>)[target(user).slice(0, 5)];
    const r = await helperRun(root, { limit: 10 });
    expect(r).toMatchObject({ looked: 4, offered: 0 });
    expect(helperStored(root)).toBe(0);
    expect(await suggestions()).toEqual([]);
  });

  it('the guard is asked only after an agreement, about the same sentence and tag, and is told nothing the first question was not', async () => {
    note(['ASK-1 Sowed the carrots.', 'ASK-2 Nothing about anything.'], { title: 'Plot diary' });
    fake.helperTags = user => (target(user).startsWith('ASK-1') ? { fits: true, evidence: 'Sowed the carrots' } : { fits: false, evidence: '' });
    await helperRun(root, { limit: 10 });
    const g = guardBodies();
    expect(g.map(b => target(b.messages[1].content).slice(0, 5))).toEqual(['ASK-1']);
    const first = chatBodies().find(b => b.format.properties.fits && target(b.messages[1].content).startsWith('ASK-1'))!;
    // The same sentence, title and neighbours; the guard is not told which tag was suggested.
    expect(g[0].messages[1].content).toBe(first.messages[1].content.replace(/\nSuggested tag: .*$/, ''));
    expect(g[0].messages[1].content).not.toContain('Suggested tag');
    // The same tag lines, word for word, and no locked-area tag.
    const lines = (sys: string) => sys.slice(sys.indexOf('The person\'s tags:'));
    expect(lines(g[0].messages[0].content)).toBe(lines(first.messages[0].content));
    expect(g[0].messages[0].content).not.toContain('Debts');
    expect(g[0].messages[0].content).toBe(helperPrompt(root).also.system);
    expect((g[0].format.properties.mentions as { items: { enum: string[] } }).items.enum).toEqual([T.garden, T.choir, 'money', 'health', 'legal', 'beliefs']);
  });

  it('a model server elsewhere gets no examples, no title and no neighbours in the guard question either', async () => {
    process.env.SHRUGBIT_REMOTE_MODEL_OK = '1';
    note(['FAR-1 Sowed the carrots.', 'FAR-2 The neighbour line.'], { title: 'Plot diary far' });
    fake.helperTags = user => (target(user).startsWith('FAR-1') ? { fits: true, evidence: 'Sowed the carrots' } : { fits: false, evidence: '' });
    await helperRun(root, { limit: 10, ep: { url: fake.url, local: false, remoteAllowed: true } as never });
    const g = guardBodies();
    expect(g.length).toBe(1);
    const all = g[0].messages.map(m => m.content).join('\n');
    expect(all).not.toContain('Plot diary far');
    expect(all).not.toContain('FAR-2');
    expect(all).not.toContain('broad beans');
    expect(all).toContain('Sentence before: (none)');
  });

  it('the helper turned off between the agreement and the guard: the guard is not asked and nothing is kept', async () => {
    note(['OFF-1 Sowed the carrots.']);
    fake.helperTags = user => { setHelper(false, root); return { fits: true, evidence: target(user) }; };
    const r = await helperRun(root, { limit: 10 });
    expect(r.offered).toBe(0);
    expect(guardBodies().length).toBe(0);
    expect(helperStored(root)).toBe(0);
  });

  it('the guard\'s words are the measured ones', () => {
    const flow = fs.readFileSync(path.join(__dirname, '..', 'bench', 'results', 'a1-fix-2026-12-03', 'flow.py'), 'utf8');
    const m = /MENTIONS0 = \(([\s\S]*?)\)\nPROTECTED/.exec(flow)!;
    const measured = [...m[1].matchAll(/'((?:[^'\\]|\\.)*)'/g)].map(x => x[1].replace(/\\'/g, '\'').replace(/\\n/g, '\n')).join('');
    expect(helperAlsoSystem([])).toBe(measured);
  });
});
