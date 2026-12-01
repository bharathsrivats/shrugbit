// UX e2e of 8799c1a (2026-11-26, evidence-pack/e2e-8799c1a cells C-*-0): the Ask page's suggested question "What are my interests?" never
// brought up the practice vault's interests note ("I paint watercolour harbours on weekends."), in any state: no word of the question is
// in the note. A suggested question stands for an area; on the owner's own Ask page it now brings that area's notes first (retrieve.ts
// `area`, among the passages the owner's search may already see; never on an app's path). Every suggested question the page offers is
// asked through the real /api/ask in each state (the practice vault as made, with the sample notes added, with on-device answers on),
// and must bring back a passage filed in its own area; the interests question must bring back the planted sentence itself.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { openPractice, type Practice } from './helpers/ui-pages.js';
import { starterArea } from '../src/ui/ask.js';
import { retrieve } from '../src/understand/retrieve.js';
import { endpoint } from '../src/understand/ollama.js';

const PLANTED = 'I paint watercolour harbours on weekends.';
type Hit = { chunk: { text: string; title?: string }; spans: Array<{ silo: string | null }> };

async function starters(p: Practice): Promise<string[]> {
  const html = (await p.get('/ask')).text;
  return [...html.matchAll(/data-action="starter" data-q="([^"]+)"/g)].map(m => m[1].replace(/&#39;/g, "'").replace(/&amp;/g, '&'));
}
async function check(p: Practice, state: string) {
  const qs = await starters(p);
  expect(qs.length, `${state}: the page offers suggested questions`).toBeGreaterThan(0);
  const missed: string[] = [];
  for (const q of qs) {
    const area = starterArea(q);
    expect(area, q).toBeTruthy();
    const r = await p.post('/api/ask', { question: q });
    expect(r.status, `${state}: ${q}`).toBe(200);
    const hits = (r.json.hits ?? []) as Hit[];
    if (!hits.some(h => h.spans.some(s => s.silo === area))) missed.push(`${state}: "${q}" brought back nothing filed in ${area}`);
    if (area === 'interests' && !hits.some(h => h.chunk.text.includes(PLANTED))) missed.push(`${state}: "${q}" did not bring back "${PLANTED}"`);
    // What the page draws (ui/ask.ts): the hits best first by score, at most five (fix-small, e2e 2d831ea cell C-model-on-0: the API held
    // the note 4th of 10, the page's five closest did not).
    const drawn = hits.map((h, i) => ({ h, i })).sort((x, y) => ((y.h as { score?: number }).score || 0) - ((x.h as { score?: number }).score || 0)).slice(0, 5).map(x => x.h);
    if (!drawn.some(h => h.spans.some(s => s.silo === area))) missed.push(`${state}: "${q}" draws nothing filed in ${area} among the five closest notes`);
    if (area === 'interests' && !drawn.some(h => h.chunk.text.includes(PLANTED))) missed.push(`${state}: "${q}" does not draw "${PLANTED}" among the five closest notes (order ${JSON.stringify(hits.map(h => [((h as { score?: number }).score ?? 0).toFixed(4), h.chunk.text.slice(0, 20)]))})`);
  }
  expect(missed).toEqual([]);
  return qs;
}

describe('every suggested question on the Ask page brings back notes of its own area', () => {
  let p: Practice;
  beforeAll(async () => { p = await openPractice(); }, 120_000);
  afterAll(async () => { await p?.close(); });
  it('the practice vault as made (word search): the interests question brings back the watercolour note', async () => {
    const qs = await check(p, 'practice');
    expect(qs).toContain('What are my interests?');
  }, 60_000);
  it('with the sample notes added', async () => {
    const r = await p.post('/api/sample/load', {});
    expect(r.status).toBe(200);
    await check(p, 'with samples');
  }, 60_000);
  it('with the sample notes added and on-device answers on (the page draws the interests note)', async () => {
    const r = await p.post('/api/answers/setting', { on: true, confirmed: (await p.post('/api/answers/preview', {})).json.apps.map((a: { id: string }) => a.id) });
    expect(r.json.on).toBe(true);
    await check(p, 'samples and answers on');
    await p.post('/api/answers/setting', { on: false });
  }, 120_000);
  it('with on-device answers on', async () => {
    const r = await p.post('/api/answers/setting', { on: true, confirmed: (await p.post('/api/answers/preview', {})).json.apps.map((a: { id: string }) => a.id) });
    expect(r.json.on).toBe(true);
    await check(p, 'answers on');
    await p.post('/api/answers/setting', { on: false });
  }, 120_000);
});

describe('the area is for the owner\'s own page only, and only with the model on this computer (referee on 1d48946)', () => {
  let p: Practice;
  beforeAll(async () => { p = await openPractice(); }, 120_000);
  afterAll(async () => { await p?.close(); });
  const ids = (r: { hits: Array<{ chunk: { id: string } }> }) => r.hits.map(h => h.chunk.id);
  const allow = () => true;
  it('the area changes what the owner\'s own search returns (so the checks below can see it)', async () => {
    const q = 'What are my interests?';
    const without = await retrieve(undefined, q, { allow, mode: 'keyword', k: 5, ep: endpoint() });
    const withArea = await retrieve(undefined, q, { allow, mode: 'keyword', k: 5, ep: endpoint(), area: 'interests' as never });
    expect(without.hits.some(h => h.chunk.text.includes(PLANTED))).toBe(false);
    expect(withArea.hits[0]?.chunk.text).toContain(PLANTED);
  });
  it('an app\'s results are identical with and without an area, for every suggested question and a plain word', async () => {
    for (const q of ['What are my interests?', 'What do I plan to buy?', 'How do I like answers formatted?', 'What do I do at work?', 'harbours']) {
      for (const area of ['interests', 'shopping', 'style', 'work']) {
        const a = await retrieve(undefined, q, { allow, forApp: true, mode: 'keyword', k: 5, ep: endpoint() });
        const b = await retrieve(undefined, q, { allow, forApp: true, mode: 'keyword', k: 5, ep: endpoint(), area: area as never });
        expect(ids(b), `${q} / ${area}`).toEqual(ids(a));
      }
    }
  });
  it('with the model on another machine the area is not used: the results are the same as without it, and nothing is added', async () => {
    const remote = { url: 'http://192.168.1.20:11434', local: false, remoteAllowed: true };
    const q = 'What are my interests?';
    const without = await retrieve(undefined, q, { allow, mode: 'keyword', k: 5, ep: remote });
    const withArea = await retrieve(undefined, q, { allow, mode: 'keyword', k: 5, ep: remote, area: 'interests' as never });
    expect(ids(withArea)).toEqual(ids(without));
    expect(withArea.hits.some(h => h.chunk.text.includes(PLANTED))).toBe(false);
  });
  it('a question that is not exactly a suggested one has no area', () => {
    expect(starterArea('What are my interests? ')).toBe('interests');
    expect(starterArea('what are my interests?')).toBeNull();
    expect(starterArea('Tell me everything')).toBeNull();
  });
});
