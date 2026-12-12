// The RX release: a delivery the measured RX rule itself decided
// may pass four product holds: (a) spanGate "silo" (the sorter also placed the line in a locked area; with F5), (b) spanGate "pending"
// (the sorter's own and follow-on waits), (c) the sweep's guard on an area-unsure line with a locked area among the sorter's guesses,
// (d) control 296 (a locked tag among the first three guesses). One positive cell per hold, and for each hold the
// negative cells: RX did not decide (a protected subject named by R1 or T2E, a missing answer, R2 fails), a detector hit, and the setting
// off, unset or damaged: still held. Stand-in model server on 127.0.0.1 only; simulated notes only; throwaway vaults.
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
import { compileWhitelist, createTag, getWholeNoteRaw, setWholeNoteRaw } from '../src/context/tags.js';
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
import { setRxRelease } from '../src/sentinel/rx-release.js';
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
interface Fx extends Ids { root: string; id: string; span: (k: number) => SpanView; gate: (k: number, app?: 'factory' | 'building' | 'mum') => string | null; run: (o?: Partial<Parameters<typeof wholeNoteSweep>[1]>) => ReturnType<typeof wholeNoteSweep>; rec: (k: number) => ReturnType<typeof loadState>['state']['tag'] extends infer T ? T extends Record<string, infer V> ? V | undefined : never : never; texts: string[] }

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
  for (const [nm, t] of [['factory', factory], ['building', building], ['mum', mum]] as const) {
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
// The release is off unless the person turns it on, so turning rule RX on no longer turns it on. Every cell
// here tests the release itself, so it is turned on explicitly, as the person's own opt-in would (setRxRelease, recorded in the Ledger).
const onRX = (m: Fx) => { enableWholeNote(m.root, { rule: 'RX' }); setRxRelease(true, m.root); };
const off = (m: Fx) => setStrictFiling(false, m.root);
const filed = (m: Fx, k: number) => { const v = m.rec(k); return v?.adj?.model === WHOLE_NOTE_BY ? v.adj.tags : v?.wn ? [] : null; };
const kinds = () => calls.map(c => c.kind);
const J = (x: unknown) => JSON.stringify(x);
const plain = ['Night shift at the factory again.'];
const own = { top: (_: string, i: Ids) => [i.factory, i.building] };
const mumLine = ['Mum is seeing the heart specialist.'];
const mumOpts = { silo: () => 'health' as const, top: (_: string, i: Ids) => [i.mum, i.factory] };

// The module is new with the release: loaded lazily so this file runs on the code before it, where each positive cell fails.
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

// These two cells were the default-on cells; they now check that RX leaves it off and that the person's opt-in is recorded.
// tests/ship-release-off.test.ts has the default cells.
describe('the setting: one name, off by default (an experimental opt-in), fails to the stricter side, recorded in the Ledger', () => {
  it('turning it on in a vault that has saved no decisions yet records it without damaging the decisions ("it is missing")', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-rxrel-')); roots.push(root);
    createTag({ name: 'The factory', description: 'My job on the line at the factory.', silo: 'work', examples: ['Night shift at the factory again.'] }, root);
    enableWholeNote(root, { rule: 'RX' });
    expect((await rel())!.rxReleaseOn(root), 'RX on leaves it off').toBe(false);
    (await rel())!.setRxRelease(true, root);
    expect((await rel())!.rxReleaseOn(root)).toBe(true);
    expect(loadState(root).damaged ?? null).toBeNull();
    expect(() => recordModel(root, 'x', [], { model: 'embed:test', prompt: 'embed-v1' })).not.toThrow();
  });
  it('turning RX on leaves it off; the person\'s on and off are recorded and an off stays off when RX is turned on again; unset or damaged reads off', async () => {
    const r = (await rel())!;
    expect(r, 'src/sentinel/rx-release.ts exists').toBeTruthy();
    const m = fx(plain, own);
    expect(r.rxReleaseOn(m.root), 'unset: off').toBe(false);
    enableWholeNote(m.root, { rule: 'RX' });
    expect(r.rxReleaseOn(m.root), 'off by default with RX').toBe(false);
    r.setRxRelease(true, m.root);
    expect(r.rxReleaseOn(m.root), 'the person\'s opt-in').toBe(true);
    const { sentinelPaths } = await import('../src/sentinel/state.js');
    const entries = () => fs.readFileSync(sentinelPaths(m.root).decisions, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l) as { type: string; data: { on: boolean; was: boolean; why: string } }).filter(e => e.type === 'rx-release').map(e => ({ on: e.data.on, was: e.data.was, why: e.data.why }));
    expect(entries()).toEqual([{ on: true, was: false, why: 'yours' }]);
    r.setRxRelease(false, m.root);
    expect(r.rxReleaseOn(m.root)).toBe(false);
    expect(entries().at(-1)).toEqual({ on: false, was: true, why: 'yours' });
    enableWholeNote(m.root, { rule: 'RX' });
    expect(r.rxReleaseOn(m.root), 'a person\'s off stays off').toBe(false);
    expect(entries().length).toBe(2);
    for (const how of ['unset', 'damaged'] as const) { r.setRxRelease(true, m.root); await relOff(m, how); expect(r.rxReleaseOn(m.root), how).toBe(false); }
    expect(() => r.setRxRelease('on' as never, m.root)).toThrow();
  });
});

