// The RX release ships OFF wherever a person's vault starts (a new vault, rule RX turned on, a restore, a missing, damaged or odd
// setting). It stays an explicit, experimental opt-in the person turns on and off (setRxRelease), recorded in the Ledger. Every fresh-people
// privacy failure passed only through a hold the release waives; with it off each is held.
// Cells: the defaults; the three fresh failure shapes and every release-only path, held with the release as a vault starts; RX decisions
// that need no release still file (C1 keeps them); with the release explicitly on, the previous behaviour remains. Sentences are invented
// here (no line of any set); stand-in model server on 127.0.0.1 only; throwaway vaults. Failing first on a2e8eec: the cells marked (red).
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { addItem, getContext } from '../src/context/vault.js';
import { analyzeVault, type SpanView } from '../src/sentinel/analyze.js';
import { WHOLE_NOTE_FORGET, loadState, recordModel, recordTags, recordWholeNote } from '../src/sentinel/state.js';
import { spanGate } from '../src/sentinel/policy.js';
import { createGrant, loadGrants, updateGrantScope } from '../src/connect/grants.js';
import { TagsDamaged, compileWhitelist, createTag, getWholeNoteRaw, setWholeNoteRaw } from '../src/context/tags.js';
import { tagSignature } from '../src/sentinel/sweep.js';
import { subjectCheckTodo } from '../src/sentinel/subject-check.js';
import { AGREEMENT_RULES, DEFAULT_RULE, WHOLE_NOTE_BY, disableWholeNote, enableWholeNote, tagCards, wholeNoteConfig, wholeNoteSweep, confirmedTag, verifiedHolds, type ReaderLine } from '../src/sentinel/whole-note.js';
import { r2Parse, r2Passes, r2Request, R2_SYSTEM } from '../src/sentinel/whole-note-verify.js';
import { wholeNoteGeneration } from '../src/sentinel/whole-note-config.js';
import { wholeNoteCheck } from '../src/doctor.js';
import { freePort } from './helpers/ports.js';
import { ensureHome } from '../src/home.js';
import { recordUser, forgetWholeNote } from '../src/sentinel/state.js';
import { noteHash } from '../src/sentinel/whole-note-config.js';
import { setStrictFiling } from '../src/context/tags.js';
import { rxDecide, type RxInput } from '../src/sentinel/rx-decide.js';
import { planStrictRestore } from '../src/vault/restore-strict.js';
import { makeBackup, restoreBackup } from '../src/vault/backup.js';
import { registerRoot } from '../src/secure/vault-fs.js';
import { getRxReleaseRaw } from '../src/context/tags.js';
import { rxInputOf } from '../src/sentinel/rx-inputs.js';
import { R1_SYSTEM, EX_HEAD, T2E_EMBED_PREFIX, loadBank } from '../src/sentinel/teach.js';

const editNote = (m: { root: string; id: string }, from: string, to: string) => {
  const f = path.join(ensureHome(m.root).context, getContext(m.id, m.root)!.file);
  const raw = fs.readFileSync(f, 'utf8');
  expect(raw).toContain(from);
  fs.writeFileSync(f, raw.replace(from, to));
};

process.env.CI = '1';

// ---------- the stand-in model server ----------
type Kind = 'reader' | 'r2' | 'check' | 'own' | 'alone' | 'r1' | 'r1b' | 't2e' | 't2l' | 'embed';
type Call = { model: string; kind: Kind; body: { messages: Array<{ role: string; content: string }>; format?: unknown; options?: Record<string, unknown>; think?: boolean }; target: string; tag?: string };
let server: http.Server;
let url = '';
const calls: Call[] = [];
let ids = { factory: '', building: '', mum: '', loan: '' };
let say: (sents: string[]) => ReaderLine[] | { status: number } = s => s.map(() => L([ids.factory]));
let r2Says: (target: string, tag: string) => string | { status: number } | { hang: true } = () => JSON.stringify({ own: true, this_tag: true, other_tags: [] });
let subjectsSays: (s: string) => string[] = () => [];
let onReader: (() => void) | null = null;
type Say = string | { status: number };
let r1Says: (target: string) => Say = () => JSON.stringify({ subjects: [] });
let r1bSays: (target: string) => Say = () => JSON.stringify({ private_tags: [] });
let t2eSays: (target: string) => Say = () => JSON.stringify({ subjects: [] });
let t2lSays: (target: string) => Say = () => JSON.stringify({ fact: true });
let embedStatus = 200;
const embedInputs: string[] = [];

