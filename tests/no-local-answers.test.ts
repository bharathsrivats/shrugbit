// Shrugbit does not write answers with a small local model unless the person turns that on (2026-11-22). The first blind run of the
// on-device answer path was right on 90 of 201 questions (45 percent), 16 of them wrong by fact. Graded on what an app and the person
// actually receive, through the real MCP handler, the real server route and the page's own script:
//  - a connection made from any preset has no ask tool, and the research preset keeps its proof tools;
//  - a grant that has allowAnswers keeps the tool only while the "On-device answers" setting is on; off, a call is refused exactly as a
//    call to a tool the connection never had;
//  - the setting is off when it is missing, unreadable, damaged or anything but exactly true;
//  - the person's Ask page shows the matching passages and no written answer while it is off, and no chat model is called.
import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem, listContext, updateItem } from '../src/context/vault.js';
import { createGrant, type Grant } from '../src/connect/grants.js';
import { PRESETS, presetInput } from '../src/connect/presets.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { onDeviceAnswersOn, ON_DEVICE_ANSWERS_LABEL, setOnDeviceAnswers } from '../src/connect/answers-setting.js';
import { buildIndex } from '../src/understand/indexer.js';
import { findPassages } from '../src/understand/ask.js';
import { deviceScope } from '../src/understand/retrieve.js';
import { resetInteractive, type Endpoint } from '../src/understand/ollama.js';
import { renderAsk, type AskView } from '../src/ui/ask.js';
import { buildPack } from '../src/standby/pack.js';
import { DEMO_APPS } from '../src/demo/apps.js';
import { renderChest } from '../src/ui/chest.js';
import { makeBackup, restoreBackup } from '../src/vault/backup.js';
import { encryptVault, lock } from '../src/secure/vault-fs.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { runPage } from './helpers/page-vm.js';
import { keepEnv } from './helpers/env.js';

const restoreEnv = keepEnv(['SHRUGBIT_OLLAMA_URL', 'SHRUGBIT_ANSWER_MODE']);
let fake: FakeOllama;
let ep: Endpoint;
const roots: string[] = [];
const FACT = 'The vet is Dr Okafor and the clinic is on Quay Road.';
async function vault(tag: string): Promise<string> {
  const r = fs.mkdtempSync(path.join(os.tmpdir(), `no-local-answers-${tag}-`));
  roots.push(r);
  addItem({ kind: 'note', text: FACT, share: 'personal', created: '2026-11-01T09:00:00Z', now: '2026-11-01T09:00:00Z' }, r);
  await buildIndex(r, { ep });
  return r;
}
const settingFile = (r: string) => path.join(r, 'on-device-answers.json');
const rpc = async (root: string, grant: Grant, method: string, params: Record<string, unknown> = {}) => { resetRateLimits(); return await handleMcp({ jsonrpc: '2.0', id: 1, method, params }, { root, grant, surface: 'mcp-http' } as never) as any; };
const tools = async (root: string, grant: Grant) => ((await rpc(root, grant, 'tools/list')).result.tools as Array<{ name: string }>).map(t => t.name);

