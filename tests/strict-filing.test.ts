// Strict filing. What must hold:
// (1) one switch, fail closed: unset reads as STRICT_FILING_DEFAULT (on), a damaged or odd setting and any error read as on; only the
// person's explicit false turns it off;
// (2) with it on, no line is filed to a tag of an everyday area by itself, whichever path made the filing: the tag layer on one embedder,
// on two (the pair rule), the looser pair rule, the zero-question layer, the adjudicating model, the whole-note reader (G1 and S2's
// confirmation) and a standing rule's approval. Each path is shown to deliver with the switch off (the control) and to wait with it on;
// (3) a filing to a locked area's tag is exactly what it is today; a line that carries an everyday tag beside a locked one waits whole;
// (4) the held filing becomes a one-tap card: the line is on the Review page with that tag suggested, and the person's tap delivers it;
// (5) a standing rule approves nothing while it is on, and an approval made while it was off counts for nothing while it is on.
// Simulated notes, temporary vaults, loopback only; the model server is a stand-in.
import { describe, it, expect, beforeEach, afterEach, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import { addItem } from '../src/context/vault.js';
import { compileWhitelist, createTag, getStrictFilingRaw, getStrictness, setStrictFiling, setStrictness } from '../src/context/tags.js';
import { analyzeVault, type SpanView } from '../src/sentinel/analyze.js';
import { loadState, recordAdjudication, recordModel, recordTags, recordUser, recordWholeNote } from '../src/sentinel/state.js';
import { spanGate } from '../src/sentinel/policy.js';
import { createGrant, loadGrants, updateGrantScope } from '../src/connect/grants.js';
import { STRICT_FILING_DEFAULT, strictFilingOn, strictFilingView, strictHold } from '../src/sentinel/strict-filing.js';
import { WHOLE_NOTE_BY, enableWholeNote } from '../src/sentinel/whole-note.js';
import { noteHash, wholeNoteGeneration } from '../src/sentinel/whole-note-config.js';
import { homePaths } from '../src/home.js';
import { createUiServer } from '../src/server.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { setHelper } from '../src/connect/helper.js';
import { approveByHelperRule, grantHelperRule, noteHelperCards } from '../src/connect/helper-rule.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { keepEnv } from './helpers/env.js';
import { freePort } from './helpers/ports.js';

const roots: string[] = [];
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
const fresh = (name: string) => { const r = fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-strict-${name}-`)); roots.push(r); return r; };
const tagsFile = (root: string) => path.join(homePaths(root).root, 'tags.json');

describe('the switch: one constant for the default, fail closed', () => {
  it('the default is on, in one constant', () => {
    expect(STRICT_FILING_DEFAULT).toBe(true);
    const root = fresh('default');
    expect(getStrictFilingRaw(root)).toBe('unset');
    expect(strictFilingOn(root)).toBe(true);
    expect(strictFilingView(root)).toEqual({ on: true, why: 'default' });
  });
  it('only the person\'s explicit false turns it off; true turns it on again; other settings are kept', () => {
    const root = fresh('set');
    setStrictness('balanced', root);
    setStrictFiling(false, root);
    expect(strictFilingOn(root)).toBe(false);
    expect(strictFilingView(root)).toEqual({ on: false, why: 'yours' });
    expect(getStrictness(root)).toBe('balanced');
    setStrictFiling(true, root);
    expect(strictFilingOn(root)).toBe(true);
    expect(() => setStrictFiling('no' as never, root)).toThrow();
  });
  it('a damaged settings file, an odd value or a file of another shape reads as on, never off', () => {
    const root = fresh('damaged');
    setStrictFiling(false, root);
    expect(strictFilingOn(root)).toBe(false);
    const f = tagsFile(root);
    const ok = JSON.parse(fs.readFileSync(f, 'utf8'));
    for (const odd of ['no', 0, null, 'false', {}, []]) {
      fs.writeFileSync(f, JSON.stringify({ ...ok, strictFiling: odd }));
      expect(strictFilingOn(root), JSON.stringify(odd)).toBe(true);
      expect(strictFilingView(root).why).toBe('unreadable');
    }
    fs.writeFileSync(f, '{"v":1,"strictFiling":false,"tags":[');   // cut off
    expect(strictFilingOn(root)).toBe(true);
    fs.writeFileSync(f, JSON.stringify({ v: 2, strictFiling: false, tags: [] }));   // another version
    expect(strictFilingOn(root)).toBe(true);
    // A later save never writes the read-time mark back (an odd value in a file that is otherwise whole; a file that cannot be used
    // whole is never written over at all).
    fs.writeFileSync(f, JSON.stringify({ ...ok, strictFiling: 'no' }));
    setStrictness('strict', root);
    expect(fs.readFileSync(f, 'utf8')).not.toContain('unreadable');
  });
  it('the rule itself: held only while on, only when an everyday tag is among them, the whole line', () => {
    const locked = (t: string) => t === 'medical';
    expect(strictHold(['hobbies'], true, locked)).toEqual({ tags: [], held: ['hobbies'] });
    expect(strictHold(['hobbies'], undefined as never, locked)).toEqual({ tags: [], held: ['hobbies'] });   // anything but false is on
    expect(strictHold(['medical', 'hobbies'], true, locked)).toEqual({ tags: [], held: ['medical', 'hobbies'] });
    expect(strictHold(['medical'], true, locked)).toEqual({ tags: ['medical'] });
    expect(strictHold(['unknown-tag'], true, locked)).toEqual({ tags: [], held: ['unknown-tag'] });
    expect(strictHold(['hobbies'], false, locked)).toEqual({ tags: ['hobbies'] });
    expect(strictHold([], true, locked)).toEqual({ tags: [] });
    expect(strictHold(null, true, locked)).toEqual({ tags: null });
  });
});

// ---------- every path that files a line by itself ----------
interface Vault { root: string; id: string; span: () => SpanView; reads: (app?: string) => boolean; apps: Record<string, string> }
/** One line, its area chosen firmly by the sorter (`silo`), and an app given each named tag. */
function vault(text: string, silo: 'interests' | 'health' = 'interests'): Vault {
  const root = fresh('path');
  const id = addItem({ kind: 'note', title: 'Saturday', text, share: 'personal' }, root).id;
  const sp = () => analyzeVault(root).find(a => a.file.id === id)!.spans.find(s => s.text === text)!;
  recordModel(root, id, [{ key: sp().key, silo: silo as never, sub: silo === 'health' ? 'condition' : 'hobbies', flag: 'ok', margin: 0.9, alts: [silo === 'health' ? 'health/condition' : 'interests/hobbies', 'interests/media'] }], { model: 'embed:test', prompt: 'embed-v1' });
  const apps: Record<string, string> = {};
  for (const t of ['hobbies', 'medical']) { const { grant } = createGrant({ vendor: `App ${t}`, kinds: ['note'], shares: ['personal'] }, root); updateGrantScope(grant.id, compileWhitelist([t], root), root); apps[t] = grant.id; }
  const { grant } = createGrant({ vendor: 'App both', kinds: ['note'], shares: ['personal'] }, root); updateGrantScope(grant.id, compileWhitelist(['hobbies', 'medical'], root), root); apps.both = grant.id;
  return { root, id, span: sp, apps, reads: (app = 'hobbies') => spanGate(loadGrants(root).find(g => g.id === apps[app])!, sp()) === null };
}
/** The control and the hold for one path: off, the line reaches the everyday tag's app by itself; on (the default), it waits for a tap. */
function bothWays(v: Vault, expectTags: string[], app = 'hobbies') {
  setStrictFiling(false, v.root);
  expect(v.span().tags, 'control: with strict filing off the path files it by itself').toEqual(expectTags);
  expect(v.reads(app), 'control: delivered with the switch off').toBe(true);
  setStrictFiling(true, v.root);
  expect(v.span().tags, 'strict filing on: it waits').toEqual([]);
  expect(v.span().strictHeld).toEqual(expectTags);
  expect(v.reads(app), 'strict filing on: not delivered').toBe(false);
  expect(spanGate(loadGrants(v.root).find(g => g.id === v.apps[app])!, v.span())).toBe('tag-unsure');
  // Unset (the default) is the same as on.
  fs.writeFileSync(tagsFile(v.root), JSON.stringify((({ strictFiling: _s, ...rest }) => rest)(JSON.parse(fs.readFileSync(tagsFile(v.root), 'utf8')))));
  expect(getStrictFilingRaw(v.root)).toBe('unset');
  expect(v.reads(app), 'unset reads as the default, on').toBe(false);
}

describe('every path that files a line by itself waits while strict filing is on', () => {
  it('the tag layer on one embedder (a sure verdict, no second model)', () => {
    const v = vault('Re-string the guitar this weekend.');
    recordTags(v.root, v.id, [{ key: v.span().key, tag: 'hobbies', top: ['hobbies', 'media'], margin: 0.3 }], 'sig-one');
    bothWays(v, ['hobbies']);
  });
  it('the tag layer on two embedders (the pair rule: both sure of the same tag)', () => {
    const v = vault('Wax the surfboard before the trip.');
    const ev = { top: ['hobbies', 'media'], margin: 0.2, second: 0.1 };
    recordTags(v.root, v.id, [{ key: v.span().key, tag: null, ...ev, pair: { model: 'second:test', ...ev } }], 'sig-pair');
    bothWays(v, ['hobbies']);
  });
  it('the looser pair rule (control 292i: the first sure, the second\'s first guess the same)', () => {
    const v = vault('Tune the old banjo on Sunday.');
    recordTags(v.root, v.id, [{ key: v.span().key, tag: null, top: ['hobbies', 'media'], margin: 0.2, second: 0.1, pair: { model: 'second:test', top: ['hobbies', 'media'], margin: 0.001, second: 0.05 } }], 'sig-loose');
    bothWays(v, ['hobbies']);
  });
  it('the zero-question layer (a verdict made with model labels, background class "none" false)', () => {
    const v = vault('Repaint the model railway station.');
    recordTags(v.root, v.id, [{ key: v.span().key, tag: null, top: ['hobbies', 'media'], margin: 0.2, second: 0.1, zq: { none: false } }], 'sig-zq');
    bothWays(v, ['hobbies']);
  });
  it('the adjudicating language model (it settled a line the tag layer was unsure of)', () => {
    const v = vault('Sort the stamp album by country.');
    recordTags(v.root, v.id, [{ key: v.span().key, tag: null, top: ['hobbies', 'media'], margin: 0.01, second: 0.3 }], 'sig-adj');
    expect(v.span().tags).toEqual([]);
    recordAdjudication(v.root, v.id, [{ key: v.span().key, tags: ['hobbies'], sig: 'sig-adj' }], 'adjudicator:test');
    bothWays(v, ['hobbies']);
  });
  it('the whole-note reader (rule G1: its filing of a held line)', () => {
    const v = vault('Oil the bike chain after the ride.');
    recordTags(v.root, v.id, [{ key: v.span().key, tag: null, top: ['hobbies', 'media'], margin: 0.01, second: 0.3 }], 'sig-wn');
    enableWholeNote(v.root);
    const f = analyzeVault(v.root).find(a => a.file.id === v.id)!.file;
    recordWholeNote(v.root, v.id, [{ key: v.span().key, sig: 'sig-wn', h: 'h1', nh: noteHash(f.title, f.body), g: wholeNoteGeneration(v.root)!, tag: 'hobbies', chk: { mentions: ['hobbies'], own: true } }], WHOLE_NOTE_BY);
    bothWays(v, ['hobbies']);
  });
  it('the whole-note reader under rule S2 (the reader confirms a line the tag layer delivers)', () => {
    const v = vault('Clean the fishing reels in the shed.');
    const ev = { top: ['hobbies', 'media'], margin: 0.2, second: 0.1 };
    recordTags(v.root, v.id, [{ key: v.span().key, tag: null, ...ev, pair: { model: 'second:test', ...ev } }], 'sig-s2');
    enableWholeNote(v.root, { rule: 'S2' });
    expect(v.span().tags, 'S2 waits for the reader first').toEqual([]);
    const f = analyzeVault(v.root).find(a => a.file.id === v.id)!.file;
    recordWholeNote(v.root, v.id, [{ key: v.span().key, sig: 'sig-s2', h: 'h1', nh: noteHash(f.title, f.body), g: wholeNoteGeneration(v.root)!, tag: null, one: 'hobbies' }], WHOLE_NOTE_BY);
    bothWays(v, ['hobbies']);
  });
  it('a standing rule\'s approval already on record: counts for nothing while it is on; the person\'s own tap still counts', () => {
    const v = vault('Repot the bonsai in spring.');
    recordTags(v.root, v.id, [{ key: v.span().key, tag: null, top: ['hobbies', 'media'], margin: 0.01, second: 0.3 }], 'sig-rule');
    recordUser(v.root, v.id, v.span().key, { tags: ['hobbies'], rule: true });
    expect(loadState(v.root).state.user[v.span().key].rule).toBe(true);
    bothWays(v, ['hobbies']);
    // The person's own tap on the same line: delivered whatever the switch says.
    setStrictFiling(true, v.root);
    recordUser(v.root, v.id, v.span().key, { tags: ['hobbies'] });
    expect(loadState(v.root).state.user[v.span().key].rule).toBeUndefined();
    expect(v.reads()).toBe(true);
  });
});

describe('locked areas: exactly as today; a line with an everyday tag beside a locked one waits whole', () => {
  it('a sure filing to a locked area\'s tag is delivered to that tag\'s app with strict filing on, as with it off', () => {
    const v = vault('Physio exercises for the knee twice a day.', 'health');
    recordTags(v.root, v.id, [{ key: v.span().key, tag: 'medical', top: ['medical', 'hobbies'], margin: 0.3 }], 'sig-locked');
    setStrictFiling(false, v.root);
    const off = { tags: v.span().tags, reads: v.reads('medical') };
    setStrictFiling(true, v.root);
    expect({ tags: v.span().tags, reads: v.reads('medical') }).toEqual(off);
    expect(off).toEqual({ tags: ['medical'], reads: true });
    expect(v.span().strictHeld).toBeUndefined();
  });
  it('an everyday tag beside a locked one: no app reads it, strict filing off or on (off: HINT L1 holds it, the line is in Health; before it, only an app with both read it)', () => {
    const v = vault('Physio after the climbing session.', 'health');
    recordTags(v.root, v.id, [{ key: v.span().key, tag: null, top: ['medical', 'hobbies'], margin: 0.01, second: 0.3 }], 'sig-mixed');
    recordAdjudication(v.root, v.id, [{ key: v.span().key, tags: ['medical', 'hobbies'], sig: 'sig-mixed' }], 'adjudicator:test');
    setStrictFiling(false, v.root);
    // HINT L1: an everyday tag takes no line with no tap while the area sorter's record holds a locked area.
    expect(v.span().tags).toEqual([]);
    expect(v.span().strictHeld).toEqual(expect.arrayContaining(['medical', 'hobbies']));
    expect(v.reads('both')).toBe(false);
    expect(v.reads('medical')).toBe(false);
    setStrictFiling(true, v.root);
    expect(v.span().tags).toEqual([]);
    for (const app of ['both', 'medical', 'hobbies']) expect(v.reads(app), app).toBe(false);
  });
});

// ---------- the card, and the tap ----------
describe('a held filing becomes a one-tap card', () => {
  let root = '';
  let server: http.Server;
  let origin = '';
  beforeEach(async () => {
    root = fresh('card');
    const port = await freePort();
    origin = `http://127.0.0.1:${port}`;
    server = createUiServer({ port, mcpPort: port + 1, root });
    await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  });
  afterEach(() => { server.close(); });
  const post = async (p: string, body: unknown) => { const r = await fetch(`${origin}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json() as any }; };

  it('the line is on the Review page with the held tag suggested; one tap delivers it, and nothing else is filed', async () => {
    const text = 'Glue the broken kite spar.';
    const id = addItem({ kind: 'note', title: 'Kite', text, share: 'personal' }, root).id;
    const sp = () => analyzeVault(root).find(a => a.file.id === id)!.spans.find(s => s.text === text)!;
    recordModel(root, id, [{ key: sp().key, silo: 'interests' as never, sub: 'hobbies', flag: 'ok', margin: 0.9, alts: ['interests/hobbies', 'interests/media'] }], { model: 'embed:test', prompt: 'embed-v1' });
    recordTags(root, id, [{ key: sp().key, tag: 'hobbies', top: ['hobbies', 'media'], margin: 0.3 }], 'sig-card');
    const { grant } = createGrant({ vendor: 'Hobby app', kinds: ['note'], shares: ['personal'] }, root);
    updateGrantScope(grant.id, compileWhitelist(['hobbies'], root), root);
    const reads = () => spanGate(loadGrants(root).find(g => g.id === grant.id)!, sp()) === null;
    expect(reads(), 'before the tap: not delivered').toBe(false);
    const items = (await post('/api/review/list', { limit: 1000 })).json.items as Array<{ fileId: string; key: string; suggest?: { tag: string; strict?: true; noBulk?: true } }>;
    const card = items.find(x => x.fileId === id && x.key === sp().key);
    expect(card, 'a card for the held line').toBeTruthy();
    expect(card!.suggest).toMatchObject({ tag: 'hobbies', strict: true });
    expect(card!.suggest!.noBulk).toBeUndefined();
    expect((await post('/api/tags/list', {})).json.strictFiling).toEqual({ on: true, why: 'default' });
    const r = await post('/api/review/decide', { fileId: id, key: sp().key, tags: ['hobbies'] });
    expect(r.status).toBe(200);
    expect(reads(), 'after the tap: delivered').toBe(true);
    expect(Object.keys(loadState(root).state.user)).toEqual([sp().key]);
  });
  it('the page\'s switch: only an explicit true or false; off is the person\'s own request', async () => {
    expect((await post('/api/tags/strict-filing', { on: 'off' })).status).toBe(400);
    expect(strictFilingOn(root)).toBe(true);
    // Off without the confirmation is refused (turning it off is a confirmed loosening); with it, off.
    expect((await post('/api/tags/strict-filing', { on: false })).status).toBe(400);
    expect(strictFilingOn(root)).toBe(true);
    expect((await post('/api/tags/strict-filing', { on: false, confirm: 'turn off' })).json.strictFiling).toEqual({ on: false, why: 'yours' });
    expect((await post('/api/tags/strict-filing', { on: true })).json.strictFiling).toEqual({ on: true, why: 'yours' });
  });
});

// ---------- a standing rule approves nothing while it is on ----------
describe('a standing rule approves nothing while strict filing is on', () => {
  const MODEL = 'helper-test:14b';
  const restoreEnv = keepEnv(['SHRUGBIT_OLLAMA_URL', 'SHRUGBIT_HELPER_MODEL', 'SHRUGBIT_REMOTE_MODEL_OK']);
  let fake: FakeOllama;
  beforeAll(async () => { fake = await startFakeOllama(['mxbai-embed-large:latest', MODEL]); });
  afterAll(async () => { await fake.close(); restoreEnv(); });
  it('the same certified candidate: approved with the switch off (control), not with it on, and no record is written', () => {
    process.env.SHRUGBIT_OLLAMA_URL = fake.url;
    process.env.SHRUGBIT_HELPER_MODEL = MODEL;
    delete process.env.SHRUGBIT_REMOTE_MODEL_OK;
    const make = (strict: boolean) => {
      const root = fresh(`rule-${strict}`);
      const garden = createTag({ name: 'Allotment', description: 'my vegetable plot and what grows there', silo: 'interests', examples: ['Sowed the broad beans in row three.', 'The plot needs weeding again.'] }, root).id;
      encryptVault(root, { keychain: false, passphrase: 'strict filing rule passphrase long enough' });
      setHelper(true, root);
      noteHelperCards(root, Array.from({ length: 500 }, () => ({ level: 2, right: true })));
      const f = addItem({ kind: 'note', title: 'Plot', text: 'Sowed the fennel by the shed.', share: 'personal' }, root);
      const sp = analyzeVault(root).find(a => a.file.id === f.id)!.spans[0];
      const g = grantHelperRule(garden, root);
      setStrictFiling(!strict ? false : true, root);
      const later = new Date(Date.parse(g.at) + 5000);
      const got = approveByHelperRule(root, [{ fileId: f.id, key: sp.key, tag: garden, agreedAt: later.toISOString(), single: true, level: 2, unsure: false }], later);
      return { got, user: loadState(root).state.user[sp.key] ?? null };
    };
    const off = make(false);
    expect(off.got.length, 'control: the rule approves with strict filing off').toBe(1);
    expect(off.user).toMatchObject({ rule: true });
    const on = make(true);
    expect(on.got).toEqual([]);
    expect(on.user).toBeNull();
  });
});