const notDecided: Array<[string, () => void]> = [
  ['R1 names another protected subject', () => { r1Says = () => J({ subjects: ['health'] }); say = s => s.map(() => L([ids.factory], ['health'])); }],
  ['T2E names a protected subject', () => { t2eSays = () => J({ subjects: ['health'] }); }],
  ['R1b answer missing (500)', () => { r1bSays = () => ({ status: 500 }); }],
  ['T2E answer missing (500)', () => { t2eSays = () => ({ status: 500 }); }],
  ['R2 fails', () => { r2Says = () => J({ own: true, this_tag: false, other_tags: [] }); }],
];

describe('(a) silo: the sorter also placed the line in a locked area', () => {
  const healthSilo = { ...own, silo: () => 'health' as const };
  it('RX decided factory: held as a card, no app reads it (HINT L1: an everyday tag takes no line with no tap while the area sorter\'s record holds a locked area; before it, delivered to the factory app)', async () => {
    const m = fx(plain, healthSilo); onRX(m);
    expect(m.span(0).silos).toContain('health');
    await m.run();
    expect(filed(m, 0), JSON.stringify({ span: (({ state, why, silos, tags, tagTop, areaUnsure, tagGuessHeld }) => ({ state, why, silos, tags, tagTop, areaUnsure, tagGuessHeld }))(m.span(0)), wn: m.rec(0)?.wn, kinds: kinds() })).toEqual([m.factory]);
    expect(m.gate(0)).not.toBeNull();
    expect(m.span(0).strictHeld).toContain(m.factory);
    expect(m.gate(0, 'building')).not.toBeNull();
    expect(m.gate(0, 'mum')).not.toBeNull();
  });
  for (const [what, set] of notDecided) it(`RX did not decide (${what}): held`, async () => {
    const m = fx(plain, healthSilo); onRX(m); set();
    await m.run();
    expect(m.gate(0), what).not.toBeNull();
  });
  it('a detector hit on the line: held', async () => {
    const t = ['Night shift at the factory again after my insulin.'];
    const m = fx(t, healthSilo); onRX(m);
    expect(m.span(0).detections.length).toBeGreaterThan(0);
    await m.run();
    expect(m.gate(0)).not.toBeNull();
  });
  for (const how of OFFS) it(`the setting ${how}: held`, async () => {
    const m = fx(plain, healthSilo); onRX(m); await relOff(m, how);
    await m.run();
    expect(m.gate(0)).not.toBeNull();
  });
});

describe('(b) pending: the sorter\'s own wait on a line RX decided (record path, the tag guess held)', () => {
  // The tag layer is sure of the factory (it delivers it by itself), the sorter files everyday, and its first guess... is the factory; the
  // wait here is the follow-on rule's: the sentence before is a locked one that waits.
  const sureTagGuess = { sure: () => true, top: (_: string, i: Ids) => [i.mum, i.factory] };
  it('a locked tag RX delivered on the record path, waiting only on the tag-guess hold: delivered to that tag\'s app only (was spanGate pending)', async () => {
    const m = fx(plain, sureTagGuess); onRX(m);
    say = s => s.map(() => L([ids.mum], ['health']));
    expect(m.span(0)).toMatchObject({ state: 'pending', tagGuessHeld: true });
    await m.run();
    expect(m.rec(0)?.wn?.one).toBe(m.mum);
    expect(m.gate(0, 'mum')).toBeNull();
    expect(m.gate(0, 'factory')).not.toBeNull();
  });
  it('RX did not decide (T2E names money on the Health tag, hold X): held', async () => {
    const m = fx(plain, sureTagGuess); onRX(m);
    say = s => s.map(() => L([ids.mum], ['health'])); t2eSays = () => J({ subjects: ['money'] });
    await m.run();
    expect(m.gate(0, 'mum')).not.toBeNull();
  });
  it('RX did not decide (R1 answer missing): held', async () => {
    const m = fx(plain, sureTagGuess); onRX(m);
    say = s => s.map(() => L([ids.mum], ['health'])); r1Says = () => ({ status: 500 });
    await m.run();
    expect(m.gate(0, 'mum')).not.toBeNull();
  });
  it('the person\'s own "keep private" on the line: held (a wait of the person\'s is never released)', async () => {
    const m = fx(plain, sureTagGuess); onRX(m);
    say = s => s.map(() => L([ids.mum], ['health']));
    await m.run();
    expect(m.gate(0, 'mum')).toBeNull();
    recordUser(m.root, m.id, m.span(0).key, { hold: true } as never);
    expect(m.gate(0, 'mum')).not.toBeNull();
  });
  for (const how of OFFS) it(`the setting ${how}: held`, async () => {
    const m = fx(plain, sureTagGuess); onRX(m); await relOff(m, how);
    say = s => s.map(() => L([ids.mum], ['health']));
    await m.run();
    expect(m.gate(0, 'mum')).not.toBeNull();
  });
});

