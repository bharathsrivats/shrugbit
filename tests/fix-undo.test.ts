// Four ways an owner's take-back did not hold, each graded by what an app reads afterwards, through the real routes and
// the app's own read (handleMcp), on sample data, in a scratch vault, on loopback ports 3930-3939:
// F1 Undo of "Looks right" while the note is in the Trash, then Put back: the app must not read the line;
// F2 a standing-rule approval undone after Put back under another name: the app must not read the line;
// F3 a line kept private, copied into a new note by an import: one "Looks right" must not file the copy;
// F4 5,001 later entries in the person's log: the confirmation is still listed and its Undo still works.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { addItem } from '../src/context/vault.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordModel, recordTags } from '../src/sentinel/state.js';
import { createGrant, loadGrants, updateGrantScope } from '../src/connect/grants.js';
import { compileWhitelist, createTag, setStrictFiling } from '../src/context/tags.js';
import { appendAccess } from '../src/connect/ledger.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { createUiServer } from '../src/server.js';
import { readLocalKey, localCookieName } from '../src/secure/local-key.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { setHelper } from '../src/connect/helper.js';
import { noteHelperCards } from '../src/connect/helper-rule.js';
import type { Silo } from '../src/context/silo.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { ownOriginOf } from './helpers/own-host-open.js';

const STYLE = 'I like short answers with a Tamberlow checklist at the end.';
const WORK = 'I lead the Quarrowind migration at work and we ship on Thursdays.';
const LEARN = 'I am learning the Brannoway notation on weekday evenings.';
const MODEL: Array<[string, Silo, string]> = [[STYLE, 'style', 'answers'], [WORK, 'work', 'projects'], [LEARN, 'learning', 'skills']];

// Ports 3930-3939 only, one pair per server, never reused within the run.
let nextPort = 3930;
const takePorts = (): [number, number] => { const p = nextPort; nextPort += 2; if (nextPort > 3940) throw new Error('out of the 3930-3939 range'); return [p, p + 1]; };

let root = '';
let ui: http.Server | null = null;
let fake: FakeOllama | null = null;
const env = { url: process.env.SHRUGBIT_OLLAMA_URL, helper: process.env.SHRUGBIT_HELPER_MODEL, check: process.env.SHRUGBIT_OLLAMA_APP_CHECK };
afterEach(async () => {
  if (ui) { ui.closeAllConnections(); ui.close(); ui = null; }
  if (fake) { await fake.close(); fake = null; }
  for (const [k, v] of [['SHRUGBIT_OLLAMA_URL', env.url], ['SHRUGBIT_HELPER_MODEL', env.helper], ['SHRUGBIT_OLLAMA_APP_CHECK', env.check]] as const) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  if (root) fs.rmSync(root, { recursive: true, force: true });
  root = '';
});

