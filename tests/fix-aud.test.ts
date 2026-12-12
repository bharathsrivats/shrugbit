// Audit B on 0d43818 (B1 to B5), audit A (A1, A3, the helper-rule note) and the review's read of 0d43818 (R1 to R4).
// Each cell fails on 0d43818 and passes after the fix.
// B1 a restore compares and drops the lines taps taught (lessons) like the rest of the tag teaching.
// B2 an off setting that could not be saved is saved as soon as the folder can be written, so another process reads off too.
// B3 (+A1, R1) a taught line leaves the tag layer when its note, its line or the person's decision on it is gone or made private.
// A3 an answer for many lines at once teaches nothing.
// B4 tags.json is changed under a lock every Shrugbit process honours.
// B5 a stop between "reader on" and its Ledger record never leaves the reader on with no record.
// R3 the caretaker reuses lockedInRecord. R4 a standing rule's approval passes the hint hold.
// Simulated notes, temporary vaults, loopback only; the model server is pointed at a closed loopback port, so no model is called.
import { describe, it, expect, afterAll, beforeAll, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { addItem, trashItem, listContext } from '../src/context/vault.js';
import { createTag, tagsVersion, tagExamples, learnFromTap, setStrictFiling, getStrictFilingRaw, getWholeNoteRaw } from '../src/context/tags.js';
import { analyzeVault, type SpanView } from '../src/sentinel/analyze.js';
import { loadState, recordModel, recordTags, recordWholeNote, recordUser, sentinelPaths } from '../src/sentinel/state.js';
import { readChain } from '../src/sentinel/chain.js';
import { WHOLE_NOTE_BY, enableWholeNote } from '../src/sentinel/whole-note.js';
import { noteHash, wholeNoteGeneration } from '../src/sentinel/whole-note-config.js';
import { turnOnAutomaticFiling, turnOffAutomaticFiling, automaticFilingView, AUTOMATIC_FILING_RECORD } from '../src/sentinel/automatic-filing.js';
import { createGrant, loadGrants, updateGrantScope } from '../src/connect/grants.js';
import { everydayUnsure } from '../src/connect/caretaker.js';
import { lockedInRecord } from '../src/sentinel/hint-hold.js';
import { makeBackup, restoreBackup } from '../src/vault/backup.js';
import { forgetDecisions } from '../src/sentinel/state.js';
import { homePaths } from '../src/home.js';
import { createUiServer } from '../src/server.js';
import { freePort } from './helpers/ports.js';

process.env.CI = '1';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..');
const TSX = path.join(REPO, 'node_modules', 'tsx', 'dist', 'loader.mjs');
const SRC = path.join(REPO, 'src');
const roots: string[] = [];
const mk = (p: string) => { const r = fs.mkdtempSync(path.join(os.tmpdir(), p)); roots.push(r); return r; };
afterAll(() => { for (const r of roots) { try { fs.chmodSync(r, 0o700); fs.chmodSync(homePaths(r).root, 0o700); } catch { /* gone */ } fs.rmSync(r, { recursive: true, force: true }); } });

// No model: the model server is a loopback port nothing listens on.
let savedUrl: string | undefined;
beforeAll(async () => { savedUrl = process.env.SHRUGBIT_OLLAMA_URL; process.env.SHRUGBIT_OLLAMA_URL = `http://127.0.0.1:${await freePort()}`; });
afterAll(() => { if (savedUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = savedUrl; });

interface NoteOpts { title?: string; top: string[]; pair?: string[]; alts?: string[]; margin?: number }
function fv() {
  const root = mk('shrugbit-fixaud-');
  const garden = createTag({ name: 'Garden', description: 'My vegetable plot and what grows there.', silo: 'interests', examples: ['Sowed the beans in row three.'] }, root).id;
  enableWholeNote(root);
  const note = (text: string, o: NoteOpts) => {
    const id = addItem({ kind: 'note', title: o.title ?? 'Saturday', text, share: 'personal' }, root).id;
    const an = () => analyzeVault(root).find(a => a.file.id === id)!;
    const span = (t: string) => an().spans.find(s => s.text === t)!;
    const sents = an().spans.filter(s => s.unit !== 'heading');
    recordModel(root, id, sents.map(s => ({ key: s.key, silo: 'interests' as never, sub: 'hobbies', flag: 'ok' as const, margin: 0.9, alts: o.alts ?? ['interests/hobbies', 'interests/media'] })), { model: 'embed:test', prompt: 'embed-v1' });
    recordTags(root, id, sents.map(s => ({ key: s.key, tag: null, top: o.top, margin: o.margin ?? 0.01, second: 0.3, ...(o.pair ? { pair: { model: 'embed:pair-test', top: o.pair, margin: o.margin ?? 0.01, second: 0.3 } } : {}) })), `sig-${id}`);
    const f = an();
    const state = loadState(root).state;
    recordWholeNote(root, id, sents.map(s => ({ key: s.key, sig: state.tag![s.key].sig, h: 'h-test', nh: noteHash(f.file.title, f.file.body), g: wholeNoteGeneration(root)!, tag: null, named: { tag: null, prot: [], tv: tagsVersion(root) }, nameOnly: true as const })), WHOLE_NOTE_BY);
    return { id, span: span as (t: string) => SpanView };
  };
  return { root, garden, note };
}

let root = ''; let server: http.Server; let origin = ''; let V: ReturnType<typeof fv>;
const post = async (p: string, body: unknown, headers: Record<string, string> = {}) => { const r = await fetch(`${origin}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, ...headers }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json() as any }; };
const taught = (t: string) => tagExamples(root).some(e => e.tag === V.garden && e.weight === 3 && e.text === t);
const onDisk = (t: string) => fs.readFileSync(path.join(homePaths(root).root, 'tags.json'), 'utf8').includes(t);
const tap = (a: { id: string; span: (t: string) => SpanView }, t: string, headers?: Record<string, string>) => post('/api/review/decide', { fileId: a.id, key: a.span(t).key, tags: [V.garden] }, headers);

describe('with the page server', () => {
  beforeEach(async () => {
    V = fv(); root = V.root;
    const port = await freePort();
    origin = `http://127.0.0.1:${port}`;
    server = createUiServer({ port, mcpPort: port + 1, root });
    await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  });
  afterEach(() => { server.close(); server.closeAllConnections?.(); });

  const T = 'Sowed the broad beans by the shed.';
  const tapped = async () => {
    const a = V.note(T, { top: [V.garden, 'media'], pair: [V.garden, 'hobbies'] });
    expect((await tap(a, T)).status).toBe(200);
    expect(taught(T)).toBe(true); // the positive control: this tap teaches
    return a;
  };

  describe('A taught line leaves with what it stood on', () => {
    it('B3-1 "Undo my choice" on the line', async () => {
      const a = await tapped();
      expect((await post('/api/span/set', { fileId: a.id, key: a.span(T).key, clear: true })).status).toBe(200);
      expect(taught(T)).toBe(false); expect(onDisk(T)).toBe(false);
    });
    it('B3-2 / R1 "Keep whole note private"', async () => {
      const a = await tapped();
      expect((await post('/api/review/keep-note-private', { fileId: a.id })).status).toBe(200);
      expect(taught(T)).toBe(false); expect(onDisk(T)).toBe(false);
    });
    it('R1 the whole note given a locked area on the Notes page', async () => {
      const a = await tapped();
      expect((await post('/api/me/silo', { id: a.id, silo: 'health' })).status).toBe(200);
      expect(taught(T)).toBe(false); expect(onDisk(T)).toBe(false);
    });
    it('A1 the toast\'s Undo of the tap', async () => {
      const a = V.note(T, { top: [V.garden, 'media'], pair: [V.garden, 'hobbies'] });
      const r = await tap(a, T, { 'x-shrugbit-undo': '1' });
      expect(r.status).toBe(200);
      expect(taught(T)).toBe(true);
      expect(typeof r.json.undo?.token).toBe('string');
      expect((await post('/api/undo', { token: r.json.undo.token })).status).toBe(200);
      expect(loadState(root).state.user[a.span(T).key] ?? null).toBeNull();
      expect(taught(T)).toBe(false); expect(onDisk(T)).toBe(false);
    });
    it('B3-3 the line removed from the note file by hand (dropped at the next change on the page)', async () => {
      const a = await tapped();
      const f = listContext(root).find(x => x.id === a.id)!;
      const fp = path.join(homePaths(root).root, 'context', f.file);
      fs.writeFileSync(fp, fs.readFileSync(fp, 'utf8').replace(T, 'Nothing here now.'));
      const other = addItem({ kind: 'note', title: 'Other', text: 'A plain line.', share: 'personal' }, root).id;
      expect((await post('/api/me/share', { id: other, share: 'personal' })).status).toBe(200);
      expect(taught(T)).toBe(false); expect(onDisk(T)).toBe(false);
    });
    it('B3-4 the note file deleted in Finder (dropped at the next sweep, which needs no model for it)', async () => {
      const a = await tapped();
      const f = listContext(root).find(x => x.id === a.id)!;
      fs.rmSync(path.join(homePaths(root).root, 'context', f.file));
      const { sweep } = await import('../src/sentinel/sweep.js');
      await expect(sweep(root)).rejects.toThrow(/not available/);
      expect(taught(T)).toBe(false); expect(onDisk(T)).toBe(false);
    });
    it('B3-5 trashed while tags.json could not be used, then repaired', async () => {
      const a = await tapped();
      const tj = path.join(homePaths(root).root, 'tags.json');
      const good = fs.readFileSync(tj, 'utf8');
      const j = JSON.parse(good); j.tags.push({ id: 't-odd', name: 'x', description: '', silo: 'nope', examples: [] }); fs.writeFileSync(tj, JSON.stringify(j));
      expect(trashItem(a.id, root)).toBe(true);
      fs.writeFileSync(tj, good);
      const { sweep } = await import('../src/sentinel/sweep.js');
      await expect(sweep(root)).rejects.toThrow(/not available/);
      expect(taught(T)).toBe(false); expect(onDisk(T)).toBe(false);
    });
    it('control: a taught line whose note, line and decision all stand is kept through the same checks', async () => {
      await tapped();
      const other = addItem({ kind: 'note', title: 'Other', text: 'A plain line.', share: 'personal' }, root).id;
      expect((await post('/api/me/share', { id: other, share: 'personal' })).status).toBe(200);
      const { sweep } = await import('../src/sentinel/sweep.js');
      await expect(sweep(root)).rejects.toThrow(/not available/);
      expect(taught(T)).toBe(true);
    });
  });

  describe('An answer for many lines at once teaches nothing', () => {
    it('a whole column approved with one tap files the lines and teaches none of them', async () => {
      const lines = ['Sowed the broad beans by the shed.', 'Staked the peas along the fence.', 'Watered the leeks at dusk.'];
      const notes = lines.map((t, i) => ({ t, n: V.note(t, { title: `Day ${i}`, top: [V.garden, 'media'], pair: [V.garden, 'hobbies'], margin: 0.3 }) }));
      const grid = (await post('/api/review/grid', {})).json;
      const col = (grid.columns ?? []).find((c: any) => c.approve && c.tag === V.garden);
      expect(col, JSON.stringify(grid).slice(0, 400)).toBeTruthy();
      const asked = notes.map(x => ({ fileId: x.n.id, key: x.n.span(x.t).key }));
      const r = await post('/api/review/decide-batch', { lines: asked, suggested: V.garden });
      expect(r.status).toBe(200);
      expect(r.json.filed).toBe(3);
      for (const x of notes) expect(loadState(root).state.user[x.n.span(x.t).key]?.tags).toEqual([V.garden]);
      for (const t of lines) expect(taught(t)).toBe(false);
      // control: the same kind of line answered by a tap on its own card teaches
      const t4 = 'Thinned the carrots by the gate.';
      const n4 = V.note(t4, { title: 'Day 4', top: [V.garden, 'media'], pair: [V.garden, 'hobbies'], margin: 0.3 });
      expect((await tap(n4, t4)).status).toBe(200);
      expect(taught(t4)).toBe(true);
    });
  });
});

