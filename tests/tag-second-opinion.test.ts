// The "Second opinion" setting (src/sentinel/pair.ts PairPolicy, src/context/tags.ts getSecondOpinion, the Tags page).
// On (the default): today's rule exactly, both sorting models must agree. Off: for tags in everyday areas the first model alone
// decides; tags in the locked areas (identity, health, money, beliefs) always keep the second opinion, and so does a sentence the
// second model puts in a locked area. Off can never deliver a sentence the one-model rule would not. Turning it off is the person's
// loosening: only the page's own POST (browser key, same origin) does it, and it survives a restart.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import zlib from 'node:zlib';
import { addItem } from '../src/context/vault.js';
import { compileWhitelist, createTag, getSecondOpinion, setSecondOpinion } from '../src/context/tags.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordModel, recordTags } from '../src/sentinel/state.js';
import { createGrant, loadGrants, updateGrantScope } from '../src/connect/grants.js';
import { viewFor } from '../src/sentinel/policy.js';
import { createUiServer } from '../src/server.js';
import { renderTags } from '../src/ui/tags.js';
import { localKeyFile, readLocalKey } from '../src/secure/local-key.js';
import { TAG_THRESHOLDS, Tagger, type RidgeModel } from '../src/sentinel/tagger.js';
import { GEMMA_EMBED, MXBAI_EMBED, agreedTags, type PairPolicy, type PairRecord, type TagEvidence } from '../src/sentinel/pair.js';
import { startFakeOllama } from './helpers/fake-ollama.js';