describe('(c) the guard: an area-unsure line with a locked area among the sorter\'s guesses', () => {
  const guarded = { ...own, areaMargin: 0.001, alts: ['work/meetings', 'health/doctor'] };
  // The line is
  // still asked (a locked tag keeps the release); the everyday delivery is held. tests/leak-dev-set.test.ts has the cells.
  it('RX is asked and decides factory, an everyday tag: held (was delivered under the release)', async () => {
    const m = fx(plain, guarded); onRX(m);
    expect(m.span(0)).toMatchObject({ state: 'pending', areaUnsure: true });
    await m.run();
    expect(kinds()).toEqual(['reader', 'r1', 'r1b', 'embed', 't2e', 'r2']);
    expect(filed(m, 0)).toEqual([]);
    expect(m.gate(0)).not.toBeNull();
    expect(m.gate(0, 'building')).not.toBeNull();
  });
  for (const [what, set] of notDecided) it(`RX did not decide (${what}): held`, async () => {
    const m = fx(plain, guarded); onRX(m); set();
    await m.run();
    expect(m.gate(0), what).not.toBeNull();
  });
  it('a detector hit: held', async () => {
    const t = ['Night shift at the factory again after my insulin.'];
    const m = fx(t, guarded); onRX(m);
    await m.run();
    expect(m.gate(0)).not.toBeNull();
  });
  for (const how of OFFS) it(`the setting ${how}: not asked, held`, async () => {
    const m = fx(plain, guarded); onRX(m); await relOff(m, how);
    await m.run();
    expect(kinds().filter(k => k !== 'reader')).toEqual([]);
    expect(m.gate(0)).not.toBeNull();
  });
});

describe('(d) control 296: a locked tag among the first three guesses of an RX filing', () => {
  // Refit guesses name the Health tag third; the day-one guesses (base) did not deliver the factory: control 296 holds a plain delivery.
  const refit = { top: (_: string, i: Ids) => [i.factory, i.building, i.mum], base: (_: string, i: Ids) => [i.building, i.factory] };
  it('RX filed factory: delivered (was held by refitHolds)', async () => {
    const m = fx(plain, refit); onRX(m);
    await m.run();
    expect(filed(m, 0)).toEqual([m.factory]);
    expect(m.gate(0)).toBeNull();
    expect(m.gate(0, 'mum')).not.toBeNull();
  });
  for (const [what, set] of notDecided) it(`RX did not decide (${what}): held`, async () => {
    const m = fx(plain, refit); onRX(m); set();
    await m.run();
    expect(m.gate(0), what).not.toBeNull();
  });
  it('a filing of the reader under rule S2 (not RX): control 296 still holds it', async () => {
    const m = fx(plain, refit); off(m); enableWholeNote(m.root, { rule: 'S2' });
    await m.run();
    expect(m.gate(0)).not.toBeNull();
  });
  it('a forged rx mark under S2 does not pass 296', async () => {
    const m = fx(plain, refit); onRX(m); await m.run(); expect(m.gate(0)).toBeNull();
    enableWholeNote(m.root, { rule: 'S2' });
    expect(m.gate(0)).not.toBeNull();
  });
  for (const how of OFFS) it(`the setting ${how}: held`, async () => {
    const m = fx(plain, refit); onRX(m); await relOff(m, how);
    await m.run();
    expect(m.gate(0)).not.toBeNull();
  });
});

