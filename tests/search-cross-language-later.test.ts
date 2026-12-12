// Simulated notes only.
// (1) A question in one language finds a note written in another: a second, multilingual 'body' vector with its own floor, used only
// for passages in another language than the question. An English question over English notes is searched as before.
// (2) A listed note brings the notes written after it that share a rare word with it (a name), right after it, bounded; every added
// note passes the same gate as a listed one, so a private note, a held line or a line in an area the app cannot read never comes back.
// (5) The search tool tells apps to compare dates when plans may have changed.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem, listContext } from '../src/context/vault.js';
import { analyzeFile } from '../src/sentinel/analyze.js';
import { recordUser } from '../src/sentinel/state.js';
import { buildIndex, textLanguage, crossLanguage } from '../src/understand/indexer.js';
import { handleMcp, resetRateLimits, publicId } from '../src/connect/mcp.js';
import { createGrant, loadGrants, type Grant } from '../src/connect/grants.js';
import { KINDS } from '../src/context/doc.js';
import { SUBS } from '../src/context/silo.js';
import { resetInteractive, type Endpoint } from '../src/understand/ollama.js';
import { startFakeOllama, fakeVector, type FakeOllama } from './helpers/fake-ollama.js';
import { withLaterNotes, LATER_TOTAL } from '../src/connect/later-notes.js';

const GEMMA = 'embeddinggemma:300m-qat-q8_0';
// The stand-in multilingual model reads Portuguese as the English it means; the English-first one reads the words as written.
const PT: Record<string, string> = { quero: 'want', mandar: 'send', xale: 'shawl', azul: 'blue', tia: 'aunt', 'aniversário': 'birthday', vermelho: 'red', custou: 'cost', caro: 'expensive', minha: 'my', dela: 'her' };
const meaningOf = (t: string) => t.toLowerCase().split(/(\s+)/).map(w => PT[w] ?? w).join('');

let fake: FakeOllama;
let local: Endpoint;
const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;
const roots: string[] = [];
beforeAll(async () => {
  fake = await startFakeOllama(['mxbai-embed-large:latest', GEMMA, 'granite4:tiny-h']);
  fake.vectorFor = (model, text) => (model === GEMMA ? fakeVector(meaningOf(text)) : undefined);
  local = { url: fake.url, local: true, remoteAllowed: false };
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
});
afterAll(async () => {
  await fake.close();
  if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl;
  for (const r of roots) fs.rmSync(r, { recursive: true, force: true });
});

type Note = { text: string; created: string; share?: 'personal' | 'private'; lines?: Array<{ silo?: 'other' | 'money'; hold?: boolean }> };
async function vault(notes: Note[]) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-xl-'));
  roots.push(root);
  const ids = notes.map(n => addItem({ kind: 'note', text: n.text, share: n.share ?? 'personal', created: n.created }, root).id);
  notes.forEach((n, i) => {
    const a = analyzeFile(listContext(root).find(f => f.id === ids[i])!, root);
    a.spans.forEach((s, j) => {
      const l = n.lines?.[j] ?? {};
      recordUser(root, ids[i], s.key, l.hold ? { silo: 'other', sub: 'misc', hold: true } : { silo: l.silo ?? 'other', sub: l.silo === 'money' ? SUBS.money[0] : 'misc' });
    });
  });
  resetInteractive();
  fake.requests.length = 0;
  await buildIndex(root, { ep: local });
  const built = fake.requests.map(r => r.model);
  createGrant({ vendor: 'Search test', kinds: [...KINDS], shares: ['personal', 'public'], silos: ['other'], mode: 'read' }, root);
  const grant = loadGrants(root).find(g => g.vendor === 'Search test') as Grant;
  const search = async (query: string) => {
    resetRateLimits();
    resetInteractive();
    const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search', arguments: { query } } }, { root, grant, surface: 'mcp-http' }) as { result: { content: Array<{ text: string }>; structuredContent: { mode: string; results: Array<{ id: string }> } } };
    return { text: r.result.content.map(c => c.text).join(''), mode: r.result.structuredContent.mode, ids: r.result.structuredContent.results.map(x => x.id) };
  };
  return { root, search, built, id: (i: number) => publicId(grant, ids[i], root) };
}

describe('language of a passage or a question', () => {
  it('tells English from Portuguese, Spanish and German, and says nothing of a list of names', () => {
    expect(textLanguage('what colour shawl am I sending my aunt for her birthday')).toBe('en');
    expect(textLanguage('Quero mandar um xale azul pra minha tia no aniversário dela')).toBe('other');
    expect(textLanguage('La cita con la dentista es el martes')).toBe('other');
    expect(textLanguage('Der Wagen ist ab Freitag fertig')).toBe('other');
    expect(textLanguage('गुड़िया की कथक क्लास')).toBe('other');
    expect(textLanguage('Teodor, Ines, Bruno')).toBeNull();
    expect(crossLanguage('en', 'Quero mandar um xale azul')).toBe(true);
    expect(crossLanguage('en', 'The cat eats twice a day')).toBe(false);
    expect(crossLanguage('en', 'Teodor, Ines')).toBe(false);
  });
});