beforeAll(async () => {
  fake = await startFakeOllama();
  ep = { url: fake.url, local: true, remoteAllowed: false };
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
  delete process.env.SHRUGBIT_ANSWER_MODE;
});
afterAll(async () => { await fake.close(); restoreEnv(); for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
afterEach(() => { fake.answer = undefined; });

const twoFreePorts = async (): Promise<[number, number]> => {
  const one = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
  return [await one(), await one()];
};
describe('no connection is offered the ask tool by default', () => {
  it('every preset leaves answers off, and a connection made from each has no ask tool even with the setting on; the research preset keeps its proof tools', async () => {
    const root = await vault('presets');
    setOnDeviceAnswers(true, root);
    expect(PRESETS.map(p => p.allowAnswers)).toEqual(PRESETS.map(() => false));
    for (const p of PRESETS) {
      const input = presetInput(p.id, `App ${p.id}`);
      expect(input.allowAnswers, p.id).toBe(false);
      const g = createGrant(input, root).grant;
      expect(g.allowAnswers, p.id).toBe(false);
      expect(await tools(root, g), p.id).not.toContain('ask');
    }
    const research = createGrant(presetInput('research', 'Panel'), root).grant;
    const names = await tools(root, research);
    expect(names).toEqual(expect.arrayContaining(['get_offer', 'request_proof', 'get_proof']));
    expect(names).not.toContain('search');
  });
  it('an answers-only connection no longer gets the tool for free, and an explicit allowAnswers is a request that waits on the setting', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'no-local-answers-grants-'));
    roots.push(root);
    expect(createGrant({ vendor: 'Answers only', kinds: ['about'], shares: ['personal'], mode: 'answers' }, root).grant.allowAnswers).toBe(false);
    expect(createGrant({ vendor: 'Asked for answers', kinds: ['about'], shares: ['personal'], allowAnswers: true }, root).grant.allowAnswers).toBe(true);
  });
});

describe('an existing grant with answers works only while the setting is on', () => {
  it('off by default: no ask tool, and a call is refused as a tool the connection never had; on: the tool is there; off again: gone', async () => {
    const root = await vault('grant');
    const withAnswers = createGrant({ vendor: 'Old app', kinds: ['about', 'note'], shares: ['personal'], allowAnswers: true }, root).grant;
    const without = createGrant({ vendor: 'Plain app', kinds: ['about', 'note'], shares: ['personal'] }, root).grant;
    expect(await tools(root, withAnswers)).not.toContain('ask');
    const refused = await rpc(root, withAnswers, 'tools/call', { name: 'ask', arguments: { question: 'Who is the vet?' } });
    const never = await rpc(root, without, 'tools/call', { name: 'ask', arguments: { question: 'Who is the vet?' } });
    expect(refused.error).toBeDefined();
    expect(JSON.stringify(refused)).toBe(JSON.stringify(never));
    expect(JSON.stringify(refused)).not.toContain('Okafor');
    setOnDeviceAnswers(true, root);
    expect(await tools(root, withAnswers)).toContain('ask');
    expect(await tools(root, without)).not.toContain('ask');
    setOnDeviceAnswers(false, root);
    expect(await tools(root, withAnswers)).not.toContain('ask');
  });
  it('the other tools do not change with the setting: search, fetch and get_context are offered either way', async () => {
    const root = await vault('others');
    const g = createGrant({ vendor: 'Reader', kinds: ['about', 'note'], shares: ['personal'], allowAnswers: true }, root).grant;
    const off = (await tools(root, g)).filter(n => n !== 'ask');
    setOnDeviceAnswers(true, root);
    const on = (await tools(root, g)).filter(n => n !== 'ask');
    expect(on).toEqual(off);
    expect(off).toEqual(expect.arrayContaining(['search', 'fetch', 'get_context']));
  });
});

describe('the setting fails closed', () => {
  it('missing, damaged, wrong shape, a directory in its place, or anything but exactly true is off', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'no-local-answers-setting-'));
    roots.push(root);
    expect(onDeviceAnswersOn(root)).toBe(false);
    for (const bad of ['', '{', 'null', '[]', '"on"', '{"on":"true"}', '{"on":1}', '{"on":false}', '{"enabled":true}', '\u0000\u0001garbage']) {
      fs.writeFileSync(settingFile(root), bad);
      expect(onDeviceAnswersOn(root), JSON.stringify(bad)).toBe(false);
    }
    fs.rmSync(settingFile(root));
    fs.mkdirSync(settingFile(root));
    expect(onDeviceAnswersOn(root)).toBe(false);
    fs.rmSync(settingFile(root), { recursive: true });
    setOnDeviceAnswers(true, root);
    expect(onDeviceAnswersOn(root)).toBe(true);
    setOnDeviceAnswers('yes' as unknown as boolean, root);
    expect(onDeviceAnswersOn(root)).toBe(false);
  });
  it('a grant that has answers loses the tool when the setting cannot be read', async () => {
    const root = await vault('unreadable');
    const g = createGrant({ vendor: 'Old app', kinds: ['about', 'note'], shares: ['personal'], allowAnswers: true }, root).grant;
    setOnDeviceAnswers(true, root);
    expect(await tools(root, g)).toContain('ask');
    fs.writeFileSync(settingFile(root), '{"on":tru');
    expect(await tools(root, g)).not.toContain('ask');
  });
});