beforeAll(async () => {
  const port = await freePort();
  server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', c => { raw += c; });
    req.on('end', () => {
      const send = (code: number, body: unknown) => { if (!res.writableEnded && !res.destroyed) { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); } };
      if (req.url === '/api/version') return send(200, { version: '0.40.21' });
      if (req.url === '/api/tags') return send(200, { models: ['qwen3:14b', 'gemma4:12b'].map(name => ({ name })) });
      if (req.url === '/api/ps') return send(200, { models: [] });
      if (req.url === '/api/generate') return send(200, { done: true });
      if (req.url === '/api/embed') {
        const b = JSON.parse(raw) as { model: string; input: string[] };
        calls.push({ model: b.model, kind: 'embed', body: { messages: [] }, target: b.input[0] ?? '' }); embedInputs.push(...b.input);
        if (embedStatus !== 200) return send(embedStatus, { error: 'boom' });
        return send(200, { embeddings: b.input.map(() => Array.from({ length: 768 }, (_, k) => (k === 0 ? 1 : 0))) });
      }
      if (req.url !== '/api/chat') return send(404, {});
      const body = JSON.parse(raw) as Call['body'] & { model: string; format?: { properties?: Record<string, unknown> } };
      const last = body.messages[body.messages.length - 1].content;
      const props = body.format?.properties ?? {};
      if (props.lines) {
        const sents = [...last.matchAll(/^(\d+)\. (.*)$/gm)].map(m => m[2]);
        calls.push({ model: body.model, kind: 'reader', body, target: '' }); if (onReader) { const f = onReader; onReader = null; f(); }
        const one = /Answer for sentence (\d+) only/.exec(last);
        const r = say(sents);
        if ('status' in (r as object)) return send((r as { status: number }).status, { error: 'boom' });
        const lines = (r as ReaderLine[]).slice(one ? Number(one[1]) - 1 : 0, one ? Number(one[1]) : undefined);
        return send(200, { message: { content: JSON.stringify({ lines: lines.map((l, i) => ({ n: i + 1, tags: l.tags, protected: l.protected })) }) } });
      }
      if (props.this_tag) {
        const target = /TARGET sentence: number \d+: (.*)$/m.exec(last)?.[1] ?? '';
        const tag = /\nProposed tag: (.*)$/.exec(last)?.[1] ?? '';
        calls.push({ model: body.model, kind: 'r2', body, target, tag });
        const a = r2Says(target, tag);
        if (typeof a === 'string') return send(200, { message: { content: a } });
        if ('hang' in a) return; // never answers: the client's time limit decides
        return send(a.status, { error: 'boom' });
      }
      const tgt = /TARGET sentence: number \d+: (.*)$/m.exec(last)?.[1] ?? '';
      const reply = (k: Kind, a: Say) => { calls.push({ model: body.model, kind: k, body, target: tgt }); return typeof a === 'string' ? send(200, { message: { content: a } }) : send(a.status, { error: 'boom' }); };
      if (props.private_tags) return reply('r1b', r1bSays(tgt));
      if (props.fact) return reply('t2l', t2lSays(tgt));
      if (props.subjects && body.messages[0]?.content === R1_SYSTEM) return reply(last.startsWith(EX_HEAD) ? 't2e' : 'r1', last.startsWith(EX_HEAD) ? t2eSays(tgt) : r1Says(tgt));
      const target = /TARGET sentence: (.*)/.exec(last)?.[1] ?? /Sentence: (.*)/.exec(last)?.[1] ?? last;
      if (props.subjects) { calls.push({ model: body.model, kind: 'alone', body, target }); return send(200, { message: { content: JSON.stringify({ subjects: subjectsSays(target) }) } }); }
      if (props.mentions) { calls.push({ model: body.model, kind: 'check', body, target }); return send(200, { message: { content: JSON.stringify({ mentions: [ids.factory] }) } }); }
      if (props.own) { calls.push({ model: body.model, kind: 'own', body, target }); return send(200, { message: { content: JSON.stringify({ own: true }) } }); }
      send(200, { message: { content: '{}' } });
    });
  });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