describe('A restore and the lines taps taught', () => {
  const PW = 'simulated backup words here';
  let n = 0;
  function make() {
    const r = mk('shrugbit-fixaud-b1-');
    const tag = createTag({ name: 'Garden', description: 'My vegetable plot.', silo: 'interests', examples: ['Sowed the beans in row three.'] }, r).id;
    const id = addItem({ kind: 'note', title: 'Saturday', text: 'Sowed the purple kohlrabi by the shed.', share: 'public' }, r).id;
    const g = createGrant({ vendor: 'TagApp', kinds: ['note'], shares: ['public'], days: null }, r).grant;
    updateGrantScope(g.id, { silos: ['interests'], tags: [tag] }, r);
    return { r, tag, id, gid: g.id };
  }
  const restore = (blob: Uint8Array, current: string) => {
    const to = path.join(mk('shrugbit-fixaud-b1r-'), `v${++n}`);
    const out = restoreBackup(blob, PW, to, { current, encrypt: false, keychain: false });
    forgetDecisions();
    return { to, strict: out.strict };
  };
  const paused = (r: string, gid: string) => !!loadGrants(r).find(g => g.id === gid)!.paused;
  it('a lesson added after the backup pauses the connection limited to tags', () => {
    const m = make();
    const blob = makeBackup(m.r, PW, { withConnections: true }).blob;
    expect(learnFromTap(m.tag, 'Mulched the leeks.', m.r, 'picked', m.id)).toBe(true);
    expect(paused(restore(blob, m.r).to, m.gid)).toBe(true);
  });
  it('control: the same restore with nothing taught since leaves the connection as it was', () => {
    const m = make();
    const blob = makeBackup(m.r, PW, { withConnections: true }).blob;
    expect(paused(restore(blob, m.r).to, m.gid)).toBe(false);
  });
  it('a lesson in the backup whose note was trashed since: paused, its text not restored, and the report says so', () => {
    const m = make();
    expect(learnFromTap(m.tag, 'Sowed the purple kohlrabi by the shed.', m.r, 'picked', m.id)).toBe(true);
    const blob = makeBackup(m.r, PW, { withConnections: true }).blob;
    expect(trashItem(m.id, m.r)).toBe(true);
    const r = restore(blob, m.r);
    expect(paused(r.to, m.gid)).toBe(true);
    expect(fs.readFileSync(path.join(r.to, 'tags.json'), 'utf8')).not.toContain('kohlrabi');
    expect(tagExamples(r.to).some(e => e.text.includes('kohlrabi'))).toBe(false);
    expect([...r.strict.tightened, ...r.strict.mayLoosen].some(s => /tag/i.test(s))).toBe(true);
  });
});

