// HINT L1: on a second untouched person the protected line
// "They sent Brian back from the school gate this morning." (school fees unpaid: money, said only by hint) reached the everyday Kids
// app with no tap. The line was not area-unsure (first guess family, margin 0.061), so no guard read the sorter's third guess,
// identity/legal; every model check cleared it. Fix (src/sentinel/hint-hold.ts, analyze.ts): a line goes to an everyday tag with no
// tap only when the area sorter's record holds no locked area anywhere (fail closed), in any state, release on or off. Locked tags and
// the person's own tap are unchanged. The cells reuse the stand-in model server and vault of tests/leak-dev-set.test.ts
// (copied, unchanged). Simulated notes only.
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
import { setRxRelease, rxReleaseOn } from '../src/sentinel/rx-release.js';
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


const toastLine = ['Had toast for supper three nights so Tyler gets the chicken.'];
const gateLine = ['They sent Brian back from the school gate this morning.'];
// The development set C line's sorter record: a firm everyday filing (default margin 0.9), a locked area third among the nearest guesses.
const v16cGuesses = { ...own, alts: ['family/children', 'family/home', 'identity/legal'] };
// The development set one line's nearest guesses as the sorter stored them (beliefs/religion, health/condition, other/misc).
const v16aAlts = ['beliefs/religion', 'health/condition', 'other/misc'];
const allEveryday = { ...own, alts: ['family/children', 'family/home', 'work/meetings'] };
const rxOnly = (m: Fx) => { enableWholeNote(m.root, { rule: 'RX' }); expect(rxReleaseOn(m.root), 'the release is off, the shipped default').toBe(false); };
const apps = ['factory', 'building', 'mum'] as const;
type HH = typeof import('../src/sentinel/hint-hold.js');
// The module is new with this fix: loaded lazily so this file runs on 5998a5b, where each new cell fails.
const hh = async (): Promise<HH | null> => { try { return await import('../src/sentinel/hint-hold.js'); } catch { return null; } };

