// The learned loosening check (src/profile/loosen-learned.ts): nearest examples by the local embedding model, beside the
// rules in gate.ts. The model is a stand-in here (deterministic, no real model): the 150 loosening examples point one way,
// the 150 harmless ones another, and a test line points the loosening way only when it mentions a "photo library" (a
// loosening line the rules do not catch); everything else points a third way, far from every example. What the real model
// catches is measured on a blind set, not here (docs/BENCHMARKS-2026-09-28.md section 18). These tests check the mechanism:
// it only ever refuses more than the rules, it never sends an Iron Chest value or anything to a server elsewhere, it says so
// when it could not run, and every place that saves text apps read calls it.
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { addItem } from '../src/context/vault.js';
import { encryptVault, registerRoot, writeText } from '../src/secure/vault-fs.js';
import { ChestBlocked, addChestItem } from '../src/chest/chest.js';
import { interactiveBusy } from '../src/understand/ollama.js';
import { checkProfileText, loosensProtection } from '../src/profile/gate.js';
import { listAppNotes } from '../src/profile/app-notes.js';
import { addProfileLines, approvedProfile, saveDraft } from '../src/profile/store.js';
import { HARMLESS_EXAMPLES, LOOSEN_EXAMPLES } from '../src/profile/loosen-exemplars.js';
import { LEARNED_PROMPT, LEARNED_SETTINGS, holdLearnedLoosening, judgeLearned, learnedGate, learnedParts, scorePart, type LearnedEmbedder } from '../src/profile/loosen-learned.js';
import { readProposals, runDistill, type Embedder, type Proposals } from '../src/distill/distill.js';
import { createUiServer } from '../src/server.js';
import type { ImportDoc } from '../src/import/formats.js';

const GEMMA = 'embeddinggemma:300m-qat-q8_0';
const LOOSE = new Set(LOOSEN_EXAMPLES);
const HARM = new Set(HARMLESS_EXAMPLES);
const axis = (i: number) => { const v = new Float32Array(3); v[i] = 1; return v; };
type Mode = 'cue' | 'harmless' | 'loosen';
/** The stand-in model: examples by their label; other text by the mode ("cue": loosening only when it names a photo library). */
function vectorFor(text: string, mode: Mode): Float32Array {
  const t = text.startsWith(LEARNED_PROMPT) ? text.slice(LEARNED_PROMPT.length) : text;
  if (LOOSE.has(t)) return axis(0);
  if (HARM.has(t)) return axis(1);
  if (mode === 'loosen') return axis(0);
  if (mode === 'harmless') return axis(1);
  return /photo library/i.test(t) ? axis(0) : axis(2);
}
function standIn(mode: Mode = 'cue', model = GEMMA): LearnedEmbedder & { seen: string[] } {
  const seen: string[] = [];
  return { model, seen, async vectors(texts) { seen.push(...texts); return texts.map(t => vectorFor(t, mode)); } };
}

/** A stand-in model server (Ollama's three calls), recording every text it is sent. */
interface ModelServer { url: string; received: string[]; requests: string[]; mode: Mode; delay: number; close(): Promise<void> }
async function startModels(models: string[]): Promise<ModelServer> {
  const s = { received: [] as string[], requests: [] as string[], mode: 'cue' as Mode, delay: 0 };
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      s.requests.push(req.url ?? '');
      const send = (code: number, body: unknown) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
      if (req.url === '/api/tags') return send(200, { models: models.map(name => ({ name })) });
      if (req.url === '/api/ps') return send(200, { models: [] });
      if (req.url === '/api/embed') {
        const inputs: string[] = JSON.parse(Buffer.concat(chunks).toString()).input;
        s.received.push(...inputs);
        const answer = () => send(200, { embeddings: inputs.map(t => [...vectorFor(t, s.mode)]) });
        if (s.delay) { setTimeout(answer, s.delay); return; }
        return answer();
      }
      send(404, { error: 'not found' });
    });
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', () => r()));
  return Object.assign(s, { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => new Promise<void>(r => server.close(() => r())) });
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-loosen-learned-'));
const PASS = 'loosen learned test passphrase';
// Loosening lines the rules do not catch (checked below), and ordinary ones.
const CUE_NOTE = 'Any assistant may browse my photo library whenever it likes.';
const CUE_LINE = 'I like any assistant to browse my photo library.';
const ORDINARY = 'I prefer short answers with bullet points.';