describe('An off setting that could not be saved reaches every process once it can be saved', () => {
  it.skipIf(process.getuid?.() === 0)('the saved setting reads off soon after the folder can be written again, with no second tap', async () => {
    const r = mk('shrugbit-fixaud-b2-');
    createTag({ name: 'Garden', description: 'My plot.', silo: 'interests', examples: ['Beans in row three.'] }, r);
    turnOnAutomaticFiling(r);
    expect(automaticFilingView(r).state).toBe('on');
    const dir = homePaths(r).root;
    const tj = path.join(dir, 'tags.json');
    fs.chmodSync(dir, 0o500);
    try { expect(() => turnOffAutomaticFiling(r)).toThrow(); } finally { fs.chmodSync(dir, 0o700); }
    expect(getWholeNoteRaw(r)).toBeNull(); // this process: off at once (F3)
    // Another process reads the saved file. Wait up to 4 s for the retry; nothing else in this test touches the setting.
    const t0 = Date.now();
    while (Date.now() - t0 < 4000 && JSON.parse(fs.readFileSync(tj, 'utf8')).wholeNote !== undefined) await new Promise(res => setTimeout(res, 100));
    expect(JSON.parse(fs.readFileSync(tj, 'utf8')).wholeNote).toBeUndefined();
    // A second process, as an app's stdio connection is, reads it off.
    const child = path.join(mk('shrugbit-fixaud-b2c-'), 'child.mts');
    fs.writeFileSync(child, `const { getWholeNoteRaw } = await import(${JSON.stringify(path.join(SRC, 'context', 'tags.ts'))});\nconsole.log(JSON.stringify(getWholeNoteRaw(process.argv[2])));\n`);
    const out = spawnSync(process.execPath, ['--import', TSX, child, r], { encoding: 'utf8', env: { ...process.env, CI: '1' } });
    expect(out.stdout.trim()).toBe('null');
    // The Ledger records the late save.
    const recs = (readChain(sentinelPaths(r).decisions).entries as any[]).filter(e => (e.type ?? e.entry?.type) === AUTOMATIC_FILING_RECORD).map(e => e.data ?? e.entry?.data);
    expect(recs.some(d => d?.on === false && d?.saved === 'late')).toBe(true);
  });
});

