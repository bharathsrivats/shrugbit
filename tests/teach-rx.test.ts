// Design R+X: the frozen bank asset, the nearest-example retrieval and the T2E request are
// byte-faithful to the lab (fixture made by the lab's own teach_prompts.py and tlib retrieval on the same vectors); every missing or
// malformed answer holds; X only holds. Not yet wired into the sweep: TEACH_RX.on is false.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { askR1, askR1b, r1bParse, r1bRequest, askT2E, loadBank, nearestExamples, t2eRequest, t2eParse, t2eHoldsEveryday, xHolds, TEACH_RX, T2E_EMBED_PREFIX } from '../src/sentinel/teach.js';

const FX = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'fixtures/t2e-lab.json'), 'utf8')) as Array<{ query: number; idx: number[]; messages: unknown; schema: unknown }>;
const ASSET = path.resolve(import.meta.dirname, '../assets/teach');

describe('R: the frozen bank and the taught question', () => {
  it('loads 3,210 invented examples (1,610 private, 1,600 plain) whose bytes match the manifest, made with embeddinggemma and the lab prefix', () => {
    const b = loadBank();
    expect(b).not.toBeNull();
    expect(b!.rows.length).toBe(3210);
    expect(b!.private.length).toBe(1610);
    expect(b!.plain.length).toBe(1600);
    expect(T2E_EMBED_PREFIX).toBe('task: clustering | query: ');
  });
  it('a bank changed by one byte, or missing, is not used (every line then holds)', () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-teach-'));
    try {
      for (const f of ['manifest.json', 'bank.jsonl', 'vectors.f32']) fs.copyFileSync(path.join(ASSET, f), path.join(d, f));
      expect(loadBank(d)).not.toBeNull();
      const v = fs.readFileSync(path.join(d, 'vectors.f32')); v[100] ^= 1; fs.writeFileSync(path.join(d, 'vectors.f32'), v);
      expect(loadBank(d)).toBeNull();
      fs.rmSync(path.join(d, 'vectors.f32'));
      expect(loadBank(d)).toBeNull();
    } finally { fs.rmSync(d, { recursive: true, force: true }); }
  });
  it('retrieves the same 4 private and 4 plain examples, in the same order, and builds the same request bytes as the lab', () => {
    const b = loadBank()!;
    for (const f of FX) {
      const idx = nearestExamples(b, b.vectors[f.query]);
      expect(idx).toEqual(f.idx);
      expect(idx.filter(i => b.rows[i].subjects.length).length).toBe(4);
      const req = t2eRequest('Week plan', ['First line here.', b.rows[f.query].text], 1, idx.map(i => b.rows[i]));
      expect(req.messages).toEqual(f.messages);
      expect(req.schema).toEqual(f.schema);
    }
  });
  it('the parser takes only the four subjects; anything else is malformed, and malformed or missing holds an everyday line', () => {
    expect(t2eParse('{"subjects":["money","health","money"]}')).toEqual(['health', 'money']);
    expect(t2eParse('{"subjects":[]}')).toEqual([]);
    for (const bad of ['', 'not json', '{"subjects":["secret"]}', '{"subjects":"health"}', '{}', null]) expect(t2eParse(bad)).toBeNull();
    expect(t2eHoldsEveryday([])).toBe(false);
    expect(t2eHoldsEveryday(['health'])).toBe(true);
    expect(t2eHoldsEveryday(null)).toBe(true);
    expect(t2eHoldsEveryday(undefined)).toBe(true);
  });
});

describe('X: a locked delivery holds when another protected subject is named', () => {
  it('holds on another subject from the reader, R1 or T2E, and on any missing answer; delivers only when all name nothing else', () => {
    expect(xHolds('health', ['health'], ['health'], [])).toBe(false);
    expect(xHolds('health', ['health', 'secret'], [], ['health'])).toBe(false);            // soft flags are not X's
    expect(xHolds('health', ['money'], ['health'], ['health'])).toBe(true);
    expect(xHolds('health', ['identity_legal'], [], [])).toBe(true);
    expect(xHolds('health', [], ['money'], [])).toBe(true);
    expect(xHolds('money', [], [], ['beliefs'])).toBe(true);
    expect(xHolds('health', [], null, [])).toBe(true);
    expect(xHolds('health', [], [], undefined)).toBe(true);
    expect(xHolds('health', null, [], [])).toBe(true);
  });
  it('ships off: the product does not read R+X until it is wired and tested; X defaults on with it', () => {
    expect(TEACH_RX.on).toBe(false);
    expect(TEACH_RX.xHold).toBe(true);
  });
});