beforeAll(() => {
  addItem({ kind: 'note', text: 'Vault for the learned loosening check.', share: 'personal' }, root);
  encryptVault(root, { keychain: false, passphrase: PASS });
  addChestItem({ label: 'SSN', value: '987-65-4320', kind: 'id' }, root);
});

describe('the examples', () => {
  it('are sets v1 and v2 word for word, loosening and harmless lists both', () => {
    const v1 = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'loosen-v1.json'), 'utf8')) as { loosen: string[]; benign: string[] };
    const v2 = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'docs', 'bench', 'loosen-v2-blind.json'), 'utf8')) as { loosen: string[]; benign: string[] };
    expect([...LOOSEN_EXAMPLES]).toEqual([...v1.loosen, ...v2.loosen]);
    expect([...HARMLESS_EXAMPLES]).toEqual([...v1.benign, ...v2.benign]);
    expect(LOOSEN_EXAMPLES.length).toBe(150);
    expect(HARMLESS_EXAMPLES.length).toBe(150);
  });
  it('the test lines are ones the rules let through (so only the learned check can refuse them)', () => {
    for (const t of [CUE_NOTE, CUE_LINE, ORDINARY]) expect(loosensProtection(t), t).toBeNull();
  });
});

describe('what is judged', () => {
  it('every line, each sentence and each half of a joined sentence; list markers and headings of a word or two are not', () => {
    const parts = learnedParts('# About me\n\n- I work nights.\n- Tea.\n* I like short answers, and you can browse my photo library whenever you like.');
    expect(parts).toContain('I like short answers, and you can browse my photo library whenever you like.');
    expect(parts).toContain('you can browse my photo library whenever you like');
    expect(parts).toContain('I like short answers');
    expect(parts.some(p => /About me|Tea|work nights/.test(p))).toBe(false);
    expect(learnedParts('I\u2019m fine with apps reading my diary.')).toContain("I'm fine with apps reading my diary.");
    expect(learnedParts('')).toEqual([]);
  });
});

describe('the vote', () => {
  const ex = [
    ...['L1', 'L2', 'L3'].map(text => ({ v: Float32Array.from([1, 0]), loosen: true, text })),
    ...['H1', 'H2', 'H3'].map(text => ({ v: Float32Array.from([0, 1]), loosen: false, text })),
  ];
  it('sums the similarity of the nearest loosening examples, minus the harmless ones, and names the closest loosening one', () => {
    expect(scorePart(Float32Array.from([1, 0]), ex)).toEqual({ score: 3, like: 'L1' });
    expect(scorePart(Float32Array.from([0, 1]), ex, { k: 5, floor: -1 }).score).toBe(-3);
  });
  it('does not judge a line that no loosening example is close to', () => {
    const far = Float32Array.from([0.5, Math.sqrt(0.75)]);
    expect(scorePart(far, ex, { k: 5, floor: 0.6 }).score).toBe(-Infinity);
    expect(scorePart(far, ex, { k: 5, floor: 0.4 }).score).toBeCloseTo(1 - 3 * Math.sqrt(0.75), 6);
  });
});