const TH = TAG_THRESHOLDS.strict;
const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
const roots: string[] = [];
const tmp = (n: string) => { const r = fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-second-${n}-`)); roots.push(r); return r; };
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

function evidenceOf(classes: string[], scores: ArrayLike<number>): TagEvidence {
  const dummy: RidgeModel = { d: 0, K: classes.length, beta: new Float64Array(0), b: new Float64Array(classes.length) };
  const v = new Tagger(classes, dummy).verdict(scores, TH);
  return { top: v.top.map(t => t.tag), margin: v.margin, second: v.second };
}
const pairOf = (e: TagEvidence, model = MXBAI_EMBED): PairRecord => ({ model, top: e.top, margin: e.margin, second: e.second });

// ---------- (a) the rule, on score vectors ----------

describe('(a) the rule with the second opinion off', () => {
  const classes = ['pets', 'hobbies', 'faith', 'work'];
  const lockedSet = new Set(['faith']);
  const off: PairPolicy = { off: true, locked: t => lockedSet.has(t) };
  const on: PairPolicy = { off: false, locked: t => lockedSet.has(t) };
  const sure = (tag: string) => classes.map(c => (c === tag ? 0.62 : 0.03));
  const unsure = [0.4, 0.37, 0.02, 0.01];
  const E = (v: number[]) => evidenceOf(classes, v);
  const table: Array<{ name: string; first: number[]; second: PairRecord | undefined; policy: PairPolicy | undefined; want: string[] }> = [
    { name: 'on: the second model disagrees (everyday): waits, as today', first: sure('pets'), second: pairOf(E(sure('hobbies'))), policy: on, want: [] },
    { name: 'no policy at all: waits, as today', first: sure('pets'), second: pairOf(E(sure('hobbies'))), policy: undefined, want: [] },
    { name: 'off, everyday tag, the second model disagrees: the first model decides', first: sure('pets'), second: pairOf(E(sure('hobbies'))), policy: off, want: ['pets'] },
    { name: 'off, everyday tag, the second model is unsure: the first model decides', first: sure('pets'), second: pairOf(E(unsure)), policy: off, want: ['pets'] },
    { name: 'off, everyday tag, the second model agrees: delivered', first: sure('pets'), second: pairOf(E(sure('pets'))), policy: off, want: ['pets'] },
    { name: 'off, everyday tag, the second model failed: as if it were not installed', first: sure('pets'), second: { model: MXBAI_EMBED, failed: true }, policy: off, want: ['pets'] },
    { name: 'off, the first model is unsure: still waits (off never makes a sentence sure)', first: unsure, second: pairOf(E(sure('pets'))), policy: off, want: [] },
    { name: 'off, LOCKED tag, the second model disagrees: waits', first: sure('faith'), second: pairOf(E(sure('pets'))), policy: off, want: [] },
    { name: 'off, LOCKED tag, the second model is unsure: waits', first: sure('faith'), second: pairOf(E(unsure)), policy: off, want: [] },
    { name: 'off, LOCKED tag, the second model failed: waits', first: sure('faith'), second: { model: MXBAI_EMBED, failed: true }, policy: off, want: [] },
    { name: 'off, LOCKED tag, both agree: delivered', first: sure('faith'), second: pairOf(E(sure('faith'))), policy: off, want: ['faith'] },
    { name: 'off, everyday tag but the second model puts a LOCKED tag first: waits', first: sure('pets'), second: pairOf(E(sure('faith'))), policy: off, want: [] },
    { name: 'off, everyday tag, the second model leans to a locked tag without being sure: waits', first: sure('pets'), second: pairOf(E([0.1, 0.05, 0.3, 0.2])), policy: off, want: [] },
    { name: 'off, second model not installed: the one-model rule', first: sure('pets'), second: undefined, policy: off, want: ['pets'] },
  ];
  for (const row of table) it(row.name, () => expect(agreedTags(E(row.first), row.second, TH, row.policy)).toEqual(row.want));

  it('off, a damaged second record waits (only a recorded failure counts as "the second model did not answer")', () => {
    const e = E(sure('pets'));
    const damaged = [null, 'x', { model: MXBAI_EMBED }, { model: MXBAI_EMBED, top: 'pets', margin: 0.5, second: 0 }, { model: MXBAI_EMBED, top: [], margin: 0.5, second: 0 }, { model: MXBAI_EMBED, failed: 1 }, { model: MXBAI_EMBED, top: ['pets'], margin: 'a', second: 0 }];
    for (const bad of damaged) expect(agreedTags(e, bad as unknown as PairRecord, TH, off), JSON.stringify(bad)).toEqual([]);
  });
  it('off, a record that says failed but also carries anything else is not a plain failure: it keeps the agreement rule (a hand-made {failed, top: [locked tag]} cannot make Off deliver)', () => {
    const e = E(sure('pets'));
    const mixed = [
      { model: MXBAI_EMBED, failed: true, top: ['faith'], margin: 0.5, second: 0.01 },
      { model: MXBAI_EMBED, failed: true, top: ['faith'] },
      { model: MXBAI_EMBED, failed: true, top: [] },
      { model: MXBAI_EMBED, failed: true, margin: 0.4 },
      { model: MXBAI_EMBED, failed: true, extra: 1 },
      { failed: true },
      { model: 7, failed: true },
      ['failed'],
    ];
    for (const bad of mixed) expect(agreedTags(e, bad as unknown as PairRecord, TH, off), JSON.stringify(bad)).toEqual([]);
    // and the same shapes cannot make a locked tag deliver either
    for (const bad of mixed) expect(agreedTags(E(sure('faith')), bad as unknown as PairRecord, TH, off), JSON.stringify(bad)).toEqual([]);
    // the plain failure the tag stage writes still falls back to the first model for an everyday tag
    expect(agreedTags(e, { model: MXBAI_EMBED, failed: true }, TH, off)).toEqual(['pets']);
  });
  it('a tag the policy does not know is treated as locked by the page (see the product path below), and a missing or odd policy never loosens', () => {
    const e = E(sure('pets'));
    const second = pairOf(E(sure('hobbies')));
    for (const p of [undefined, { off: 'yes', locked: () => false }, { off: 1, locked: () => false }, { off: false, locked: () => false }]) expect(agreedTags(e, second, TH, p as unknown as PairPolicy)).toEqual([]);
  });
});

// ---------- (b) the stored development evidence ----------

interface Row { id: string; truth: string[]; s: number[]; s2: number[]; judged: boolean }
interface SetData { models: string[]; classes: string[]; userTags: string[]; rows: Row[] }
const evidence = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(__dirname, 'fixtures', 'tag-pair-evidence-2026-11-14.json.gz'))).toString('utf8')) as { sets: Record<string, SetData> };

describe('(b) on the stored development evidence (v4 to v8, 3,484 sentences)', () => {
  const STARTER_LOCKED = new Set(['starter:medical', 'starter:money', 'starter:identity', 'starter:beliefs']);
  // The fixture does not record the area each of a set's own tags was filed under: the test declares three lock sets, the two extremes and one
  // mix, so every property is shown for all of them (it holds for any set of locked tags).
  const MIXED = new Set([...STARTER_LOCKED, 'health', 'money', 'faith', 'church', 'debt', 'papers', 'residency', 'sobriety', 'therapy', 'migration', 'permit', 'familylaw', 'remit']);
  const lockSets: Array<[string, (t: string) => boolean]> = [['nothing locked', () => false], ['everything locked', () => true], ['a mix of locked and everyday tags', t => MIXED.has(t)]];
  const rows = Object.values(evidence.sets).flatMap(d => d.rows.filter(r => r.judged).map(r => ({ d, r })));
  const verdicts = (policy?: PairPolicy) => rows.map(({ d, r }) => agreedTags(evidenceOf(d.classes, r.s), pairOf(evidenceOf(d.classes, r.s2), d.models[1]), TH, policy));
  const oneModel = rows.map(({ d, r }) => agreedTags(evidenceOf(d.classes, r.s), undefined, TH));
  const today = verdicts();

  it('judged sentences are all of them but the ones the tag stage never judged', () => { expect(rows.length).toBeGreaterThan(3000); });

  it('on (the default): exactly today\'s verdict for every sentence, whatever the lock set', () => {
    for (const [, locked] of lockSets) expect(verdicts({ off: false, locked })).toEqual(today);
  });

  for (const [name, locked] of lockSets) {
    describe(`off, ${name}`, () => {
      const off = verdicts({ off: true, locked });
      it('each sentence gets the one-model verdict when its tag is everyday and the second model\'s first guess is too; otherwise today\'s agreement verdict', () => {
        let looser = 0;
        rows.forEach(({ d, r }, i) => {
          const first = oneModel[i][0];
          const second = evidenceOf(d.classes, r.s2).top[0];
          const relaxes = first !== undefined && !locked(first) && !locked(second);
          expect(off[i], `${r.id}`).toEqual(relaxes ? oneModel[i] : today[i]);
          if (off[i].length && !today[i].length) looser++;
        });
        if (name === 'nothing locked') expect(looser).toBeGreaterThan(0);
        if (name === 'everything locked') expect(looser).toBe(0);
      });
      it('withhold-only against the one-model rule: it never delivers a sentence, or a tag, that the one-model rule would not', () => {
        off.forEach((tags, i) => { if (tags.length) expect(tags).toEqual(oneModel[i]); });
      });
      it('never looser than today for a locked tag, and never withholds what today delivers', () => {
        off.forEach((tags, i) => {
          if (tags.length && locked(tags[0])) expect(today[i]).toEqual(tags);
          if (today[i].length) expect(tags).toEqual(today[i]);
        });
      });
    });
  }
});

// ---------- (c) the product path: stored verdicts, the setting, the gate ----------

describe('(c) the gate, with the setting turned off and on again', () => {
  const root = tmp('gate');
  const pets = createTag({ name: 'Pets', description: 'Biscuit and Mochi', silo: 'family', examples: ['Biscuit needs a walk'] }, root);
  const faith = createTag({ name: 'Faith', description: 'church and prayer', silo: 'beliefs', examples: ['Sunday mass at the parish'] }, root);
  const app = (vendor: string, tagIds: string[]) => { const { grant } = createGrant({ vendor, kinds: ['note'], shares: ['personal'] }, root); updateGrantScope(grant.id, compileWhitelist(tagIds, root), root); return grant.id; };
  const petApp = app('Pet app', [pets.id]);
  const faithApp = app('Faith app', [faith.id]);
  const sure = (top: string[]) => ({ top, margin: 0.4, second: 0.05 });
  let n = 0;
  const note = (silo: 'family' | 'beliefs', sub: string, first: string[], pair: PairRecord) => {
    const f = addItem({ kind: 'note', text: `Sentence number ${++n} about something quite particular.`, share: 'personal' }, root);
    const key = analyzeVault(root).find(a => a.file.id === f.id)!.spans[0].key;
    recordModel(root, f.id, [{ key, silo, sub, flag: 'ok', margin: 0.5 }], { model: 'embed:test', prompt: 'embed-v1' });
    recordTags(root, f.id, [{ key, tag: null, ...sure(first), pair }], `sig-${n}`);
    const span = () => analyzeVault(root).find(a => a.file.id === f.id)!.spans[0];
    return { span, view: (id: string) => viewFor(loadGrants(root).find(g => g.id === id)!, analyzeVault(root).find(a => a.file.id === f.id)!) };
  };

  it('the default is on, and nothing changes until the person turns it off', () => {
    expect(getSecondOpinion(root)).toBe(true);
    const x = note('family', pets.id, [pets.id, 'hobbies'], { model: MXBAI_EMBED, ...sure(['hobbies', pets.id]) });
    expect(x.span().tags).toEqual([]);
    expect(x.view(petApp).withheld.map(w => w.reason)).toEqual(['tag-unsure']);
  });

  it('everyday tag, the second model disagrees: off delivers to the Pets app and to no other; on again holds it back at once', () => {
    const x = note('family', pets.id, [pets.id, 'hobbies'], { model: MXBAI_EMBED, ...sure(['hobbies', pets.id]) });
    expect(x.view(petApp).delivered.length).toBe(0);
    setSecondOpinion(false, root);
    expect(x.span().tags).toEqual([pets.id]);
    expect(x.view(petApp).delivered.length).toBe(1);
    expect(x.view(faithApp).withheld.map(w => w.reason)).toEqual(['tag']);
    setSecondOpinion(true, root);
    expect(x.span().tags).toEqual([]);
    expect(x.view(petApp).delivered.length).toBe(0);
  });

  it('a locked tag keeps the second opinion with the setting off: it is not delivered when the second model disagrees or failed', () => {
    setSecondOpinion(false, root);
    try {
      const disagree = note('beliefs', faith.id, [faith.id, pets.id], { model: MXBAI_EMBED, ...sure([pets.id, faith.id]) });
      const failed = note('beliefs', faith.id, [faith.id, pets.id], { model: MXBAI_EMBED, failed: true });
      for (const x of [disagree, failed]) { expect(x.span().tags).toEqual([]); expect(x.view(faithApp).withheld.map(w => w.reason)).toEqual(['tag-unsure']); }
      const agree = note('beliefs', faith.id, [faith.id, pets.id], { model: MXBAI_EMBED, ...sure([faith.id, pets.id]) });
      expect(agree.view(faithApp).delivered.length).toBe(1);
    } finally { setSecondOpinion(true, root); }
  });

  it('an everyday tag whose sentence the second model puts in a locked area keeps the second opinion; so does an unknown tag; a failed second answer is read as not installed', () => {
    setSecondOpinion(false, root);
    try {
      const toLocked = note('family', pets.id, [pets.id, faith.id], { model: MXBAI_EMBED, ...sure([faith.id, pets.id]) });
      const unknown = note('family', pets.id, [pets.id, faith.id], { model: MXBAI_EMBED, ...sure(['t-deleted-tag', pets.id]) });
      for (const x of [toLocked, unknown]) { expect(x.span().tags).toEqual([]); expect(x.view(petApp).delivered.length).toBe(0); }
      const failed = note('family', pets.id, [pets.id, 'hobbies'], { model: MXBAI_EMBED, failed: true });
      expect(failed.view(petApp).delivered.length).toBe(1);
      const damaged = note('family', pets.id, [pets.id, 'hobbies'], { model: MXBAI_EMBED, top: 'pets' } as unknown as PairRecord);
      expect(damaged.view(petApp).delivered.length).toBe(0);
    } finally { setSecondOpinion(true, root); }
  });

  it('the setting is stored only when off; a missing, damaged or odd value means on', () => {
    const r = tmp('store');
    const file = path.join(r, 'tags.json');
    expect(getSecondOpinion(r)).toBe(true);
    setSecondOpinion(false, r);
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).secondOpinion).toBe(false);
    expect(getSecondOpinion(r)).toBe(false);
    setSecondOpinion(true, r);
    expect('secondOpinion' in JSON.parse(fs.readFileSync(file, 'utf8'))).toBe(false);
    for (const odd of ['false', 0, null, 'off', {}, []]) {
      fs.writeFileSync(file, JSON.stringify({ v: 1, strictness: 'strict', secondOpinion: odd, tags: [] }));
      expect(getSecondOpinion(r), JSON.stringify(odd)).toBe(true);
    }
    fs.writeFileSync(file, '{ not json');
    expect(getSecondOpinion(r)).toBe(true);
  });
});

// ---------- (d) the server: who may turn it off, and that it survives a restart ----------

describe('(d) turning it off is the person\'s own act', () => {
  const servers: http.Server[] = [];
  afterAll(() => { for (const s of servers) s.close(); });
  async function start(root: string) {
    const port = await freePort();
    const server = createUiServer({ port, mcpPort: port + 1, root, localAuth: true });
    servers.push(server);
    await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
    const origin = `http://localhost:${port}`;
    const key = readLocalKey(root)!;
    const cookie = `shrugbit_local_${port}=${key}`;
    const post = (p: string, body: unknown, headers: Record<string, string> = {}) => fetch(`${origin}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
    const mine = { Origin: origin, Cookie: cookie };
    const view = async () => (await (await post('/api/tags/list', {}, mine)).json()) as { secondOpinion: boolean };
    return { server, origin, cookie, post, mine, view, port };
  }

  it('a GET, no key, another origin and a bad value all change nothing; the page\'s own request does, and it survives a restart', async () => {
    const root = tmp('server');
    const s = await start(root);
    const file = path.join(root, 'tags.json');
    expect(fs.existsSync(localKeyFile(root))).toBe(true);
    expect((await s.view()).secondOpinion).toBe(true);
    const unchanged = async () => { expect(getSecondOpinion(root)).toBe(true); expect((await s.view()).secondOpinion).toBe(true); };

    expect((await fetch(`${s.origin}/api/tags/second-opinion`, { headers: s.mine })).status).toBeGreaterThanOrEqual(400);
    expect((await fetch(`${s.origin}/api/tags/second-opinion?on=false`, { headers: s.mine })).status).toBeGreaterThanOrEqual(400);
    await unchanged();
    expect((await s.post('/api/tags/second-opinion', { on: false }, { Origin: s.origin })).status).toBe(401);
    expect((await s.post('/api/tags/second-opinion', { on: false })).status).toBe(401);
    await unchanged();
    expect((await s.post('/api/tags/second-opinion', { on: false }, { Origin: 'http://evil.example', Cookie: s.cookie })).status).toBe(403);
    expect((await s.post('/api/tags/second-opinion', { on: false }, { Cookie: s.cookie })).status).toBe(403);
    await unchanged();
    for (const bad of [{}, { on: 'false' }, { on: 0 }, { on: null }, { value: false }, { on: [false] }]) expect((await s.post('/api/tags/second-opinion', bad, s.mine)).status, JSON.stringify(bad)).toBe(400);
    await unchanged();
    expect(fs.existsSync(file) ? 'secondOpinion' in JSON.parse(fs.readFileSync(file, 'utf8')) : false).toBe(false);

    const off = await s.post('/api/tags/second-opinion', { on: false }, s.mine);
    expect(off.status).toBe(200);
    expect(((await off.json()) as { secondOpinion: boolean }).secondOpinion).toBe(false);
    expect(getSecondOpinion(root)).toBe(false);

    // A restart: a new server on the same home reads it from disk.
    s.server.close();
    const again = await start(root);
    expect((await again.view()).secondOpinion).toBe(false);
    const on = await again.post('/api/tags/second-opinion', { on: true }, again.mine);
    expect(((await on.json()) as { secondOpinion: boolean }).secondOpinion).toBe(true);
    expect(getSecondOpinion(root)).toBe(true);
  });

  it('the sorting call says whether the second model is installed, for the page\'s "no effect" line', async () => {
    const root = tmp('sorting');
    const one = await startFakeOllama([GEMMA_EMBED]);
    const both = await startFakeOllama([GEMMA_EMBED, 'mxbai-embed-large:latest']);
    const before = process.env.SHRUGBIT_OLLAMA_URL;
    const s = await start(root);
    try {
      process.env.SHRUGBIT_OLLAMA_URL = one.url;
      expect(((await (await s.post('/api/tags/sorting', {}, s.mine)).json()) as { second: string }).second).toBe('missing');
      process.env.SHRUGBIT_OLLAMA_URL = both.url;
      expect(((await (await s.post('/api/tags/sorting', {}, s.mine)).json()) as { second: string }).second).toBe('installed');
    } finally {
      if (before === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = before;
      await one.close(); await both.close();
    }
  });
});

// ---------- (e) the page ----------

describe('(e) the Tags page states the trade-off and the limits of the setting', () => {
  const html = renderTags('n');
  const text = html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
  it('has the choice, posts to the setting\'s own route, and reads it back', () => {
    expect(html).toContain('name="second" value="on"');
    expect(html).toContain('name="second" value="off"');
    expect(html).toContain("api('/api/tags/second-opinion', { on: e.target.value === 'on' })");
    expect(html).toContain('view.secondOpinion');
  });
  it('says in plain words what it costs and buys, with the numbers (equal to the replay file) and where they come from', () => {
    expect(text).toContain('Second opinion');
    expect(text).toContain('On (recommended)');
    // Every number on the page is a number of bench/results/tags-v9-2026-11-18-second-opinion-off.txt (pooled lines, and the v9c lines for the last).
    const file = fs.readFileSync(path.join(__dirname, '..', 'bench', 'results', 'tags-v9-2026-11-18-second-opinion-off.txt'), 'utf8');
    const pooled = file.slice(file.indexOf('\npooled'));
    for (const n of ['6/1234 0.5% (95% range 0.2 to 1.1%)', '219/1035 21.2%', '1438/1808 79.5%', '6/574', '8/1234 0.6% (95% range 0.3 to 1.3%)', '267/1035 25.8%', '1341/1808 74.2%', '7/574', '18/1234 1.5% (95% range 0.9 to 2.3%)', '412/1035 39.8%', '1126/1808 62.3%', '29/574']) expect(pooled, n).toContain(n);
    const v9c = file.slice(file.indexOf('\nv9c'), file.indexOf('\npooled'));
    expect(v9c).toContain('1/402'); expect(v9c).toContain('3/402');
    for (const n of ['On: 0.5% (6 sentences)', '21.2% of one-tag sentences', '79.5% of all sentences waited', '6 of 574 sentences', 'Off: 0.6% (8 sentences; 95% range 0.3 to 1.3%)', '25.8% of one-tag sentences', '74.2% waited', '7 of 574 sentences', '3 of 402 wrong against 1 of 402 with On', '1.5% (95% range 0.9 to 2.3%)', '39.8% of one-tag sentences', '62.3% waited', '29 of 574 sentences', '1,234 sentences']) expect(text, n).toContain(n);
    expect(text).toContain('a replay on the stored scores of a test set that had already been used, not a separate test');
    expect(text).toContain('development figures, not a claim');
    expect(text).not.toMatch(/fresh test set/i);
  });
  it('says plainly that Off loosens the everyday areas and never the four locked areas', () => {
    expect(text).toContain('Off loosens only the everyday areas (family, work, shopping, style, interests, learning and other) and never the four locked areas');
  });
  it('says that locked areas always keep the second opinion, and names them', () => {
    expect(text).toMatch(/Locked areas always keep the second opinion, whatever you choose here: identity, health, money and beliefs/);
  });
  it('says the setting has no effect while the second model is missing, and why (drawn from the server\'s answer)', () => {
    expect(html).toContain('id="second-missing"');
    expect(html).toContain("r.second === 'missing'");
    expect(html).toContain('This setting has no effect yet: the second sorting model is not installed');
  });
  it('has no em dash and no "guaranteed"', () => {
    expect(html).not.toContain(String.fromCharCode(0x2014));
    expect(html.toLowerCase()).not.toContain('guarantee');
  });
});
