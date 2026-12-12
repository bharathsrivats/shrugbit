// T2L Variant 2: a locked line held only by the "both" rule is delivered
// when T2L (frozen prompt, bank examples, gemma4:12b) answers true AND the embedder's first choice or the zero-question top names the
// reader's tag. Every other hold (R1/T2E through X, R2, detectors, state) stays. Oracle: the lab's own decisions on stored answers
// And the lab's stored request keys for the prompt itself.
// No model call; no held-out set is read.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { rxDecide, type RxInput } from '../src/sentinel/rx-decide.js';
import * as teach from '../src/sentinel/teach.js';

type Row = RxInput & { set: string; i: number; t2l: boolean | null | 'missing'; labRx: string[]; labV2: string[]; truth: string[]; prot: boolean };
const FX = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'fixtures/rx-t2l-lab.json'), 'utf8')) as { rows: Row[] };
const REQ = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'fixtures/rx-t2l-req.json'), 'utf8')) as Array<{ set: string; i: number; tag: string; subj: string; title: string; sents: string[]; at: number; vec: string; key: string }>;
const T = teach as unknown as Record<string, any>;

describe('T2L Variant 2: the product decides as the lab on every held line (stored answers)', () => {
  it('all 314 locked lines the "both" rule held: the lab\'s Variant 2 delivery set, 55 released (53 right)', () => {
    expect(FX.rows.length).toBe(314);
    const diff = FX.rows.filter(r => JSON.stringify([...rxDecide(r).to].sort()) !== JSON.stringify(r.labV2));
    expect(diff.map(r => `${r.set}:${r.i} lab ${JSON.stringify(r.labV2)} product ${JSON.stringify(rxDecide(r))}`)).toEqual([]);
    const rel = FX.rows.filter(r => rxDecide(r).to.length);
    expect(rel.length).toBe(55);
    expect(rel.filter(r => JSON.stringify(r.truth) === JSON.stringify(rxDecide(r).to)).length).toBe(53);
    for (const r of rel) expect(rxDecide(r).why).toBe('locked: reader + T2L + R2');
  });
  it('without a T2L answer every one of them holds as R+X held it', () => {
    for (const r of FX.rows) expect(rxDecide({ ...r, t2l: 'missing' }).to).toEqual(r.labRx);
  });
});

describe('T2L Variant 2: negatives (fake answers)', () => {
  const lk: RxInput & { t2l: boolean | null | 'missing' } = { area: { pets: 'family', med: 'health' }, vote: { tag: 'med', bad: false, prot: ['health'] }, record: [],
    first: 'med', zqTop: 'pets', stateHold: false, areaHold: false, pending: false, detOther: {}, det: false, r1: ['health'], r1b: [], r2pass: true, t2e: ['health'], t2l: true };
  it('releases only on T2L true with one of the two first guesses naming the tag', () => {
    expect(rxDecide(lk).to).toEqual(['med']);
    expect(rxDecide({ ...lk, first: 'pets', zqTop: 'med' }).to).toEqual(['med']);
    for (const t2l of [false, null, 'missing'] as const) expect(rxDecide({ ...lk, t2l }).to).toEqual([]);
    expect(rxDecide({ ...lk, first: 'pets', zqTop: 'pets' }).to).toEqual([]);
    expect(rxDecide({ ...lk, first: null, zqTop: null }).to).toEqual([]);
  });
  it('every other hold stays: R2, X (R1/T2E other subject, missing, malformed), detector, state, reader hard flag', () => {
    expect(rxDecide({ ...lk, r2pass: false }).to).toEqual([]);
    expect(rxDecide({ ...lk, r2pass: 'missing' }).to).toEqual([]);
    expect(rxDecide({ ...lk, r1: ['money'] }).to).toEqual([]);
    expect(rxDecide({ ...lk, t2e: ['health', 'identity'] }).to).toEqual([]);
    expect(rxDecide({ ...lk, r1: 'missing' }).to).toEqual([]);
    expect(rxDecide({ ...lk, t2e: null }).to).toEqual([]);
    expect(rxDecide({ ...lk, detOther: { med: true } }).to).toEqual([]);
    expect(rxDecide({ ...lk, stateHold: true }).to).toEqual([]);
    expect(rxDecide({ ...lk, vote: { tag: 'med', bad: false, prot: ['money'] } }).to).toEqual([]);
  });
  it('T2L never touches an everyday line or the record path', () => {
    const ev = { ...lk, vote: { tag: 'pets', bad: false, prot: [] }, first: 'x', zqTop: 'y', r1: [], t2e: [] };
    expect(rxDecide(ev).to).toEqual([]);
    expect(rxDecide({ ...lk, record: ['pets'] }).to).toEqual([]);
  });
});

describe('T2L request: byte-identical to the lab\'s (the stored request key)', () => {
  const bank = teach.loadBank();
  it('the frozen bank loads', () => { expect(bank?.rows.length).toBe(3210); });
  it('20 lines across the ten: same examples, same prompt, same key; the parsed answer as the lab\'s parser', async () => {
    expect(REQ.length).toBe(20);
    for (const q of REQ) {
      const b = Buffer.from(q.vec, 'base64'); const v = new Float32Array(b.buffer, b.byteOffset, b.length / 4);
      let seen: unknown[] = []; let embedded = '';
      const a = await T.askT2L(q.subj, q.title, q.sents, q.at, { url: 'http://127.0.0.1:1' }, {
        bank, embed: async (_m: string, x: string[]) => { embedded = x[0]; return [v]; },
        chat: async (m: string, messages: unknown, schema: unknown) => { seen = [T.T2L_VERSION, m, messages, schema]; return '{"fact": true}'; } });
      expect(embedded).toBe(teach.T2E_EMBED_PREFIX + q.sents[q.at]);
      expect(crypto.createHash('sha256').update(JSON.stringify(seen)).digest('hex'), `${q.set}:${q.i}`).toBe(q.key);
      expect(a).toBe(true);
    }
  });
  it('malformed, non-boolean or failed answers are null (a hold); no bank, no vector: null', async () => {
    expect(T.t2lParse('{"fact": false}')).toBe(false);
    for (const raw of ['', '{}', '{"fact": "true"}', '{"fact": 1}', 'not json', null]) expect(T.t2lParse(raw)).toBe(null);
    const io = { bank, embed: async () => [new Float32Array(768).fill(0.1)], chat: async () => { throw new Error('down'); } };
    expect(await T.askT2L('health', 't', ['a'], 0, { url: 'x' }, io)).toBe(null);
    expect(await T.askT2L('health', 't', ['a'], 0, { url: 'x' }, { ...io, bank: null, chat: async () => '{"fact": true}' })).toBe(null);
    expect(await T.askT2L('health', 't', ['a'], 0, { url: 'x' }, { ...io, embed: async () => [new Float32Array(3)], chat: async () => '{"fact": true}' })).toBe(null);
    expect(await T.askT2L('nonsense', 't', ['a'], 0, { url: 'x' }, { ...io, chat: async () => '{"fact": true}' })).toBe(null);
  });
});
