import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem, importFiles, listContext, updateItem, trashItem } from '../src/context/vault.js';
import { IndexStore } from '../src/understand/store.js';
import { toContextFile } from '../src/context/doc.js';
import { chunkFile, MAX_TOKENS } from '../src/understand/chunk.js';
import { parseNote } from '../src/understand/notes.js';
import { bm25, rrf, retrieve } from '../src/understand/retrieve.js';
import { buildIndex } from '../src/understand/indexer.js';
import { askNotes, NOT_FOUND } from '../src/understand/ask.js';
import { discover, endpoint, mayProcess, type Endpoint } from '../src/understand/ollama.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';

let fake: FakeOllama;
let local: Endpoint;
let root: string;
const PRIVATE = 'PLANTED-PRIVATE-7070 my blood type is O negative';
const all = () => true;
const shareable = (share: string) => share === 'personal' || share === 'public';

beforeAll(async () => { fake = await startFakeOllama(); local = { url: fake.url, local: true, remoteAllowed: false }; });
afterAll(async () => { await fake.close(); });
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-und-'));
  fake.received.length = 0;
  fake.fail.embed = false;
  fake.fail.chat = false;
  addItem({ kind: 'preference', stance: 'more', text: 'woodworking, garden design, open source', share: 'personal' }, root);
  addItem({ kind: 'about', text: 'PLANTED-SHARED-5151 favorite editor is Helix', share: 'personal' }, root);
  addItem({ kind: 'about', text: PRIVATE, share: 'private' }, root);
  addItem({ kind: 'value', text: 'Privacy by architecture, not by policy.', share: 'public' }, root);
});

describe('endpoint policy (fail closed)', () => {
  it('localhost is local; anything else is remote and off by default', () => {
    expect(endpoint({}).local).toBe(true);
    expect(endpoint({ SHRUGBIT_OLLAMA_URL: 'http://127.0.0.1:9999' }).local).toBe(true);
    const vps = endpoint({ SHRUGBIT_OLLAMA_URL: 'https://my-vps.example:11434' });
    expect(vps.local).toBe(false);
    expect(vps.remoteAllowed).toBe(false);
  });
  it('private notes are never processed remotely, even when remote is allowed', () => {
    const remoteOk = { url: 'https://vps.example', local: false, remoteAllowed: true };
    expect(mayProcess('private', remoteOk)).toBe(false);
    expect(mayProcess('personal', remoteOk)).toBe(true);
    expect(mayProcess('personal', { ...remoteOk, remoteAllowed: false })).toBe(false);
    expect(mayProcess('private', { url: 'x', local: true, remoteAllowed: false })).toBe(true);
  });
});

describe('model choice', () => {
  it('reuses a variant already loaded by another app instead of loading a second copy', async () => {
    fake.models.push('granite4:tiny-h-64k');
    fake.loaded.push('granite4:tiny-h-64k');
    const m = await discover(local);
    expect(m.notes).toBe('granite4:tiny-h-64k');
    fake.loaded.length = 0;
    expect((await discover(local)).notes).toBe('granite4:tiny-h');
    fake.models.pop();
  });
  it('an index stays with the model that built it when a sibling gets loaded later', async () => {
    await buildIndex(root, { ep: local, withNotes: true });
    fake.models.push('granite4:tiny-h-64k');
    fake.loaded.push('granite4:tiny-h-64k');
    const again = await buildIndex(root, { ep: local, withNotes: true });
    expect([again.notesWritten, again.notesReused, again.models.notes]).toEqual([0, 4, 'granite4:tiny-h']);
    fake.loaded.length = 0;
    fake.models.pop();
  });
  it('an explicit choice always wins', async () => {
    fake.loaded.push('granite4:tiny-h-64k');
    expect((await discover(local, { SHRUGBIT_NOTES_MODEL: 'granite4:tiny-h' })).notes).toBe('granite4:tiny-h');
    fake.loaded.length = 0;
  });
});

