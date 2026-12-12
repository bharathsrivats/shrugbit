// Graded on what was stored, what an app's
// reads return through the MCP tools, and what the page's own routes answer. Sample notes, temp vaults, loopback only, no Keychain.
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
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { homePaths } from '../src/home.js';
import { encryptVault, readText, writeText } from '../src/secure/vault-fs.js';
import { createUiServer } from '../src/server.js';
import { setHelper, setHelperLocked } from '../src/connect/helper.js';
import { RULE_FILE, RULE_NOTE, commandHelperRule, grantHelperRule, helperRuleLive, helperRuleView, noteHelperCards, ruleThreshold, undoHelperRule } from '../src/connect/helper-rule.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { keepEnv } from './helpers/env.js';
import { freePort } from './helpers/ports.js';
import { strictOff } from './helpers/strict-off.js';

const MODEL = 'helper-test:14b';
const PASS = 'rule audit passphrase long enough to pass';
const restoreEnv = keepEnv(['SHRUGBIT_HELPER_DEFAULT', 'SHRUGBIT_OLLAMA_URL', 'SHRUGBIT_HELPER_MODEL', 'SHRUGBIT_REMOTE_MODEL_OK', 'SHRUGBIT_HELPER_TIMEOUT_MS']);
let fake: FakeOllama;
let root = '';
let server: http.Server;
let origin = '';
let appId = '';
let T: { garden: string; choir: string; debts: string };

beforeAll(async () => { fake = await startFakeOllama(['mxbai-embed-large:latest', MODEL]); });
afterAll(async () => { await fake.close(); restoreEnv(); });