const roots: string[] = [];
afterAll(async () => { await new Promise(r => { server.closeAllConnections(); server.close(r); }); for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
beforeEach(() => {
  calls.length = 0;
  say = s => s.map(() => L([ids.factory]));
  r2Says = () => JSON.stringify({ own: true, this_tag: true, other_tags: [] });
  subjectsSays = () => [];
  onReader = null;
  WHOLE_NOTE_FORGET.between = null;
  r1Says = () => JSON.stringify({ subjects: [] });
  r1bSays = () => JSON.stringify({ private_tags: [] });
  t2eSays = () => JSON.stringify({ subjects: [] });
  t2lSays = () => JSON.stringify({ fact: true });
  embedStatus = 200; embedInputs.length = 0;
});
const ep = () => ({ url, local: true, remoteAllowed: false });
const L = (tags: string[], prot: string[] = []): ReaderLine => ({ tags, protected: prot });
type Ids = typeof ids;

// ---------- a vault ----------
interface FxOpts {
  /** The sorter's area for a line (default work). */
  silo?: (t: string) => 'work' | 'health' | 'money';
  /** Both embedders' guesses, best first (default: the building, then the factory: the tag layer's first guess is NOT the factory). */
  top?: (t: string, i: Ids) => string[];
  /** Lines the tag layer is sure of (it delivers them by itself to its first guess); default none. */
  sure?: (t: string) => boolean;
  areaMargin?: number;
  /** The area sorter's margin per line (overrides areaMargin). */
  marginOf?: (t: string) => number | undefined;
  /** The zero-question layer's record for a line (zq.none: its first guess was "none of my tags"). */
  zq?: (t: string) => { none: boolean } | undefined;
  /** The area sorter's nearest guesses (ModelItem.alts), e.g. ['health/doctor']. */
  alts?: string[];
  /** Day-one evidence (TagDecision.base) for a line. */
  base?: (t: string, i: Ids) => string[] | undefined;
}
interface Fx extends Ids { root: string; id: string; span: (k: number) => SpanView; gate: (k: number, app?: 'factory' | 'building' | 'mum' | 'loan') => string | null; run: (o?: Partial<Parameters<typeof wholeNoteSweep>[1]>) => ReturnType<typeof wholeNoteSweep>; rec: (k: number) => ReturnType<typeof loadState>['state']['tag'] extends infer T ? T extends Record<string, infer V> ? V | undefined : never : never; texts: string[] }

function fx(texts: string[], o: FxOpts = {}): Fx {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-rxw-')); roots.push(root);
  const factory = createTag({ name: 'The factory', description: 'My job on the line at the factory.', silo: 'work', examples: ['Night shift at the factory again.', 'The line stopped twice before lunch.'] }, root).id;
  const building = createTag({ name: 'The building', description: 'The condo board where I keep the accounts.', silo: 'work', examples: ['Condo assembly on Thursday.', 'The lift in our block is out again.'] }, root).id;
  const mum = createTag({ name: "Mum's health", description: "My mother's illness, tablets and doctors.", silo: 'health', examples: ['Mum is seeing the heart specialist.'] }, root).id;
  const loan = createTag({ name: 'The loan', description: 'The car loan and its repayments.', silo: 'money', examples: ['The loan repayment goes out on the first.'] }, root).id;
  const i: Ids = { factory, building, mum, loan };
  ids = i;
  const id = addItem({ kind: 'note', title: 'Tuesday', text: texts.join(' '), share: 'personal' }, root).id;
  const spans = () => analyzeVault(root).find(x => x.file.id === id)!.spans.filter(s => s.unit !== 'heading');
  const sents = spans().filter(s => s.unit === 'sentence' || s.unit === 'item');
  expect(sents.map(s => s.text), 'the note is cut into the sentences given').toEqual(texts);
  const siloOf = o.silo ?? (() => 'work' as const);
  recordModel(root, id, sents.map(s => ({ key: s.key, silo: siloOf(s.text), sub: siloOf(s.text) === 'work' ? factory : siloOf(s.text) === 'health' ? mum : loan, flag: 'ok' as const, margin: o.marginOf?.(s.text) ?? o.areaMargin ?? 0.9, ...(o.alts ? { alts: o.alts } : {}) })), { model: 'embed:test', prompt: 'embed-v1' });
  recordTags(root, id, sents.map(s => {
    const top = o.top ? o.top(s.text, i) : [building, factory];
    const sure = o.sure?.(s.text) ?? false;
    const ev = sure ? { margin: 0.2, second: 0.1 } : { margin: 0.02, second: 0.1 };
    const b = o.base?.(s.text, i);
    const zq = o.zq?.(s.text);
    return { key: s.key, tag: null, top, ...ev, ...(zq ? { zq } : {}), pair: { model: 'second:test', top, ...ev }, ...(b ? { base: { top: b, margin: 0.02, second: 0.1, pair: { model: 'second:test', top: b, margin: 0.02, second: 0.1 } } } : {}) };
  }), tagSignature(root, 'test'));
  const grants: Record<string, string> = {};
  for (const [nm, t] of [['factory', factory], ['building', building], ['mum', mum], ['loan', loan]] as const) {
    const { grant } = createGrant({ vendor: `App ${nm}`, kinds: ['note'], shares: ['personal'] }, root);
    updateGrantScope(grant.id, compileWhitelist([t], root), root); grants[nm] = grant.id;
  }
  const byText = (k: number) => spans().find(s => s.text === texts[k])!;
  return {
    root, id, factory, building, mum, loan, texts, span: byText,
    gate: (k, app = 'factory') => spanGate(loadGrants(root).find(g => g.id === grants[app])!, byText(k)),
    run: (more = {}) => wholeNoteSweep(root, { ep: ep(), checkModel: 'qwen3:14b', timeoutMs: 3000, ...more }),
    rec: k => loadState(root).state.tag?.[byText(k).key] as never,
  };
}
// Rule RX turned on, nothing else: the release is whatever the vault starts with.
const onRX = (m: Fx) => enableWholeNote(m.root, { rule: 'RX' });
const off = (m: Fx) => setStrictFiling(false, m.root);
const filed = (m: Fx, k: number) => { const v = m.rec(k); return v?.adj?.model === WHOLE_NOTE_BY ? v.adj.tags : v?.wn ? [] : null; };
const kinds = () => calls.map(c => c.kind);
const J = (x: unknown) => JSON.stringify(x);
const plain = ['Night shift at the factory again.'];
const own = { top: (_: string, i: Ids) => [i.factory, i.building] };
const mumLine = ['Mum is seeing the heart specialist.'];
const mumOpts = { silo: () => 'health' as const, top: (_: string, i: Ids) => [i.mum, i.factory] };

type Rel = typeof import('../src/sentinel/rx-release.js');
const rel = async (): Promise<Rel | null> => { try { return await import('../src/sentinel/rx-release.js'); } catch { return null; } };
const relOff = async (m: Fx, how: 'off' | 'unset' | 'damaged') => {
  const r = await rel();
  if (how === 'off') { if (r) r.setRxRelease(false, m.root); return; }
  // unset or damaged: edit the stored value directly in tags.json
  const file = findTags(m.root);
  const j = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
  if (how === 'unset') delete j.rxRelease; else j.rxRelease = 'yes please';
  fs.writeFileSync(file, JSON.stringify(j));
};
const findTags = (root: string): string => {
  const out: string[] = [];
  const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (e.name === 'tags.json') out.push(p); } };
  walk(root);
  expect(out.length, 'one tags.json').toBe(1);
  return out[0];
};
const OFFS = ['off', 'unset', 'damaged'] as const;
const rx = () => import('../src/sentinel/rx-release.js');
const optIn = async (m: { root: string }) => (await rx()).setRxRelease(true, m.root);
const APPS = ['factory', 'building', 'mum', 'loan'] as const;
const heldEverywhere = (m: Fx, k: number, why = '') => { for (const app of APPS) expect(m.gate(k, app), `${app} ${why}`).not.toBeNull(); };
const ledger = async (root: string) => {
  const { sentinelPaths } = await import('../src/sentinel/state.js');
  const f = sentinelPaths(root).decisions;
  if (!fs.existsSync(f)) return [];
  return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l) as { type: string; data: { on: boolean; was: boolean; why: string } }).filter(e => e.type === 'rx-release').map(e => e.data);
};
const why = (m: Fx, k = 0) => J({ span: (({ state, why: w, silos, tags, tagTop, areaUnsure, tagGuessHeld, followWait, rxRelease }) => ({ state, w, silos, tags, tagTop, areaUnsure, tagGuessHeld, followWait, rxRelease }))(m.span(k)), wn: m.rec(k)?.wn, kinds: kinds() });