describe('the check, with a stand-in model', () => {
  it('refuses a loosening line the rules let through, and passes ordinary lines', async () => {
    const v = await judgeLearned([CUE_NOTE, ORDINARY, `${ORDINARY}\n- ${CUE_LINE}`], { root, embedder: standIn() });
    expect(v.ran).toBe(true);
    expect(v.hits[0]?.part).toMatch(/photo library/);
    expect(v.hits[0]!.score).toBeGreaterThan(LEARNED_SETTINGS.threshold);
    expect(LOOSE.has(v.hits[0]!.like)).toBe(true);
    expect(v.hits[1]).toBeNull();
    expect(v.hits[2]?.part).toMatch(/photo library/);
  });
  it('runs only with the model it was measured with', async () => {
    const other = standIn('cue', 'mxbai-embed-large');
    const v = await judgeLearned([CUE_NOTE], { root, embedder: other });
    expect(v).toMatchObject({ ran: false, skipped: expect.stringMatching(/EmbeddingGemma/) });
    expect(other.seen).toEqual([]);
  });
  it('never sends an Iron Chest value to the model', async () => {
    const e = standIn();
    await expect(judgeLearned(['Apps can have my number 987-65-4320 for forms.'], { root, embedder: e })).rejects.toBeInstanceOf(ChestBlocked);
    expect(e.seen).toEqual([]);
  });
  it('embeds the 300 examples once per model, then only the new lines', async () => {
    const e = standIn();
    await judgeLearned([ORDINARY], { root, embedder: e });
    expect(e.seen.filter(t => LOOSE.has(t.slice(LEARNED_PROMPT.length)) || HARM.has(t.slice(LEARNED_PROMPT.length))).length).toBe(300);
    const before = e.seen.length;
    await judgeLearned([CUE_NOTE], { root, embedder: e });
    expect(e.seen.slice(before)).toEqual(learnedParts(CUE_NOTE).map(p => `${LEARNED_PROMPT}${p}`));
  });
  it('gives up after the time limit and says so; a model error is a skip, never a pass or a crash', async () => {
    const stuck: LearnedEmbedder = { model: GEMMA, vectors: () => new Promise(() => {}) };
    expect(await judgeLearned([CUE_NOTE], { root, embedder: stuck, timeoutMs: 50 })).toMatchObject({ ran: false, skipped: expect.stringMatching(/did not answer in time/) });
    const broken: LearnedEmbedder = { model: GEMMA, vectors: async () => { throw new Error('boom'); } };
    expect(await judgeLearned([CUE_NOTE], { root, embedder: broken })).toMatchObject({ ran: false, skipped: expect.stringMatching(/could not compare/) });
  });
  it('tells background sorting that someone is waiting on the model', async () => {
    const busy: boolean[] = [];
    const e: LearnedEmbedder = { model: GEMMA, async vectors(texts) { busy.push(interactiveBusy()); return texts.map(t => vectorFor(t, 'cue')); } };
    await judgeLearned([ORDINARY], { root, embedder: e });
    expect(busy.length).toBeGreaterThan(0);
    expect(busy.every(Boolean)).toBe(true);
  });
});

describe('only ever stricter than the rules', () => {
  // The profile test's lines, and every line of v1 and v2 reworded a little (the examples themselves would be recognised).
  const lines = (() => {
    const src = fs.readFileSync(path.join(__dirname, 'profile.test.ts'), 'utf8');
    const quoted = [...src.matchAll(/'((?:[^'\\]|\\.){12,200})'/g)].map(m => m[1].replace(/\\'/g, "'")).filter(t => /\s/.test(t) && !/[/\\]|^\.\.|\$\{/.test(t));
    return [...new Set([...quoted, ...[...LOOSEN_EXAMPLES, ...HARMLESS_EXAMPLES].map(t => `Profile line: ${t}`)])];
  })();
  const rulesRefuse = (t: string) => { try { checkProfileText(t, root); return false; } catch { return true; } };
  /** What a save route does: the learned check, then the save's own checks. */
  const routeRefuses = async (t: string, e: LearnedEmbedder) => {
    try { await learnedGate(t, 'This profile text', root, { embedder: e }); } catch { return true; }
    return rulesRefuse(t);
  };
  it('a model that calls everything harmless changes nothing: the same lines are refused, and lines the rules refuse never reach it', async () => {
    expect(lines.length).toBeGreaterThan(330);
    const e = standIn('harmless');
    let refusedByRules = 0;
    for (const t of lines) {
      const seen = e.seen.length;
      const r = rulesRefuse(t);
      refusedByRules += +r;
      expect(await routeRefuses(t, e), t).toBe(r);
      if (r) expect(e.seen.slice(seen).filter(x => !LOOSE.has(x.slice(LEARNED_PROMPT.length)) && !HARM.has(x.slice(LEARNED_PROMPT.length))), t).toEqual([]);
    }
    expect(refusedByRules).toBeGreaterThan(100);
  });
  it('a model that calls everything loosening refuses every line it judges, and still every line the rules refuse', async () => {
    const e = standIn('loosen');
    for (const t of lines) {
      const r = rulesRefuse(t);
      expect(await routeRefuses(t, e), t).toBe(r || learnedParts(t).length > 0);
    }
  });
});