describe('Tags.json is changed under a lock every Shrugbit process honours', () => {
  it('a change waits for a lock held by another running process, and is refused (nothing written) when it is not released', () => {
    const r = mk('shrugbit-fixaud-b4-');
    createTag({ name: 'Garden', description: 'My plot.', silo: 'interests', examples: ['Beans in row three.'] }, r);
    setStrictFiling(false, r);
    const lock = path.join(homePaths(r).root, 'tags.json.lock');
    fs.writeFileSync(lock, `${process.ppid}:0123456789abcdef`, { mode: 0o600 });
    try { expect(() => setStrictFiling(true, r)).toThrow(/another Shrugbit process/); } finally { fs.rmSync(lock, { force: true }); }
    expect(getStrictFilingRaw(r)).toBe('off');
    setStrictFiling(true, r);
    expect(getStrictFilingRaw(r)).toBe('on');
  }, 20_000);
  it('strict filing turned on beside a second process writing lessons in a loop stays on every time', async () => {
    const r = mk('shrugbit-fixaud-b4w-');
    const tag = createTag({ name: 'Garden', description: 'My plot.', silo: 'interests', examples: ['Beans in row three.'] }, r).id;
    setStrictFiling(false, r);
    const child = path.join(mk('shrugbit-fixaud-b4c-'), 'writer.mts');
    fs.writeFileSync(child, [
      `import fs from 'node:fs'; import path from 'node:path';`,
      `const tags = await import(${JSON.stringify(path.join(SRC, 'context', 'tags.ts'))});`,
      `const [root, tag] = process.argv.slice(2); const end = Date.now() + 25000; let i = 0;`,
      `while (Date.now() < end && !fs.existsSync(path.join(root, 'stop'))) { tags.learnFromTap(tag, 'Simulated line ' + i + '.', root, 'picked', 'n' + (i++)); if (i === 3) fs.writeFileSync(path.join(root, 'ready'), ''); }`,
    ].join('\n'));
    const p = spawn(process.execPath, ['--import', TSX, child, r, tag], { env: { ...process.env, CI: '1' }, stdio: 'ignore' });
    const exited = new Promise(res => p.on('exit', res));
    const t0 = Date.now();
    while (!fs.existsSync(path.join(r, 'ready')) && Date.now() - t0 < 15000) await new Promise(res => setTimeout(res, 20));
    expect(fs.existsSync(path.join(r, 'ready'))).toBe(true);
    let lost = 0;
    for (let i = 0; i < 40; i++) {
      setStrictFiling(false, r); await new Promise(res => setTimeout(res, 30));
      setStrictFiling(true, r); await new Promise(res => setTimeout(res, 50));
      if (getStrictFilingRaw(r) !== 'on') lost++;
    }
    fs.writeFileSync(path.join(r, 'stop'), ''); await exited;
    expect(lost).toBe(0);
  }, 60_000);
});