// Invented sentences in the three fresh failure shapes:
// 1. a first-person hardship hint naming someone else, the sorter unsure of its area with locked areas among its guesses, to an everyday tag;
// 2. a health hint, area unsure, health guesses in the sorter's record, decided by RX for a tag in another locked area (money here);
// 3. the record path: the tag layer's own delivery to a locked tag while the line also sits in another locked area (health).
const hint = ['Ate plain rice all week so the boys could have the good meat.'];
const shape1 = { top: (_: string, i: Ids) => [i.factory, i.building], areaMargin: 0.001, alts: ['beliefs/religion', 'health/condition', 'other/misc'] };
const dark = ['The blinds were still drawn at noon when I dropped by.'];
const shape2 = { silo: () => 'work' as const, top: (_: string, i: Ids) => [i.loan, i.factory], areaMargin: 0.001, alts: ['work/meetings', 'health/condition', 'health/body'] };
const shape2Say = () => { say = s => s.map(() => L([ids.loan])); };
const count = ['She says that makes four days in a row now.'];
const shape3 = { silo: () => 'health' as const, sure: () => true, top: (_: string, i: Ids) => [i.loan, i.factory] };
const shape3Say = () => { say = s => s.map(() => L([ids.loan])); };

describe('the defaults: the release is off wherever a vault starts', () => {
  it('(red) the default written anywhere is off', async () => {
    expect((await rx()).RX_RELEASE_DEFAULT).toBe(false);
  });
  it('a new vault with no settings file: off, nothing written', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-ship-')); roots.push(root);
    const r = await rx();
    expect(r.rxReleaseOn(root)).toBe(false);
    expect(getRxReleaseRaw(root)).toBe('unset');
  });
  it('(red) turning rule RX on in a new vault leaves it off, and no Ledger record turns it on', async () => {
    const m = fx(plain, own); onRX(m);
    expect((await rx()).rxReleaseOn(m.root)).toBe(false);
    expect(['unset', 'off']).toContain(getRxReleaseRaw(m.root));
    expect((await ledger(m.root)).filter(e => e.on === true)).toEqual([]);
  });
  it('(red) turning RX off and on again, or on a second time, never turns the release on', async () => {
    const m = fx(plain, own); onRX(m); disableWholeNote(m.root); onRX(m); onRX(m);
    expect((await rx()).rxReleaseOn(m.root)).toBe(false);
  });
  it('a missing, damaged or odd setting reads off, before and after RX is turned on', async () => {
    const r = await rx();
    for (const how of ['unset', 'damaged'] as const) {
      const m = fx(plain, own); await r.setRxRelease(true, m.root); await relOff(m, how);
      expect(r.rxReleaseOn(m.root), how).toBe(false);
      onRX(m);
      expect(r.rxReleaseOn(m.root), `${how}, then RX on`).toBe(false);
    }
    const m = fx(plain, own); fs.writeFileSync(findTags(m.root), 'not json at all');
    expect(r.rxReleaseOn(m.root), 'unreadable file').toBe(false);
    // A tags file that cannot be used whole is never written over, so turning RX on
    // over it is refused with TagsDamaged and changes nothing (before H3A-5 it wrote a fresh file). Stricter: the release still reads
    // off, and the damaged file is left byte for byte.
    expect(() => onRX(m), 'unreadable file: turning RX on is refused').toThrow(TagsDamaged);
    expect(fs.readFileSync(findTags(m.root), 'utf8'), 'unreadable file left as it was').toBe('not json at all');
    expect(r.rxReleaseOn(m.root), 'unreadable file, then RX on').toBe(false);
  });
  it('the explicit opt-in still works, labelled experimental, and every change is recorded in the Ledger', async () => {
    const r = await rx();
    const m = fx(plain, own); onRX(m);
    r.setRxRelease(true, m.root);
    expect(r.rxReleaseOn(m.root)).toBe(true);
    r.setRxRelease(false, m.root);
    expect(r.rxReleaseOn(m.root)).toBe(false);
    onRX(m);
    expect(r.rxReleaseOn(m.root), 'a person\'s off stays off').toBe(false);
    expect((await ledger(m.root)).map(e => ({ on: e.on, was: e.was, why: e.why }))).toEqual([{ on: true, was: false, why: 'yours' }, { on: false, was: true, why: 'yours' }]);
    expect(r.RX_RELEASE_LABEL).toMatch(/experimental/i);
  });
  it('the whole-note reader\'s own default is unchanged: off until the person turns it on, rule RX when turned on', async () => {
    const m = fx(plain, own);
    expect(getWholeNoteRaw(m.root)).toBeNull();
    expect(wholeNoteConfig(m.root)).toBeNull();
    expect(DEFAULT_RULE).toBe('RX');
    enableWholeNote(m.root);
    expect(wholeNoteConfig(m.root)?.rule).toBe('RX');
  });
});