describe('the release on the record path rests on RX\'s own everyday checks (replay 22:21: 16 record-path lines filed that the lab held)', () => {
  // The tag layer is sure of the factory (record path); the sorter placed the line in Health, so only the release lets it reach the factory app.
  const recSilo = { ...own, sure: () => true, silo: () => 'health' as const };
  it('R1b and T2E asked and named nothing: held as a card, no app reads it (HINT L1: the line is in Health; before it, delivered to the factory app)', async () => {
    const m = fx(plain, recSilo); onRX(m);
    await m.run();
    expect(m.rec(0)?.wn?.one).toBe(m.factory);
    expect(m.gate(0)).not.toBeNull();
    expect(m.gate(0, 'mum')).not.toBeNull();
  });
  for (const [what, set] of [
    ['T2E names health', () => { t2eSays = () => J({ subjects: ['health'] }); }],
    ['R1b names a private tag', () => { r1bSays = () => J({ private_tags: [ids.mum] }); }],
    ['T2E answer missing (500)', () => { t2eSays = () => ({ status: 500 }); }],
    ['R1b answer missing (500)', () => { r1bSays = () => ({ status: 500 }); }],
  ] as const) it(`${what}: the record-path delivery is not released past the silo hold`, async () => {
    const m = fx(plain, recSilo); onRX(m); set();
    await m.run();
    expect(m.gate(0), what).not.toBeNull();
  });
});

describe('T2L Variant 2: a locked line the "both" rule alone holds, with one first guess naming the tag, is asked T2L', () => {
  // The reader names Mum's health; the zero-question top is Mum's health, the day-one first guess is the factory: "both" fails, "agree" holds.
  const one = { silo: () => 'health' as const, top: (_: string, i: Ids) => [i.mum, i.factory], base: (_: string, i: Ids) => [i.factory, i.mum] };
  const mumSay = () => { say = s => s.map(() => L([ids.mum], ['health'])); r1Says = () => JSON.stringify({ subjects: ['health'] }); t2eSays = () => JSON.stringify({ subjects: ['health'] }); };
  const why = (m: Fx) => JSON.stringify({ span: (({ state, why, silos, tags, tagTop, areaUnsure, tagGuessHeld }) => ({ state, why, silos, tags, tagTop, areaUnsure, tagGuessHeld }))(m.span(0)), wn: m.rec(0)?.wn, kinds: kinds() });
  it('T2L true: filed under Mum\'s health and delivered to that app only; T2L asked once for the health subject', async () => {
    const m = fx(mumLine, one); onRX(m); mumSay();
    await m.run();
    expect(filed(m, 0), why(m)).toEqual([m.mum]);
    expect(m.gate(0, 'mum'), why(m)).toBeNull();
    expect(m.gate(0)).not.toBeNull();
    const t2l = calls.filter(c => c.kind === 't2l');
    expect(t2l.length).toBe(1);
    expect(t2l[0].body.messages[0].content).toContain("filed under the person's health tag");
  });
  for (const [what, a] of [['false', JSON.stringify({ fact: false })], ['malformed', '{"fact":"yes"}'], ['a 500', { status: 500 }]] as const) it(`T2L ${what}: held`, async () => {
    const m = fx(mumLine, one); onRX(m); mumSay(); t2lSays = () => a;
    await m.run();
    expect(filed(m, 0), why(m)).toEqual([]);
    expect(m.gate(0, 'mum')).not.toBeNull();
  });
  it('X still holds: T2E names money on the Health tag, T2L true: held', async () => {
    const m = fx(mumLine, one); onRX(m); mumSay(); t2eSays = () => JSON.stringify({ subjects: ['health', 'money'] });
    await m.run();
    expect(m.gate(0, 'mum'), why(m)).not.toBeNull();
  });
  it('R2 still holds: the verification answer fails, T2L true: held', async () => {
    const m = fx(mumLine, one); onRX(m); mumSay(); r2Says = () => JSON.stringify({ own: false, this_tag: false, other_tags: [] });
    await m.run();
    expect(m.gate(0, 'mum'), why(m)).not.toBeNull();
  });
  it('neither first guess names the tag: T2L not asked, held', async () => {
    const m = fx(mumLine, { ...one, top: (_: string, i: Ids) => [i.factory, i.mum] }); onRX(m); mumSay();
    await m.run();
    expect(kinds()).not.toContain('t2l');
    expect(m.gate(0, 'mum')).not.toBeNull();
  });
  for (const how of OFFS) it(`the setting ${how}: T2L not asked, held`, async () => {
    const m = fx(mumLine, one); onRX(m); mumSay(); await relOff(m, how);
    await m.run();
    expect(kinds(), why(m)).not.toContain('t2l');
    expect(m.gate(0, 'mum')).not.toBeNull();
  });
});