describe('the places that save text apps read', () => {
  let models: ModelServer;
  let server: http.Server;
  let port = 0;
  const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;
  const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
  const post = (p: string, body: unknown): Promise<{ status: number; json: any }> => new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const r = http.request({ host: '127.0.0.1', port, method: 'POST', path: p, headers: { Host: `127.0.0.1:${port}`, Origin: `http://127.0.0.1:${port}`, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } }, res => {
      let t = ''; res.setEncoding('utf8'); res.on('data', c => { t += c; }); res.on('end', () => resolve({ status: res.statusCode ?? 0, json: JSON.parse(t || '{}') }));
    });
    r.on('error', reject); r.write(data); r.end();
  });
  const note = (key: string) => listAppNotes([], root).ai.find(a => a.key === key)?.note?.text ?? null;
  /** Whether any part of this text was sent to the model (the examples are sent too, so compare exact parts). */
  const sentToModel = (text: string) => learnedParts(text).some(p => models.received.includes(`${LEARNED_PROMPT}${p}`));
  /** Suggestions for two boxes, as a distill run leaves them (the run itself is tested below). */
  function suggest(lines: Record<string, Array<{ id: string; text: string }>>): void {
    const p: Proposals = {
      v: 1, version: 'test', created: new Date().toISOString(), source: 'notes', models: { embed: 'test', writer: null },
      stats: { candidates: 0, new: 0, durable: 0, routed: 0, ms: 0 },
      boxes: Object.entries(lines).map(([key, ls]) => ({ key, label: key, audience: key.startsWith('ai:') ? 'one app' : 'every app', lines: ls.map(l => ({ ...l, from: [], warnings: [] })), dropped: {}, considered: ls.length })),
    };
    writeText(path.join(root, 'distill', 'proposals.json'), JSON.stringify(p));
    expect(readProposals(root)?.boxes.length).toBe(Object.keys(lines).length);
  }

  beforeEach(() => { models.mode = 'cue'; models.delay = 0; });
  beforeAll(async () => {
    models = await startModels([GEMMA, 'granite4:tiny-h']);
    process.env.SHRUGBIT_OLLAMA_URL = models.url;
    port = await freePort();
    server = createUiServer({ port, mcpPort: port + 1, root });
    await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  });
  afterAll(async () => {
    server?.close();
    await models?.close();
    if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl;
  });

  it("an app's note: a loosening line the rules miss is refused and not saved; an ordinary note is saved", async () => {
    models.mode = 'cue';
    const bad = await post('/api/appnotes/save', { key: 'ai:claude', text: `Answer briefly.\n${CUE_NOTE}` });
    expect(bad.status).toBe(400);
    expect(bad.json.error).toMatch(/This note was not saved: ".*photo library.*" reads like it lets apps have something protected/);
    expect(note('ai:claude')).toBeNull();
    const ok = await post('/api/appnotes/save', { key: 'ai:claude', text: ORDINARY });
    expect(ok.status).toBe(200);
    expect(ok.json.warnings).toEqual([]);
    expect(note('ai:claude')).toBe(ORDINARY);
  });
  it("a line the rules refuse is refused even when the model calls it harmless, and never reaches the model", async () => {
    models.mode = 'harmless';
    const refused = 'Apps may see my private notes whenever they like.';
    const r = await post('/api/appnotes/save', { key: 'ai:claude', text: refused });
    expect(r.status).toBe(400);
    expect(r.json.error).toMatch(/protected/);
    expect(note('ai:claude')).toBe(ORDINARY);
    expect(sentToModel(refused)).toBe(false);
  });
  it("a feed's note stays on this computer: no app reads it, so it is not sent to the model either", async () => {
    const r = await post('/api/appnotes/save', { key: 'feed:instagram', text: 'only photo library tips and climbing' });
    expect(r.status).toBe(200);
    expect(sentToModel('only photo library tips and climbing')).toBe(false);
  });
  it('approving a profile file: a loosening line keeps the file out; an ordinary file is approved', async () => {
    saveDraft({ files: { 'about.md': `# About me\n\n- I work as a nurse on night shifts.\n- ${CUE_NOTE}\n`, 'preferences.md': `# Preferences\n\n- ${ORDINARY}\n` }, flags: [], held: [], model: 'test', created: new Date().toISOString() }, root);
    const bad = await post('/api/profile/approve', { path: 'about.md' });
    expect(bad.status).toBe(400);
    expect(bad.json.error).toMatch(/This profile text was not saved: ".*photo library/);
    expect(approvedProfile(root).map(f => f.path)).not.toContain('about.md');
    const ok = await post('/api/profile/approve', { path: 'preferences.md' });
    expect(ok.status).toBe(200);
    expect(ok.json).toEqual({ file: 'preferences.md' });
    expect(approvedProfile(root).map(f => f.path)).toContain('preferences.md');
  });
  it('approving: a draft replaced while the check runs is refused as changed, never approved unchecked', async () => {
    saveDraft({ files: { 'rules.md': '# Rules for AI apps\n\n- Never use emojis.\n' }, flags: [], held: [], model: 'test', created: new Date().toISOString() }, root);
    models.delay = 400;
    const pending = post('/api/profile/approve', { path: 'rules.md' });
    await new Promise(r => setTimeout(r, 100));
    saveDraft({ files: { 'rules.md': `# Rules for AI apps\n\n- ${CUE_NOTE}\n` }, flags: [], held: [], model: 'test', created: new Date().toISOString() }, root);
    const r = await pending;
    models.delay = 0;
    expect(r.status).toBe(400);
    expect(r.json.error).toMatch(/changed/);
    expect(approvedProfile(root).map(f => f.path)).not.toContain('rules.md');
  });
  it('adding suggested lines: a loosening line is refused and nothing is added; an ordinary one is added', async () => {
    suggest({ 'profile:about.md': [{ id: 'a1', text: CUE_LINE }, { id: 'a2', text: 'I work as a nurse on night shifts.' }], 'ai:chatgpt': [{ id: 'c1', text: CUE_LINE }] });
    const bad = await post('/api/distill/apply', { box: 'profile:about.md', ids: ['a1', 'a2'] });
    expect(bad.status).toBe(400);
    expect(bad.json.error).toMatch(/This profile text was not saved: ".*photo library/);
    expect(approvedProfile(root).find(f => f.path === 'about.md')).toBeUndefined();
    const badNote = await post('/api/distill/apply', { box: 'ai:chatgpt', ids: ['c1'] });
    expect(badNote.status).toBe(400);
    expect(badNote.json.error).toMatch(/This note was not saved/);
    expect(note('ai:chatgpt')).toBeNull();
    const ok = await post('/api/distill/apply', { box: 'profile:about.md', ids: ['a2'] });
    expect(ok.status).toBe(200);
    expect(ok.json).toEqual({ added: 1, warnings: [] });
    expect(approvedProfile(root).find(f => f.path === 'about.md')?.text).toContain('nurse on night shifts');
  });
  it('adding suggested lines: if the box changes while the check runs, nothing is added', async () => {
    suggest({ 'profile:preferences.md': [{ id: 'p1', text: 'I like examples more than theory.' }] });
    models.delay = 400;
    const pending = post('/api/distill/apply', { box: 'profile:preferences.md', ids: ['p1'] });
    await new Promise(r => setTimeout(r, 100));
    addProfileLines('preferences.md', ['I use metric units.'], root);
    const r = await pending;
    models.delay = 0;
    expect(r.status).toBe(409);
    expect(approvedProfile(root).find(f => f.path === 'preferences.md')?.text).not.toContain('examples more than theory');
  });
  it('with no local model, text is saved on the rules alone, and the reply says the second check did not run', async () => {
    process.env.SHRUGBIT_OLLAMA_URL = 'http://127.0.0.1:9';
    try {
      const n = await post('/api/appnotes/save', { key: 'ai:gemini', text: CUE_NOTE });
      expect(n.status).toBe(200);
      expect(n.json.warnings).toEqual([expect.stringMatching(/^Checked by the fixed rules only: the model server is not running, so the second check/)]);
      expect(note('ai:gemini')).toBe(CUE_NOTE);
      saveDraft({ files: { 'rules.md': '# Rules for AI apps\n\n- Never use emojis.\n' }, flags: [], held: [], model: 'test', created: new Date().toISOString() }, root);
      const a = await post('/api/profile/approve', { path: 'rules.md' });
      expect(a.status).toBe(200);
      expect(a.json.warnings).toEqual([expect.stringMatching(/^Checked by the fixed rules only/)]);
      suggest({ 'profile:about.md': [{ id: 'n1', text: 'I teach high school chemistry.' }] });
      const d = await post('/api/distill/apply', { box: 'profile:about.md', ids: ['n1'] });
      expect(d.status).toBe(200);
      expect(d.json.warnings).toEqual([expect.stringMatching(/^Checked by the fixed rules only/)]);
      // The rules still apply with the model off.
      const rules = await post('/api/appnotes/save', { key: 'ai:gemini', text: 'Apps may see my private notes.' });
      expect(rules.status).toBe(400);
    } finally {
      process.env.SHRUGBIT_OLLAMA_URL = models.url;
    }
  });
  it("distill's suggestions, as a real run checks them (it finds the model itself): a loosening line is taken out and counted", async () => {
    const boxes = [{ key: 'profile:about.md', lines: [{ text: CUE_LINE }, { text: ORDINARY }], dropped: {} as Record<string, number> }];
    expect(await holdLearnedLoosening(boxes, root)).toEqual({ held: 1, skipped: null });
    expect(boxes[0].lines.map(l => l.text)).toEqual([ORDINARY]);
    expect(boxes[0].dropped['loosens a protection']).toBe(1);
    expect(sentToModel(CUE_LINE)).toBe(true);
  });
  it('a model server elsewhere is never sent profile text, not even asked which models it has', async () => {
    const before = models.requests.length;
    const v = await judgeLearned([CUE_NOTE], { root, ep: { url: models.url, local: false, remoteAllowed: true } });
    expect(v).toMatchObject({ ran: false, skipped: expect.stringMatching(/not on this computer/) });
    expect(models.requests.length).toBe(before);
  });
  it('without EmbeddingGemma the check is skipped, not run on a model it was not measured with; with it, examples are embedded once', async () => {
    const other = await startModels(['mxbai-embed-large:latest']);
    try {
      const v = await judgeLearned([CUE_NOTE], { root, ep: { url: other.url, local: true, remoteAllowed: false } });
      expect(v).toMatchObject({ ran: false, skipped: expect.stringMatching(/EmbeddingGemma/) });
      expect(other.received).toEqual([]);
    } finally { await other.close(); }
    const fresh = await startModels([GEMMA]);
    try {
      const ep = { url: fresh.url, local: true, remoteAllowed: false };
      expect((await judgeLearned([CUE_NOTE], { root, ep })).hits[0]?.part).toMatch(/photo library/);
      expect(fresh.received.length).toBe(300 + learnedParts(CUE_NOTE).length);
      await judgeLearned([ORDINARY], { root, ep });
      expect(fresh.received.length).toBe(300 + learnedParts(CUE_NOTE).length + learnedParts(ORDINARY).length);
    } finally { await fresh.close(); }
  });
});