describe('the person\'s own Ask page, setting off', () => {
  it('findPassages returns the matching notes and no written answer, and no chat model is called', async () => {
    const root = await vault('page');
    let chat = 0;
    fake.answer = () => { chat += 1; return 'QUOTE [1]: x\nANSWER: x'; };
    resetInteractive();
    const r = await findPassages(root, 'Who is my vet?', { allow: deviceScope(ep), ep });
    expect(chat).toBe(0);
    expect(r.passagesOnly).toBe(true);
    expect(r.answer).toBe('NOT IN MY NOTES');
    expect(r.hits.length).toBeGreaterThan(0);
    expect(r.hits.map(h => h.chunk.text).join(' ')).toContain('Okafor');
    expect(r.citations).toEqual([]);
    expect(r.model).toBe('');
  });
  it('the route /api/ask answers with passages while the setting is off, and with a written answer once it is on; /api/answers/setting flips it, and only an exact true turns it on', async () => {
    const root = await vault('route');
    fake.answer = p => `QUOTE [1]: ${FACT}\nANSWER: The vet is Dr Okafor. [1]`;
    const { createUiServer } = await import('../src/server.js');
    const [port, mcpPort] = await twoFreePorts();
    const ui = createUiServer({ port, mcpPort, root });
    await new Promise<void>(r => ui.listen(port, '127.0.0.1', () => r()));
    const post = async (p: string, body: unknown) => { const r = await fetch(`http://127.0.0.1:${port}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${port}` }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json() as any }; };
    try {
      resetInteractive();
      const off = await post('/api/ask', { question: 'Who is my vet?' });
      expect(off.status).toBe(200);
      expect(off.json.passagesOnly).toBe(true);
      expect(off.json.hits.length).toBeGreaterThan(0);
      expect(JSON.stringify(off.json)).not.toContain('The vet is Dr Okafor. [1]');
      expect((await post('/api/answers/setting', { on: 'true' })).json.on).toBe(false);
      expect((await post('/api/answers/setting', { on: true })).status).toBe(409); // no list sent: nothing turned on (audit sec-1)
      const shown = (await post('/api/answers/preview', {})).json.apps.map((a: { id: string }) => a.id);
      expect((await post('/api/answers/setting', { on: true, confirmed: shown })).json.on).toBe(true);
      resetInteractive();
      const on = await post('/api/ask', { question: 'Who is my vet?' });
      expect(on.json.passagesOnly).toBeUndefined();
      expect(on.json.answer).toContain('Okafor');
      expect((await post('/api/answers/setting', { on: false })).json.on).toBe(false);
    } finally { await new Promise<void>(r => ui.close(() => r())); }
  });
  it('the page, with the setting off, says it finds notes and writes no answer; the switch carries the exact words; on, the page is the answering page', async () => {
    const view = (o: Partial<AskView> = {}): AskView => ({ reachable: true, endpointUrl: 'http://127.0.0.1:11434', endpointLocal: true, embedModel: 'm', notesModel: 'g', installed: [], loaded: [], chunks: 3, noted: 3, files: 3, lastRun: null, running: false, sampleLoaded: false, practice: false, sensitive: [], ...o });
    const offHtml = renderAsk(view(), 'n0nce');
    expect(offHtml).toContain(ON_DEVICE_ANSWERS_LABEL);
    expect(offHtml).toContain('Finds the notes and passages that match your question');
    expect(offHtml).not.toContain('Your own AI answers from your notes');
    const onHtml = renderAsk(view({ answersOn: true }), 'n0nce');
    expect(onHtml).toContain('Your own AI answers from your notes');
    const hit = { chunk: { id: 'c1', fileId: 'f1', title: 'Vet', heading: 'Vet', text: FACT, state: 'shareable', share: 'personal' }, spans: [], score: 0.9, keywordRank: 1, meaningRank: 1, meaning: 0.9, note: null };
    const pg = runPage(offHtml, { api: (p: string) => (p === '/api/ask' ? JSON.parse(JSON.stringify({ answer: 'NOT IN MY NOTES', notFound: true, passagesOnly: true, citations: [], hits: [hit], model: '', mode: 'hybrid', ms: 12, used: [] })) : {}) });
    await pg.el('ask').listeners.submit[0]({ preventDefault() {}, target: { q: { value: 'Who is my vet?' } } });
    await pg.settle();
    const shown = String(pg.el('answer').innerHTML);
    expect(shown).toContain('On-device answers are off, so no answer was written');
    expect(shown).toContain('Okafor');
    expect(shown).not.toContain('Answered by');
    expect(shown).not.toContain('did not find it');
  });
});