const ENGLISH: Note[] = [
  { text: 'Bike chain needs oil before the Sunday ride.', created: '2026-10-01T10:00:00Z' },
  { text: 'Send the receipts to the accountant before April.', created: '2026-10-02T10:00:00Z' },
  { text: 'The cat eats twice a day, half a cup each time.', created: '2026-10-03T10:00:00Z' },
];

describe('fix 1: a question in one language finds a note in another', () => {
  it('an English question finds the Portuguese note; a private one never comes back; an unrelated question gets neither', async () => {
    const v = await vault([
      { text: 'Quero mandar um xale azul pra minha tia no aniversário dela', created: '2026-11-01T10:00:00Z' },
      { text: 'O xale vermelho da tia PLANTED-PRIVATE-PT-6610 custou caro', created: '2026-11-02T10:00:00Z', share: 'private' },
      ...ENGLISH,
    ]);
    expect(v.built).toContain(GEMMA);
    const r = await v.search('what colour shawl am I sending my aunt for her birthday');
    expect(r.mode).toBe('meaning');
    expect(r.ids).toContain(v.id(0));
    expect(r.ids).not.toContain(v.id(1));
    expect(r.text).not.toContain('PLANTED-PRIVATE-PT-6610');
    // The other way round: a Portuguese question finds nothing unrelated, and an unrelated English question does not pull the Portuguese note.
    const off = await v.search('who won the football match on the radio');
    expect(off.ids).not.toContain(v.id(0));
    expect(off.ids).not.toContain(v.id(1));
  });

  it('an English vault: indexed and searched with the English-first model only, as before', async () => {
    const v = await vault(ENGLISH);
    // The second vector is made for every vault (so its presence says nothing of a hidden note's language), and never read here.
    expect(v.built).toContain(GEMMA);
    fake.requests.length = 0;
    const r = await v.search('when does the cat eat');
    expect(r.ids).toContain(v.id(2));
    expect(fake.requests.map(x => x.model)).not.toContain(GEMMA);
  });
});

describe('fix 1: a hidden note in another language changes nothing an app can observe', () => {
  it('twin vaults that differ only by a private Portuguese note: the same replies and the same model calls, input counts and all', async () => {
    const seen = async (extra: Note[]) => {
      const v = await vault([...ENGLISH, ...extra]);
      const out: string[] = [];
      for (const q of ['Quando o gato come?', 'what colour shawl am I sending my aunt', 'when does the cat eat']) {
        fake.requests.length = 0;
        const r = await v.search(q);
        const calls = fake.requests.map(x => `${x.model}:${(JSON.parse(x.body) as { input: string[] }).input.length}`);
        out.push(`${q} | ${r.mode} | ${r.ids.map(id => [0, 1, 2].findIndex(i => v.id(i) === id)).join(',')} | ${calls.join(' ')}`);
      }
      return out;
    };
    const a = await seen([]);
    const b = await seen([{ text: 'Quero mandar um xale azul pra minha tia PLANTED-HIDDEN-PT-2290', created: '2026-11-01T10:00:00Z', share: 'private' }]);
    expect(b).toEqual(a);
    expect(b.join(' ')).not.toContain('PLANTED-HIDDEN-PT-2290');
  });
});

const LATER: Note[] = [
  /* 0 */ { text: 'Teodor the locksmith will come Wednesday to fix the jammed door.', created: '2026-11-01T09:00:00Z' },
  /* 1 */ { text: 'Teodor cannot make Wednesday, now Friday afternoon instead.', created: '2026-11-04T09:00:00Z' },
  /* 2 */ { text: 'Teodor PLANTED-LOCKED-LATER-7741 sent the bill.', created: '2026-11-05T09:00:00Z', share: 'private' },
  /* 3 */ { text: 'Garden hose needs a new washer.\nTeodor PLANTED-HELD-LINE-5521 asked for cash.', created: '2026-11-06T09:00:00Z', lines: [{}, { hold: true }] },
  /* 4 */ { text: 'Teodor PLANTED-OTHER-AREA-3391 invoice due.', created: '2026-11-07T09:00:00Z', lines: [{ silo: 'money' }] },
  // No word of the question in 5 to 8.
  /* 5 */ { text: 'Morning run along canal.', created: '2026-11-08T09:00:00Z' },
  /* 6 */ { text: 'Morning pages before work.', created: '2026-11-09T09:00:00Z' },
  /* 7 */ { text: 'Coffee every morning at nine.', created: '2026-11-10T09:00:00Z' },
  /* 8 */ { text: 'Dentist on Thursday morning.', created: '2026-11-11T09:00:00Z' },
  /* 9 */ { text: 'Wednesday morning the door was still jammed.', created: '2026-10-20T09:00:00Z' },
];
const PLANTED = ['PLANTED-LOCKED-LATER-7741', 'PLANTED-HELD-LINE-5521', 'PLANTED-OTHER-AREA-3391'];