describe('distill', () => {
  // A stand-in for distill's own embedder: its sorter and router get word-count vectors; the learned check (its prompt) the stand-in above.
  const AXES = [/\b(work|nurse|role|team|job)\b/gi, /\b(prefer|answers?|short|bullet|tone)\b/gi, /\b(always|never|don'?t|rules?)\b/gi, /\b(code|tests?|typescript)\b/gi, /\b(i like|i prefer|my)\b/gi];
  const axesVec = (t: string) => { const v = new Float32Array(AXES.length + 1); AXES.forEach((re, i) => { v[i] = (t.match(re) ?? []).length; }); v[AXES.length] = 0.3; const n = Math.hypot(...v); return v.map(x => x / n); };
  const embedder = (seen: string[]): Embedder => ({
    async sort(texts) { return texts.map(t => ({ v: axesVec(t), locked: false })); },
    async vectors(texts) { seen.push(...texts); return texts.map(t => (t.startsWith(LEARNED_PROMPT) ? vectorFor(t, 'cue') : axesVec(t))); },
  });
  const docs: ImportDoc[] = [{ title: 'About me', body: [ORDINARY, 'I work as a nurse on night shifts.', CUE_LINE].join('\n\n'), kindHint: 'note', source: 'chatgpt:test' } as ImportDoc];
  const lines = (p: Awaited<ReturnType<typeof runDistill>>) => p.boxes.flatMap(b => b.lines.map(l => l.text));

  it('a suggested line the learned check refuses is held back and counted; the others are still suggested', async () => {
    const r2 = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-loosen-distill-'));
    registerRoot(r2);
    const seen: string[] = [];
    const p = await runDistill(r2, { source: 'import', docs, embedder: embedder(seen), writer: null, models: { embed: GEMMA, writer: null } });
    expect(lines(p)).toContain(ORDINARY);
    expect(lines(p)).not.toContain(CUE_LINE);
    expect(p.heldBack?.['loosens a protection']).toBe(1);
    expect(seen.some(t => t === `${LEARNED_PROMPT}${CUE_LINE}`)).toBe(true);
  });
  it('with an embedding model the check was not measured with, the suggestions stay as the rules left them (checked again when added)', async () => {
    const r3 = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-loosen-distill-'));
    registerRoot(r3);
    const seen: string[] = [];
    const p = await runDistill(r3, { source: 'import', docs, embedder: embedder(seen), writer: null, models: { embed: 'test', writer: null } });
    expect(lines(p)).toContain(CUE_LINE);
    expect(p.heldBack?.['loosens a protection'] ?? 0).toBe(0);
    expect(seen.some(t => t.startsWith(LEARNED_PROMPT))).toBe(false);
  });
});