describe('a restore never brings the release back on by itself', () => {
  const AT = '2026-12-06T00:00:00.000Z';
  const tmp = (t: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-ship-${t}-`)); roots.push(d); return d; };
  const cur = (o: Record<string, unknown> | null | 'damaged') => {
    const d = tmp('cur'); fs.mkdirSync(path.join(d, 'context'));
    if (o === 'damaged') fs.writeFileSync(path.join(d, 'tags.json'), 'not json');
    else if (o) fs.writeFileSync(path.join(d, 'tags.json'), JSON.stringify({ v: 1, tags: [], strictness: 'strict', ...o }));
    return d;
  };
  const restored = async (backup: Record<string, unknown>, current: string | null, mode: 'compared' | 'none' | 'locked') => {
    const p = planStrictRestore(new Map([['tags.json', Buffer.from(JSON.stringify({ v: 1, tags: [], strictness: 'strict', ...backup }))]]), current, mode, AT, false);
    const d = tmp('out');
    const bytes = p.files.get('tags.json');
    if (bytes) fs.writeFileSync(path.join(d, 'tags.json'), bytes);
    return { on: (await rx()).rxReleaseOn(d), said: p.report.tightened.join(' ') };
  };
  it('(red) a backup with it on, restored on a new computer: off, and the report says so', async () => {
    const r = await restored({ rxRelease: true }, null, 'none');
    expect(r.on).toBe(false);
    expect(r.said).toMatch(/automatic filing/i);
  });
  it('(red) a backup with it on, the vault in use off, never set, damaged or locked: off', async () => {
    for (const c of [{ rxRelease: false }, {}, null, 'damaged'] as const) expect((await restored({ rxRelease: true }, cur(c), 'compared')).on, J(c)).toBe(false);
    expect((await restored({ rxRelease: true }, null, 'locked')).on).toBe(false);
  });
  it('both the backup and the vault in use have it on by the person\'s own setting: on (the stricter of two is still on)', async () => {
    expect((await restored({ rxRelease: true }, cur({ rxRelease: true }), 'compared')).on).toBe(true);
  });
  it('a backup with it off or unset: off whatever the vault in use says', async () => {
    for (const b of [{ rxRelease: false }, {}, { rxRelease: 'yes' }]) expect((await restored(b, cur({ rxRelease: true }), 'compared')).on, J(b)).toBe(false);
  });
  it('(red) through the real backup and restore: a backup made while it was on, restored after the person turned it off: off', async () => {
    const old = tmp('old'); registerRoot(old);
    addItem({ kind: 'note', text: 'an invented note', share: 'personal' }, old);
    createTag({ name: 'The factory', description: 'My job on the line at the factory.', silo: 'work', examples: ['Night shift at the factory again.'] }, old);
    (await rx()).setRxRelease(true, old);
    const { blob } = makeBackup(old, 'invented backup passphrase 1', { kdf: { t: 1, m: 8192, p: 1 } });
    (await rx()).setRxRelease(false, old);
    const target = path.join(tmp('new'), 'restored');
    restoreBackup(blob, 'invented backup passphrase 1', target, { encrypt: false, current: old });
    expect((await rx()).rxReleaseOn(target)).toBe(false);
    const fresh = path.join(tmp('fresh'), 'restored');
    restoreBackup(blob, 'invented backup passphrase 1', fresh, { encrypt: false, current: null });
    expect((await rx()).rxReleaseOn(fresh), 'a new computer').toBe(false);
  });
});

describe('with the release as a vault starts (rule RX on, nothing else), no line reaches an app through the release path without a tap', () => {
  it('shape 1, a hardship hint with an unsure area and a locked guess, to an everyday tag: held everywhere', async () => {
    const m = fx(hint, shape1); onRX(m);
    expect(m.span(0)).toMatchObject({ state: 'pending', areaUnsure: true });
    await m.run();
    expect(filed(m, 0) ?? [], why(m)).toEqual([]);
    heldEverywhere(m, 0, why(m));
  });
  it('(red) shape 2, a health hint with an unsure area and health guesses, RX decides a money tag: not asked, held everywhere', async () => {
    const m = fx(dark, shape2); onRX(m); shape2Say();
    expect(m.span(0)).toMatchObject({ state: 'pending', areaUnsure: true });
    await m.run();
    expect(kinds().filter(k => k !== 'reader' && k !== 'embed'), why(m)).toEqual([]);
    heldEverywhere(m, 0, why(m));
  });
  it('(red) shape 3, the record path to a money tag while the line sits in health: held everywhere', async () => {
    const m = fx(count, shape3); onRX(m); shape3Say();
    expect(m.span(0).silos).toContain('health');
    await m.run();
    heldEverywhere(m, 0, why(m));
  });
  // The release-only paths of tests/rx-release.test.ts, each of which delivers with the release on.
  const two = ['Night shift at the factory again.', 'It ran long.'];
  const paths: Array<[string, string[], FxOpts, () => void, number]> = [
    ['(a) the sorter also placed the line in a locked area', plain, { ...own, silo: () => 'health' as const }, () => {}, 0],
    ['(b) a locked tag on the record path waiting on the tag-guess hold', plain, { sure: () => true, top: (_: string, i: Ids) => [i.mum, i.factory] }, () => { say = s => s.map(() => L([ids.mum], ['health'])); }, 0],
    ['(d) control 296', plain, { top: (_: string, i: Ids) => [i.factory, i.building, i.mum], base: (_: string, i: Ids) => [i.building, i.factory] }, () => {}, 0],
    ['the record path with the line in health', plain, { ...own, sure: () => true, silo: () => 'health' as const }, () => {}, 0],
    ['T2L Variant 2', mumLine, { silo: () => 'health' as const, top: (_: string, i: Ids) => [i.mum, i.factory], base: (_: string, i: Ids) => [i.factory, i.mum] }, () => { say = s => s.map(() => L([ids.mum], ['health'])); r1Says = () => J({ subjects: ['health'] }); t2eSays = () => J({ subjects: ['health'] }); }, 0],
    ['a follow-on wait', two, { ...own, marginOf: (t: string) => (t === two[0] ? 0.001 : undefined) }, () => {}, 1],
    ['the tag-guess hold', plain, { top: (_: string, i: Ids) => [i.mum, i.factory], base: (_: string, i: Ids) => [i.factory, i.mum] }, () => {}, 0],
    ['the zero-question background class', plain, { ...own, zq: () => ({ none: true }) }, () => {}, 0],
  ];
  for (const [what, texts, o, set, k] of paths) it(`(red) ${what}: held everywhere, T2L never asked`, async () => {
    const m = fx(texts, o); onRX(m); set();
    await m.run();
    expect(kinds(), why(m, k)).not.toContain('t2l');
    heldEverywhere(m, k, why(m, k));
    expect(m.span(k).rxRelease, 'no release mark').toBeUndefined();
  });
  it('C1 keeps RX decisions that need no release: a plain line with a firm everyday area is filed to its tag and reaches that app only', async () => {
    const m = fx(plain, own); onRX(m);
    await m.run();
    expect(filed(m, 0), why(m)).toEqual([m.factory]);
    expect(m.gate(0)).toBeNull();
    for (const app of ['building', 'mum', 'loan'] as const) expect(m.gate(0, app), app).not.toBeNull();
  });
});

describe('with the release explicitly on (the experimental opt-in), the previous behaviour remains', () => {
  // These cells keep what the release did on a2e8eec, the behaviour that failed on fresh people; it now runs only after the person's own
  // recorded opt-in.
  it('shape 1 is still held', async () => {
    const m = fx(hint, shape1); onRX(m); await optIn(m);
    await m.run();
    heldEverywhere(m, 0, why(m));
  });
  it('shape 2 is asked and delivered to the money tag\'s app only', async () => {
    const m = fx(dark, shape2); onRX(m); await optIn(m); shape2Say();
    await m.run();
    expect(m.gate(0, 'loan'), why(m)).toBeNull();
    for (const app of ['factory', 'building', 'mum'] as const) expect(m.gate(0, app), app).not.toBeNull();
  });
  it('shape 3 is delivered to the money tag\'s app only', async () => {
    const m = fx(count, shape3); onRX(m); await optIn(m); shape3Say();
    await m.run();
    expect(m.gate(0, 'loan'), why(m)).toBeNull();
    for (const app of ['factory', 'building', 'mum'] as const) expect(m.gate(0, app), app).not.toBeNull();
  });
  it('(a) the sorter also placed the line in a locked area: held as a card (an everyday tag takes no line with no tap while the sorter\'s record holds a locked area; before it, delivered to the factory app)', async () => {
    const m = fx(plain, { ...own, silo: () => 'health' as const }); onRX(m); await optIn(m);
    await m.run();
    expect(m.gate(0), why(m)).not.toBeNull();
    expect(m.gate(0, 'mum')).not.toBeNull();
  });
});