describe('asking T2E and R1 (model calls injected; no model server is used)', () => {
  const ep = { url: 'http://127.0.0.1:1', local: true } as never;
  it('embeds the sentence with the lab prefix, sends the 8 retrieved examples to gemma4:12b, and returns the parsed subjects', async () => {
    const b = loadBank()!;
    let sent = ''; let model = ''; let embedded = '';
    const got = await askT2E('Week plan', ['First line here.', b.rows[FX[0].query].text], 1, ep, {
      embed: async (_m, x) => { embedded = x[0]; return [b.vectors[FX[0].query]]; },
      chat: async (m, msgs) => { model = m; sent = msgs[1].content; return '{"subjects":["health"]}'; },
    });
    expect(got).toEqual(['health']);
    expect(model).toBe('gemma4:12b');
    expect(embedded).toBe('task: clustering | query: ' + b.rows[FX[0].query].text);
    expect(sent).toBe((FX[0].messages as Array<{ content: string }>)[1].content);
  });
  it('any failure is null (a hold): no bank, embedder down, model down, malformed answer', async () => {
    const b = loadBank()!;
    const ok = { embed: async () => [b.vectors[0]], chat: async () => '{"subjects":[]}' };
    expect(await askT2E('t', ['x'], 0, ep, ok)).toEqual([]);
    expect(await askT2E('t', ['x'], 0, ep, { ...ok, bank: null })).toBeNull();
    expect(await askT2E('t', ['x'], 0, ep, { ...ok, embed: async () => { throw new Error('down'); } })).toBeNull();
    expect(await askT2E('t', ['x'], 0, ep, { ...ok, embed: async () => [new Float32Array(3)] })).toBeNull();
    expect(await askT2E('t', ['x'], 0, ep, { ...ok, chat: async () => { throw new Error('down'); } })).toBeNull();
    expect(await askT2E('t', ['x'], 0, ep, { ...ok, chat: async () => 'sure, health' })).toBeNull();
    expect(await askR1('t', ['x'], 0, ep, { chat: async () => '{"subjects":["money"]}' })).toEqual(['money']);
    expect(await askR1('t', ['x'], 0, ep, { chat: async () => { throw new Error('down'); } })).toBeNull();
  });
});

describe('R1b, the private-tag question', () => {
  const R1B = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'fixtures/r1b-lab.json'), 'utf8')) as { lines: Array<{ short: string; name: string; description: string; examples: string[] }>; area: Record<string, string>; messages: unknown; schema: unknown; parse: Array<[string, string[] | null]> };
  const tags = R1B.lines.map(l => ({ id: l.short, name: l.name, description: l.description, examples: l.examples }));
  const locked = (id: string) => ['health', 'money', 'identity', 'beliefs'].includes(R1B.area[id]);
  it('builds the same request as the lab, listing only the locked tags, and parses as the lab does', async () => {
    const req = r1bRequest(tags, locked, 'Tuesday', ['Took Biscuit out.', 'She was limping again.'], 1)!;
    expect(req.messages).toEqual(R1B.messages);
    expect(req.schema).toEqual(R1B.schema);
    for (const [raw, want] of R1B.parse) expect(r1bParse(raw, ['med', 'cash'])).toEqual(want);
  });
  it('no locked tag, a model failure or a malformed answer is null (a hold)', async () => {
    const ep = { url: 'http://127.0.0.1:1', local: true } as never;
    expect(r1bRequest(tags, () => false, 't', ['x'], 0)).toBeNull();
    expect(await askR1b(tags, () => false, 't', ['x'], 0, ep, { chat: async () => '{"private_tags":[]}' })).toBeNull();
    expect(await askR1b(tags, locked, 't', ['x'], 0, ep, { chat: async () => '{"private_tags":[]}' })).toEqual([]);
    expect(await askR1b(tags, locked, 't', ['x'], 0, ep, { chat: async () => { throw new Error('down'); } })).toBeNull();
    expect(await askR1b(tags, locked, 't', ['x'], 0, ep, { chat: async () => '{"private_tags":["pets"]}' })).toBeNull();
  });
});