describe('chunking', () => {
  it('a one-line note is one chunk whose heading is its title', () => {
    const f = listContext(root).find(x => x.kind === 'value')!;
    const c = chunkFile(f);
    expect(c).toHaveLength(1);
    expect(c[0].heading).toBe(f.title);
  });
  it('headings become breadcrumbs; a # inside a code fence is not a heading', () => {
    const f = toContextFile('memo.md', '---\ntitle: Memo\nshrugbit:\n  share: personal\n---\n# Memo\nIntro line.\n## Risks\nSupply is tight.\n```\n# not a heading\n```\n### Pricing\nPrices rose 12%.');
    const c = chunkFile(f);
    expect(c.map(x => x.heading)).toEqual(['Memo', 'Memo > Risks', 'Memo > Risks > Pricing']);
    expect(c[1].text).toContain('# not a heading');
  });
  it('a long section splits under the cap and ids are stable', () => {
    const para = Array.from({ length: 60 }, (_, i) => `Sentence ${i} about orchard yield and pruning budgets.`).join(' ');
    const f = toContextFile('long.md', `---\ntitle: Long\nshrugbit:\n  share: personal\n---\n${para}\n\n${para}`);
    const a = chunkFile(f);
    expect(a.length).toBeGreaterThan(2);
    expect(Math.max(...a.map(x => x.tokens))).toBeLessThanOrEqual(MAX_TOKENS + 60);
    expect(chunkFile(f).map(x => x.id)).toEqual(a.map(x => x.id));
  });
});

describe('analyst note validation', () => {
  it('drops topics that only echo instruction words', () => {
    const n = parseNote(JSON.stringify({ summary: 'Prefers short answers.', topics: ['health', 'finances', 'answer style'], entities: [], questions: ['q?'], sensitivity: 'personal', sensitive_reason: '' }), 'I prefer short answers with numbers.');
    expect(n!.topics).toEqual(['answer style']);
  });
  it('keeps an instruction word the excerpt really uses', () => {
    const n = parseNote(JSON.stringify({ summary: 'Health note.', topics: ['health'], entities: [], questions: [], sensitivity: 'sensitive', sensitive_reason: 'health' }), 'My health is good.');
    expect(n!.topics).toEqual(['health']);
  });
  it('rejects unusable output and unknown sensitivity values', () => {
    expect(parseNote('not json', 'x')).toBeNull();
    expect(parseNote(JSON.stringify({ summary: '' }), 'x')).toBeNull();
    expect(parseNote(JSON.stringify({ summary: 's', sensitivity: 'maybe' }), 'x')!.sensitivity).toBeNull();
  });
});

describe('ranking math', () => {
  it('bm25 favors the rare matching term and scores zero for no match', () => {
    const s = bm25([['helix', 'editor'], ['editor', 'vim'], ['storage']], ['helix']);
    expect(s[0]).toBeGreaterThan(0);
    expect(s[1]).toBe(0);
    expect(s[2]).toBe(0);
  });
  it('reciprocal rank fusion', () => {
    expect(rrf([1, null])).toBeCloseTo(1 / 61, 12);
    expect(rrf([1, 1])).toBeCloseTo(2 / 61, 12);
  });
});

describe('index build', () => {
  it('first build does everything; second build reuses everything', async () => {
    const a = await buildIndex(root, { ep: local, withNotes: true });
    expect(a.chunks).toBe(4);
    expect(a.notesWritten).toBe(4);
    expect(a.vectorsWritten).toBeGreaterThanOrEqual(8);
    const b = await buildIndex(root, { ep: local, withNotes: true });
    expect([b.notesWritten, b.vectorsWritten, b.notesReused]).toEqual([0, 0, 4]);
  });
  it('editing or removing a note redoes only that note', async () => {
    await buildIndex(root, { ep: local, withNotes: true });
    const f = listContext(root).find(x => x.kind === 'value')!;
    const had = (() => { const s = new IndexStore(root); try { return s.chunks().filter(c => c.fileId === f.id).length; } finally { s.close(); } })();
    expect(had).toBe(1);
    trashItem(f.id, root);
    // Trash removes the note's passage at once, with no model (audit IDX-1, 2026-11-28), so the rebuild finds nothing left to remove.
    const left = (() => { const s = new IndexStore(root); try { return s.chunks().filter(c => c.fileId === f.id).length; } finally { s.close(); } })();
    expect(left).toBe(0);
    addItem({ kind: 'value', text: 'Honesty over polish.', share: 'public' }, root);
    const r = await buildIndex(root, { ep: local, withNotes: true });
    expect([r.removed, r.notesWritten]).toEqual([0, 1]);
  });
  it('a remote model server never receives private text, and is refused unless allowed', async () => {
    await expect(buildIndex(root, { ep: { url: fake.url, local: false, remoteAllowed: false } })).rejects.toThrow('not on this Mac');
    fake.received.length = 0;
    const r = await buildIndex(root, { ep: { url: fake.url, local: false, remoteAllowed: true }, withNotes: true });
    expect(r.skippedByPolicy).toBe(1);
    expect(fake.received.join('\n')).not.toContain('PLANTED-PRIVATE-7070');
    expect(fake.received.join('\n')).toContain('PLANTED-SHARED-5151');
  });
  it('model server down: an honest error, nothing half-written claimed', async () => {
    await expect(buildIndex(root, { ep: { url: 'http://127.0.0.1:9', local: true, remoteAllowed: false } })).rejects.toThrow('Local AI is not available');
  });
  it('a failing note model is counted, not fatal; embeddings still built', async () => {
    fake.fail.chat = true;
    const r = await buildIndex(root, { ep: local, withNotes: true });
    expect([r.notesWritten, r.notesFailed]).toEqual([0, 4]);
    // Only the plain vectors per chunk (with its title for the owner, its words alone for apps): no note means no context
    // or question vectors.
    expect(r.vectorsWritten).toBe(8);
  });
});