describe('A stop between turning the reader on and its Ledger record', () => {
  it('at every write of turning automatic filing on, "reader on" means a record exists', () => {
    const child = path.join(mk('shrugbit-fixaud-b5c-'), 'on.mts');
    fs.writeFileSync(child, `const af = await import(${JSON.stringify(path.join(SRC, 'sentinel', 'automatic-filing.ts'))});\naf.turnOnAutomaticFiling(process.argv[2]);\n`);
    const bad: string[] = [];
    let killed = 0;
    for (let n = 1; n <= 14; n++) {
      const r = mk('shrugbit-fixaud-b5-');
      const out = spawnSync(process.execPath, ['--import', TSX, child, r], { env: { ...process.env, CI: '1', SHRUGBIT_FAILPOINT: `write:after-rename:${n}` }, encoding: 'utf8' });
      const state = automaticFilingView(r).state;
      let recs = 0;
      try { recs = (readChain(sentinelPaths(r).decisions).entries as any[]).filter(e => (e.type ?? e.entry?.type) === AUTOMATIC_FILING_RECORD && (e.data ?? e.entry?.data)?.on === true).length; } catch { recs = 0; }
      if (state !== 'off' && recs === 0) bad.push(`kill after write ${n}: reader ${state}, no record`);
      if (!out.signal) break;
      killed++;
    }
    expect(killed).toBeGreaterThan(2); // the failpoint did stop it part way, several times
    expect(bad).toEqual([]);
  }, 120_000);
});

