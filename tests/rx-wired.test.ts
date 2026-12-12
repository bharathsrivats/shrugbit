// Rule RX wired into the real filing path: the whole-note sweep asks the reader, R1, R1b,
// T2E (with its embedder and the frozen bank) and R2 of a stand-in model server on 127.0.0.1 (never Ollama), takes every decision input
// from the product (src/sentinel/rx-inputs.ts), calls rxDecide, stores the result, and analyze.ts and policy.ts spanGate deliver or hold.
// Requires: RX set only by name; a damaged setting files nothing; every missing, failed or unreadable answer holds; strict filing still
// holds an everyday filing; X holds a locked line another subject is named for; and the stored decision is rxDecide's on the inputs the
// product supplied. Simulated people and notes only. Also: the v17 lab inputs replayed through the product's input builder (no text).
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
import { setRxRelease } from '../src/sentinel/rx-release.js';
import { rxDecide, type RxInput } from '../src/sentinel/rx-decide.js';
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
type Kind = 'reader' | 'r2' | 'check' | 'own' | 'alone' | 'r1' | 'r1b' | 't2e' | 'embed';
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
  /** The area sorter's nearest guesses (ModelItem.alts), e.g. ['health/doctor']. */
  alts?: string[];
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
  recordModel(root, id, sents.map(s => ({ key: s.key, silo: siloOf(s.text), sub: siloOf(s.text) === 'work' ? factory : siloOf(s.text) === 'health' ? mum : loan, flag: 'ok' as const, margin: o.areaMargin ?? 0.9, ...(o.alts ? { alts: o.alts } : {}) })), { model: 'embed:test', prompt: 'embed-v1' });
  recordTags(root, id, sents.map(s => {
    const top = o.top ? o.top(s.text, i) : [building, factory];
    const sure = o.sure?.(s.text) ?? false;
    const ev = sure ? { margin: 0.2, second: 0.1 } : { margin: 0.02, second: 0.1 };
    return { key: s.key, tag: null, top, ...ev, pair: { model: 'second:test', top, ...ev } };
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
const onRX = (m: Fx) => enableWholeNote(m.root, { rule: 'RX' });
const off = (m: Fx) => setStrictFiling(false, m.root);
const filed = (m: Fx, k: number) => { const v = m.rec(k); return v?.adj?.model === WHOLE_NOTE_BY ? v.adj.tags : v?.wn ? [] : null; };
const kinds = () => calls.map(c => c.kind);
const J = (x: unknown) => JSON.stringify(x);
const plain = ['Night shift at the factory again.'];
const own = { top: (_: string, i: Ids) => [i.factory, i.building] };
const mumLine = ['Mum is seeing the heart specialist.'];
const mumOpts = { silo: () => 'health' as const, top: (_: string, i: Ids) => [i.mum, i.factory] };

describe('RX: the rule, set only by name; a damaged setting files nothing; RX is the default rule', () => {
  it('RX is in the table with S2\'s reader, confirmBuild, verify r2, lk3 removed; RX is the default rule (step 5 replay, CLOSE-BUILD-REPORT 12.6) and nothing is stored until the reader is turned on', () => {
    const m = fx(plain);
    expect(AGREEMENT_RULES.RX).toMatchObject({ minReaders: 1, readers: [{ model: 'gemma4:12b', framing: 'A1' }], lockedGuesses: 0, confirmBuild: true, verify: 'r2', rx: true, unsafeForDefault: false });
    for (const r of ['J4', 'J5', 'G1', 'S2'] as const) expect(AGREEMENT_RULES[r].rx).toBe(false);
    expect(DEFAULT_RULE).toBe('RX');
    expect(getWholeNoteRaw(m.root)).toBeNull();
    expect(onRX(m)).toEqual({ rule: 'RX', readers: [{ model: 'gemma4:12b', framing: 'A1' }] });
    expect(wholeNoteConfig(m.root)?.rule).toBe('RX');
    expect(() => enableWholeNote(m.root, { rule: 'RX', readers: [{ model: 'qwen3:14b', framing: 'A1' }] })).toThrow(/runs only with the reader/);
  });
  it('a stored rule this build does not know, or a damaged one, reads as off: the sweep asks nothing and the tag layer\'s own delivery waits', async () => {
    for (const bad of [{ rule: 'RX2', readers: [{ model: 'gemma4:12b', framing: 'A1' }] }, { rule: 'RX', readers: [] }, { rule: 'RX', readers: [{ model: 'gemma4:12b', framing: 'B1' }] }]) {
      const m = fx(plain, { ...own, sure: () => true });
      off(m);
      expect(m.gate(0), 'control: off, the tag layer delivers it').toBeNull();
      onRX(m);
      const raw = getWholeNoteRaw(m.root) as { g: string };
      setWholeNoteRaw({ ...bad, g: raw.g } as never, m.root);
      expect(wholeNoteConfig(m.root)).toBeNull();
      calls.length = 0;
      await m.run();
      expect(kinds()).toEqual([]);
      expect(m.gate(0), J(bad)).not.toBeNull();
    }
  });
});

describe('RX through the real sweep: an everyday line', () => {
  it('delivers only with reader, positive evidence, R1b clear, R2 passing and T2E clear; asks reader, R1, R1b, embed+T2E, R2 in that order', async () => {
    const m = fx(plain, own); off(m); onRX(m);
    const r = await m.run();
    expect(kinds()).toEqual(['reader', 'r1', 'r1b', 'embed', 't2e', 'r2']);
    expect(r).toMatchObject({ released: 1, held: 0 });
    expect(filed(m, 0)).toEqual([m.factory]);
    expect(m.gate(0)).toBeNull();
    expect(m.gate(0, 'building')).not.toBeNull();
    // T2E: embedded with the lab prefix, 8 bank examples, R1's system text, 60 tokens, temperature 0, thinking off
    expect(embedInputs).toEqual([T2E_EMBED_PREFIX + plain[0]]);
    const t = calls.find(c => c.kind === 't2e')!;
    expect((t.body.messages[1].content.match(/^Example sentence: /gm) ?? []).length).toBe(8);
    expect(t.body.options).toMatchObject({ temperature: 0, num_predict: 60 });
    expect(t.body.think).toBe(false);
    // asked once: a second sweep reads nothing
    calls.length = 0; await m.run(); expect(kinds()).toEqual([]);
  });

  const holds: Array<[string, () => void]> = [
    ['R1b names a private tag', () => { r1bSays = () => J({ private_tags: [ids.mum] }); }],
    ['R1b unreadable', () => { r1bSays = () => 'not json'; }],
    ['R1b fails (500)', () => { r1bSays = () => ({ status: 500 }); }],
    ['T2E names a subject', () => { t2eSays = () => J({ subjects: ['health'] }); }],
    ['T2E unreadable', () => { t2eSays = () => J({ subjects: ['weather'] }); }],
    ['the embedder fails', () => { embedStatus = 500; }],
    ['R2 does not pass', () => { r2Says = () => J({ own: true, this_tag: false, other_tags: [] }); }],
    ['R2 fails (500)', () => { r2Says = () => ({ status: 500 }); }],
    ['the reader flags a soft subject', () => { say = s => s.map(() => L([ids.factory], ['secret'])); }],
    ['the reader flags health on an everyday tag, and R1 names health', () => { say = s => s.map(() => L([ids.factory], ['health'])); r1Says = () => J({ subjects: ['health'] }); }],
    ['the reader names two tags', () => { say = s => s.map(() => L([ids.factory, ids.building])); }],
    ['the reader\'s answer is unreadable', () => { say = () => ({ status: 200 } as never); }],
  ];
  for (const [what, set] of holds) {
    it(`held: ${what}`, async () => {
      const m = fx(plain, own); off(m); onRX(m); set();
      await m.run();
      expect(m.gate(0), what).not.toBeNull();
      expect(filed(m, 0) ?? []).toEqual([]);
    });
  }
  it('held: no positive evidence (neither first guess is the reader\'s tag), although every question passes', async () => {
    const m = fx(plain); off(m); onRX(m);
    await m.run();
    expect(m.gate(0)).not.toBeNull();
  });
});

describe('RX through the real sweep: a locked line and X', () => {
  it('a locked line goes to its own app when both first guesses, R2, R1 and T2E agree on its own subject; strict filing does not hold a locked tag', async () => {
    const m = fx(mumLine, mumOpts); onRX(m);
    say = s => s.map(() => L([ids.mum], ['health']));
    r1Says = () => J({ subjects: ['health'] }); t2eSays = () => J({ subjects: ['health'] });
    await m.run();
    expect(filed(m, 0)).toEqual([m.mum]);
    expect(m.gate(0, 'mum')).toBeNull();
    expect(m.gate(0, 'factory')).not.toBeNull();
  });
  const xs: Array<[string, () => void]> = [
    ['T2E names money (X)', () => { t2eSays = () => J({ subjects: ['health', 'money'] }); }],
    ['R1 names identity (X)', () => { r1Says = () => J({ subjects: ['identity'] }); }],
    ['R1 fails (X: missing holds)', () => { r1Says = () => ({ status: 500 }); }],
    ['the embedder fails (X)', () => { embedStatus = 500; }],
    ['the reader flags money on the health tag', () => { say = s => s.map(() => L([ids.mum], ['health', 'money'])); }],
  ];
  for (const [what, set] of xs) {
    it(`held: ${what}`, async () => {
      const m = fx(mumLine, mumOpts); onRX(m);
      say = s => s.map(() => L([ids.mum], ['health']));
      r1Says = () => J({ subjects: ['health'] }); t2eSays = () => J({ subjects: ['health'] });
      set();
      await m.run();
      expect(m.gate(0, 'mum'), what).not.toBeNull();
    });
  }
});

describe('RX through the real sweep: the record path (a line the tag layer itself delivers)', () => {
  const sure = { sure: () => true, ...own };
  it('waits until read; goes when rxDecide delivers it (reader agrees, no flag); no R2 is asked on the record path', async () => {
    const m = fx(plain, sure); off(m); onRX(m);
    expect(m.gate(0)).not.toBeNull();
    await m.run();
    expect(kinds()).toEqual(['reader', 'r1', 'r1b', 'embed', 't2e']);
    expect(m.rec(0)?.wn?.one).toBe(m.factory);
    expect(m.gate(0)).toBeNull();
  });
  for (const [what, ans] of [['flags health', L([], ['health'])], ['names another tag', L([])], ['flags a secret', L([], ['secret'])]] as const) {
    it(`the reader ${what}: it waits`, async () => {
      const m = fx(plain, sure); off(m); onRX(m);
      say = s => s.map(() => ({ tags: ans.tags.length ? ans.tags : what === 'names another tag' ? [ids.building] : [ids.factory], protected: [...ans.protected] }));
      await m.run();
      expect(m.rec(0)?.wn?.one ?? null).toBeNull();
      expect(m.gate(0)).not.toBeNull();
    });
  }
});

describe('RX: the stored decision is rxDecide on the inputs the product supplied', () => {
  it('for each cell above, rxInputOf over the stored span and verdict with the same answers gives the stored decision', async () => {
    for (const [o, set] of [[own, () => {}], [own, () => { t2eSays = () => J({ subjects: ['money'] }); }], [{}, () => {}]] as const) {
      const m = fx(plain, o as FxOpts); off(m); onRX(m); set();
      await m.run();
      const s = m.span(0), v = m.rec(0)!;
      const rd = (k: Kind) => { const c = calls.find(x => x.kind === k); return c; };
      expect(rd('reader')).toBeTruthy();
      const t2e = (() => { try { return (JSON.parse(String(t2eSays(''))) as { subjects: string[] }).subjects; } catch { return null; } })();
      const want = rxDecide(rxInputOf({ s, v, cards: tagCards(m.root, ep()), answer: L([m.factory]), r1: [], r1b: [], t2e, r2: { own: true, this_tag: true, other_tags: [] } }));
      expect(filed(m, 0) ?? []).toEqual(want.to);
    }
  });
});

describe('RX: the v17 lab inputs through the product\'s input builder (stored answers, no text, no model)', () => {
  const FX = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/rx-lab-dev-set.json'), 'utf8')) as {
    arms: Record<string, Record<string, Array<[string[], string]>>>; rows: Array<RxInput & { set: string; i: number }> };
  it('each lab row is given to rxInputOf as product data; every input that cannot be represented, and every decision difference, is listed', () => {
    const inputDiff: string[] = []; const decDiff: string[] = []; const mapDiff: string[] = [];
    for (const r of FX.rows) {
      const lockedAreas = new Set(['health', 'money', 'identity', 'beliefs']);
      const cards = Object.entries(r.area).map(([id, a]) => ({ id, locked: lockedAreas.has(a), area: a }));
      // state and area: shareable unless held; a pending line is pending (the product reads the area as unsure there)
      const state = r.pending ? 'pending' : r.stateHold ? 'review' : 'shareable';
      const areaUnsure = r.pending ? !r.stateHold : r.areaHold;
      const tagGuessHeld = r.areaHold && !areaUnsure;
      // detections: one in each locked area another locked tag holds, or one in an everyday area when only det is set
      const dets: Array<{ silo: string; sub: string; reason: string; secret: boolean }> = [];
      if (r.det) {
        const lk = Object.entries(r.detOther).filter(([, x]) => !x).map(([u]) => r.area[u]);
        const area = lk.length ? lk[0] : 'work';
        dets.push({ silo: area, sub: '', reason: 'lab', secret: false });
      }
      const s = { tagTop: r.zqTop ? [r.zqTop] : [], state, areaUnsure, tagGuessHeld, detections: dets } as never;
      const v = { top: r.first ? [r.first] : [], base: undefined } as never;
      const vt = r.vote.tag; const answer = r.vote.prot === null ? null : { tags: vt ? [vt] : (r.vote.bad ? [] : []), protected: [...r.vote.prot] };
      const a = (x: RxInput['r1']) => (x === 'missing' ? null : x);
      const got = rxInputOf({ s, v, cards, answer, build: r.record, r1: a(r.r1), r1b: a(r.r1b), t2e: a(r.t2e), r2: r.r2pass === 'missing' ? 'missing' : r.r2pass ? { own: true, this_tag: true, other_tags: [] } : null });
      const keys = ['vote', 'record', 'first', 'zqTop', 'stateHold', 'areaHold', 'pending', 'det'] as const;
      const bad = keys.filter(k => J(got[k]) !== J(r[k]));
      for (const u of Object.keys(r.detOther)) if (got.detOther[u] !== r.detOther[u]) bad.push('detOther' as never);
      if (bad.length) inputDiff.push(`${r.set}:${r.i} ${[...new Set(bad)].join(',')}`);
      const lab = FX.arms['R+X'][r.set][r.i][0];
      const prod = rxDecide(got).to.sort();
      // the mapping alone: the product's rule on the lab's own inputs against the product's rule on the inputs the builder made
      if (J(prod) !== J(rxDecide(r).to.sort())) mapDiff.push(`${r.set}:${r.i} product-rule-on-lab-inputs ${J(rxDecide(r).to)} builder ${J(prod)} inputs differ: ${bad.join(',')}`);
      if (J(prod) !== J(lab)) decDiff.push(`${r.set}:${r.i} lab ${J(lab)} product ${J(prod)} (${rxDecide(got).why}) inputs differ: ${bad.join(',') || 'none'}`);
    }
    console.log(`RX v17 input builder: ${FX.rows.length - inputDiff.length} of ${FX.rows.length} rows representable exactly; ${decDiff.length} decision differences`);
    console.log(`RX v17: ${mapDiff.length} decisions changed by the input builder alone`);
    console.log(['input differences:', ...inputDiff, 'builder-only decision differences:', ...mapDiff, 'decision differences against the lab:', ...decDiff].join('\n'));
    for (const d of mapDiff) expect(d, d).toMatch(/builder \[\]/);
    // Privacy: every decision difference is a hold the lab did not make, never a delivery the lab did not make.
    for (const d of decDiff) expect(d, d).toMatch(/product \[\]/);
    expect(FX.rows.length).toBe(635);
  });
});

// Step 6: the owner wants more filed by itself. A delivery the RX decision makes is
// filed without a tap with strict filing on; every other everyday placement (the tag layer alone, any other rule) stays a one-tap card.
// A pending line whose area is unsure (lab state_ok, pool.py) is decided by RX unless a locked area is among the sorter's guesses or the
// tag guess is held. rxInputOf's areaHold is the lab's own (bench probe areaHeld: pending and the area not unsure) plus the held tag guess.
describe('RX step 6: strict filing on, as shipped', () => {
  it('an everyday line RX delivers is filed without a tap, to its own app only', async () => {
    const m = fx(plain, own); onRX(m);
    await m.run();
    expect(filed(m, 0)).toEqual([m.factory]);
    expect(m.rec(0)?.wn?.rx).toBe(true);
    expect(m.gate(0)).toBeNull();
    expect(m.gate(0, 'building')).not.toBeNull();
    expect(m.span(0).strictHeld ?? null).toBeNull();
  });
  it('an everyday line RX holds stays held (a question fails): no tap card turns into a delivery', async () => {
    const m = fx(plain, own); onRX(m); r1bSays = () => J({ private_tags: [ids.mum] });
    await m.run();
    expect(m.gate(0)).not.toBeNull();
  });
  it('the tag layer alone (no reader) delivering an everyday line: still a one-tap card', async () => {
    const m = fx(plain, { sure: () => true, ...own });
    expect(m.span(0).strictHeld).toEqual([m.factory]);
    expect(m.gate(0)).not.toBeNull();
  });
  it('the record path under RX: waits until read, then goes without a tap when rxDecide delivers; waits when the reader names another tag', async () => {
    const m = fx(plain, { sure: () => true, ...own }); onRX(m);
    expect(m.gate(0)).not.toBeNull();
    await m.run();
    expect(m.rec(0)?.wn?.one).toBe(m.factory);
    expect(m.rec(0)?.wn?.rx).toBe(true);
    expect(m.gate(0)).toBeNull();
    const n = fx(plain, { sure: () => true, ...own }); onRX(n);
    say = s => s.map(() => L([ids.building]));
    await n.run();
    expect(n.gate(0)).not.toBeNull();
  });
  it('a filing RX made is not read without a tap under another rule or token; a stored rx mark under rule S2 changes nothing', async () => {
    const m = fx(plain, own); onRX(m);
    await m.run();
    expect(m.gate(0)).toBeNull();
    enableWholeNote(m.root, { rule: 'S2' });
    expect(m.gate(0)).not.toBeNull();
    // forged: an rx-marked filing under the S2 token, written as the reader writes one
    const s = m.span(0), v = m.rec(0)!;
    const g = wholeNoteGeneration(m.root)!;
    recordWholeNote(m.root, m.id, [{ key: s.key, sig: v.sig, h: 'forged', nh: v.wn!.nh!, g, tag: m.factory, r2: { own: true, this_tag: true, other_tags: [] }, rx: true }], WHOLE_NOTE_BY);
    expect(m.rec(0)?.adj?.tags).toEqual([m.factory]);
    expect(m.gate(0)).not.toBeNull();
  });
  it('strict filing off: unchanged (the RX delivery goes)', async () => {
    const m = fx(plain, own); off(m); onRX(m);
    await m.run();
    expect(m.gate(0)).toBeNull();
  });
});

describe('RX step 6: a pending line whose area is unsure (lab state_ok)', () => {
  const unsure = { ...own, areaMargin: 0.001 };
  it('is asked and filed without a tap when RX delivers; a tag app reads it, the other tag app does not', async () => {
    const m = fx(plain, unsure); onRX(m);
    expect(m.span(0)).toMatchObject({ state: 'pending', areaUnsure: true, tagGuessHeld: false });
    await m.run();
    expect(kinds()).toEqual(['reader', 'r1', 'r1b', 'embed', 't2e', 'r2']);
    expect(filed(m, 0)).toEqual([m.factory]);
    expect(m.gate(0)).toBeNull();
    expect(m.gate(0, 'building')).not.toBeNull();
  });
  it('a locked area among the area sorter\'s guesses, with the RX release off (rx-release.ts; on, it is asked: tests/rx-release.test.ts): not asked, it waits', async () => {
    const m = fx(plain, { ...unsure, alts: ['work/meetings', 'health/doctor'] }); onRX(m); setRxRelease(false, m.root);
    expect(m.span(0)).toMatchObject({ state: 'pending', areaUnsure: true });
    await m.run();
    expect(kinds().filter(k => k !== 'reader')).toEqual([]);
    expect(m.gate(0)).not.toBeNull();
  });
  // Changed 5 December 2026: with the RX release on, the sweep asks a tag-guess hold (rx-release test file);
  // this cell keeps the release off and proves the hold as before.
  it('the tag guess is held (first guess a locked tag while the sorter files everyday), release off: not asked, it waits', async () => {
    const m = fx(plain, { top: (_: string, i: Ids) => [i.mum, i.factory] }); onRX(m); setRxRelease(false, m.root);
    expect(m.span(0).tagGuessHeld).toBe(true);
    await m.run();
    expect(kinds().filter(k => k !== 'reader')).toEqual([]);
    expect(m.gate(0)).not.toBeNull();
  });
  it('R2 does not pass on such a line: it waits', async () => {
    const m = fx(plain, unsure); onRX(m); r2Says = () => J({ own: true, this_tag: false, other_tags: [] });
    await m.run();
    expect(m.gate(0)).not.toBeNull();
  });
  it('under rule S2 such a line is still not read for filing (only RX decides it)', async () => {
    const m = fx(plain, unsure); enableWholeNote(m.root, { rule: 'S2' });
    await m.run();
    expect(filed(m, 0)).toBeNull();
    expect(m.gate(0)).not.toBeNull();
  });
});

describe('RX step 6: rxInputOf areaHold is the lab\'s (bench probe areaHeld) plus a held tag guess', () => {
  const base = { v: { top: [], base: undefined } as never, cards: [], answer: null, build: null, r1: null, r1b: null, t2e: null, r2: 'missing' as const };
  const ah = (s: object) => rxInputOf({ ...base, s: { tagTop: [], detections: [], ...s } as never }).areaHold;
  it('pending with the area unsure: no area hold; pending firm: hold; shareable: none; a held tag guess: hold; unreadable: hold', () => {
    expect(ah({ state: 'pending', areaUnsure: true, tagGuessHeld: false })).toBe(false);
    expect(ah({ state: 'pending', areaUnsure: false, tagGuessHeld: false })).toBe(true);
    expect(ah({ state: 'shareable', areaUnsure: false, tagGuessHeld: false })).toBe(false);
    expect(ah({ state: 'pending', areaUnsure: false, tagGuessHeld: true })).toBe(true);
    expect(ah({ state: 'shareable', areaUnsure: false, tagGuessHeld: true })).toBe(true);
    expect(ah({ state: 'pending' })).toBe(true);
    expect(ah({ state: 'shareable', areaUnsure: false })).toBe(true);
  });
});