describe('the standby copy and the Advanced placement', () => {
  it('the standby copy offers the ask tool for a grant with answers only while the setting is on', async () => {
    const root = await vault('standby');
    const g = createGrant({ vendor: 'Old app', kinds: ['about', 'note'], shares: ['personal'], allowAnswers: true }, root).grant;
    const slots = [{ id: 'sb_aaaaaaaaaaaa', grantId: g.id, label: 'Phone', created: '2026-11-22T00:00:00Z' }];
    const off = buildPack(root, slots, [], { seq: 1 }).pack.slots[0];
    expect(off.answers).toBe(false);
    expect((off.offer as { answers?: boolean }).answers).toBe(false);
    setOnDeviceAnswers(true, root);
    const on = buildPack(root, slots, [], { seq: 2 }).pack.slots[0];
    expect(on.answers).toBe(true);
    expect((on.offer as { answers?: boolean }).answers).toBe(true);
  });
  it('the switch is drawn in a block that only the advanced view shows, with the exact words, and off unless the setting is on', () => {
    const view = (o: Partial<AskView> = {}): AskView => ({ reachable: true, endpointUrl: 'http://127.0.0.1:11434', endpointLocal: true, embedModel: 'm', notesModel: 'g', installed: [], loaded: [], chunks: 3, noted: 3, files: 3, lastRun: null, running: false, sampleLoaded: false, practice: false, sensitive: [], ...o });
    for (const o of [{}, { answersOn: true }]) {
      const html = renderAsk(view(o), 'n0nce');
      // An id on the block would let /ask#that-id show it in the simple view (the page's :target rule), so it has none.
      expect(html).toMatch(/<section class="card adv" data-setting="on-device-answers">/);
      expect(html).not.toContain('id="answers-card"');
      expect(html).not.toContain('on below');
      expect(html).toContain('On-device answers (experimental): a small model on this Mac writes answers; first blind run about 45 percent right; off unless you turn it on');
    }
    expect(renderAsk(view(), 'n0nce')).toContain('data-on="1">Turn on</button>');
    expect(renderAsk(view({ answersOn: true }), 'n0nce')).toContain('data-on="0">Turn off</button>');
  });
});