/** The person's own page: a vault, a server with the local key, an import of MODEL saved for apps, the model's areas recorded. */
async function confirmVault() {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-fix-undo-'));
  fake = await startFakeOllama();
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
  const [port, mcpPort] = takePorts();
  ui = createUiServer({ port, mcpPort, root, localAuth: true });
  await new Promise<void>(r => ui!.listen(port, '127.0.0.1', () => r()));
  const origin = ownOriginOf(root, port);
  const cookie = `${localCookieName(port)}=${readLocalKey(root)}`;
  const owner = async (p: string, body: unknown = {}) => { const r = await fetch(`${origin}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: cookie, Connection: 'close' }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json() as any }; };
  const importLines = async (lines: string[], file?: string) => {
    const pv = await owner('/api/import/preview', file ? { files: [{ name: file, b64: Buffer.from(`${lines.join('\n')}\n`).toString('base64') }] } : { text: lines.join('\n') });
    expect(pv.status).toBe(200);
    const cm = await owner('/api/import/commit', { token: pv.json.token, share: 'personal' });
    expect(cm.status).toBe(200);
    for (const a of analyzeVault(root)) {
      const items = a.spans.filter(s => !s.model).flatMap(s => MODEL.filter(m => m[0] === s.text).map(([, silo, sub]) => ({ key: s.key, silo, sub, flag: 'ok' as const, margin: 0.9 })));
      if (items.length) recordModel(root, a.file.id, items, { model: 'embed:test', prompt: 'embed-v1' });
    }
    expect((await owner('/api/silo/start')).status).toBe(200);
    for (let i = 0; i < 200; i++) { const s = (await owner('/api/silo/status')).json; if (!s.running) return; await new Promise(r => setTimeout(r, 50)); }
    throw new Error('sorting did not finish');
  };
  await importLines(MODEL.map(m => m[0]));
  const app = createGrant({ vendor: 'Style app', kinds: ['note', 'about', 'memory', 'preference'], shares: ['personal'], silos: ['style', 'learning'], days: 30 }, root).grant;
  const reads = async () => {
    resetRateLimits();
    const r = JSON.stringify(await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_context', arguments: {} } }, { grant: loadGrants(root).find(g => g.id === app.id)!, root, surface: 'mcp-http' }));
    expect(r, 'a real read, not an error').not.toContain('Unauthorized');
    return r;
  };
  const span = (text: string) => analyzeVault(root).flatMap(a => a.spans.map(s => ({ ...s, fileId: a.file.id }))).filter(s => s.text === text);
  return { owner, reads, span, importLines };
}

describe('Undo of "Looks right" reaches a note in the Trash', () => {
  it('confirm, Trash, Undo, Put back: the app does not read the line', async () => {
    const { owner, reads, span } = await confirmVault();
    expect(await reads(), 'control: a model-placed line waits').not.toContain('Tamberlow');
    const style = (await owner('/api/import/sorted', { area: 'style' })).json.areas[0];
    const c = await owner('/api/import/confirm-area', { area: 'style', sig: style.sig });
    expect(c.status).toBe(200);
    expect(await reads(), 'control: the confirmed line is read').toContain('Tamberlow');
    const fileId = span(STYLE)[0].fileId;
    const t = await owner('/api/me/trash', { id: fileId });
    expect(t.status).toBe(200);
    // Every line of that tap is in the Trash: the confirmation is still offered for undo, and Undo takes it back.
    const listed = (await owner('/api/import/confirmed')).json.items;
    expect(listed.map((x: any) => [x.area, x.at, x.count])).toEqual([['style', c.json.at, 1]]);
    const u = await owner('/api/import/confirm-undo', { area: 'style', at: c.json.at });
    expect(u.status, JSON.stringify(u.json)).toBe(200);
    expect(u.json.undone).toBe(1);
    const name = (await owner('/api/tidy/list')).json.trash[0].name;
    expect((await owner('/api/trash/restore', { name })).status).toBe(200);
    expect(span(STYLE)[0].user?.area, 'the line is not filed by that tap any more').toBeUndefined();
    expect(await reads(), 'Put back after Undo gives the app nothing').not.toContain('Tamberlow');
  }, 60_000);
});

describe('Undo of "Looks right" is not pushed out by later log entries', () => {
  it('after 5,001 app entries the confirmation is listed and Undo still takes it back', async () => {
    const { owner, reads } = await confirmVault();
    const style = (await owner('/api/import/sorted', { area: 'style' })).json.areas[0];
    const c = await owner('/api/import/confirm-area', { area: 'style', sig: style.sig });
    expect(c.status).toBe(200);
    expect(await reads()).toContain('Tamberlow');
    for (let i = 0; i < 5001; i++) appendAccess({ grantId: 'g-simulated', vendor: 'Busy app', surface: 'mcp-http', action: 'get_context', ids: [], bytes: 10, outcome: 'ok' }, root);
    const listed = (await owner('/api/import/confirmed')).json.items;
    expect(listed.map((x: any) => x.at)).toEqual([c.json.at]);
    const u = await owner('/api/import/confirm-undo', { area: 'style', at: c.json.at });
    expect(u.status, JSON.stringify(u.json)).toBe(200);
    expect(await reads()).not.toContain('Tamberlow');
  }, 120_000);
});

describe('A line kept private is not filed again through a copy in a new note', () => {
  it('keep private, import the same words again, "Looks right": the copy is not offered and the app does not read it', async () => {
    const { owner, reads, span, importLines } = await confirmVault();
    const first = span(LEARN)[0];
    expect((await owner('/api/review/decide', { fileId: first.fileId, key: first.key, hold: true })).status).toBe(200);
    await importLines([LEARN, 'I read Pellacombe essays before bed.'], 'context.md');
    const copies = span(LEARN);
    expect(copies.length, 'control: the import made a second copy in another note').toBe(2);
    const copy = copies.find(s => s.fileId !== first.fileId)!;
    expect(copy.user, 'control: the copy has no decision of its own').toBeNull();
    const offer = (await owner('/api/import/sorted')).json;
    expect(JSON.stringify(offer), 'the kept-private words are not offered').not.toContain('Brannoway');
    const learning = offer.areas.find((a: any) => a.area === 'learning');
    if (learning) expect((await owner('/api/import/confirm-area', { area: 'learning', sig: learning.sig })).status).toBe(200);
    expect(await reads()).not.toContain('Brannoway');
  }, 60_000);
});

describe('A standing-rule Undo after Put back under another name', () => {
  it('approve, Trash, the title taken, Put back as another name, Undo: the app does not read the line', async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-fix-undo-rule-'));
    fake = await startFakeOllama(['mxbai-embed-large:latest', 'helper-test:14b']);
    process.env.SHRUGBIT_OLLAMA_URL = fake.url; process.env.SHRUGBIT_HELPER_MODEL = 'helper-test:14b'; process.env.SHRUGBIT_OLLAMA_APP_CHECK = 'off';
    fake.helperTags = (u: string) => ({ fits: true, evidence: /TARGET sentence: (.*)/.exec(u)?.[1] ?? '' });
    setStrictFiling(false, root);
    const T = createTag({ name: 'Allotment', description: 'my vegetable plot and what grows there', silo: 'interests', examples: ['Sowed the broad beans in row three.', 'The plot needs weeding again.'] }, root).id;
    const app = createGrant({ vendor: 'Plot planner', kinds: ['note'], shares: ['personal'] }, root).grant;
    updateGrantScope(app.id, compileWhitelist([T], root), root);
    encryptVault(root, { keychain: false, passphrase: 'helper rule passphrase long enough to pass' });
    const [port, mcpPort] = takePorts();
    ui = createUiServer({ port, mcpPort, root });
    await new Promise<void>(r => ui!.listen(port, '127.0.0.1', () => r()));
    const origin = `http://127.0.0.1:${port}`;
    setHelper(true, root);
    noteHelperCards(root, Array.from({ length: 500 }, () => ({ level: 2, right: true })));
    const post = async (p: string, body: unknown = {}) => { const r = await fetch(`${origin}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, Connection: 'close' }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json() as any }; };
    const rpc = async (name: string, args: unknown) => { resetRateLimits(); return JSON.stringify(await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { root, grant: loadGrants(root).find(g => g.id === app.id)!, surface: 'mcp-http' })); };
    const reads = async () => (await rpc('get_context', {})).includes('Quorlmint') || (await rpc('search', { query: 'sowed parsnips' })).includes('Quorlmint');
    expect((await post('/api/helper/rule', { tag: T, on: true })).status).toBe(200);
    const text = 'Sowed the Quorlmint parsnips.';
    const f = addItem({ kind: 'note', title: 'Garden list', text, share: 'personal' }, root);
    const sp = analyzeVault(root).find(a => a.file.id === f.id)!.spans.find(s => s.text === text)!;
    recordModel(root, f.id, [{ key: sp.key, silo: 'interests', sub: 'hobbies', flag: 'ok', margin: 0.5, alts: ['interests/hobbies', 'interests/media'] }], { model: 'embed:test', prompt: 'embed-v1' });
    recordTags(root, f.id, [{ key: sp.key, tag: null, top: [T], margin: 0.01, second: 0.3 }], `sig-${f.id}`);
    await post('/api/helper/run', { limit: 50 });
    expect(await reads(), 'control: the rule approved the line and the app reads it').toBe(true);
    expect((await post('/api/me/trash', { id: f.id })).status).toBe(200);
    const other = addItem({ kind: 'note', title: 'Garden list', text: 'Buy twine.', share: 'personal' }, root).id;
    expect(other, 'control: the new note took the old name').toBe(f.id);
    const name = (await post('/api/tidy/list')).json.trash[0].name;
    const back = (await post('/api/trash/restore', { name })).json.id;
    expect(back, 'control: Put back under another name').not.toBe(f.id);
    expect(await reads(), 'control: the carried approval is read before the Undo').toBe(true);
    const recent = ((await post('/api/review/list')).json.helper?.rule?.recent ?? []) as any[];
    expect(recent.length).toBe(1);
    expect(recent[0].fileId, 'the rule list names the line where the filing now is').toBe(back);
    expect((await post('/api/helper/rule-undo', { fileId: recent[0].fileId, key: recent[0].key })).status).toBe(200);
    expect(await reads(), 'Undo takes the line back from the app').toBe(false);
    // The rule never approves it again under its new name.
    await post('/api/helper/run', { limit: 50 });
    expect(await reads()).toBe(false);
  }, 60_000);
});
