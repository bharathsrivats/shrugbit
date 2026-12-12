// Two-embedder agreement in the tag layer (src/sentinel/pair.ts). What must hold: a sentence reaches an app without a tap only when
// both embedders are sure, by the shipped delivery rule, of the same tag; anything else waits. With the second model not installed the
// shipped one-model rule applies and the Review page says so in one line; with it installed but failing, the sentence waits. The set of
// sentences an app receives without a tap can only shrink, for every set of tags an app may hold, and on the stored development
// evidence the product's rule gives exactly the measured wrong deliveries (10 of 1,779 on v4 to v7, 3 of 376 on v8).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import zlib from 'node:zlib';
import { addItem } from '../src/context/vault.js';
import { compileWhitelist, createTag } from '../src/context/tags.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { lockedInRecord } from '../src/sentinel/hint-hold.js';
import { loadState, recordAdjudication, recordModel, recordTags } from '../src/sentinel/state.js';
import { createGrant, loadGrants, updateGrantScope } from '../src/connect/grants.js';
import { viewFor } from '../src/sentinel/policy.js';
import { sweep } from '../src/sentinel/sweep.js';
import { createUiServer } from '../src/server.js';
import { renderTags } from '../src/ui/tags.js';
import { TAG_THRESHOLDS, Tagger, type RidgeModel } from '../src/sentinel/tagger.js';
import { GEMMA_EMBED, MXBAI_EMBED, agreedTags, pairNotice, secondEmbedder, suggestedTag, type PairRecord, type TagEvidence } from '../src/sentinel/pair.js';
import { pairCheck } from '../src/doctor.js';
import { fakeVector, startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { freePort } from './helpers/ports.js';
import { strictOff } from './helpers/strict-off.js';

// The Strict rule the stored evidence below was measured under; the replays of those records keep it, whatever
// the shipped Strict rule is now.
const TH = { margin: 0.05, second: 0.2, floor: 0.35, ratio: 0.5 };
const tmp = (n: string) => strictOff(fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-tagpair-${n}-`)));

/** The product's verdict on a score vector, as the tag stage computes and stores it (best three, rounded margin and runner-up). */
function evidenceOf(classes: string[], scores: ArrayLike<number>): TagEvidence {
  const dummy: RidgeModel = { d: 0, K: classes.length, beta: new Float64Array(0), b: new Float64Array(classes.length) };
  const v = new Tagger(classes, dummy).verdict(scores, TH);
  return { top: v.top.map(t => t.tag), margin: v.margin, second: v.second };
}
const pairOf = (e: TagEvidence, model = MXBAI_EMBED): PairRecord => ({ model, top: e.top, margin: e.margin, second: e.second });

describe('(a) the rule, on score vectors from both embedders', () => {
  const classes = ['pets', 'faith', 'work', 'money'];
  // pets clearly ahead and nothing else high: sure of pets. A near tie: unsure. faith clearly ahead: sure of faith.
  const surePets = [0.62, 0.05, 0.02, 0.01];
  const unsure = [0.4, 0.37, 0.02, 0.01];
  const sureFaith = [0.04, 0.6, 0.03, 0.02];
  const table: Array<{ name: string; first: number[]; second: number[] | 'missing' | 'failed'; want: string[] }> = [
    { name: 'both sure of the same tag: delivered', first: surePets, second: surePets.map(x => x * 0.9), want: ['pets'] },
    { name: 'sure in the first only: waits', first: surePets, second: unsure, want: [] },
    { name: 'sure in the second only: waits', first: unsure, second: surePets, want: [] },
    { name: 'sure in both but of different tags: waits', first: surePets, second: sureFaith, want: [] },
    { name: 'second model not installed: the shipped rule (sure)', first: surePets, second: 'missing', want: ['pets'] },
    { name: 'second model not installed: the shipped rule (unsure)', first: unsure, second: 'missing', want: [] },
    { name: 'second model installed but failed: waits', first: surePets, second: 'failed', want: [] },
  ];
  for (const row of table) {
    it(row.name, () => {
      const pair: PairRecord | undefined = row.second === 'missing' ? undefined : row.second === 'failed' ? { model: MXBAI_EMBED, failed: true } : pairOf(evidenceOf(classes, row.second));
      expect(agreedTags(evidenceOf(classes, row.first), pair, TH)).toEqual(row.want);
    });
  }
  it('a damaged second record waits rather than falling back to the one-model rule', () => {
    const e = evidenceOf(classes, surePets);
    for (const bad of [null, 'x', { model: MXBAI_EMBED }, { model: MXBAI_EMBED, top: 'pets', margin: 0.5, second: 0 }]) expect(agreedTags(e, bad as unknown as PairRecord, TH)).toEqual([]);
  });
  it('the second embedder is the other model of the pair', () => {
    expect(secondEmbedder(GEMMA_EMBED, [GEMMA_EMBED, 'mxbai-embed-large:latest'])).toEqual({ model: MXBAI_EMBED, missing: null });
    expect(secondEmbedder(GEMMA_EMBED, [GEMMA_EMBED])).toEqual({ model: null, missing: MXBAI_EMBED });
    expect(secondEmbedder(MXBAI_EMBED, ['mxbai-embed-large:latest', GEMMA_EMBED])).toEqual({ model: GEMMA_EMBED, missing: null });
    expect(secondEmbedder(MXBAI_EMBED, ['mxbai-embed-large:latest'])).toEqual({ model: null, missing: GEMMA_EMBED });
  });
});

// ---------- (b) the stored development evidence ----------

interface Row { id: string; truth: string[]; s: number[]; s2: number[]; areaHeld: boolean; ok: string[]; judged: boolean; to: string[]; held: boolean }
interface SetData { models: string[]; classes: string[]; userTags: string[]; rows: Row[] }
const evidence = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(__dirname, 'fixtures', 'tag-pair-evidence.json.gz'))).toString('utf8')) as { sources: Record<string, string>; sets: Record<string, SetData> };

interface Counts { tagged: number; wrong: number; untagged: number; noise: number; one: number; hands: number; asked: number; rows: number }
const zero = (): Counts => ({ tagged: 0, wrong: 0, untagged: 0, noise: 0, one: 0, hands: 0, asked: 0, rows: 0 });
const add = (a: Counts, b: Counts): Counts => Object.fromEntries(Object.keys(a).map(k => [k, a[k as keyof Counts] + b[k as keyof Counts]])) as unknown as Counts;

/** The product's tags for every sentence of a set, without (`pair: false`) and with the second embedder's evidence. */
function decide(d: SetData, withPair: boolean): Array<{ tags: string[] | null; top2: string[] }> {
  return d.rows.map(r => {
    const first = evidenceOf(d.classes, r.s);
    // A sentence the tag stage never judged (an Iron Chest line, junk) has no verdict under any rule.
    if (!r.judged) return { tags: null, top2: first.top.slice(0, 2) };
    const pair = withPair ? pairOf(evidenceOf(d.classes, r.s2), d.models[1]) : undefined;
    return { tags: agreedTags(first, pair, TH), top2: first.top.slice(0, 2) };
  });
}

/** Scored the way the benchmark scores it: one app per tag, the area gate as the real pipeline applied it. */
function score(d: SetData, out: ReturnType<typeof decide>): Counts {
  const c = zero();
  const users = new Set(d.userTags);
  d.rows.forEach((r, i) => {
    const { tags, top2 } = out[i];
    const to = tags && tags.length === 1 && users.has(tags[0]) && r.ok.includes(tags[0]) ? [tags[0]] : [];
    const truth = new Set(r.truth);
    const held = r.areaHeld || (tags !== null && tags.length === 0 && top2.some(t => users.has(t)));
    c.rows++;
    if (held) c.asked++;
    if (truth.size) { c.tagged++; if (to.some(t => !(truth.size === 1 && truth.has(t)))) c.wrong++; } else { c.untagged++; if (to.length) c.noise++; }
    if (truth.size === 1) { c.one++; if (to.length === 1 && truth.has(to[0])) c.hands++; }
  });
  return c;
}

describe('(b) on the stored development evidence (v4 to v7, and v8), with the product\'s own rule', () => {
  const DEV = ['v4', 'v5', 'v6', 'v7'];
  it('the evidence is the measured one: both embedders, every set', () => {
    expect(Object.keys(evidence.sets)).toEqual([...DEV, 'v8']);
    for (const d of Object.values(evidence.sets)) expect(d.models).toEqual([GEMMA_EMBED, 'mxbai-embed-large:latest']);
    expect(Object.values(evidence.sets).reduce((a, d) => a + d.rows.length, 0)).toBe(896 + 650 + 677 + 677 + 584);
  });

  it('without the second embedder the product reproduces what the real pipeline delivered and asked, sentence by sentence', () => {
    for (const [name, d] of Object.entries(evidence.sets)) {
      const users = new Set(d.userTags);
      const out = decide(d, false);
      const bad = d.rows.filter((r, i) => {
        const { tags, top2 } = out[i];
        const to = tags && tags.length && users.has(tags[0]) && r.ok.includes(tags[0]) ? [tags[0]] : [];
        const held = r.areaHeld || (tags !== null && tags.length === 0 && top2.some(t => users.has(t)));
        return to.join() !== [...r.to].sort().join() || held !== r.held;
      });
      expect(bad.map(r => `${name}:${r.id}`)).toEqual([]);
    }
  });

  it('pooled wrong deliveries are exactly the measured ones: 44 then 10 of 1,779 on v4 to v7; 13 then 3 of 376 on v8', () => {
    const before = DEV.map(s => score(evidence.sets[s], decide(evidence.sets[s], false))).reduce(add, zero());
    const after = DEV.map(s => score(evidence.sets[s], decide(evidence.sets[s], true))).reduce(add, zero());
    expect([before.wrong, before.tagged]).toEqual([44, 1779]);
    expect([after.wrong, after.tagged]).toEqual([10, 1779]);
    // The costs as measured: one-tag sentences handled with no tap and sentences asked about.
    expect([before.hands, after.hands, before.asked, after.asked]).toEqual([371, 186, 1755, 2092]);
    expect([before.noise, after.noise]).toEqual([24, 7]);
    const v8b = score(evidence.sets.v8, decide(evidence.sets.v8, false));
    const v8a = score(evidence.sets.v8, decide(evidence.sets.v8, true));
    expect([v8b.wrong, v8b.tagged, v8a.wrong, v8a.tagged]).toEqual([13, 376, 3, 376]);
    expect([v8b.hands, v8a.hands, v8b.one, v8b.asked, v8a.asked, v8b.rows]).toEqual([77, 56, 296, 358, 415, 584]);
    expect([v8b.noise, v8a.noise, v8b.untagged]).toEqual([6, 1, 208]);
  });

  it('withhold-only: for every set of the person\'s tags an app may hold, what it receives without a tap after is a subset of before', () => {
    let checked = 0, shrunk = 0;
    for (const d of Object.values(evidence.sets)) {
      const before = decide(d, false), after = decide(d, true);
      const U = d.userTags;
      d.rows.forEach((r, i) => {
        const b = before[i].tags ?? [], a = after[i].tags ?? [];
        // The general form, for any tag set at all: either it waits, or it carries every tag it carried before.
        expect(a.length === 0 || (b.length > 0 && b.every(t => a.includes(t)))).toBe(true);
        for (let mask = 1; mask < 1 << U.length; mask++) {
          const A = new Set(U.filter((_, k) => mask & (1 << k)));
          const gets = (tags: string[]) => tags.length > 0 && tags.every(t => A.has(t)) && (tags.length > 1 || r.ok.includes(tags[0]));
          if (gets(a) && !gets(b)) throw new Error(`${r.id}: reaches an app holding ${[...A].join(',')} only with the second embedder`);
          if (gets(b) && !gets(a)) shrunk++;
          checked++;
        }
      });
    }
    expect(checked).toBe(3484 * 1023);
    expect(shrunk).toBeGreaterThan(0);
  });

  it('(d) deterministic: the same evidence in any order gives the same verdicts, run after run', () => {
    const d = evidence.sets.v8;
    const once = decide(d, true).map((x, i) => `${d.rows[i].id}:${(x.tags ?? ['-']).join('+')}`);
    const again = decide(d, true).map((x, i) => `${d.rows[i].id}:${(x.tags ?? ['-']).join('+')}`);
    const order = d.rows.map((_, i) => i).sort((x, y) => ((x * 7919) % 584) - ((y * 7919) % 584));
    const shuffled: SetData = { ...d, rows: order.map(i => d.rows[i]) };
    const reordered = decide(shuffled, true).map((x, j) => `${shuffled.rows[j].id}:${(x.tags ?? ['-']).join('+')}`);
    expect(again).toEqual(once);
    expect([...reordered].sort()).toEqual([...once].sort());
  });
});

// ---------- the product path: stored verdicts, the gate, locked areas ----------

describe('(c) the gate with the second embedder\'s evidence stored', () => {
  const root = tmp('gate');
  const pets = createTag({ name: 'Pets', description: 'Biscuit and Mochi', silo: 'family', examples: ['Biscuit needs a walk'] }, root);
  const faith = createTag({ name: 'Faith', description: 'church and prayer', silo: 'beliefs', examples: ['Sunday mass at the parish'] }, root);
  const app = (vendor: string, tagIds: string[]) => { const { grant } = createGrant({ vendor, kinds: ['note'], shares: ['personal'] }, root); updateGrantScope(grant.id, compileWhitelist(tagIds, root), root); return grant.id; };
  const petApp = app('Pet app', [pets.id]);
  const faithApp = app('Faith app', [faith.id]);
  const bothApp = app('Both app', [pets.id, faith.id]);
  const note = (text: string, silo: 'family' | 'beliefs', sub: string) => {
    const f = addItem({ kind: 'note', text, share: 'personal' }, root);
    const key = analyzeVault(root).find(a => a.file.id === f.id)!.spans[0].key;
    recordModel(root, f.id, [{ key, silo, sub, flag: 'ok', margin: 0.5 }], { model: 'embed:test', prompt: 'embed-v1' });
    return { f, key, view: (id: string) => viewFor(loadGrants(root).find(g => g.id === id)!, analyzeVault(root).find(a => a.file.id === f.id)!), span: () => analyzeVault(root).find(a => a.file.id === f.id)!.spans[0] };
  };
  const sure = (top: string[]) => ({ top, margin: 0.4, second: 0.05 });

  it('both sure of Pets: the Pets app receives it, the Faith app does not', () => {
    const n = note('Biscuit has his vet appointment on Tuesday.', 'family', pets.id);
    recordTags(root, n.f.id, [{ key: n.key, tag: pets.id, ...sure([pets.id, faith.id]), pair: { model: MXBAI_EMBED, ...sure([pets.id, faith.id]) } }], 'sig-1');
    expect(n.span().tags).toEqual([pets.id]);
    expect(n.view(petApp).delivered.length).toBe(1);
    expect(n.view(faithApp).withheld.map(w => w.reason)).toEqual(['tag']);
  });

  it('the second embedder puts the locked area\'s tag first: the sentence waits and reaches no app, not even one holding both', () => {
    const n = note('Biscuit came with us to the parish blessing of the animals.', 'family', pets.id);
    recordTags(root, n.f.id, [{ key: n.key, tag: null, ...sure([pets.id, faith.id]), pair: { model: MXBAI_EMBED, ...sure([faith.id, pets.id]) } }], 'sig-2');
    expect(n.span().tags).toEqual([]);
    for (const id of [petApp, faithApp, bothApp]) expect(n.view(id).withheld.map(w => w.reason)).toEqual(['tag-unsure']);
  });

  it('a sentence in a locked area never reaches an app without that area, even when both embedders are sure of an everyday tag', () => {
    const n = note('I have stopped going to church since the move.', 'beliefs', faith.id);
    recordTags(root, n.f.id, [{ key: n.key, tag: pets.id, ...sure([pets.id, faith.id]), pair: { model: MXBAI_EMBED, ...sure([pets.id, faith.id]) } }], 'sig-3');
    expect(n.view(petApp).withheld.map(w => w.reason)).toEqual(['silo']);
  });

  it('the second embedder failed: the sentence waits; without the second embedder at all, the one-model rule', () => {
    const n = note('Mochi refused the salmon cat food again.', 'family', pets.id);
    recordTags(root, n.f.id, [{ key: n.key, tag: null, ...sure([pets.id]), pair: { model: MXBAI_EMBED, failed: true } }], 'sig-4');
    expect(n.view(petApp).withheld.map(w => w.reason)).toEqual(['tag-unsure']);
    recordTags(root, n.f.id, [{ key: n.key, tag: pets.id, ...sure([pets.id]) }], 'sig-5');
    expect(n.view(petApp).delivered.length).toBe(1);
  });

  it('a settled answer from the language model cannot move a sentence the first embedder is sure of to another tag', () => {
    const n = note('Biscuit sat quietly through the whole sermon.', 'family', pets.id);
    recordTags(root, n.f.id, [{ key: n.key, tag: null, ...sure([pets.id, faith.id]), pair: { model: MXBAI_EMBED, ...sure([faith.id, pets.id]) } }], 'sig-6');
    recordAdjudication(root, n.f.id, [{ key: n.key, tags: [faith.id], sig: 'sig-6' }], 'local');
    expect(n.span().tags).toEqual([]);
    expect(n.view(faithApp).delivered.length).toBe(0);
  });
});

// ---------- the tag stage with a model server that has both models ----------

/** A model server with both embedders: the stand-in's vectors, the second model failing or giving other vectors on demand. */
async function pairServer(models: string[]) {
  const fake = await startFakeOllama(models);
  const ctl = { secondFails: false, secondTwist: false, secondCalls: 0 };
  const port = await freePort();
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', c => chunks.push(c));
    req.on('end', async () => {
      const raw = Buffer.concat(chunks).toString();
      if (req.url === '/api/embed') {
        const body = JSON.parse(raw) as { model: string; input: string[] };
        if (body.model.startsWith('mxbai')) {
          ctl.secondCalls++;
          if (ctl.secondFails) { res.writeHead(500, { 'Content-Type': 'application/json' }); res.end('{"error":"boom"}'); return; }
          // A different embedder: the same words hashed with a twist (the reversed word), so its tag model can disagree.
          if (ctl.secondTwist) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ embeddings: body.input.map(t => fakeVector(t.split(/\s+/).map(w => [...w].reverse().join('')).join(' '))) })); return; }
        }
      }
      const r = await fetch(`${fake.url}${req.url}`, { method: req.method, body: req.method === 'POST' ? raw : undefined });
      res.writeHead(r.status, { 'Content-Type': 'application/json' });
      res.end(await r.text());
    });
  });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  return { url: `http://127.0.0.1:${port}`, ctl, fake, close: async () => { server.close(); await fake.close(); } };
}

describe('the tag stage judges with both embedders', () => {
  let srv: Awaited<ReturnType<typeof pairServer>>;
  let solo: FakeOllama;
  beforeAll(async () => { srv = await pairServer([GEMMA_EMBED, 'mxbai-embed-large:latest']); solo = await startFakeOllama([GEMMA_EMBED]); });
  afterAll(async () => { await srv.close(); await solo.close(); });
  const ep = (url: string) => ({ url, local: true, remoteAllowed: false });
  // The tag stage keeps each sentence's vector per embedder in memory (per server address), so each case uses words of its own.
  const vault = (own = '') => {
    const root = tmp('stage');
    const pets = createTag({ name: 'Pets', description: 'dogs cats vet walks food', silo: 'family', examples: ['Biscuit needs a walk after dinner', 'the vet said the cat is healthy', 'buy more dog food and cat litter'] }, root);
    const { grant } = createGrant({ vendor: 'Pet app', kinds: ['note'], shares: ['personal'] }, root);
    updateGrantScope(grant.id, compileWhitelist([pets.id], root), root);
    for (const t of ['Biscuit needs a long walk after dinner tonight.', 'The vet said the cat is healthy and needs food.', 'Quarterly revenue meeting with the finance team on Monday.']) addItem({ kind: 'note', text: own ? `${t} ${own}` : t, share: 'personal' }, root);
    return root;
  };
  const records = (root: string) => Object.values(loadState(root).state.tag ?? {});

  it('second model installed: every verdict carries its evidence; signature names both models', async () => {
    const root = vault();
    await sweep(root, { ep: ep(srv.url), review: false });
    const recs = records(root);
    expect(recs.length).toBeGreaterThan(0);
    for (const r of recs) { expect(r.pair && 'top' in r.pair).toBe(true); expect(r.sig).toContain(`&${MXBAI_EMBED}`); }
  });

  it('second model not installed: no second evidence, the one-model rule, and the same verdicts as before this change', async () => {
    const root = vault();
    await sweep(root, { ep: ep(solo.url), review: false });
    const recs = records(root);
    expect(recs.length).toBeGreaterThan(0);
    for (const r of recs) { expect(r.pair).toBeUndefined(); expect(r.sig.endsWith(GEMMA_EMBED)).toBe(true); }
    // The stand-in's vectors make the one-model rule sure of at least one sentence, so the failing case below has a delivery to withhold.
    // HINT L1: a sure line whose sorter record holds a locked area now waits as a card naming its one tag; it still counts.
    expect(analyzeVault(root).flatMap(a => a.spans).filter(sp => sp.tags?.length === 1 || (sp.tags?.length === 0 && sp.strictHeld?.length === 1 && lockedInRecord(sp))).length).toBeGreaterThan(0);
  });

  it('second model errors: every sentence of the batch waits (never the looser rule), and the next sweep judges it again', async () => {
    const root = vault('Errorville');
    srv.ctl.secondFails = true;
    try { await sweep(root, { ep: ep(srv.url), review: false }); } finally { srv.ctl.secondFails = false; }
    const failed = records(root);
    expect(failed.length).toBeGreaterThan(0);
    for (const r of failed) expect(r.pair && 'failed' in r.pair).toBe(true);
    for (const a of analyzeVault(root)) for (const s of a.spans) if (s.tags !== null) expect(s.tags).toEqual([]);
    await sweep(root, { ep: ep(srv.url), review: false });
    for (const r of records(root)) expect(r.pair && 'top' in r.pair).toBe(true);
    expect(analyzeVault(root).flatMap(a => a.spans).filter(sp => sp.tags?.length === 1).length).toBeGreaterThan(0);
  });

  it('(d) the same vault judged twice gives the same stored verdicts', async () => {
    const strip = (root: string) => Object.entries(loadState(root).state.tag ?? {}).map(([, v]) => ({ ...v, at: '' })).sort((x, y) => JSON.stringify(x).localeCompare(JSON.stringify(y)));
    // A server of its own, so no vector of the plain second model is remembered: every second vector here is the twisted one.
    const twisted = await pairServer([GEMMA_EMBED, 'mxbai-embed-large:latest']);
    twisted.ctl.secondTwist = true;
    try {
      const a = vault('Twistham'), b = vault('Twistham');
      await sweep(a, { ep: ep(twisted.url), review: false });
      await sweep(b, { ep: ep(twisted.url), review: false });
      expect(strip(a).length).toBeGreaterThan(0);
      expect(strip(a).map(x => ({ ...x, sig: '' }))).toEqual(strip(b).map(x => ({ ...x, sig: '' })));
      expect(twisted.ctl.secondCalls).toBeGreaterThan(0);
    } finally { await twisted.close(); }
  });
});

// ---------- (e) the Review page line, and the setup check ----------

describe('(e) the Review page says strict sorting is off only while the second model is missing', () => {
  it('the notice and the setup check, for each combination of installed models', () => {
    const m = (installed: string[], sortEmbed: string | null = installed[0] ?? null) => ({ reachable: true, sortEmbed, embed: sortEmbed, notes: null, installed, loaded: [] });
    expect(pairNotice(m([GEMMA_EMBED, 'mxbai-embed-large:latest']))).toBeNull();
    const off = pairNotice(m([GEMMA_EMBED]));
    expect(off?.command).toBe('ollama pull mxbai-embed-large');
    expect(off?.line).toMatch(/^Strict sorting is off until the second sorting model is installed\./);
    expect(pairNotice(m(['mxbai-embed-large:latest']))?.command).toBe(`ollama pull ${GEMMA_EMBED}`);
    expect(pairNotice({ reachable: false, sortEmbed: null, installed: [] })).toBeNull();
    expect(pairNotice(m([], null))).toBeNull();
    expect(pairCheck(m([GEMMA_EMBED]))?.ok).toBe(false);
    expect(pairCheck(m([GEMMA_EMBED]))?.fix).toBe('Run: ollama pull mxbai-embed-large   (about 670 MB)');
    expect(pairCheck(m([GEMMA_EMBED, 'mxbai-embed-large:latest']))?.ok).toBe(true);
  });

  it('the server answers the page from what the model server has installed; the page itself carries no fixed line', async () => {
    const html = renderTags('n');
    expect(html).toContain("api('/api/tags/sorting'");
    expect(html).not.toMatch(/<p[^>]*id="pair-notice"/);
    const root = tmp('page');
    const port = await freePort();
    const origin = `http://127.0.0.1:${port}`;
    const one = await startFakeOllama([GEMMA_EMBED]);
    const both = await startFakeOllama([GEMMA_EMBED, 'mxbai-embed-large:latest']);
    const before = process.env.SHRUGBIT_OLLAMA_URL;
    const server = createUiServer({ port, mcpPort: port + 1, root });
    await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
    const post = async (p: string) => (await (await fetch(`${origin}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: '{}' })).json()) as { notice: { line: string; command: string } | null };
    try {
      process.env.SHRUGBIT_OLLAMA_URL = one.url;
      expect((await post('/api/tags/sorting')).notice?.command).toBe('ollama pull mxbai-embed-large');
      process.env.SHRUGBIT_OLLAMA_URL = both.url;
      expect((await post('/api/tags/sorting')).notice).toBeNull();
    } finally {
      if (before === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = before;
      server.close(); await one.close(); await both.close();
    }
  });
});

// ---------- the suggestion on a waiting sentence ----------

describe('the suggestion on a waiting sentence follows one rule', () => {
  const ahead = (top: string[]) => ({ top, margin: 0.2, second: 0.25 });
  it('with both embedders: offered only when both put the same tag clearly ahead; with the second missing, as shipped', () => {
    expect(suggestedTag(ahead(['hobbies', 'media']), undefined, TH)).toBe('hobbies');
    expect(suggestedTag(ahead(['hobbies', 'media']), { model: MXBAI_EMBED, ...ahead(['hobbies', 'media']) }, TH)).toBe('hobbies');
    expect(suggestedTag(ahead(['hobbies', 'media']), { model: MXBAI_EMBED, ...ahead(['media', 'hobbies']) }, TH)).toBeNull();
    expect(suggestedTag(ahead(['hobbies', 'media']), { model: MXBAI_EMBED, top: ['hobbies', 'media'], margin: 0.01, second: 0.3 }, TH)).toBeNull();
    expect(suggestedTag(ahead(['hobbies', 'media']), { model: MXBAI_EMBED, failed: true }, TH)).toBeNull();
    expect(suggestedTag({ top: ['hobbies'], margin: 0.01, second: 0.3 }, undefined, TH)).toBeNull();
  });

  it('on the review page: a waiting sentence where the two disagree gets no suggestion; where they agree, or the second is missing, it does', async () => {
    const root = tmp('suggest');
    const { grant } = createGrant({ vendor: 'Hobby app', kinds: ['note'], shares: ['personal'] }, root);
    updateGrantScope(grant.id, compileWhitelist(['hobbies'], root), root);
    const port = await freePort();
    const origin = `http://127.0.0.1:${port}`;
    const server = createUiServer({ port, mcpPort: port + 1, root });
    await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
    const waiting = (text: string, pair?: PairRecord) => {
      const n = addItem({ kind: 'note', title: text.slice(0, 20), text, share: 'personal' }, root);
      const sp = analyzeVault(root).find(a => a.file.id === n.id)!.spans[0];
      recordModel(root, n.id, [{ key: sp.key, silo: 'interests' as never, sub: 'hobbies', flag: 'ok', margin: 0.004, alts: ['interests/hobbies', 'shopping/groceries'] }], { model: 'embed:test', prompt: 'embed-v1' });
      recordTags(root, n.id, [{ key: sp.key, tag: null, ...ahead(['hobbies', 'media']), ...(pair ? { pair } : {}) }], `sig-${text.length}`);
      return { fileId: n.id, key: sp.key };
    };
    try {
      const disagree = waiting('Restring the old guitar this weekend.', { model: MXBAI_EMBED, ...ahead(['media', 'hobbies']) });
      const agree = waiting('Glaze the clay bowls on Saturday morning.', { model: MXBAI_EMBED, ...ahead(['hobbies', 'media']) });
      const solo = waiting('Practice the chess opening before the club night.');
      const items = (await (await fetch(`${origin}/api/review/list`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ limit: 1000 }) })).json() as { items: Array<{ fileId: string; key: string; suggest?: { tag: string } }> }).items;
      const at = (x: { fileId: string; key: string }) => items.find(i => i.fileId === x.fileId && i.key === x.key);
      expect(at(disagree)).toBeTruthy();
      expect(at(disagree)!.suggest).toBeUndefined();
      expect(at(agree)!.suggest?.tag).toBe('hobbies');
      expect(at(solo)!.suggest?.tag).toBe('hobbies');
    } finally { server.close(); }
  });
});

// ---------- what the Review page says about the measured numbers ----------

describe('the Review page states the measured numbers of the newest fresh set', () => {
  const text = renderTags('n').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
  it('the newest fresh set: wrong deliveries, taps by tags per app, and delivery without a tap, with the results page', () => {
    // The page carries no typed figure: the measured numbers live in docs/RESULTS.md, which it names.
    for (const n of ['0.7%', '11.2%', '21.7%', '31.4%', '8.3%']) expect(text).not.toContain(n);
    expect(text).toContain('docs/RESULTS.md');
    expect(text).toMatch(/simulated notes/);
  });
  it('the old three-set sentence is gone', () => {
    expect(text).not.toContain('a quarter to a half');
    expect(text).not.toContain('three test sets');
    expect(text).not.toContain('0% to 2% of sentences');
  });
});