async function setup(encrypted: boolean) {
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
  process.env.SHRUGBIT_HELPER_MODEL = MODEL;
  delete process.env.SHRUGBIT_REMOTE_MODEL_OK;
  fake.requests.length = 0;
  fake.helperTags = user => ({ fits: true, evidence: target(user) });
  fake.helperAlso = undefined;
  root = strictOff(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-rule-audit4-')));
  T = {
    garden: createTag({ name: 'Allotment', description: 'my vegetable plot and what grows there', silo: 'interests', examples: ['Sowed the broad beans in row three.', 'The plot needs weeding again.'] }, root).id,
    choir: createTag({ name: 'Choir', description: 'rehearsals and concerts of the choir', silo: 'interests', examples: ['Rehearsal moved to Thursday.', 'We sing the Faure in March.'] }, root).id,
    debts: createTag({ name: 'Debts', description: 'what I owe and to whom', silo: 'money', examples: ['Owe Halvard two hundred.', 'The loan ends in May.'] }, root).id,
  };
  const app = createGrant({ vendor: 'Plot planner', kinds: ['note'], shares: ['personal'] }, root).grant;
  updateGrantScope(app.id, compileWhitelist([T.garden, T.choir], root), root);
  appId = app.id;
  if (encrypted) encryptVault(root, { keychain: false, passphrase: PASS });
  const port = await freePort();
  origin = `http://127.0.0.1:${port}`;
  server = createUiServer({ port, mcpPort: port + 1, root });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  setHelper(true, root);
}
afterEach(() => { server?.close(); resetRateLimits(); fs.rmSync(root, { recursive: true, force: true }); });

const target = (q: string) => /TARGET sentence: (.*)/.exec(q)?.[1] ?? '';
const post = async (p: string, body: unknown) => { const r = await fetch(`${origin}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json() as any }; };
const spanOf = (id: string, text: string) => analyzeVault(root).find(a => a.file.id === id)!.spans.find(s => s.text.includes(text))!;
const rpc = async (name: string, args: Record<string, unknown>) => { resetRateLimits(); return JSON.stringify(await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { root, grant: loadGrants(root).find(g => g.id === appId)!, surface: 'mcp-http' } as never)); };
const appReads = async () => `${await rpc('search', { query: '' })}\n${await rpc('search', { query: 'sowed plot' })}\n${await rpc('get_context', {})}`;
const ruleFile = () => path.join(homePaths(root).root, RULE_FILE);
const answered = (n = 1000, level = 2) => noteHelperCards(root, Array.from({ length: n }, () => ({ level, right: true })));
const pass = async () => (await post('/api/helper/run', { limit: 50 })).json;

/** A note of waiting lines, each with the allotment tag first; `ctx` gives a line the guesses read with the sentences before it. */
function note(lines: Array<{ text: string; ctx?: string[] }>, title: string) {
  const f = addItem({ kind: 'note', title, text: lines.map(l => l.text).join('\n'), share: 'personal' }, root);
  const spans = lines.map(l => spanOf(f.id, l.text));
  recordModel(root, f.id, spans.map(sp => ({ key: sp.key, silo: 'interests' as never, sub: 'hobbies', flag: 'ok' as const, margin: 0.5, alts: ['interests/hobbies', 'interests/media'] })), { model: 'embed:test', prompt: 'embed-v1' });
  recordTags(root, f.id, lines.map((l, i) => ({ key: spans[i].key, tag: null, top: [T.garden, T.choir], margin: 0.01, second: 0.3, ...(l.ctx ? { ctxTop: l.ctx } : {}) })), `sig-${f.id}`);
  return { fileId: f.id, keys: spans.map(s => s.key) };
}

describe('finding 6: a line marked for its own card never rides with another line', () => {
  beforeEach(() => setup(true));

  it('a line of a note whose guesses read with the line before include a locked-area tag is neither approved by the rule nor in bulk, though it shares a card-mate with a clean line', async () => {
    answered();
    grantHelperRule(T.garden, root);
    // The locked-areas switch: the helper is asked about a line that shows a sign of a private area, and its suggestion is for its own card.
    setHelperLocked(true, root);
    // CLEAN-1 has no sign of a private area; SIGN-1 has a money tag among the guesses read with the line before it.
    const n = note([{ text: 'CLEAN-1 Sowed the beetroot.' }, { text: 'SIGN-1 Sowed the seed Orla paid for.', ctx: [T.garden, T.choir, T.debts] }], 'Plot week');
    const solo = note([{ text: 'SOLO-1 Sowed the spinach.' }], 'Plot day');
    await pass();
    expect(spanOf(solo.fileId, 'SOLO-1').user?.tags, 'the control: the rule approves a clean line').toEqual([T.garden]);
    expect(spanOf(n.fileId, 'SIGN-1').user, 'the marked line was approved through its card-mate').toBeNull();
    expect(await appReads()).not.toContain('SIGN-1');
    // Its own card, marked for its own card; never inside another line's card.
    const items = (await post('/api/review/list', { limit: 100 })).json.items as Array<{ key: string; lines?: Array<{ key: string }>; suggest?: { noBulk?: boolean } }>;
    for (const it of items) if (it.key !== n.keys[1]) expect((it.lines ?? []).map(l => l.key), 'rides on another line\'s card').not.toContain(n.keys[1]);
    // Never in a column approved at once, and the page's "Approve ticked" files nothing for it.
    const cols = (await post('/api/review/grid', {})).json.columns as Array<{ approve: boolean; lines: Array<{ key: string }> }>;
    expect(cols.filter(c => c.approve).flatMap(c => c.lines).map(l => l.key)).not.toContain(n.keys[1]);
    expect((await post('/api/review/decide-batch', { lines: [{ fileId: n.fileId, key: n.keys[1] }], suggested: T.garden })).json.filed).toBe(0);
    expect(spanOf(n.fileId, 'SIGN-1').user).toBeNull();
  });

  it('the same words in two notes: the copy that shows a sign of a private area is never filed in bulk with the other', async () => {
    setHelperLocked(true, root);
    const a = note([{ text: 'TWIN-1 Sowed the peas by the shed.' }], 'Plot A');
    const b = note([{ text: 'TWIN-1 Sowed the peas by the shed.', ctx: [T.garden, T.choir, T.debts] }], 'Plot B');
    await pass();
    const cols = (await post('/api/review/grid', {})).json.columns as Array<{ approve: boolean; lines: Array<{ fileId: string; key: string }> }>;
    const bulk = cols.filter(c => c.approve).flatMap(c => c.lines).map(l => `${l.fileId}|${l.key}`);
    expect(bulk).not.toContain(`${b.fileId}|${b.keys[0]}`);
    expect((await post('/api/review/decide-batch', { lines: [{ fileId: a.fileId, key: a.keys[0] }, { fileId: b.fileId, key: b.keys[0] }], suggested: T.garden })).json.filed).toBe(0);
    expect(spanOf(b.fileId, 'TWIN-1').user).toBeNull();
  });
});

describe('finding 7: a level is certified only by its own answers too', () => {
  it('many clean answers at a stricter level never certify a looser level whose own answers are mostly wrong', () => {
    const t = (c: Array<[number, number]>) => ruleThreshold(c, 0.01);
    expect(t([[0, 0], [0, 0], [0, 0], [20, 10], [2000, 0]]), 'level 4: 10 of 20 wrong').toBe(5);
    expect(t([[0, 0], [0, 0], [40, 20], [0, 0], [2000, 0]]), 'level 3: 20 of 40 wrong, nothing at 4').toBe(5);
    expect(t([[100, 60], [0, 0], [0, 0], [0, 0], [2000, 0]]), 'level 1: 60 of 100 wrong').toBe(5);
    expect(t([[0, 0], [0, 0], [5000, 0], [20, 10], [2000, 0]]), 'a clean level below a bad one is not reached through it').toBe(5);
    expect(t([[0, 0], [0, 0], [0, 0], [30, 0], [2000, 0]]), 'level 4 clean but too few of its own').toBe(5);
    // The controls: a level with enough clean answers of its own is still certified.
    expect(t([[0, 0], [0, 0], [0, 0], [600, 0], [2000, 0]])).toBe(4);
    expect(t([[0, 0], [600, 0], [0, 0], [0, 0], [0, 0]])).toBe(2);
  });
});

describe('finding 8: the rule needs an encrypted vault, and its counts are sealed with the grant', () => {
  it('in a vault without encryption the rule cannot be granted, by the function, the page or the command, and says why', async () => {
    await setup(false);
    answered();
    expect(() => grantHelperRule(T.garden, root)).toThrow(/needs an encrypted vault: turn on encryption first/);
    const r = await post('/api/helper/rule', { tag: T.garden, on: true });
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(r.json)).toMatch(/needs an encrypted vault: turn on encryption first/);
    const c = await commandHelperRule(true, 'Allotment', { tty: true, ask: async () => 'yes' }, root);
    expect(c.ok).toBe(false);
    expect(c.message).toMatch(/needs an encrypted vault: turn on encryption first/);
    expect(helperRuleLive(root)(T.garden)).toBeNull();
    const w = note([{ text: 'PLAIN-1 Sowed the leeks.' }], 'Plain plot');
    await pass();
    expect(spanOf(w.fileId, 'PLAIN-1').user).toBeNull();
  });

  it('counts written in beside a real grant are not believed: the whole store reads as no rule', async () => {
    await setup(true);
    grantHelperRule(T.garden, root);
    expect(helperRuleLive(root)(T.garden), 'the control').not.toBeNull();
    // A writer with the vault open (sealed at the file level, a well-formed store) adds clean answers it never had.
    const s = JSON.parse(readText(ruleFile()));
    s.cal = [[0, 0], [5000, 0], [0, 0], [0, 0], [0, 0]];
    writeText(ruleFile(), JSON.stringify(s));
    expect(helperRuleView(root).answered.cards).toBe(0);
    expect(helperRuleLive(root)(T.garden)).toBeNull();
    const w = note([{ text: 'FORGED-CAL-1 Sowed the kale.' }], 'Forged plot');
    await pass();
    expect(spanOf(w.fileId, 'FORGED-CAL-1').user).toBeNull();
    expect(await appReads()).not.toContain('FORGED-CAL-1');
  });

  it('a sentence taken out of the never list by hand is still never approved again', async () => {
    await setup(true);
    answered();
    grantHelperRule(T.garden, root);
    const w = note([{ text: 'NEVER-1 Sowed the chard.' }], 'Never plot');
    await pass();
    expect(spanOf(w.fileId, 'NEVER-1').user?.tags).toEqual([T.garden]);
    expect(undoHelperRule(w.fileId, w.keys[0], root)).toBe(true);
    const s = JSON.parse(readText(ruleFile()));
    s.never = [];
    s.recent = [];
    writeText(ruleFile(), JSON.stringify(s));
    await pass();
    expect(spanOf(w.fileId, 'NEVER-1').user).toBeNull();
  });
});

describe('finding 9: what the note says it counts', () => {
  beforeEach(() => setup(true));

  it('the note says it counts approvals you did not undo or change', () => {
    expect(RULE_NOTE).toContain('approvals you did not undo or change');
  });

  it('an approval of the rule that the person changed on the Review page counts as a wrong card', async () => {
    answered(470);
    grantHelperRule(T.garden, root);
    const w = note([{ text: 'CHANGED-1 Sowed the onions.' }], 'Changed plot');
    await pass();
    expect(spanOf(w.fileId, 'CHANGED-1').user?.tags).toEqual([T.garden]);
    expect((await post('/api/review/decide', { fileId: w.fileId, key: w.keys[0], hold: true })).status).toBe(200);
    note([{ text: 'CHANGED-2 Sowed the garlic.' }], 'Changed plot 2');
    await pass();
    expect(helperRuleView(root).answered).toEqual({ cards: 471, wrong: 1 });
    // Counted once only.
    await pass();
    expect(helperRuleView(root).answered).toEqual({ cards: 471, wrong: 1 });
  });
});
