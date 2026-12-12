// Automatic filing: the measured automatic-filing mode on a real, opt-in switch on the Review page.
// Before this build the whole-note reader was off in a fresh install and nothing in src turned it on (SHIP-DOCS flag 1), so the no-tap
// figures described a mode no screen reached. These cells hold the switch to the spec: off everywhere by default (new vault, damaged or
// odd setting, restore unless both vaults have it on); on only with the confirmation, the owner's proof and every measured model present,
// recorded in the Ledger; on sets exactly the settings the measured runs set (parity with the bench's own reading of the measured command line, tests/fixtures/automatic-filing-measured-options.json); off returns
// every everyday line to waiting for a tap. Simulated notes, temporary vaults, loopback only; no model is called.
import { describe, it, expect, afterAll, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { addItem } from '../src/context/vault.js';
import { compileWhitelist, createTag, setStrictFiling } from '../src/context/tags.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { loadState, recordModel, recordTags, recordWholeNote, sentinelPaths } from '../src/sentinel/state.js';
import { readChain } from '../src/sentinel/chain.js';
import { spanGate } from '../src/sentinel/policy.js';
import { createGrant, loadGrants, updateGrantScope } from '../src/connect/grants.js';
import { WHOLE_NOTE_BY } from '../src/sentinel/whole-note.js';
import { noteHash, wholeNoteGeneration } from '../src/sentinel/whole-note-config.js';
import { strictFilingOn } from '../src/sentinel/strict-filing.js';
import { rxReleaseOn, setRxRelease } from '../src/sentinel/rx-release.js';
import { SUBJECT_CHECK_MODELS } from '../src/sentinel/subject-check.js';
import { SECOND_OPINION_MODELS } from '../src/sentinel/second-opinion.js';
import { ZQ_MODELS } from '../src/sentinel/zero-question.js';
import { FOLLOW_RULE } from '../src/sentinel/follow-on.js';
import { PROBE_USE } from '../src/sentinel/embed-sort.js';
import { homePaths } from '../src/home.js';
import { planStrictRestore } from '../src/vault/restore-strict.js';
import { makeBackup, restoreBackup } from '../src/vault/backup.js';
import { registerRoot } from '../src/secure/vault-fs.js';
import { createUiServer } from '../src/server.js';
import { renderTags } from '../src/ui/tags.js';
import { benchFiling, applyBenchFiling } from '../scripts/bench-filing-flags.js';
import { elementsWith, press, runPage } from './helpers/page-vm.js';
import { keepEnv } from './helpers/env.js';
import { freePort } from './helpers/ports.js';

process.env.CI = '1';
const roots: string[] = [];
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
const vault = (name: string) => { const r = fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-af-${name}-`)); roots.push(r); return r; };
const tagsFile = (root: string) => path.join(homePaths(root).root, 'tags.json');
const af = () => import('../src/sentinel/automatic-filing.js');
const restoreEnv = keepEnv(['SHRUGBIT_OLLAMA_URL']);
afterEach(() => restoreEnv());

/** A model server on loopback that lists the given models and says its version; nothing else answers. */
async function modelServer(models: string[], version = '0.40.21'): Promise<{ url: string; close: () => Promise<void> }> {
  const s = http.createServer((req, res) => {
    const send = (o: unknown) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (req.url === '/api/tags') return send({ models: models.map(name => ({ name, model: name })) });
    if (req.url === '/api/ps') return send({ models: [] });
    if (req.url === '/api/version') return send({ version });
    res.writeHead(404); res.end('{}');
  });
  await new Promise<void>(r => s.listen(0, '127.0.0.1', () => r()));
  return { url: `http://127.0.0.1:${(s.address() as { port: number }).port}`, close: () => new Promise<void>(r => s.close(() => r())) };
}
const ALL = () => ['gemma4:12b', 'qwen3:14b', 'qwen3:8b', 'embeddinggemma:300m-qat-q8_0'];

async function serve(root: string) {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const server = createUiServer({ port, mcpPort: port + 1, root });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  const post = async (p: string, body: unknown) => { const r = await fetch(`${origin}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json() as any }; };
  return { origin, post, close: () => new Promise<void>(r => server.close(() => r())) };
}
/** The page's requests reach a real server: wait for what the card should show (up to ten seconds), then the assertions say what it shows. */
const until = async (ok: () => boolean) => { for (let i = 0; i < 400 && !ok(); i++) await new Promise(r => setTimeout(r, 25)); };
const records = (root: string, type = 'automatic-filing') => readChain(sentinelPaths(root).decisions).entries.filter(e => e.type === type).map(e => e.data as Record<string, unknown>);

// ---------- the measured runs' command line (paths written as FILE), as the bench reads it ----------
const MEASURED = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'automatic-filing-measured-options.json'), 'utf8')) as { argv: string[] };
const CONFIRM = 'Turn on automatic filing? Shrugbit files the lines it is sure about without asking you, and the apps you connected can then read those lines without your tap; everything else still waits for your tap. This also turns strict filing on. You can turn this off at any time, but turning it off cannot take back what an app has already read. Measured on simulated people, see Results.';

describe('off everywhere by default', () => {
  it('a new vault: off, the reader off, nothing recorded', async () => {
    const { automaticFilingView, filingSettings } = await af();
    const root = vault('new');
    expect(automaticFilingView(root)).toEqual({ state: 'off', on: false, differs: [] });
    expect(filingSettings(root).wholeNote).toBeNull();
    addItem({ kind: 'note', title: 'n', text: 'A simulated line.', share: 'personal' }, root);
    expect(automaticFilingView(root).state).toBe('off');
  });
  it('a damaged settings file, an odd reader value, another shape or a folder in its place: off', async () => {
    const { automaticFilingView, turnOnAutomaticFiling } = await af();
    const root = vault('damaged');
    turnOnAutomaticFiling(root);
    expect(automaticFilingView(root).state).toBe('on');
    const f = tagsFile(root);
    const ok = JSON.parse(fs.readFileSync(f, 'utf8'));
    for (const odd of [{ rule: 'ZZ', readers: ok.wholeNote.readers }, { rule: 'RX', readers: [{ model: 'qwen3:14b', framing: 'A1' }] }, { rule: 'RX', readers: [] }, 'RX', true, 1, []]) {
      fs.writeFileSync(f, JSON.stringify({ ...ok, wholeNote: odd }));
      expect(automaticFilingView(root).state, JSON.stringify(odd)).toBe('off');
    }
    fs.writeFileSync(f, '{"v":1,"wholeNote":{"rule":"RX"');   // cut off
    expect(automaticFilingView(root).state).toBe('off');
    fs.writeFileSync(f, JSON.stringify({ ...ok, v: 2 }));
    expect(automaticFilingView(root).state).toBe('off');
    fs.rmSync(f); fs.mkdirSync(f);
    expect(automaticFilingView(root).state).toBe('off');
  });
  it('the page and the Ledger say off on a new vault', async () => {
    const root = vault('views');
    const s = await serve(root);
    try {
      expect((await s.post('/api/tags/list', {})).json.automaticFiling).toEqual({ state: 'off', on: false, differs: [] });
      const html = await (await fetch(`${s.origin}/ledger`)).text();
      expect(html).toMatch(/id="ledger-automatic"[\s\S]*Automatic filing is off/);
    } finally { await s.close(); }
  });
});

describe('turning it on: confirmed, the models present, recorded', () => {
  it('only an explicit true or false; on without the confirmation is refused and changes nothing', async () => {
    const root = vault('confirm');
    const m = await modelServer(ALL()); process.env.SHRUGBIT_OLLAMA_URL = m.url;
    const s = await serve(root);
    try {
      expect((await s.post('/api/tags/automatic-filing', { on: 'yes' })).status).toBe(400);
      const r = await s.post('/api/tags/automatic-filing', { on: true });
      expect(r.status).toBe(400);
      expect(r.json.error).toMatch(/stays off/);
      expect((await s.post('/api/tags/automatic-filing', { on: true, confirm: 'yes' })).status).toBe(400);
      expect((await af()).automaticFilingView(root).state).toBe('off');
      expect(records(root)).toEqual([]);
    } finally { await s.close(); await m.close(); }
  });
  it('the models missing: it stays off, with a plain message naming what is missing, and nothing is recorded', async () => {
    const root = vault('models');
    const s = await serve(root);
    try {
      process.env.SHRUGBIT_OLLAMA_URL = 'http://127.0.0.1:1';
      const down = await s.post('/api/tags/automatic-filing', { on: true, confirm: 'turn on automatic filing' });
      expect(down.status).toBe(409);
      expect(down.json.error).toMatch(/cannot reach the local model server[\s\S]*Automatic filing stays off\./);
      const m = await modelServer(['qwen3:14b', 'embeddinggemma:300m-qat-q8_0']); process.env.SHRUGBIT_OLLAMA_URL = m.url;
      const missing = await s.post('/api/tags/automatic-filing', { on: true, confirm: 'turn on automatic filing' });
      expect(missing.status).toBe(409);
      expect(missing.json.error).toBe('Automatic filing needs these models on this computer, and they are not installed: gemma4:12b, qwen3:8b. Automatic filing stays off.');
      await m.close();
      const old = await modelServer(ALL(), '0.21.2'); process.env.SHRUGBIT_OLLAMA_URL = old.url;
      const tooOld = await s.post('/api/tags/automatic-filing', { on: true, confirm: 'turn on automatic filing' });
      expect(tooOld.status).toBe(409);
      expect(tooOld.json.error).toMatch(/gemma4:12b needs Ollama 0\.40\.21 or later[\s\S]*stays off/);
      await old.close();
      process.env.SHRUGBIT_OLLAMA_URL = 'http://192.0.2.1:11434';
      const remote = await s.post('/api/tags/automatic-filing', { on: true, confirm: 'turn on automatic filing' });
      expect(remote.status).toBe(409);
      expect(remote.json.error).toMatch(/on this computer/);
      expect((await af()).automaticFilingView(root).state).toBe('off');
      expect(records(root)).toEqual([]);
    } finally { await s.close(); }
  });
  it('confirmed with every model present: on, recorded in the decisions chain and on the Ledger page', async () => {
    const root = vault('on');
    const m = await modelServer(ALL()); process.env.SHRUGBIT_OLLAMA_URL = m.url;
    const s = await serve(root);
    try {
      const r = await s.post('/api/tags/automatic-filing', { on: true, confirm: 'turn on automatic filing' });
      expect(r.status).toBe(200);
      expect(r.json.automaticFiling).toEqual({ state: 'on', on: true, differs: [] });
      expect(records(root)).toEqual([{ on: true, was: 'off', rule: 'RX' }]);
      // strict filing was on by default; it is now written on, and that change is recorded too
      expect(records(root, 'strict-filing')).toEqual([{ on: true, was: true, by: 'automatic-filing' }]);
      const html = await (await fetch(`${s.origin}/ledger`)).text();
      expect(html).toMatch(/id="ledger-automatic"[\s\S]*Automatic filing is <b>on<\/b>[\s\S]*turned on/);
      const strictCard = /id="ledger-strict">([\s\S]*?)<\/div>/.exec(html)![1];
      expect(strictCard).not.toMatch(/Nothing is filed[^.]*unless you tap/);
      expect(strictCard).toMatch(/Automatic filing/);
      const off = await s.post('/api/tags/automatic-filing', { on: false });
      expect(off.json.automaticFiling.state).toBe('off');
      expect(records(root).map(x => x.on)).toEqual([true, false]);
    } finally { await s.close(); await m.close(); }
  });
  it('an app\'s key cannot reach the route (owner only)', async () => {
    const root = vault('owner');
    const s = await serve(root);
    try {
      const r = await fetch(`${s.origin}/api/tags/automatic-filing`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: s.origin, Authorization: 'Bearer sb_simulated_app_key' }, body: JSON.stringify({ on: true, confirm: 'turn on automatic filing' }) });
      expect(r.status).toBe(403);
      expect((await af()).automaticFilingView(root).state).toBe('off');
    } finally { await s.close(); }
  });
  it('a record that cannot be written leaves it off and refuses', async () => {
    const { turnOnAutomaticFiling, automaticFilingView } = await af();
    const root = vault('norecord');
    addItem({ kind: 'note', title: 'n', text: 'A simulated line.', share: 'personal' }, root);
    const dec = sentinelPaths(root).decisions;
    fs.rmSync(dec, { force: true, recursive: true });
    fs.mkdirSync(dec, { recursive: true });   // the chain cannot be appended to
    expect(() => turnOnAutomaticFiling(root)).toThrow();
    expect(automaticFilingView(root).state).toBe('off');
    fs.rmSync(dec, { force: true, recursive: true });
  });
});

describe('on is exactly the measured configuration; off returns every line to waiting', () => {
  it('parity: the bench\'s own reading of the measured command line and the switch leave the same settings; off leaves none of them', async () => {
    const { turnOnAutomaticFiling, turnOffAutomaticFiling, filingSettings, measuredSettings, automaticFilingModels, MEASURED_EMBED } = await af();
    const bf = benchFiling(MEASURED.argv);
    expect(bf).toMatchObject({ strictness: 'strict', strictFilingOff: false, zq: true, wholeNote: true, wholeNoteRule: 'RX', rxRelease: 'off' });
    const bench = vault('bench'); applyBenchFiling(bench, bf);
    const product = vault('product'); turnOnAutomaticFiling(product);
    expect(filingSettings(product)).toEqual(filingSettings(bench));
    expect(filingSettings(product)).toEqual(measuredSettings());
    // What the bench sets for the process (model names, the follow-on rule, the area probe) is the product's own default.
    expect(bf.embed).toBe(MEASURED_EMBED);
    expect(bf.secondOpinion).toBe(SECOND_OPINION_MODELS[0]);
    expect(bf.subjectCheck).toBe(SUBJECT_CHECK_MODELS[0]);
    expect(bf.follow).toBe(`${FOLLOW_RULE.mode}:${FOLLOW_RULE.margin}`);
    expect(bf.areaProbe).toBe(true);
    expect(PROBE_USE.on).toBe(process.env.SHRUGBIT_AREA_PROBE !== '0');
    expect(automaticFilingModels().sort()).toEqual([MEASURED_EMBED, SECOND_OPINION_MODELS[0], SUBJECT_CHECK_MODELS[0], ZQ_MODELS[0], 'gemma4:12b'].filter((x, i, a) => a.indexOf(x) === i).sort());
    // Off: none of the measured run's own settings stays (the reader is off); everything else is a fresh vault's.
    turnOffAutomaticFiling(product);
    expect(filingSettings(product).wholeNote).toBeNull();
    expect(filingSettings(product)).toEqual(filingSettings(vault('fresh')));
  });
  it('on puts back the measured settings it owns (strict filing on, the RX release off) and names any other difference', async () => {
    const { turnOnAutomaticFiling, automaticFilingView } = await af();
    const root = vault('owns');
    setStrictFiling(false, root);
    setRxRelease(true, root);
    turnOnAutomaticFiling(root);
    expect(strictFilingOn(root)).toBe(true);
    expect(rxReleaseOn(root)).toBe(false);
    expect(automaticFilingView(root).state).toBe('on');
    setStrictFiling(false, root);
    expect(automaticFilingView(root)).toEqual({ state: 'other', on: false, differs: ['strict filing is off'] });
  });
  it('"other" is said in plain words, and one tap returns to the measured settings (only from "other")', async () => {
    const { turnOnAutomaticFiling, automaticFilingView, returnToMeasured } = await af();
    const tags = await import('../src/context/tags.js');
    const root = vault('other');
    expect(() => returnToMeasured(root), 'not from off').toThrow();
    turnOnAutomaticFiling(root);
    tags.setStrictFiling(false, root); setRxRelease(true, root); tags.setZeroQuestion(false, root); tags.setStrictness('balanced', root); tags.setSecondOpinion(false, root);
    const v = automaticFilingView(root);
    expect(v.state).toBe('other');
    expect(v.differs.length).toBe(5);
    for (const d of v.differs) expect(d).not.toMatch(/zero-question|second opinion|whole-note|\bRX\b|release|layer/i);
    expect(returnToMeasured(root)).toEqual({ state: 'on', on: true, differs: [] });
    expect(records(root).at(-1)).toEqual({ on: true, was: 'other', measured: true });
    expect(() => returnToMeasured(root), 'not from on').toThrow();
  });
  it('the route: "return to the measured settings" only from "other"; the page\'s button does it in one tap', async () => {
    const root = vault('other-route');
    const s = await serve(root);
    try {
      expect((await s.post('/api/tags/automatic-filing', { measured: true })).status).toBe(400);
      (await af()).turnOnAutomaticFiling(root);
      setStrictFiling(false, root);
      const html = await (await fetch(`${s.origin}/tags`)).text();
      const api = async (route: string, body: any) => { const r = await s.post(route, body ?? {}); if (r.status !== 200) throw new Error(r.json.error); return r.json; };
      const pg = runPage(html, { api, confirm: false });
      const card = (p: typeof pg) => p.el('automatic-filing-card').innerHTML as string;
      await until(() => card(pg).includes('but not with the settings'));
      expect(card(pg)).toContain('Automatic filing is on, but not with the settings that were measured');
      const back = elementsWith(card(pg), 'data-action', pg).find(x => x.dataset.automaticFiling === 'measured')!;
      expect(back.textContent).toBe('Return to the measured settings');
      await press(pg, back);
      await until(() => card(pg).includes('Automatic filing is on.'));
      expect(pg.confirms).toEqual([]);
      expect(card(pg)).toContain('Automatic filing is on.');
      expect((await af()).automaticFilingView(root).state).toBe('on');
    } finally { await s.close(); }
  });
  it('the journey: a line waits; with it on, a line rule RX filed goes to its app without a tap; off, it waits again', async () => {
    const { turnOnAutomaticFiling, turnOffAutomaticFiling } = await af();
    const root = vault('journey');
    const factory = createTag({ name: 'The factory', description: 'My job on the line at the factory.', silo: 'work', examples: ['Night shift at the factory again.'] }, root).id;
    const building = createTag({ name: 'The building', description: 'The condo board.', silo: 'work', examples: ['Condo assembly on Thursday.'] }, root).id;
    const text = 'The line stopped twice before lunch.';
    const id = addItem({ kind: 'note', title: 'Tuesday', text, share: 'personal' }, root).id;
    const span = () => analyzeVault(root).find(a => a.file.id === id)!.spans.find(s => s.text === text)!;
    recordModel(root, id, [{ key: span().key, silo: 'work', sub: factory, flag: 'ok', margin: 0.9 }], { model: 'embed:test', prompt: 'embed-v1' });
    recordTags(root, id, [{ key: span().key, tag: null, top: [factory, building], margin: 0.02, second: 0.1 }], 'sig-af');
    const { grant } = createGrant({ vendor: 'Factory app', kinds: ['note'], shares: ['personal'] }, root);
    updateGrantScope(grant.id, compileWhitelist([factory], root), root);
    const reads = () => spanGate(loadGrants(root).find(g => g.id === grant.id)!, span()) === null;
    expect(reads(), 'off: waits').toBe(false);
    turnOnAutomaticFiling(root);
    const f = analyzeVault(root).find(a => a.file.id === id)!.file;
    recordWholeNote(root, id, [{ key: span().key, sig: 'sig-af', h: 'h1', nh: noteHash(f.title, f.body), g: wholeNoteGeneration(root)!, tag: factory, r2: { own: true, this_tag: true, other_tags: [] }, rx: true }], WHOLE_NOTE_BY);
    expect(reads(), 'on: the RX filing goes without a tap').toBe(true);
    turnOffAutomaticFiling(root);
    expect(reads(), 'off again: waits').toBe(false);
    expect(loadState(root).state.tag?.[span().key]?.adj).toBeUndefined();
    // On again: the old filing is not read under the new setting's token; nothing comes back without a fresh read.
    turnOnAutomaticFiling(root);
    expect(reads(), 'on again, before a fresh read: waits').toBe(false);
  });
});

describe('a restore keeps it on only if both vaults have it on', () => {
  const AT = '2026-12-06T00:00:00.000Z';
  const RX = { rule: 'RX', readers: [{ model: 'gemma4:12b', framing: 'A1' }], g: 'abc' };
  const tags = (o: Record<string, unknown>) => Buffer.from(JSON.stringify({ v: 1, tags: [], strictness: 'strict', ...o }));
  const cur = (o: Record<string, unknown> | null | 'damaged') => {
    const d = vault('cur');
    fs.mkdirSync(path.join(d, 'context'));
    if (o === 'damaged') fs.writeFileSync(path.join(d, 'tags.json'), 'not json');
    else if (o) fs.writeFileSync(path.join(d, 'tags.json'), JSON.stringify({ v: 1, tags: [], strictness: 'strict', ...o }));
    return d;
  };
  const restored = async (backup: Record<string, unknown>, current: string | null, mode: 'compared' | 'none' | 'locked') => {
    const p = planStrictRestore(new Map([['tags.json', tags(backup)]]), current, mode, AT, false);
    const d = vault('out');
    const bytes = p.files.get('tags.json');
    if (bytes) fs.writeFileSync(path.join(d, 'tags.json'), bytes);
    return { state: (await af()).automaticFilingView(d).state, said: p.report.tightened.join(' ') };
  };
  it('both on: on', async () => { expect((await restored({ wholeNote: RX }, cur({ wholeNote: RX }), 'compared')).state).toBe('on'); });
  it('backup on, the vault in use off, never set, damaged, missing or locked; a new computer: off, and the report says so', async () => {
    for (const [c, mode] of [[cur({}), 'compared'], [cur(null), 'compared'], [cur('damaged'), 'compared'], [cur({ wholeNote: { rule: 'ZZ', readers: [] } }), 'compared'], [null, 'locked'], [null, 'none']] as const) {
      const r = await restored({ wholeNote: RX }, c, mode);
      expect(r.state, `${mode} ${c}`).toBe('off');
      expect(r.said).toMatch(/automatic filing off/);
    }
  });
  it('the backup cannot bring in its own reader rule; only RX in both vaults restores it on, with the vault in use\'s own setting', async () => {
    const J4 = { rule: 'J4', readers: [{ model: 'qwen3:14b', framing: 'A1' }, { model: 'qwen3:14b', framing: 'B1' }], g: 'j4' };
    const G1 = { rule: 'G1', readers: [{ model: 'gemma4:12b', framing: 'A1' }], g: 'g1' };
    const ruleOf = (p: ReturnType<typeof planStrictRestore>) => { const b = p.files.get('tags.json'); return b ? (JSON.parse(b.toString()) as { wholeNote?: { rule: string; g?: string } }).wholeNote : undefined; };
    for (const back of [J4, G1]) {
      const p = planStrictRestore(new Map([['tags.json', tags({ wholeNote: back })]]), cur({ wholeNote: RX }), 'compared', AT, false);
      expect(ruleOf(p), back.rule).toBeUndefined();
      expect((await restored({ wholeNote: back }, cur({ wholeNote: RX }), 'compared')).state, back.rule).toBe('off');
    }
    for (const now of [J4, G1]) expect((await restored({ wholeNote: RX }, cur({ wholeNote: now }), 'compared')).state, now.rule).toBe('off');
    const p = planStrictRestore(new Map([['tags.json', tags({ wholeNote: { ...RX, g: 'from-backup' } })]]), cur({ wholeNote: { ...RX, g: 'mine' } }), 'compared', AT, false);
    expect(ruleOf(p)).toEqual({ ...RX, g: 'mine' });
  });
  it('backup off or odd, the vault in use on: off', async () => {
    expect((await restored({}, cur({ wholeNote: RX }), 'compared')).state).toBe('off');
    expect((await restored({ wholeNote: { rule: 'RX' } }, cur({ wholeNote: RX }), 'compared')).state).toBe('off');
  });
  it('through the real backup and restore', async () => {
    const { turnOnAutomaticFiling, turnOffAutomaticFiling, automaticFilingView } = await af();
    const old = vault('old'); registerRoot(old);
    addItem({ kind: 'note', text: 'simulated note', share: 'personal' }, old);
    turnOnAutomaticFiling(old);
    const { blob } = makeBackup(old, 'simulated backup passphrase 1', { kdf: { t: 1, m: 8192, p: 1 } });
    const both = path.join(vault('new1'), 'restored');
    restoreBackup(blob, 'simulated backup passphrase 1', both, { encrypt: false, current: old });
    expect(automaticFilingView(both).state, 'both on').toBe('on');
    turnOffAutomaticFiling(old);
    const one = path.join(vault('new2'), 'restored');
    restoreBackup(blob, 'simulated backup passphrase 1', one, { encrypt: false, current: old });
    expect(automaticFilingView(one).state, 'only the backup on').toBe('off');
  });
});

describe('the Review page: the card, its words and a real press of each button', () => {
  const card = (pg: ReturnType<typeof runPage>) => pg.el('automatic-filing-card').innerHTML as string;
  const text = (h: string) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  it('the page carries the card after strict filing; its words: no figure typed by hand, "simulated", no em dash', async () => {
    const html = renderTags('n');
    expect(html.indexOf('id="automatic-filing-card"')).toBeGreaterThan(html.indexOf('id="strict-filing-card"'));
    const script = /<script nonce="[^"]+">([\s\S]*?)<\/script>/.exec(html)![1];
    const own = script.slice(script.indexOf('// Automatic filing'), script.indexOf("handlers['automatic-filing']") + 900);
    expect(own).not.toMatch(/\u2014|\u2013/);
    // The card says simulated, never the other word (built from its parts so this file does not carry it).
    expect(own).not.toMatch(new RegExp(['ma', 'de[- ]up'].join(''), 'i'));
    const root = vault('words');
    const s = await serve(root);
    try {
      for (const state of ['off', 'on', 'other'] as const) {
        const api = async (p: string, body: any) => { const j = (await s.post(p, body ?? {})).json; return p === '/api/tags/list' ? { ...j, automaticFiling: { state, on: state === 'on', differs: state === 'other' ? ['strict filing is off'] : [] } } : j; };
        const pg = runPage(html, { api });
        await until(() => card(pg) !== '');
        const t = text(card(pg));
        expect(t, state).toContain(state === 'on' ? 'Automatic filing is on.' : state === 'off' ? 'Automatic filing is off.' : 'not with the settings that were measured');
        expect(t, state).not.toMatch(/\d/);
        expect(t, state).not.toMatch(/\u2014/);
        if (state !== 'other') expect(t, state).toMatch(/simulated people/);
        if (state !== 'other') expect(t, state).toMatch(/docs\/RESULTS\.md/);
      }
    } finally { await s.close(); }
  });
  for (const yes of [true, false]) {
    it(yes ? 'off, Turn on pressed and confirmed: the plain confirmation, the request, on; Turn off pressed: off, waits again' : 'Turn on pressed, answered No: nothing is sent and it stays off', async () => {
      const root = vault('page');
      const m = await modelServer(ALL()); process.env.SHRUGBIT_OLLAMA_URL = m.url;
      const s = await serve(root);
      try {
        const html = await (await fetch(`${s.origin}/tags`)).text();
        const sent: any[] = [];
        const api = async (route: string, body: any) => { if (route === '/api/tags/automatic-filing') sent.push(body); const r = await s.post(route, body ?? {}); if (r.status !== 200) throw new Error(r.json.error); return r.json; };
        const pg = runPage(html, { api, confirm: yes });
        await until(() => card(pg).includes('Automatic filing is off'));
        expect(card(pg)).toContain('Automatic filing is off');
        await press(pg, elementsWith(card(pg), 'data-action', pg).find(x => x.dataset.action === 'automatic-filing' && x.dataset.automaticFiling === 'on')!);
        if (yes) await until(() => card(pg).includes('Automatic filing is on.'));
        expect(pg.confirms).toEqual([CONFIRM]);
        if (!yes) {
          expect(sent).toEqual([]);
          expect(card(pg)).toContain('Automatic filing is off');
          expect((await af()).automaticFilingView(root).state).toBe('off');
          return;
        }
        expect(sent).toEqual([{ on: true, confirm: 'turn on automatic filing' }]);
        expect(card(pg)).toContain('Automatic filing is on.');
        // The two cards say what each setting does, with no contradiction.
        const strict = text(pg.el('strict-filing-card').innerHTML);
        expect(strict).toMatch(/Strict filing is on/);
        expect(strict).not.toMatch(/Nothing is filed[^.]*unless you tap/);
        expect(strict).toMatch(/Automatic filing \(below\) is on/);
        expect((await af()).automaticFilingView(root).state).toBe('on');
        await press(pg, elementsWith(card(pg), 'data-action', pg).find(x => x.dataset.action === 'automatic-filing' && x.dataset.automaticFiling === 'off')!);
        await until(() => card(pg).includes('Automatic filing is off'));
        expect(pg.confirms.length, 'off asks nothing').toBe(1);
        expect(sent[1]).toEqual({ on: false });
        expect(card(pg)).toContain('Automatic filing is off');
        expect(pg.toasts.some(t => /Strict filing stays on/.test(t.msg))).toBe(true);
        expect((await af()).automaticFilingView(root).state).toBe('off');
        expect(strictFilingOn(root)).toBe(true);
      } finally { await s.close(); await m.close(); }
    });
  }
  it('Turn on pressed and confirmed with the models missing: the reason is shown in the card and it stays off', async () => {
    const root = vault('page-missing');
    process.env.SHRUGBIT_OLLAMA_URL = 'http://127.0.0.1:1';
    const s = await serve(root);
    try {
      const html = await (await fetch(`${s.origin}/tags`)).text();
      const api = async (route: string, body: any) => { const r = await s.post(route, body ?? {}); if (r.status !== 200) throw new Error(r.json.error); return r.json; };
      const pg = runPage(html, { api, confirm: true });
      await until(() => card(pg) !== '');
      await press(pg, elementsWith(card(pg), 'data-action', pg).find(x => x.dataset.automaticFiling === 'on')!);
      await until(() => card(pg).includes('automatic-filing-msg'));
      expect(card(pg)).toContain('Automatic filing is off');
      expect(card(pg)).toMatch(/id="automatic-filing-msg"[^>]*>Shrugbit cannot reach the local model server[^<]*Automatic filing stays off\./);
      expect(pg.toasts.some(t => t.error && /stays off/.test(t.msg))).toBe(true);
      expect((await af()).automaticFilingView(root).state).toBe('off');
    } finally { await s.close(); }
  });
});
