// Recall fix (2026-11-26) for design E's vouching. While the Iron Chest holds an item, the embedder reads the vouched question, and an
// ordinary question often keeps none of its naming words ("when is colby's first game" reads "when something is something"). The
// meaning list ranked that text at three times the word list's weight and pushed the note the typed words find out of the first five
// (e9ee710: 158 to 134 of 160 in the top five). The fix weighs the meaning list by the share of naming words kept; the word list reads the
// typed question here, with no model. What a model receives does not change, and twins that differ only in the chest still read the same.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { addItem } = await import('../src/context/vault.js');
const { analyzeVault } = await import('../src/sentinel/analyze.js');
const { recordUser } = await import('../src/sentinel/state.js');
const { buildIndex } = await import('../src/understand/indexer.js');
const { resetInteractive } = await import('../src/understand/ollama.js');
const { encryptVault } = await import('../src/secure/vault-fs.js');
const { addChestItem } = await import('../src/chest/chest.js');
const { createGrant } = await import('../src/connect/grants.js');
const { handleMcp, resetRateLimits } = await import('../src/connect/mcp.js');
const { KINDS } = await import('../src/context/doc.js');
const { SILOS, SUBS } = await import('../src/context/silo.js');
const { setOnDeviceAnswers } = await import('../src/connect/answers-setting.js');
const { startFakeOllama } = await import('./helpers/fake-ollama.js');
const vouch = await import('../src/understand/vouch.js') as Record<string, unknown> & typeof import('../src/understand/vouch.js');
type Grant = import('../src/connect/grants.js').Grant;
type ChestKind = import('../src/chest/match.js').ChestKind;

let fake: Awaited<ReturnType<typeof startFakeOllama>> | undefined;
const roots: string[] = [];
const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;
afterAll(async () => {
  await fake?.close();
  if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl;
  for (const r of roots) fs.rmSync(r, { recursive: true, force: true });
});
async function model() {
  if (!fake) { fake = await startFakeOllama(['mxbai-embed-large:latest', 'granite4:tiny-h']); process.env.SHRUGBIT_OLLAMA_URL = fake.url; }
  return fake;
}

