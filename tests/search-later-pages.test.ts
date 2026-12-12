// Later notes and the search pages. Simulated notes only.
// (1) Word search: walking every page lists each note exactly once. Before, the later notes put on page one pushed its lowest-ranked
// notes off it while next_offset stayed, so those notes were on no page, and a pulled note that also matched came back on page two.
// (2) Meaning search keeps its passage rule: a note the app reads only in part is not added to the meaning list as a later note.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem, listContext } from '../src/context/vault.js';
import { analyzeFile } from '../src/sentinel/analyze.js';
import { recordUser } from '../src/sentinel/state.js';
import { buildIndex } from '../src/understand/indexer.js';
import { handleMcp, resetRateLimits, publicId } from '../src/connect/mcp.js';
import { createGrant, loadGrants, type Grant } from '../src/connect/grants.js';
import { KINDS } from '../src/context/doc.js';
import { resetInteractive, type Endpoint } from '../src/understand/ollama.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';

let fake: FakeOllama;
const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;
const roots: string[] = [];
beforeAll(async () => { fake = await startFakeOllama(); process.env.SHRUGBIT_OLLAMA_URL = fake.url; });
afterAll(async () => {
  await fake.close();
  if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl;
  for (const r of roots) fs.rmSync(r, { recursive: true, force: true });
});

type Note = { text: string; created: string; lines?: Array<{ hold?: boolean }> };
type Page = { mode: string; results: Array<{ id: string }>; next_offset?: number; total?: number };
async function vault(notes: Note[]) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-lp-'));
  roots.push(root);
  const ids = notes.map(n => addItem({ kind: 'note', text: n.text, share: 'personal', created: n.created }, root).id);
  notes.forEach((n, i) => {
    const a = analyzeFile(listContext(root).find(f => f.id === ids[i])!, root);
    a.spans.forEach((s, j) => recordUser(root, ids[i], s.key, n.lines?.[j]?.hold ? { silo: 'other', sub: 'misc', hold: true } : { silo: 'other', sub: 'misc' }));
  });
  resetInteractive();
  await buildIndex(root, { ep: { url: fake.url, local: true, remoteAllowed: false } as Endpoint });
  createGrant({ vendor: 'Pages test', kinds: [...KINDS], shares: ['personal', 'public'], silos: ['other'], mode: 'read' }, root);
  const grant = loadGrants(root).find(g => g.vendor === 'Pages test') as Grant;
  const search = async (args: Record<string, unknown>) => {
    resetRateLimits();
    resetInteractive();
    const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search', arguments: args } }, { root, grant, surface: 'mcp-http' }) as { result: { content: Array<{ text: string }>; structuredContent: Page } };
    return { text: r.result.content.map(c => c.text).join(''), sc: r.result.structuredContent };
  };
  return { search, id: (i: number) => publicId(grant, ids[i], root) };
}

const WORDS = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf', 'hotel', 'india', 'juliet', 'kilo', 'lima'];
const PAGED: Note[] = [
  // 0: every word of the query, so it ranks first; "Teodor" (three notes) ties it to 1 and 2, both written later.
  { text: 'Teodor checks the oak door hinge on Wednesday.', created: '2026-11-01T09:00:00Z' },
  // 1: no word of the query: on page one only as a later note.
  { text: 'Teodor moved it to Friday afternoon.', created: '2026-11-02T09:00:00Z' },
  // 2: one word of the query, so it ranks last (page two), and is also a later note of 0.
  { text: 'Teodor brings a new door handle.', created: '2026-11-03T09:00:00Z' },
  // 3 to 14: three words of the query each, sharing no rare word with anything.
  ...WORDS.map((w, i) => ({ text: `Oak door hinge squeaks in room ${w}.`, created: `2026-10-${String(10 + i).padStart(2, '0')}T09:00:00Z` })),
];

describe('word search pages with later notes', () => {
  it('every note found, and every later note, comes exactly once across the pages, and the app is told how many', async () => {
    const v = await vault(PAGED);
    process.env.SHRUGBIT_OLLAMA_URL = 'http://127.0.0.1:9';
    try {
      const seen: string[] = [];
      const pages: string[][] = [];
      let offset: number | undefined = 0;
      let total = -1;
      while (offset !== undefined && pages.length < 10) {
        const { text, sc } = await v.search({ query: 'oak door hinge wednesday', offset });
        expect(sc.mode).toBe('keyword');
        expect((JSON.parse(text) as Page).next_offset).toBe(sc.next_offset);
        if (pages.length === 0) total = sc.total ?? -1;
        const ids = sc.results.map(r => r.id).filter(id => !id.startsWith('profile/'));
        pages.push(ids);
        seen.push(...ids);
        offset = sc.next_offset;
      }
      expect(pages.length).toBe(2);
      // The later notes sit right after the note that brought them, on page one.
      const at = pages[0].indexOf(v.id(0));
      expect(at).toBeGreaterThanOrEqual(0);
      expect(pages[0].slice(at + 1, at + 3)).toEqual([v.id(1), v.id(2)]);
      // Each of the 15 notes exactly once: the 14 the words found, and the one later note they did not.
      const want = PAGED.map((_, i) => v.id(i));
      expect(seen.length).toBe(new Set(seen).size);
      expect([...seen].sort()).toEqual([...want].sort());
      expect(total).toBe(want.length);
    } finally {
      process.env.SHRUGBIT_OLLAMA_URL = fake.url;
    }
  });

  it('with no later note in play, the pages are the ranked list cut in tens, as before', async () => {
    const v = await vault(PAGED.slice(3));
    process.env.SHRUGBIT_OLLAMA_URL = 'http://127.0.0.1:9';
    try {
      const a = await v.search({ query: 'oak door hinge', offset: 0 });
      const b = await v.search({ query: 'oak door hinge', offset: 10 });
      expect(a.sc.results.length).toBe(10);
      expect(a.sc.next_offset).toBe(10);
      expect(b.sc.results.length).toBe(2);
      expect(b.sc.next_offset).toBeUndefined();
      expect(a.sc.total).toBe(12);
    } finally {
      process.env.SHRUGBIT_OLLAMA_URL = fake.url;
    }
  });
});

describe('meaning search keeps its passage rule for later notes', () => {
  it('a later note read only in part is not added; a whole later note still is', async () => {
    const v = await vault([
      { text: 'Teodor the locksmith will come Wednesday to fix the jammed door.', created: '2026-11-01T09:00:00Z' },
      // Read in part: its first line names Teodor and shares no word with the question (so the meaning search cannot find it by
      // its own readable passage, which the passage rule allows), its second is held.
      { text: 'Teodor confirmed Friday.\nPay him PLANTED-HELD-PART-8812 in cash.', created: '2026-11-04T09:00:00Z', lines: [{}, { hold: true }] },
      { text: 'Teodor cannot make Wednesday, now Friday afternoon instead.', created: '2026-11-03T09:00:00Z' },
      { text: 'Bike chain needs oil before the Sunday ride.', created: '2026-10-01T10:00:00Z' },
    ]);
    const { text, sc } = await v.search({ query: 'when is the locksmith coming for the jammed door' });
    expect(sc.mode).toBe('meaning');
    const ids = sc.results.map(r => r.id);
    const at = ids.indexOf(v.id(0));
    expect(at).toBeGreaterThanOrEqual(0);
    expect(ids[at + 1]).toBe(v.id(2));
    expect(ids).not.toContain(v.id(1));
    expect(text).not.toContain('PLANTED-HELD-PART-8812');
  });
});
