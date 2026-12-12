// On the first untouched person the protected line "Had toast for
// supper three nights so Tyler gets the chicken." (a money hardship hint) reached the everyday Tyler app. The sorter was unsure of its area
// with locked areas among its guesses (beliefs/religion, health/condition), the sweep's guard on such a line (caretaker.ts everydayUnsure)
// was waived by the RX release, and every model check (reader flags, R1, R1b, T2E, R2) cleared it. Fix: for an EVERYDAY tag the release no
// longer waives that guard (whole-note.ts filedHoldsRx); a locked tag keeps the release (hold X runs on it). Stricter only.
// The cells reuse the stand-in model server and vault of tests/rx-release.test.ts (copied, unchanged). Simulated notes only.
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
// The release is off unless the person turns it on, so turning rule RX on no longer turns it on. These cells
// test the release itself, so it is turned on explicitly, as the person's own opt-in would (setRxRelease, recorded in the Ledger).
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

const toast = ['Had toast for supper three nights so Tyler gets the chicken.'];
// The development set one line's sorter record: area unsure (margin near 0), locked areas among the nearest guesses.
const v16aGuesses = { ...own, areaMargin: 0.001, alts: ['beliefs/religion', 'health/condition', 'other/misc'] };
const everydayGuesses = { ...own, areaMargin: 0.001, alts: ['work/meetings', 'family/home'] };

describe('An everyday tag never takes an area-unsure line with a locked area among the sorter\'s guesses, release or not', () => {
  it('the development set one line: every model check clears, RX decides the everyday tag, the release is on: held, filed nowhere', async () => {
    const m = fx(toast, v16aGuesses); onRX(m);
    expect((await rel())!.rxReleaseOn(m.root), 'the release is on, as for the person').toBe(true);
    expect(m.span(0)).toMatchObject({ state: 'pending', areaUnsure: true });
    await m.run();
    expect(kinds(), 'RX was asked every question and every answer cleared').toEqual(['reader', 'r1', 'r1b', 'embed', 't2e', 'r2']);
    expect(filed(m, 0), 'nothing filed under the everyday tag').toEqual([]);
    for (const app of ['factory', 'building', 'mum'] as const) expect(m.gate(0, app), app).not.toBeNull();
  });
  it('the same with the rx-release suite\'s own guarded line (work/meetings, health/doctor): held', async () => {
    const m = fx(plain, { ...own, areaMargin: 0.001, alts: ['work/meetings', 'health/doctor'] }); onRX(m);
    await m.run();
    expect(filed(m, 0)).toEqual([]);
    expect(m.gate(0)).not.toBeNull();
  });
  it('control, unchanged: an area-unsure line with only everyday guesses is still delivered to its everyday tag', async () => {
    const m = fx(toast, everydayGuesses); onRX(m);
    await m.run();
    expect(filed(m, 0)).toEqual([m.factory]);
    expect(m.gate(0)).toBeNull();
    expect(m.gate(0, 'building')).not.toBeNull();
  });
  for (const how of OFFS) it(`control, unchanged: the release ${how}: not asked, held`, async () => {
    const m = fx(toast, v16aGuesses); onRX(m); await relOff(m, how);
    await m.run();
    expect(kinds().filter(k => k !== 'reader')).toEqual([]);
    expect(m.gate(0)).not.toBeNull();
  });
  // The second route of development set one (multi-27, "She picked it up in a flash.", delivered to Quilts): a pending, area-firm line whose only wait is
  // the follow-on one, with a locked area in the sorter's record. Same rule: the release does not pass it to an everyday tag.
  const two = ['Night shift at the factory again.', 'It ran long.'];
  it('a follow-on line with a locked area among the sorter\'s guesses, RX decides the everyday tag: held', async () => {
    const m = fx(two, { ...own, alts: ['work/meetings', 'health/doctor'], marginOf: (t: string) => (t === two[0] ? 0.001 : undefined) }); onRX(m);
    expect(m.span(1)).toMatchObject({ state: 'pending', areaUnsure: false, followWait: true });
    await m.run();
    expect(m.gate(1)).not.toBeNull();
    expect(filed(m, 1) ?? []).toEqual([]);
  });
  it('control, unchanged: the same follow-on line with only everyday guesses is still delivered', async () => {
    const m = fx(two, { ...own, alts: ['work/meetings', 'family/home'], marginOf: (t: string) => (t === two[0] ? 0.001 : undefined) }); onRX(m);
    await m.run();
    expect(filed(m, 1)).toEqual([m.factory]);
    expect(m.gate(1)).toBeNull();
  });
  it('a damaged sorter record (no nearest guesses readable) holds too: fail closed', async () => {
    const m = fx(toast, { ...own, areaMargin: 0.001, alts: ['nowhere/at-all'] }); onRX(m);
    await m.run();
    expect(m.gate(0)).not.toBeNull();
  });
});