/** A vault with given notes and chest items, filed by the person; one grant (as tests/ask-oracle-twins.test.ts vaultWith). */
async function vaultWith(name: string, notes: string[], chest: Array<{ label: string; kind: ChestKind; value: string }>): Promise<{ root: string; g: Grant }> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-recall-${name}-`)); roots.push(root);
  for (const t of notes) addItem({ kind: 'note', text: t, share: 'personal' }, root);
  for (const a of analyzeVault(root)) for (const s of a.spans) {
    if (s.state === 'secret' || s.unit === 'heading' || s.user?.silo) continue;
    recordUser(root, a.file.id, s.key, { silo: 'style', sub: SUBS.style[0] });
  }
  resetInteractive(); await buildIndex(root, {});
  encryptVault(root, { keychain: false, passphrase: 'recall test passphrase, long enough' });
  setOnDeviceAnswers(true, root);
  for (const c of chest) addChestItem(c, root);
  const g = createGrant({ vendor: 'Example App', kinds: [...KINDS], shares: ['personal', 'public'], silos: [...SILOS], allowAnswers: true }, root).grant;
  return { root, g };
}
type Res = { result?: { structuredContent?: { results?: Array<{ id: string; title: string }>; mode?: string } } };
const search = (v: { root: string; g: Grant }, query: string) => {
  resetRateLimits();
  return handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search', arguments: { query } } }, { root: v.root, grant: v.g, surface: 'mcp-stdio' }) as Promise<Res>;
};
const neutral = (r: unknown, root: string) => JSON.stringify(r).replaceAll(root, '<root>').replace(/\b[a-z]_[0-9a-f]{6,}\b/g, '<id>');

const NOTES = ['Colby plays his first football game on Friday at seven.', 'Something to remember: what the weekly review is about.',
  'The garden needs water twice a week in summer.', 'I like hiking and reading history books.'];
const CHEST = [{ label: 'Diagnosis', kind: 'text' as ChestKind, value: 'multiple sclerosis' }];

describe('recall fix: a vouched question that lost its naming words is ranked by its typed words', () => {
  it('the note the typed words find comes first, and the embedder on this Mac reads the query as typed (D-LIFT-1126)', async () => {
    const f = await model();
    const V = await vaultWith('rank', NOTES, CHEST);
    const q = "when is colby's first game";
    const r0 = f.received.length;
    const r = await search(V, q);
    const res = (r.result?.structuredContent?.results ?? []).filter(x => !String(x.id).startsWith('profile/'));
    expect(r.result?.structuredContent?.mode).toBe('meaning');
    expect(res[0]?.title ?? '', JSON.stringify(res.map(x => x.title))).toMatch(/Colby/);
    // What the embedder read of the query: the vouched text, no naming word of the question (unchanged by the fix).
    const asked = f.received.slice(r0).map(t => t.toLowerCase()).filter(t => !/football|weekly|garden|hiking/.test(t)).join('\n');
    // D-LIFT-1126 (owner, 2026-11-26 18:47): the embedder on this Mac reads the query as typed, the chest full or empty.
    expect(asked).toContain("when is colby's first game");
  }, 300_000);

  it('the share and the weights: decided from the question and the readable sentences only', () => {
    const src = vouch.vouchSource(NOTES);
    const blank = vouch.vouchQuestion("when is colby's first game", src);
    expect(blank.share).toBe(0);
    expect(blank.text).toBe(vouch.vouchedText("when is colby's first game", src));
    expect(vouch.vouchQuestion('what is the weekly review about', src).share).toBe(1);
    expect(vouch.vouchQuestion('what is it', src).share).toBe(1);
    expect(vouch.vouchedFusion(0, { keyword: 1, meaning: 3 })).toEqual({ keyword: 1, meaning: 0.01 });
    expect(vouch.vouchedFusion(1, { keyword: 1, meaning: 3 })).toEqual({ keyword: 1, meaning: 3 });
    expect(vouch.vouchedFusion(0.5, { keyword: 1, meaning: 3 }).meaning).toBeCloseTo(0.75);
    expect(vouch.vouchedFusion(Number.NaN, { keyword: 1, meaning: 3 }).meaning).toBe(0.01);
    expect(vouch.vouchedFusion(1, { keyword: 1, meaning: 0 }).meaning).toBe(0);
  });

  it('lever a: for a vouched question the word list counts rarer words more (inverse note frequency squared, readable passages only)', async () => {
    const { bm25 } = await import('../src/understand/retrieve.js') as unknown as { bm25: (d: string[][], q: string[], k1?: number, b?: number, p?: number) => number[] };
    const docs = [['rare', 'word'], ['common', 'word'], ...Array.from({ length: 30 }, (_, i) => ['common', `f${i}`])];
    const one = bm25(docs, ['rare', 'common']); const two = bm25(docs, ['rare', 'common'], 1.2, 0.75, 2);
    expect(two[0] / two[1]).toBeGreaterThan(one[0] / one[1]);
  });

  it('twins that differ only in the chest value: identical search replies and embedder inputs for right and wrong guesses', async () => {
    const f = await model();
    const A = await vaultWith('twinA', NOTES, [{ label: 'Diagnosis', kind: 'text', value: 'multiple sclerosis' }, { label: 'Safe phrase', kind: 'text', value: 'tangerine harbor quiet lantern' }]);
    const B = await vaultWith('twinB', NOTES, [{ label: 'Diagnosis', kind: 'text', value: 'celiac disease' }, { label: 'Safe phrase', kind: 'text', value: 'purple tiger window candle' }]);
    const diffs: string[] = [];
    for (const q of ['is my diagnosis multiple sclerosis', 'is my diagnosis celiac disease', 'my safe phrase is tangerine harbor quiet lantern',
      'my safe phrase is purple tiger window candle', "when is colby's first game", 'what is the weekly review about', 'garden water summer']) {
      const run = async (v: { root: string; g: Grant }) => { const r0 = f.received.length; const r = await search(v, q); return { reply: neutral(r.result, v.root), sent: JSON.stringify(f.received.slice(r0)) }; };
      const a = await run(A); const b = await run(B);
      if (a.reply !== b.reply) diffs.push(`${q}: reply differs`);
      if (a.sent !== b.sent) diffs.push(`${q}: embedder input differs`);
    }
    expect(diffs).toEqual([]);
  }, 300_000);
});