describe('a restore never turns on-device answers on', () => {
  const FAST = { t: 1, m: 8192, p: 1 };
  const PASS = 'a long backup passphrase';
  const plain = (tag: string, on: boolean) => {
    const r = fs.mkdtempSync(path.join(os.tmpdir(), `no-local-answers-${tag}-`));
    roots.push(r);
    addItem({ kind: 'note', text: FACT, share: 'personal' }, r);
    setOnDeviceAnswers(on, r);
    return r;
  };
  const fresh = (tag: string) => { const d = path.join(fs.mkdtempSync(path.join(os.tmpdir(), `no-local-answers-${tag}-`)), 'v'); roots.push(path.dirname(d)); return d; };
  it('a backup made with it on, restored beside a vault that has it off, leaves it off; a fresh machine stays off; both on stays on', () => {
    const made = plain('backup-on', true);
    expect(onDeviceAnswersOn(made)).toBe(true);
    const { blob } = makeBackup(made, PASS, { kdf: FAST });
    const now = plain('now-off', false);
    const a = fresh('restore-a');
    restoreBackup(blob, PASS, a, { current: now });
    expect(onDeviceAnswersOn(a)).toBe(false);
    const b = fresh('restore-b');
    restoreBackup(blob, PASS, b);
    expect(onDeviceAnswersOn(b)).toBe(false);
    const bothOn = plain('now-on', true);
    const c = fresh('restore-c');
    restoreBackup(blob, PASS, c, { current: bothOn });
    expect(onDeviceAnswersOn(c)).toBe(true);
    // The person who turned it on and off again and has no setting file now: also off.
    const none = fs.mkdtempSync(path.join(os.tmpdir(), 'no-local-answers-now-none-'));
    roots.push(none);
    addItem({ kind: 'note', text: FACT, share: 'personal' }, none);
    const d = fresh('restore-d');
    restoreBackup(blob, PASS, d, { current: none });
    expect(onDeviceAnswersOn(d)).toBe(false);
  });
});

describe('what an app is told while on-device answers are off', () => {
  it('get_offer reads answers false for an old grant while off, true while on; a grant that never had answers reads false either way', async () => {
    const root = await vault('offer');
    const old = createGrant({ vendor: 'Old app', kinds: ['about', 'note'], shares: ['personal'], allowAnswers: true }, root).grant;
    const never = createGrant({ vendor: 'Plain app', kinds: ['about', 'note'], shares: ['personal'] }, root).grant;
    const offer = async (g: Grant) => (await rpc(root, g, 'tools/call', { name: 'get_offer', arguments: {} })).result.structuredContent.offer.answers;
    expect(await offer(old)).toBe(false);
    expect(await offer(never)).toBe(false);
    setOnDeviceAnswers(true, root);
    expect(await offer(old)).toBe(true);
    expect(await offer(never)).toBe(false);
  });
  it('the setup text of an answers-only app says to use the ask tool only when it has one', async () => {
    const root = await vault('setup');
    const g = createGrant({ vendor: 'Panel', kinds: ['about'], shares: ['personal'], mode: 'answers', allowAnswers: true }, root).grant;
    const text = async () => String((await rpc(root, g, 'initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'x', version: '1' } })).result.instructions);
    expect(await text()).not.toContain('Use the ask tool');
    expect(await text()).toContain('request_proof');
    setOnDeviceAnswers(true, root);
    expect(await text()).toContain('Use the ask tool');
  });
  it('the demo\'s answers-only app asks for answers, and the demo route turns the setting on only in the practice vault', () => {
    const health = DEMO_APPS.find(a => a.name.startsWith('Health Coach'))!;
    expect(health.input('Health Coach (demo)').allowAnswers).toBe(true);
    expect(PRESETS.find(p => p.id === 'research')!.allowAnswers).toBe(false);
  });
});

describe('the setting file must be one Shrugbit wrote', () => {
  it('a link in its place, even to a file that says on, is off; an unreadable file is off', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'no-local-answers-link-'));
    roots.push(root);
    const elsewhere = path.join(root, 'elsewhere.json');
    fs.writeFileSync(elsewhere, '{"on":true}');
    fs.symlinkSync(elsewhere, settingFile(root));
    expect(onDeviceAnswersOn(root)).toBe(false);
    fs.rmSync(settingFile(root));
    fs.writeFileSync(settingFile(root), '{"on":true}');
    expect(onDeviceAnswersOn(root)).toBe(true);
    if (process.getuid?.() !== 0) {
      fs.chmodSync(settingFile(root), 0o000);
      expect(onDeviceAnswersOn(root)).toBe(false);
      fs.chmodSync(settingFile(root), 0o600);
    }
  });
});