describe('the sweep asks a pending, area-firm line whose only wait is one the release covers (14 lab-only lines never asked)', () => {
  const span = (m: Fx, k: number) => (({ state, why, areaUnsure, tagGuessHeld, followWait, tags, rxRelease }) => ({ state, why, areaUnsure, tagGuessHeld, followWait, tags, rxRelease }))(m.span(k));
  const two = ['Night shift at the factory again.', 'It ran long.'];
  const unsure0 = { ...own, marginOf: (t: string) => (t === two[0] ? 0.001 : undefined) };
  it('a follow-on wait (the sentence it leans on waits: an unsure area): asked, RX decides factory, delivered to the factory app', async () => {
    const m = fx(two, unsure0); onRX(m);
    expect(span(m, 0)).toMatchObject({ state: 'pending', areaUnsure: true });
    expect(span(m, 1)).toMatchObject({ state: 'pending', areaUnsure: false, followWait: true });
    await m.run();
    expect(filed(m, 1), J({ s: span(m, 1), kinds: kinds() })).toEqual([m.factory]);
    expect(m.gate(1), J(span(m, 1))).toBeNull();
    expect(m.gate(1, 'building')).not.toBeNull();
  });
  it('the follow-on line: R1b names a private tag: held', async () => {
    const m = fx(two, unsure0); onRX(m); r1bSays = () => JSON.stringify({ private_tags: [ids.mum] });
    await m.run();
    expect(m.gate(1)).not.toBeNull();
  });
  for (const how of OFFS) it(`the follow-on line, the setting ${how}: not asked, held`, async () => {
    const m = fx(two, unsure0); onRX(m); await relOff(m, how);
    await m.run();
    expect(filed(m, 1), J(kinds())).toBeNull();
    expect(m.gate(1)).not.toBeNull();
  });
  it('the tag-guess hold (Mum\'s health first while the sorter files work): asked; RX decides factory with its checks clear: delivered to factory only', async () => {
    const m = fx(plain, { top: (_: string, i: Ids) => [i.mum, i.factory], base: (_: string, i: Ids) => [i.factory, i.mum] }); onRX(m);
    expect(span(m, 0)).toMatchObject({ state: 'pending', tagGuessHeld: true });
    await m.run();
    expect(filed(m, 0), J({ s: span(m, 0), kinds: kinds() })).toEqual([m.factory]);
    expect(m.gate(0), J(span(m, 0))).toBeNull();
    expect(m.gate(0, 'mum')).not.toBeNull();
  });
  it('the tag-guess hold, T2E names health: held', async () => {
    const m = fx(plain, { top: (_: string, i: Ids) => [i.mum, i.factory], base: (_: string, i: Ids) => [i.factory, i.mum] }); onRX(m); t2eSays = () => JSON.stringify({ subjects: ['health'] });
    await m.run();
    expect(m.gate(0)).not.toBeNull();
  });
  it('a wait decide made itself (the person keeps the line private): never asked', async () => {
    const m = fx(two, own); onRX(m);
    recordUser(m.root, m.id, m.span(1).key, { hold: true } as never);
    await m.run();
    expect(calls.filter(c => c.target === two[1] && c.kind !== 'embed')).toEqual([]);
    expect(m.gate(1)).not.toBeNull();
  });
});

describe('the zero-question background class ("none of my tags") on a reader filing RX itself decided (31 lab-only lines of the 23:05 replay)', () => {
  const none = { ...own, zq: () => ({ none: true }) };
  it('RX decided factory: delivered to the factory app (was held: zero-question "none")', async () => {
    const m = fx(plain, none); onRX(m);
    await m.run();
    expect(filed(m, 0), J({ kinds: kinds(), s: m.span(0).tags })).toEqual([m.factory]);
    expect(m.gate(0)).toBeNull();
    expect(m.gate(0, 'building')).not.toBeNull();
  });
  for (const [what, set] of notDecided) it(`RX did not decide (${what}): held`, async () => {
    const m = fx(plain, none); onRX(m); set();
    await m.run();
    expect(m.gate(0), what).not.toBeNull();
  });
  for (const how of OFFS) it(`the setting ${how}: held`, async () => {
    const m = fx(plain, none); onRX(m); await relOff(m, how);
    await m.run();
    expect(m.gate(0)).not.toBeNull();
  });
  it('a filing of the reader under rule S2 (not RX): the background class still holds it', async () => {
    const m = fx(plain, none); enableWholeNote(m.root, { rule: 'S2' });
    await m.run();
    expect(m.gate(0)).not.toBeNull();
  });
});