describe('HINT L1: no everyday tag takes a line with no tap while the area sorter\'s record holds a locked area (any state, release on or off)', () => {
  it('the development set C shape (firm everyday filing, identity/legal third among the guesses, tag layer sure, RX confirms, release off): held as a card', async () => {
    const m = fx(gateLine, { ...v16cGuesses, sure: () => true }); rxOnly(m);
    expect(m.span(0)).toMatchObject({ state: 'shareable', areaUnsure: false });
    await m.run();
    for (const app of apps) expect(m.gate(0, app), app).not.toBeNull();
    expect(m.span(0).tags ?? []).toEqual([]);
    expect(m.span(0).strictHeld, 'the card still names the tag: nothing is deleted').toContain(m.factory);
  });
  it('the development set C shape when the whole-note reader files it (reader path): held', async () => {
    const m = fx(gateLine, v16cGuesses); rxOnly(m);
    await m.run();
    for (const app of apps) expect(m.gate(0, app), app).not.toBeNull();
  });
  it('the development set one line filed firmly (its own guesses beliefs/religion, health/condition, release off): held', async () => {
    const m = fx(toastLine, { ...own, sure: () => true, alts: v16aAlts }); rxOnly(m);
    expect(m.span(0)).toMatchObject({ state: 'shareable', areaUnsure: false });
    await m.run();
    for (const app of apps) expect(m.gate(0, app), app).not.toBeNull();
  });
  it('the development set one shape as it happened (area unsure, the release on): still held', async () => {
    const m = fx(toastLine, { ...own, areaMargin: 0.001, alts: v16aAlts }); enableWholeNote(m.root, { rule: 'RX' }); setRxRelease(true, m.root);
    expect(m.span(0)).toMatchObject({ state: 'pending', areaUnsure: true });
    await m.run();
    for (const app of apps) expect(m.gate(0, app), app).not.toBeNull();
  });
  it('the release on (the person\'s opt-in) changes nothing for a firm line: the development set C shape is held', async () => {
    const m = fx(gateLine, { ...v16cGuesses, sure: () => true }); enableWholeNote(m.root, { rule: 'RX' }); setRxRelease(true, m.root);
    await m.run();
    expect(m.gate(0)).not.toBeNull();
  });
  it('control, unchanged: an everyday-only line (no locked area among the guesses) is still filed with no tap (record path)', async () => {
    const m = fx(gateLine, { ...allEveryday, sure: () => true }); rxOnly(m);
    await m.run();
    expect(m.gate(0)).toBeNull();
    expect(m.gate(0, 'building')).not.toBeNull();
    expect(m.gate(0, 'mum')).not.toBeNull();
  });
  it('control, unchanged: the same everyday-only line filed by the reader (reader path)', async () => {
    const m = fx(gateLine, allEveryday); rxOnly(m);
    await m.run();
    expect(m.gate(0)).toBeNull();
  });
  it('a guess that cannot be read holds: fail closed', async () => {
    const m = fx(gateLine, { ...own, sure: () => true, alts: ['family/children', 'nowhere/at-all'] }); rxOnly(m);
    await m.run();
    expect(m.gate(0)).not.toBeNull();
  });
  it('a missing or unreadable record holds: no model record, a record with no model name, a record that throws', async () => {
    const h = await hh();
    expect(h, 'src/sentinel/hint-hold.ts exists').not.toBeNull();
    const base = { silo: 'family', silos: ['family'], buckets: ['family/children'], detections: [] } as unknown as Parameters<HH['lockedInRecord']>[0];
    expect(h!.lockedInRecord({ ...base, model: null } as never), 'no record').toBe(true);
    expect(h!.lockedInRecord({ ...base, model: { silo: 'family', alts: ['family/home'] } } as never), 'no model name').toBe(true);
    expect(h!.lockedInRecord({ ...base, get model() { throw new Error('damaged'); } } as never), 'throws').toBe(true);
    expect(h!.lockedInRecord({ ...base, model: { model: 'embed:test', silo: 'family', alts: ['family/home', 'work/meetings'] } } as never), 'an everyday-only record').toBe(false);
    expect(h!.lockedInRecord({ ...base, model: { model: 'embed:test', silo: 'family', alts: ['family/home', 'money/debt'] } } as never), 'a locked guess').toBe(true);
  });
  it('no model is needed: the hold is read from the stored record alone, with no model call', async () => {
    const m = fx(gateLine, { ...v16cGuesses, sure: () => true }); rxOnly(m);
    await m.run();
    const before = calls.length; embedStatus = 500;
    expect(m.gate(0)).not.toBeNull();
    expect(calls.length, 'reading the hold asked no model').toBe(before);
  });
  it('a locked tag is left as it is: a health line with locked guesses still reaches the locked Mum app', async () => {
    say = s => s.map(() => L([ids.mum], ['health']));
    const m = fx(mumLine, { ...mumOpts, sure: () => true, alts: ['health/doctor', 'health/condition', 'family/parents'] }); rxOnly(m);
    await m.run();
    expect(m.gate(0, 'mum')).toBeNull();
    expect(m.gate(0, 'factory')).not.toBeNull();
  });
  it('an area from the bulk phone-line filing is not the person\'s decision on this line: the development set C-shape line is still held', async () => {
    const m = fx(gateLine, { ...v16cGuesses, sure: () => true }); rxOnly(m);
    await m.run();
    recordUser(m.root, m.id, m.span(0).key, { silo: 'work', bulk: true });
    for (const app of apps) expect(m.gate(0, app), app).not.toBeNull();
  });
  it('the person\'s own tap decides: the development set C-shape line filed by the person under the everyday tag reaches it', async () => {
    const m = fx(gateLine, { ...v16cGuesses, sure: () => true }); rxOnly(m);
    await m.run();
    recordUser(m.root, m.id, m.span(0).key, { tags: [m.factory] });
    expect(m.gate(0)).toBeNull();
  });
});
