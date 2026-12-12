// The standing rule a person grants per tag. Graded on what an app's
// reads return (the MCP tools, through the real handler), what was stored, what the decisions log holds and what the page's own
// routes answer. Sample notes, a temp vault, loopback only.
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import type http from 'node:http';
import { addItem } from '../src/context/vault.js';
import { compileWhitelist, createTag } from '../src/context/tags.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordModel, recordTags, sentinelPaths } from '../src/sentinel/state.js';
import { readChain } from '../src/sentinel/chain.js';
import { createGrant, loadGrants, updateGrantScope } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { planStrictRestore } from '../src/vault/restore-strict.js';
import { homePaths } from '../src/home.js';
import { encryptVault, readText, writeText } from '../src/secure/vault-fs.js';
import { createUiServer } from '../src/server.js';
import { helperRun, helperStored, setHelper, setHelperLocked } from '../src/connect/helper.js';
import { RULE_BOUNDS, RULE_DAYS, RULE_DEFAULT_BOUND, RULE_FILE, RULE_LEVELS, RULE_LOG, RULE_PAUSE_AT, RULE_PAUSE_WINDOW, approveByHelperRule, commandHelperRule, endHelperRule, grantHelperRule, helperRuleLive, helperRuleView, noteHelperCards, ruleLevel, ruleThreshold, undoHelperRule, upperLimit } from '../src/connect/helper-rule.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { renderTags } from '../src/ui/tags.js';
import { runPage } from './helpers/page-vm.js';
import { keepEnv } from './helpers/env.js';
import { freePort } from './helpers/ports.js';
import { strictOff } from './helpers/strict-off.js';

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
  fake.helperTags = user => ({ fits: true, evidence: target(user) });
  fake.helperAlso = undefined;
  fake.fail.chat = false;
  root = strictOff(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-helper-rule-')));
  T = {
    garden: createTag({ name: 'Allotment', description: 'my vegetable plot and what grows there', silo: 'interests', examples: ['Sowed the broad beans in row three.', 'The plot needs weeding again.'] }, root).id,
    choir: createTag({ name: 'Choir', description: 'rehearsals and concerts of the choir', silo: 'interests', examples: ['Rehearsal moved to Thursday.', 'We sing the Faure in March.'] }, root).id,
    debts: createTag({ name: 'Debts', description: 'what I owe and to whom', silo: 'money', examples: ['Owe Halvard two hundred.', 'The loan ends in May.'] }, root).id,
  };
  const app = createGrant({ vendor: 'Plot planner', kinds: ['note'], shares: ['personal'] }, root).grant;
  updateGrantScope(app.id, compileWhitelist([T.garden, T.choir], root), root);
  appId = app.id;
  // The rule is granted only in an encrypted vault.
  encryptVault(root, { keychain: false, passphrase: 'helper rule passphrase long enough to pass' });
  const port = await freePort();
  origin = `http://127.0.0.1:${port}`;
  server = createUiServer({ port, mcpPort: port + 1, root });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  setHelper(true, root);
  answered();
});
afterEach(() => { server.close(); resetRateLimits(); fs.rmSync(root, { recursive: true, force: true }); });