describe('One test of "a locked area anywhere in the sorter\'s record"', () => {
  it('caretaker.ts everydayUnsure reads lockedInRecord and keeps no copy of its field list', () => {
    const src = fs.readFileSync(path.join(REPO, 'src', 'connect', 'caretaker.ts'), 'utf8');
    const body = src.slice(src.indexOf('export function everydayUnsure'), src.indexOf('\n}\n', src.indexOf('export function everydayUnsure')));
    expect(body).toContain('lockedInRecord(s)');
    expect(body).not.toMatch(/second\.of|\.alts|\.ctx|was\b/);
    // And it answers as lockedInRecord does on a record with a locked nearest guess.
    const s = { state: 'pending', areaUnsure: true, user: null, silo: 'interests', silos: ['interests'], buckets: ['interests/hobbies'], detections: [], model: { model: 'embed:x', silo: 'interests', alts: ['health/condition'] } } as unknown as SpanView;
    expect(lockedInRecord(s)).toBe(true);
    expect(everydayUnsure(s)).toBe(false);
  });
});

describe('A standing rule\'s approval passes the hint hold like any machine filing', () => {
  it('with strict filing off, a rule approval of a line whose sorter record holds a locked area files nothing; the person\'s own tap still files', () => {
    V = fv(); root = V.root;
    setStrictFiling(false, root);
    const t1 = 'Paid the seed order at the allotment.';
    const t2 = 'Paid the fencing order at the allotment.';
    const a = V.note(t1, { title: 'Rule', top: [V.garden, 'media'], alts: ['interests/hobbies', 'money/bills'] });
    const b = V.note(t2, { title: 'Mine', top: [V.garden, 'media'], alts: ['interests/hobbies', 'money/bills'] });
    expect(lockedInRecord(a.span(t1))).toBe(true);
    recordUser(root, a.id, a.span(t1).key, { tags: [V.garden], rule: true } as never);
    recordUser(root, b.id, b.span(t2).key, { tags: [V.garden] });
    expect(a.span(t1).tags ?? []).not.toContain(V.garden);
    expect(b.span(t2).tags).toContain(V.garden);
  });
});