describe('fix 2: a found note brings the later notes on the same matter', () => {
  const check = (v: Awaited<ReturnType<typeof vault>>, r: { ids: string[]; text: string }) => {
    const at = r.ids.indexOf(v.id(0));
    expect(at).toBeGreaterThanOrEqual(0);
    expect(r.ids[at + 1]).toBe(v.id(1));
    // Nothing held, private or in an area the app cannot read comes back by the new path.
    for (const i of [2, 4]) expect(r.ids).not.toContain(v.id(i));
    for (const p of PLANTED) expect(r.text).not.toContain(p);
    // A note whose only shared word sits in a held line is not tied to it.
    expect(r.ids).not.toContain(v.id(3));
    // A common word ties nothing: note 9 is listed by its own words and says "morning", which five readable notes say; 5 to 8 share
    // no word of the question, so none of them is listed, and none is pulled in after note 9.
    expect(r.ids).toContain(v.id(9));
    for (const i of [5, 6, 7, 8]) expect(r.ids).not.toContain(v.id(i));
  };
  it('meaning search', async () => {
    const v = await vault(LATER);
    const r = await v.search('when is the locksmith coming for the jammed door');
    expect(r.mode).toBe('meaning');
    check(v, r);
  });
  it('word search (the model server not running)', async () => {
    const v = await vault(LATER);
    process.env.SHRUGBIT_OLLAMA_URL = 'http://127.0.0.1:9';
    try {
      const r = await v.search('when is the locksmith coming for the jammed door');
      expect(r.mode).toBe('keyword');
      check(v, r);
    } finally {
      process.env.SHRUGBIT_OLLAMA_URL = fake.url;
    }
  });
  it('bounded: never more than the total, never past the list size, only later notes, only from readable notes', () => {
    const view = (id: string, text: string, created: string) => ({ analysis: { file: { id, created } }, text }) as unknown as Parameters<typeof withLaterNotes>[1][number];
    const views = [view('a', 'Zora said hello', '2026-01-01'), ...[1, 2, 3, 4, 5].map(i => view(`z${i}`, `Zora note ${i}`, `2026-01-0${i + 1}`)), view('old', 'Zora earlier', '2025-12-01')];
    // "zora" is in all seven notes: not rare, nothing added.
    expect(withLaterNotes(['a'], views, 10, x => x)).toEqual(['a']);
    const few = [view('a', 'Quillon said hello', '2026-01-01'), view('b', 'Quillon again', '2026-01-02'), view('old', 'Quillon before', '2025-12-01')];
    expect(withLaterNotes(['a', 'x1'], few, 10, x => x)).toEqual(['a', 'b', 'x1']);
    expect(withLaterNotes(['a', 'x1'], few, 2, x => x)).toEqual(['a', 'b']);
    // Many later notes, each with its own rare word shared with the first: at most LATER_PER_NOTE for it, LATER_TOTAL in all.
    const many = [view('a', 'Brisk Corvo Dalmo Esker', '2026-01-01'), view('b', 'Brisk', '2026-01-02'), view('c', 'Corvo', '2026-01-03'), view('d', 'Dalmo', '2026-01-04'),
      view('e', 'Esker Fennick', '2026-01-05'), view('f', 'Fennick', '2026-01-06'), view('g', 'Fennick', '2026-01-07')];
    const out = withLaterNotes(['a', 'e'], many, 10, x => x);
    expect(out).toEqual(['a', 'b', 'c', 'e', 'f']);
    expect(out.length - 2).toBeLessThanOrEqual(LATER_TOTAL);
  });
});

describe('fix 5: the search tool tells apps to check dates', () => {
  it('the description asks to compare written_utc and to say when a plan changed', async () => {
    const v = await vault(ENGLISH);
    resetRateLimits();
    const grant = loadGrants(v.root).find(g => g.vendor === 'Search test') as Grant;
    const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }, { root: v.root, grant, surface: 'mcp-http' }) as { result: { tools: Array<{ name: string; description: string }> } };
    const d = r.result.tools.find(t => t.name === 'search')!.description;
    expect(d).toMatch(/written_utc/);
    expect(d).toMatch(/later note is likely the current one/);
  });
});