const target = (q: string) => /TARGET sentence: (.*)/.exec(q)?.[1] ?? '';
const post = async (p: string, body: unknown, headers: Record<string, string> = {}) => { const r = await fetch(`${origin}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, ...headers }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json() as any }; };
const spanOf = (id: string, text: string) => analyzeVault(root).find(a => a.file.id === id)!.spans.find(s => s.text.includes(text))!;
// What the app gets, through the MCP tools themselves.
const rpc = async (name: string, args: Record<string, unknown>) => { resetRateLimits(); return JSON.stringify(await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { root, grant: loadGrants(root).find(g => g.id === appId)!, surface: 'mcp-http' } as never)); };
const appReads = async () => `${await rpc('search', { query: '' })}\n${await rpc('search', { query: 'sowed plot' })}\n${await rpc('get_context', {})}`;
const logged = (type: string) => readChain<Record<string, unknown>>(sentinelPaths(root).decisions).entries.filter(e => e.type === type);
const ruleFile = () => path.join(homePaths(root).root, RULE_FILE);
/** The rule's store as Shrugbit reads it (sealed with the vault). */
const ruleStore = () => JSON.parse(readText(ruleFile()));
let n = 0;
/** One sentence in a note of its own, waiting, with the allotment tag as the sorter's first guess. */
function waiting(text: string, top?: string[]) {
  const f = addItem({ kind: 'note', title: `List ${++n}`, text, share: 'personal' }, root);
  const sp = spanOf(f.id, text);
  recordModel(root, f.id, [{ key: sp.key, silo: 'interests' as never, sub: 'hobbies', flag: 'ok' as const, margin: 0.5, alts: ['interests/hobbies', 'interests/media'] }], { model: 'embed:test', prompt: 'embed-v1' });
  recordTags(root, f.id, [{ key: sp.key, tag: null, top: top ?? [T.garden, T.choir], margin: 0.01, second: 0.3 }], `sig-${f.id}`);
  return { fileId: f.id, key: sp.key };
}
/** The person's own answers so far, as the calibration needs them: `n` helper cards approved as suggested at the test cards' level (2), none wrong. */
const answered = (n = 500, level = 2) => noteHelperCards(root, Array.from({ length: n }, () => ({ level, right: true })));
/** The page's own button: one helper pass, then the standing rules. */
const pass = async () => (await post('/api/helper/run', { limit: 50 })).json;

describe('the standing rule: off unless the person grants it', () => {
  it('with no rule, an agreement delivers nothing (the app reads through the MCP tools)', async () => {
    waiting('NORULE-1 Sowed the carrots.');
    const r = await pass();
    expect(r.offered).toBe(1);
    expect(helperStored(root)).toBe(1);
    expect(await appReads()).not.toContain('NORULE-1');
    expect(helperRuleView(root).tags.map(t => t.on)).toEqual([false, false]);
    expect(logged(RULE_LOG.approve)).toEqual([]);
  });

  it('granted on the page: an agreement made afterwards is approved, reaches the app, is logged and listed, and one tap takes it back for good', async () => {
    const before = waiting('OLD-1 Sowed the leeks.');
    await pass();                                                   // agreed before the grant
    const g = await post('/api/helper/rule', { tag: T.garden, on: true });
    expect(g.status).toBe(200);
    expect(g.json.rule.tags.find((t: { id: string }) => t.id === T.garden)).toMatchObject({ on: true, paused: false });
    expect(logged(RULE_LOG.grant).map(e => e.data.tag)).toEqual([T.garden]);
    const after = waiting('NEW-1 Sowed the parsnips.');
    const other = waiting('CHOIR-1 Sang the Faure.', [T.choir, T.garden]);   // a tag with no rule
    await pass();
    const reads = await appReads();
    expect(reads, 'approved by the rule').toContain('NEW-1');
    expect(reads, 'agreed before the grant: still waits').not.toContain('OLD-1');
    expect(reads, 'another tag: still waits').not.toContain('CHOIR-1');
    expect(spanOf(after.fileId, 'NEW-1').user?.tags).toEqual([T.garden]);
    expect(spanOf(before.fileId, 'OLD-1').user).toBeNull();
    expect(spanOf(other.fileId, 'CHOIR-1').user).toBeNull();
    // Logged by key, never by words; listed with its words for the person.
    expect(logged(RULE_LOG.approve).map(e => e.data)).toEqual([{ tag: T.garden, fileId: after.fileId, key: after.key }]);
    expect(JSON.stringify(logged(RULE_LOG.approve))).not.toContain('parsnips');
    const view = (await post('/api/tags/list', {})).json.helper ?? (await post('/api/review/list', {})).json.helper;
    expect(view.rule.recent).toEqual([expect.objectContaining({ fileId: after.fileId, key: after.key, tag: T.garden, name: 'Allotment', text: 'NEW-1 Sowed the parsnips.' })]);
    // Undo: the page's own route.
    expect((await post('/api/helper/rule-undo', { fileId: after.fileId, key: after.key })).status).toBe(200);
    expect(await appReads()).not.toContain('NEW-1');
    expect(spanOf(after.fileId, 'NEW-1').user).toBeNull();
    expect(logged(RULE_LOG.undo).map(e => e.data)).toEqual([{ tag: T.garden, fileId: after.fileId, key: after.key }]);
    expect((await post('/api/helper/rule-undo', { fileId: after.fileId, key: after.key })).status).toBe(404);
    // Never approved again by the rule, however often the helper passes.
    await pass(); await pass();
    expect(await appReads()).not.toContain('NEW-1');
    expect(logged(RULE_LOG.approve).length).toBe(1);
  });

  it('a sentence with a second subject is never approved (the two-topic guard comes first)', async () => {
    grantHelperRule(T.garden, root);
    waiting('TWO-1 Sowed the carrots before choir.');
    waiting('ONE-1 Sowed the beans.');
    fake.helperAlso = user => (target(user).startsWith('TWO-1') ? { mentions: [T.garden, T.choir] } : { mentions: [T.garden] });
    await pass();
    const reads = await appReads();
    expect(reads).not.toContain('TWO-1');
    expect(reads, 'the control').toContain('ONE-1');
  });

  it('never for a tag in a locked area or a built-in tag, by the page, the function or the command, whatever the locked-areas switch says', async () => {
    setHelperLocked(true, root);
    for (const tag of [T.debts, 'family', 'medical', 'no-such-tag']) {
      expect((await post('/api/helper/rule', { tag, on: true })).status, tag).toBeGreaterThanOrEqual(400);
      expect(() => grantHelperRule(tag, root), tag).toThrow();
    }
    const r = await commandHelperRule(true, 'Debts', { tty: true, ask: async () => 'yes' }, root);
    expect(r.ok).toBe(false);
    expect(fs.existsSync(ruleFile()) ? ruleStore().grants : {}).toEqual({});
    // A money line with an agreement under the locked-areas switch is offered, never approved.
    const w = waiting('DEBT-1 Owe the society for the seed order.', [T.debts, T.garden]);
    await pass();
    expect(spanOf(w.fileId, 'DEBT-1').user).toBeNull();
    expect(logged(RULE_LOG.approve)).toEqual([]);
  });

  it('only the person: an app\'s key cannot grant or undo, and the command needs a typed yes at a terminal', async () => {
    const withKey = await post('/api/helper/rule', { tag: T.garden, on: true }, { Authorization: 'Bearer some-app-key' });
    expect(withKey.status).toBe(403);
    expect((await post('/api/helper/rule-undo', { fileId: 'x', key: 'y' }, { Authorization: 'Bearer some-app-key' })).status).toBe(403);
    expect(helperRuleLive(root)(T.garden)).toBeNull();
    // No MCP tool names it.
    const tools = JSON.stringify(await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }, { root, grant: loadGrants(root).find(g => g.id === appId)!, surface: 'mcp-http' } as never));
    expect(tools).not.toMatch(/standing|helper.rule|approve.*for me/i);
    expect((await commandHelperRule(true, 'Allotment', { tty: false, ask: async () => 'yes' }, root)).ok).toBe(false);
    expect((await commandHelperRule(true, 'Allotment', { tty: true, ask: async () => 'y' }, root)).ok).toBe(false);
    expect(helperRuleLive(root)(T.garden)).toBeNull();
    expect((await commandHelperRule(true, 'Allotment', { tty: true, ask: async () => ' YES ' }, root)).ok).toBe(true);
    expect(helperRuleLive(root)(T.garden)).not.toBeNull();
    expect((await commandHelperRule(false, 'Allotment', { tty: false, ask: async () => '' }, root)).ok).toBe(true);
    expect(helperRuleLive(root)(T.garden)).toBeNull();
  });

  it('a grant written by hand, copied to another tag, stretched, or in a file that is a link or unreadable does not count', async () => {
    const g = grantHelperRule(T.garden, root);
    const good = ruleStore();
    // Written with the vault open, as a program of this account could: sealed at the file level, a well-formed store.
    const put = (grants: unknown) => writeText(ruleFile(), JSON.stringify({ ...good, grants }));
    const live = (tag: string, now = new Date()) => helperRuleLive(root, now)(tag);
    expect(live(T.garden), 'the control').not.toBeNull();
    put({ [T.choir]: good.grants[T.garden] });
    expect(live(T.choir), 'copied to another tag').toBeNull();
    put({ [T.garden]: { ...g, until: new Date(Date.now() + 400 * 86_400_000).toISOString() } });
    expect(live(T.garden), 'stretched').toBeNull();
    put({ [T.garden]: { at: new Date().toISOString(), until: new Date(Date.now() + 86_400_000).toISOString(), code: 'a'.repeat(48), bound: 0.01 } });
    put({ [T.garden]: { ...g, bound: 0.02 } });
    expect(live(T.garden), 'a looser bound written in by hand').toBeNull();
    put({ [T.garden]: { ...g, bound: 0.5 } });
    expect(live(T.garden), 'a bound nobody may choose').toBeNull();
    put({ [T.garden]: { at: new Date().toISOString(), until: new Date(Date.now() + 86_400_000).toISOString(), code: 'a'.repeat(48), bound: 0.01 } });
    expect(live(T.garden), 'written by hand').toBeNull();
    put({ [T.garden]: { ...g, code: '' } });
    expect(live(T.garden), 'no code').toBeNull();
    fs.writeFileSync(ruleFile(), 'not json');
    expect(live(T.garden), 'unreadable').toBeNull();
    fs.rmSync(ruleFile());
    fs.writeFileSync(path.join(root, 'elsewhere.json'), JSON.stringify(good));
    fs.symlinkSync(path.join(root, 'elsewhere.json'), ruleFile());
    expect(live(T.garden), 'a link').toBeNull();
    // And with any of these, a fresh agreement is not approved.
    waiting('FORGED-1 Sowed the kale.');
    await pass();
    expect(await appReads()).not.toContain('FORGED-1');
  });

  it(`ends by itself after ${RULE_DAYS} days`, async () => {
    const t0 = new Date();
    grantHelperRule(T.garden, root, t0);
    const day = 86_400_000;
    expect(helperRuleLive(root, new Date(t0.getTime() + (RULE_DAYS - 1) * day))(T.garden)).not.toBeNull();
    expect(helperRuleLive(root, new Date(t0.getTime() + RULE_DAYS * day + 1))(T.garden)).toBeNull();
    expect(helperRuleLive(root, new Date(t0.getTime() - 1000))(T.garden), 'before it was granted').toBeNull();
    const w = waiting('LATE-1 Sowed the chard.');
    await helperRun(root, { limit: 10 });
    const sp = spanOf(w.fileId, 'LATE-1');
    const late = new Date(t0.getTime() + (RULE_DAYS + 1) * day);
    expect(approveByHelperRule(root, [{ fileId: w.fileId, key: sp.key, tag: T.garden, agreedAt: late.toISOString(), single: true, level: 5 }], late)).toEqual([]);
    expect(spanOf(w.fileId, 'LATE-1').user).toBeNull();
  });

  it('turning the helper off ends every rule, and on again starts with none; a restore brings none back', async () => {
    grantHelperRule(T.garden, root); grantHelperRule(T.choir, root);
    const backup = fs.readFileSync(ruleFile());
    setHelper(false, root);
    expect(helperRuleLive(root)(T.garden)).toBeNull();
    setHelper(true, root);
    expect(helperRuleLive(root)(T.garden)).toBeNull();
    expect(helperRuleLive(root)(T.choir)).toBeNull();
    expect(ruleStore().grants).toEqual({});
    waiting('OFFON-1 Sowed the rocket.');
    await pass();
    expect(await appReads()).not.toContain('OFFON-1');
    for (const mode of ['compared', 'none', 'locked'] as const) {
      const p = planStrictRestore(new Map([[RULE_FILE, backup]]), mode === 'compared' ? root : null, mode, new Date().toISOString(), false);
      expect(JSON.parse(Buffer.from(p.files.get(RULE_FILE)!).toString()), mode).toEqual({ v: 1, grants: {}, recent: [], never: [] });
    }
  });

  it('only with the model server on this computer, and only an agreement that carries the guard\'s mark and came after the grant', async () => {
    const g = grantHelperRule(T.garden, root);
    const w = waiting('MARK-1 Sowed the fennel.');
    const later = new Date(Date.parse(g.at) + 5000);
    const c = { fileId: w.fileId, key: w.key, tag: T.garden, agreedAt: later.toISOString(), single: true, level: 2, unsure: false };
    expect(approveByHelperRule(root, [{ ...c, unsure: undefined }], later), 'no word on whether it is a card for an unsure filing: held to that record, which is empty').toEqual([]);
    expect(approveByHelperRule(root, [{ ...c, unsure: true }], later), 'a card for an unsure filing: its own record is empty').toEqual([]);
    expect(approveByHelperRule(root, [{ ...c, level: 1 }], later), 'under the certified level').toEqual([]);
    expect(approveByHelperRule(root, [{ ...c, level: 0 }], later), 'level 0').toEqual([]);
    expect(approveByHelperRule(root, [{ ...c, level: 9 }], later), 'no such level').toEqual([]);
    expect(approveByHelperRule(root, [{ ...c, level: undefined as never }], later), 'no level').toEqual([]);
    expect(approveByHelperRule(root, [{ ...c, single: false }], later), 'no guard mark').toEqual([]);
    expect(approveByHelperRule(root, [{ ...c, agreedAt: g.at }], later), 'agreed at the grant, not after').toEqual([]);
    expect(approveByHelperRule(root, [{ ...c, agreedAt: 'yesterday' }], later), 'no readable time').toEqual([]);
    expect(approveByHelperRule(root, [{ ...c, tag: T.choir }], later), 'a tag with no rule').toEqual([]);
    expect(approveByHelperRule(root, [c], later, { ...process.env, SHRUGBIT_OLLAMA_URL: 'http://192.0.2.7:11434', SHRUGBIT_REMOTE_MODEL_OK: '1' }), 'a model server elsewhere').toEqual([]);
    expect(spanOf(w.fileId, 'MARK-1').user).toBeNull();
    expect(approveByHelperRule(root, [c, c], later).length, 'the control, and never twice').toBe(1);
    expect(approveByHelperRule(root, [c], later), 'already answered').toEqual([]);
  });

  it(`pauses itself when ${RULE_PAUSE_AT} of a tag's last ${RULE_PAUSE_WINDOW} approvals are taken back or changed, until the person grants it again`, async () => {
    answered(2000);                                                  // enough clean answers that two taken back still leave the level certified
    grantHelperRule(T.garden, root);
    const a = waiting('PAUSE-1 Sowed the dill.'); const b = waiting('PAUSE-2 Sowed the mint.'); const c = waiting('PAUSE-3 Sowed the sage.');
    await pass();
    expect(logged(RULE_LOG.approve).length).toBe(3);
    // One taken back with Undo: still on.
    expect(undoHelperRule(a.fileId, a.key, root)).toBe(true);
    expect(helperRuleLive(root)(T.garden)).not.toBeNull();
    // One changed by the person on the Review page's own route (kept private instead): that counts too.
    expect((await post('/api/review/decide', { fileId: b.fileId, key: b.key, hold: true })).status).toBe(200);
    const d = waiting('PAUSE-4 Sowed the thyme.');
    await pass();
    expect(helperRuleLive(root)(T.garden), 'paused').toBeNull();
    expect(helperRuleView(root).tags.find(t => t.id === T.garden)).toMatchObject({ on: false, paused: true });
    expect(logged(RULE_LOG.pause).map(e => e.data.tag)).toEqual([T.garden]);
    // The paused rule approves nothing. (The ordinary tag sweep may still file and deliver this everyday line in this setup, with
    // strict filing off, whenever it runs; that is not the rule, so the check is on the rule's own record, not on what the app read.)
    expect(logged(RULE_LOG.approve).some(e => e.data.key === d.key), 'the paused rule approved PAUSE-4').toBe(false);
    expect(spanOf(d.fileId, 'PAUSE-4').user).toBeNull();
    expect(await appReads(), 'what it approved before stays, and can still be taken back').toContain('PAUSE-3');
    expect(undoHelperRule(c.fileId, c.key, root)).toBe(true);
    // The person's own grant starts it again; only approvals under the new grant count against it.
    await new Promise(r => setTimeout(r, 5));
    grantHelperRule(T.garden, root);
    waiting('PAUSE-5 Sowed the basil.');
    await pass();
    expect(await appReads()).toContain('PAUSE-5');
  });

  it('a line the Review page would not put on a one-tap card is not approved: a note that touches a locked area', async () => {
    grantHelperRule(T.garden, root);
    const f = addItem({ kind: 'note', title: 'Mixed list', text: 'MIX-1 Sowed the onions.\nMy diagnosis is type 2 diabetes and I take metformin.', share: 'personal' }, root);
    const sp = spanOf(f.id, 'MIX-1');
    recordModel(root, f.id, [{ key: sp.key, silo: 'interests' as never, sub: 'hobbies', flag: 'ok' as const, margin: 0.5, alts: ['interests/hobbies', 'interests/media'] }], { model: 'embed:test', prompt: 'embed-v1' });
    recordTags(root, f.id, [{ key: sp.key, tag: null, top: [T.garden, T.choir], margin: 0.01, second: 0.3 }], `sig-${f.id}`);
    const ok = waiting('MIX-2 Sowed the shallots.');
    await pass();
    expect(spanOf(f.id, 'MIX-1').user).toBeNull();
    expect(spanOf(ok.fileId, 'MIX-2').user?.tags, 'the control').toEqual([T.garden]);
    const reads = await appReads();
    expect(reads).not.toContain('MIX-1');
    expect(reads).not.toContain('diabetes');
  });

  it('ending a rule on the page stops it at once; what it approved before stays listed', async () => {
    await post('/api/helper/rule', { tag: T.garden, on: true });
    waiting('END-1 Sowed the radish.');
    await pass();
    expect((await post('/api/helper/rule', { tag: T.garden, on: false })).json.rule.tags.find((t: { id: string }) => t.id === T.garden).on).toBe(false);
    expect(endHelperRule(T.garden, root)).toBe(0);
    waiting('END-2 Sowed the turnip.');
    await pass();
    const reads = await appReads();
    expect(reads).toContain('END-1');
    expect(reads).not.toContain('END-2');
    expect(helperRuleView(root).recent.length).toBe(1);
    expect(logged(RULE_LOG.end).map(e => e.data.tag)).toEqual([T.garden]);
  });

  it('risk control: with a grant but too few of the person\'s own answers, nothing is approved; the threshold comes only from the counts', async () => {
    fs.rmSync(ruleFile(), { force: true });                           // no answers yet
    const g = await post('/api/helper/rule', { tag: T.garden, on: true });
    expect(g.json.rule.tags.find((t: { id: string }) => t.id === T.garden)).toMatchObject({ on: true, bound: RULE_DEFAULT_BOUND, threshold: null });
    const w = waiting('CAL-1 Sowed the cress.');
    await pass();
    expect(await appReads(), 'nothing certified: nothing approved').not.toContain('CAL-1');
    expect(spanOf(w.fileId, 'CAL-1').user).toBeNull();
    // The person answers the card themselves, as suggested: one labelled card, counted at its level.
    const it = ((await post('/api/review/list', { limit: 100 })).json.items as Array<{ fileId: string; key: string; suggest?: { tag: string } }>).find(i => i.key === w.key)!;
    expect((await post('/api/review/decide', { fileId: w.fileId, key: w.key, tags: [it.suggest!.tag] })).status).toBe(200);
    expect(helperRuleView(root).answered).toEqual({ cards: 1, wrong: 0 });
    // And one answered otherwise (kept private): a wrong card.
    const v = waiting('CAL-2 Sowed the sorrel.');
    await pass();
    expect((await post('/api/review/decide', { fileId: v.fileId, key: v.key, hold: true })).status).toBe(200);
    expect(helperRuleView(root).answered).toEqual({ cards: 2, wrong: 1 });
    expect(JSON.stringify(ruleStore().cal), 'counts only').not.toMatch(/Sowed|cress|sorrel/);
    // Still far too few: the next suggestion waits.
    waiting('CAL-3 Sowed the lovage.');
    await pass();
    expect(await appReads()).not.toContain('CAL-3');
    // A line with no helper card is not a labelled card.
    expect(helperRuleView(root).answered.cards).toBe(2);
  });

  it('risk control: the threshold is the loosest level whose exact upper limit is at or under the bound, over all levels together', () => {
    // The exact limit itself (known values: none wrong of 299 is just under 1%, one of 99 is 4.7%).
    expect(upperLimit(0, 299)).toBeGreaterThan(0.0099); expect(upperLimit(0, 299)).toBeLessThan(0.01);
    expect(upperLimit(1, 99)).toBeCloseTo(0.047, 3);
    expect(upperLimit(0, 0)).toBe(1); expect(upperLimit(5, 5)).toBe(1);
    const counts = (per: Array<[number, number]>) => per;
    const none = counts([[0, 0], [0, 0], [0, 0], [0, 0], [0, 0]]);
    for (const b of RULE_BOUNDS) expect(ruleThreshold(none, b)).toBeNull();
    // 299 clean cards certify nothing at 1 in 100 when five levels are tested together; 459 do.
    expect(ruleThreshold(counts([[0, 0], [0, 0], [0, 0], [0, 0], [299, 0]]), 0.01)).toBeNull();
    expect(ruleThreshold(counts([[0, 0], [0, 0], [0, 0], [0, 0], [459, 0]]), 0.01)).toBe(5);
    expect(ruleThreshold(counts([[0, 0], [0, 0], [0, 0], [0, 0], [459, 0]]), 0.005)).toBeNull();
    expect(ruleThreshold(counts([[0, 0], [0, 0], [0, 0], [0, 0], [229, 0]]), 0.02)).toBe(5);
    // Wrong cards at a loose level keep the threshold above it; clean ones lower it.
    expect(ruleThreshold(counts([[50, 20], [0, 0], [0, 0], [500, 0], [0, 0]]), 0.01)).toBe(4);
    expect(ruleThreshold(counts([[0, 0], [600, 0], [0, 0], [0, 0], [0, 0]]), 0.01)).toBe(2);
    expect(ruleThreshold(counts([[600, 0], [0, 0], [0, 0], [0, 0], [0, 0]]), 0.01)).toBe(1);
    // A bound nobody may choose, or counts that make no sense: nothing.
    expect(ruleThreshold(counts([[0, 0], [0, 0], [0, 0], [0, 0], [5000, 0]]), 0.05)).toBeNull();
    expect(ruleThreshold(counts([[0, 0], [0, 0], [0, 0], [0, 0], [10, 11]]), 0.02)).toBeNull();
    expect(ruleThreshold([] as never, 0.02)).toBeNull();
    // Levels: each signal can only lower it.
    expect(ruleLevel({ single: false, second: false, runnerUp: 0, neighbourAgrees: true })).toBe(0);
    expect(ruleLevel({ single: true, second: true, runnerUp: 0, neighbourAgrees: true })).toBe(1);
    expect(ruleLevel({ single: true, second: false, runnerUp: null, neighbourAgrees: true })).toBe(2);
    expect(ruleLevel({ single: true, second: false, runnerUp: 0.25, neighbourAgrees: true })).toBe(2);
    expect(ruleLevel({ single: true, second: false, runnerUp: 0.2, neighbourAgrees: true })).toBe(3);
    expect(ruleLevel({ single: true, second: false, runnerUp: 0.1, neighbourAgrees: false })).toBe(4);
    expect(ruleLevel({ single: true, second: false, runnerUp: 0.1, neighbourAgrees: true })).toBe(RULE_LEVELS);
  });

  it('risk control: an approval taken back counts as a wrong card, and enough of them lift the threshold above what is being approved', async () => {
    fs.rmSync(ruleFile(), { force: true });
    answered(470);                                                     // just enough clean answers at level 2 for 1 in 100
    grantHelperRule(T.garden, root);
    expect(helperRuleView(root).tags.find(t => t.id === T.garden)!.threshold).toBe(2);
    const a = waiting('LIFT-1 Sowed the endive.');
    await pass();
    expect(await appReads()).toContain('LIFT-1');
    expect(undoHelperRule(a.fileId, a.key, root)).toBe(true);
    expect(helperRuleView(root).answered).toEqual({ cards: 471, wrong: 1 });
    expect(helperRuleView(root).tags.find(t => t.id === T.garden)!.threshold, '1 wrong of 471 no longer shows 1 in 100').toBeNull();
    waiting('LIFT-2 Sowed the chicory.');
    await pass();
    expect(await appReads()).not.toContain('LIFT-2');
  });

  it('risk control: the person may choose only one of the stated bounds', async () => {
    expect((await post('/api/helper/rule', { tag: T.garden, on: true, bound: 0.02 })).json.rule.tags.find((t: { id: string }) => t.id === T.garden).bound).toBe(0.02);
    for (const bound of [0.05, 0.5, 1, 0, -1, 'none', null]) expect((await post('/api/helper/rule', { tag: T.choir, on: true, bound })).status, String(bound)).toBeGreaterThanOrEqual(400);
    expect(helperRuleLive(root)(T.choir)).toBeNull();
  });

  it('the Review page shows each everyday tag with its rule, says when nothing is approved yet, and lists what a rule approved with Undo', async () => {
    const rule = { days: RULE_DAYS, label: 'Approve the helper\'s cards for this tag for me', note: 'NOTE-TEXT', bounds: [...RULE_BOUNDS], answered: { cards: 3, wrong: 1 },
      tags: [{ id: 't-a', name: 'Allotment', on: true, until: '2027-01-02T12:00:00.000Z', paused: false, bound: 0.01, threshold: null }, { id: 't-c', name: 'Choir', on: false, until: null, paused: true, bound: null, threshold: null }, { id: 't-x', name: 'Bees', on: false, until: null, paused: false, bound: null, threshold: null }],
      recent: [{ fileId: 'f9', key: 'k9', tag: 't-a', name: 'Allotment', at: '2026-12-03T00:00:00.000Z', text: 'Sowed <the> leeks.' }] };
    const helper = { on: true, choice: 'on', found: null, model: 'm', stored: 1, running: false, rule };
    const calls: Array<[string, unknown]> = [];
    const api = async (p: string, body: unknown) => { calls.push([p, body]); return p === '/api/tags/list' ? { tags: [{ id: 't-a', name: 'Allotment', description: '', sensitive: false, custom: true }], apps: [], strictness: 'strict', secondOpinion: true, helper } : p === '/api/review/list' ? { items: [], batches: [], phones: [], wantedTotal: 0, helper } : p === '/api/review/grid' ? { columns: [] } : { rule }; };
    const pg = runPage(renderTags('n'), { api });
    await pg.settle();
    expect(pg.el('helper-rule').hidden).toBe(false);
    expect(pg.el('helper-rule-note').textContent).toBe('NOTE-TEXT');
    const tags = pg.el('helper-rule-tags').innerHTML as string;
    // One date format on every page (layout.ts localDay, "Jan 2, 2027"; the year only when it is not this year). Noon UTC is
    // 2 January in every time zone from UTC-11 to UTC+11, so the day is the one the rule ends on.
    expect(tags).toMatch(/on until Jan 2(, 2027)?, at most 1 wrong in 100/);
    expect(tags).toContain('approving nothing yet');
    expect(tags).toContain('3 counted, 1 not as suggested');
    expect(tags).toMatch(/Choir<\/b>: paused/);
    expect(tags).toMatch(/Bees<\/b>: off/);
    expect(tags).toContain('data-rule-tag="t-x" data-rule-on="1"');
    const recent = pg.el('helper-rule-recent').innerHTML as string;
    expect(recent).toContain('Sowed &lt;the&gt; leeks.');
    expect(recent).toContain('data-rule-undo="f9" data-rule-key="k9"');
  });
});