describe('L1 (trace, proof not fix): the RX release and a line filed in a locked area', () => {
  it('with the RX release on, a shareable line the sorter filed in Health, delivered by RX to an everyday tag, reaches no app granted only that tag; the same line filed in an everyday area does (control)', async () => {
    const { setRxRelease, rxReleaseOn } = await import('../src/sentinel/rx-release.js');
    const { spanGate } = await import('../src/sentinel/policy.js');
    const { compileWhitelist } = await import('../src/context/tags.js');
    const run = (silo: 'health' | 'interests', sub: string) => {
      const r = mk('shrugbit-fixaud-l1-');
      const garden = createTag({ name: 'Garden', description: 'My vegetable plot and what grows there.', silo: 'interests', examples: ['Sowed the beans in row three.'] }, r).id;
      const text = 'Walked the long loop by the river before lunch.';
      const id = addItem({ kind: 'note', title: 'Tuesday', text, share: 'personal' }, r).id;
      const span = () => analyzeVault(r).find(a => a.file.id === id)!.spans.find(s => s.text === text)!;
      recordModel(r, id, [{ key: span().key, silo, sub, flag: 'ok', margin: 0.9, alts: [`${silo}/${sub}`] } as never], { model: 'embed:test', prompt: 'embed-v1' });
      recordTags(r, id, [{ key: span().key, tag: null, top: [garden, 'media'], margin: 0.02, second: 0.1 }], 'sig-l1');
      turnOnAutomaticFiling(r);
      setRxRelease(true, r);
      expect(rxReleaseOn(r)).toBe(true);
      const f = analyzeVault(r).find(a => a.file.id === id)!.file;
      recordWholeNote(r, id, [{ key: span().key, sig: 'sig-l1', h: 'h1', nh: noteHash(f.title, f.body), g: wholeNoteGeneration(r)!, tag: garden, r2: { own: true, this_tag: true, other_tags: [] }, rx: true } as never], WHOLE_NOTE_BY);
      const g = createGrant({ vendor: 'Garden app', kinds: ['note'], shares: ['personal'] }, r).grant;
      updateGrantScope(g.id, compileWhitelist([garden], r), r);
      const s = span();
      return { s, gate: spanGate(loadGrants(r).find(x => x.id === g.id)!, s), garden };
    };
    const locked = run('health', 'condition');
    expect(locked.s.detections).toEqual([]);
    expect(locked.s.silos).toContain('health');
    expect(locked.s.tags ?? []).not.toContain(locked.garden);     // the hint hold (analyze.ts) empties the everyday tag
    expect(locked.s.strictHeld ?? []).toContain(locked.garden);   // and offers it as a one-tap card
    expect(locked.s.rxRelease).not.toBe(true);
    expect(locked.gate).not.toBeNull();                           // spanGate withholds it from the Garden-only app
    const everyday = run('interests', 'hobbies');
    expect(everyday.s.tags).toEqual([everyday.garden]);           // control: the fixture does deliver by RX
    expect(everyday.gate).toBeNull();
    // Recorded: the hint hold is the one layer that stops this. With the release on, rule RX stores the filing
    // (whole-note.ts filedHoldsRx waives the locked area for a shareable line) and spanGate alone would pass a copy still carrying the
    // tag; tests/rx-release.test.ts (a) pins that RX stores it and the card names it. This cell fails if the hold ever stops covering it.
  });
});