describe('retrieval and answers', () => {
  beforeEach(async () => { await buildIndex(root, { ep: local, withNotes: true }); });

  it('hybrid search finds the planted fact', async () => {
    const r = await retrieve(root, 'which editor', { allow: all, ep: local });
    expect(r.mode).toBe('hybrid');
    expect(r.hits[0].chunk.text).toContain('PLANTED-SHARED-5151');
  });
  it('shareable scope never returns private text, however close the query', async () => {
    const r = await retrieve(root, 'blood type O negative', { allow: shareable, ep: local, k: 10 });
    expect(r.hits.map(h => h.chunk.text).join('\n')).not.toContain('PLANTED-PRIVATE-7070');
  });
  it('making a note private takes effect at once, without re-indexing', async () => {
    const f = listContext(root).find(x => x.body.includes('PLANTED-SHARED-5151'))!;
    updateItem(f.id, { share: 'private' }, root);
    const r = await retrieve(root, 'favorite editor Helix', { allow: shareable, ep: local, k: 10 });
    expect(r.hits.map(h => h.chunk.text).join('\n')).not.toContain('PLANTED-SHARED-5151');
  });
  it('without the model server it falls back to keywords and says so', async () => {
    const r = await retrieve(root, 'editor', { allow: all, ep: { url: 'http://127.0.0.1:9', local: true, remoteAllowed: false } });
    expect(r.mode).toBe('keyword');
    expect(r.fallback).toContain('keywords only');
    expect(r.hits[0].chunk.text).toContain('Helix');
  });
  it('owner question: grounded answer with a citation', async () => {
    const a = await askNotes(root, 'What is my favorite editor?', { allow: all, audience: 'owner', ep: local });
    expect(a.notFound).toBe(false);
    expect(a.answer).toContain('Helix');
    expect(a.citations[0].title).toContain('PLANTED-SHARED-5151');
  });
  it('unanswerable question: says it is not in the notes', async () => {
    const a = await askNotes(root, 'What car does the person drive?', { allow: all, audience: 'owner', ep: local });
    expect(a.answer).toBe(NOT_FOUND);
    expect(a.citations).toEqual([]);
  });
  it('an app asking within a shareable scope never gets private text into the model prompt', async () => {
    fake.received.length = 0;
    const a = await askNotes(root, 'What is the blood type?', { allow: shareable, audience: 'app', ep: local });
    expect(a.answer).toBe(NOT_FOUND);
    expect(fake.received.join('\n')).not.toContain('PLANTED-PRIVATE-7070');
  });
  it('even a permissive caller cannot push private text to a remote model', async () => {
    fake.received.length = 0;
    await askNotes(root, 'What is the blood type?', { allow: all, audience: 'owner', ep: { url: fake.url, local: false, remoteAllowed: true } });
    expect(fake.received.join('\n')).not.toContain('PLANTED-PRIVATE-7070');
  });
});

describe('uploads flow into the index', () => {
  it('a real SKILL.md fixture becomes breadcrumbed chunks', async () => {
    importFiles([{ name: 'SKILL.md', data: new Uint8Array(fs.readFileSync(path.join(__dirname, 'fixtures', 'SKILL.md'))) }], {}, root);
    const f = listContext(root).find(x => x.kind === 'skill')!;
    // The top heading repeats the title ("Weekly review" vs "weekly-review"), so it is not repeated in the path.
    expect(chunkFile(f).map(c => c.heading)).toEqual(['weekly-review > When to use', 'weekly-review > Steps']);
  });
});