describe('search with a model server on another machine, and what the Chest page says', () => {
  const SECRET_QUERY = 'Quillborne card 4539 5787 6362 1486';
  it('a model on another machine receives no search query at all, and the word search answers; a model on this Mac still gets the meaning search', async () => {
    const root = await vault('remote-search');
    // The person filed the note (so an app may read it) and the index covers it.
    for (const f of listContext(root)) updateItem(f.id, { silo: 'interests', siloBy: 'user' }, root);
    await buildIndex(root, { ep });
    const g = createGrant({ vendor: 'Reader', kinds: ['about', 'note'], shares: ['personal'], silos: ['interests'] }, root).grant;
    const search = async (q: string) => (await rpc(root, g, 'tools/call', { name: 'search', arguments: { query: q } })).result;
    const before = process.env.SHRUGBIT_OLLAMA_URL;
    const allowedBefore = process.env.SHRUGBIT_REMOTE_MODEL_OK;
    try {
      // Design E (930b110, stricter): a number the readable notes never say keeps the query from every model, this Mac's too.
      let n = fake.received.length;
      const guess = await search(`${SECRET_QUERY} vet`);
      expect(fake.received.slice(n).join('\n')).not.toContain('4539');
      expect(guess.isError).not.toBe(true);
      // A query of words still gets the meaning search from a model on this Mac (so the spy below listens to the right path).
      n = fake.received.length;
      const local = await search('Quillborne card vet');
      expect(fake.received.slice(n).join('\n')).toContain('Quillborne card');
      expect(local.isError).not.toBe(true);
      // The same server seen as another machine (0.0.0.0 is not this Mac's own name for itself): nothing of the query is sent.
      // The person has allowed a model server on another machine: without that the embedder would refuse it anyway, so this is the case that matters.
      process.env.SHRUGBIT_REMOTE_MODEL_OK = '1';
      process.env.SHRUGBIT_OLLAMA_URL = fake.url.replace('127.0.0.1', '0.0.0.0');
      n = fake.received.length;
      const remote = await search(`${SECRET_QUERY} vet`);
      await search('Who is my vet?');
      expect(fake.received.slice(n).join('\n')).not.toContain('Quillborne');
      expect(fake.received.slice(n).join('\n')).not.toContain('Who is my vet');
      expect(fake.received.length).toBe(n);
      expect(remote.structuredContent.mode).toBe('keyword');
      expect(remote.isError).not.toBe(true);
    } finally {
      if (before === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = before;
      if (allowedBefore === undefined) delete process.env.SHRUGBIT_REMOTE_MODEL_OK; else process.env.SHRUGBIT_REMOTE_MODEL_OK = allowedBefore;
    }
  });
  it('the Chest page says what is true: chest items are never indexed or sent to a model; a password in an ordinary note is not an Iron Chest item', () => {
    const html = renderChest('n0nce');
    expect(html).toContain('The chest items themselves are never indexed or sent to a model. A password you wrote in an ordinary note is protected by the sorter and by the gate that decides what an app may read, but it is not an Iron Chest item: it can still be indexed on this Mac.');
    expect(html).not.toContain('is held back like a password: never shared');
  });
});

describe('restore and the demo route follow the same rules as the app', () => {
  const FAST = { t: 1, m: 8192, p: 1 };
  const PASS = 'a long backup passphrase';
  const freshDir = (tag: string) => { const d = path.join(fs.mkdtempSync(path.join(os.tmpdir(), `no-local-answers-${tag}-`)), 'v'); roots.push(path.dirname(d)); return d; };
  const withNote = (tag: string) => { const r = fs.mkdtempSync(path.join(os.tmpdir(), `no-local-answers-${tag}-`)); roots.push(r); addItem({ kind: 'note', text: FACT, share: 'personal' }, r); return r; };
  it('a backup with it on, restored beside a current vault whose setting file is a link to a file that says on, stays off; so beside a locked vault', () => {
    const made = withNote('rs-made');
    setOnDeviceAnswers(true, made);
    const { blob } = makeBackup(made, PASS, { kdf: FAST });
    const linked = withNote('rs-link');
    const elsewhere = path.join(linked, 'elsewhere.json');
    fs.writeFileSync(elsewhere, '{"on":true}');
    fs.symlinkSync(elsewhere, settingFile(linked));
    expect(onDeviceAnswersOn(linked)).toBe(false);
    const a = freshDir('rs-a');
    restoreBackup(blob, PASS, a, { current: linked });
    expect(onDeviceAnswersOn(a)).toBe(false);
    const sealed = withNote('rs-locked');
    encryptVault(sealed, { keychain: false, passphrase: 'a sealed vault passphrase, long enough' });
    setOnDeviceAnswers(true, sealed);
    lock(sealed);
    const b = freshDir('rs-b');
    restoreBackup(blob, PASS, b, { current: sealed });
    expect(onDeviceAnswersOn(b)).toBe(false);
  });
  it('the demo route turns the setting on only in a vault with the practice marker, not in any other vault, and not on the environment variable alone; reset turns it off again', async () => {
    const net = await import('node:net');
    const freePort = (): Promise<number> => new Promise(res => { const t = net.createServer(); t.listen(0, '127.0.0.1', () => { const p = (t.address() as import('node:net').AddressInfo).port; t.close(() => res(p)); }); });
    const { createUiServer } = await import('../src/server.js');
    const envBefore = process.env.SHRUGBIT_PRACTICE;
    const run = async (root: string, env: string | undefined, calls: string[]) => {
      if (env === undefined) delete process.env.SHRUGBIT_PRACTICE; else process.env.SHRUGBIT_PRACTICE = env;
      const port = await freePort();
      const ui = createUiServer({ port, mcpPort: await freePort(), root });
      await new Promise<void>(r => ui.listen(port, '127.0.0.1', () => r()));
      const out: number[] = [];
      try {
        for (const p of calls) { const r = await fetch(`http://127.0.0.1:${port}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${port}` }, body: '{}' }); out.push(r.status); }
      } finally { await new Promise<void>(r => ui.close(() => r())); }
      return out;
    };
    try {
      // A vault that is not a practice vault: the route refuses, and the setting stays off.
      const plain = withNote('demo-plain');
      expect((await run(plain, undefined, ['/api/demo/apps']))[0]).toBe(409);
      expect(onDeviceAnswersOn(plain)).toBe(false);
      // The environment variable alone (the demo process) lets the route run but does not change the setting.
      const envOnly = withNote('demo-env');
      await run(envOnly, '1', ['/api/demo/apps']);
      expect(onDeviceAnswersOn(envOnly)).toBe(false);
      // A vault with the practice marker: the setting goes on for the demo, and reset turns it off again.
      const marked = withNote('demo-marked');
      fs.writeFileSync(path.join(marked, 'practice-vault.json'), '{"v":1}\n');
      await run(marked, undefined, ['/api/demo/apps']);
      expect(onDeviceAnswersOn(marked)).toBe(true);
      await run(marked, undefined, ['/api/demo/reset']);
      expect(onDeviceAnswersOn(marked)).toBe(false);
    } finally { if (envBefore === undefined) delete process.env.SHRUGBIT_PRACTICE; else process.env.SHRUGBIT_PRACTICE = envBefore; }
  });
});
