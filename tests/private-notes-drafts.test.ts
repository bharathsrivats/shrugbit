// Notes no app may read stay out of what every app reads, unless the person ticks "Also use notes no app may read". A note
// marked private, or with no sharing level chosen yet (imported notes start so), was read by "Draft it from my notes" and
// "Find suggestions in my notes" like any other; every app the person approves reads the profile and the boxes. Decided on
// 2026-10-03: left out by default, counted and said, and one tick to include them.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import type http from 'node:http';
import { addItem } from '../src/context/vault.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordModel } from '../src/sentinel/state.js';
import { notesForProfile } from '../src/profile/from-notes.js';
import { compileProfile } from '../src/profile/compile.js';
import { candidatesFromNotes } from '../src/distill/distill.js';
import { createUiServer } from '../src/server.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';

const roots: string[] = [];
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

/** A vault with one shared note and one private note, both sorted into an everyday area with a sure margin. */
function vault(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-private-drafts-'));
  roots.push(root);
  const notes = [
    addItem({ kind: 'note', title: 'Boats', text: 'I restore old wooden sailboats on weekends in the harbour workshop.', share: 'personal' }, root),
    addItem({ kind: 'note', title: 'Journal', text: 'I prefer long walks along the river before work.', share: 'private' }, root),
  ];
  for (const n of notes) {
    const a = analyzeVault(root).find(x => x.file.id === n.id)!;
    recordModel(root, n.id, a.spans.filter(s => s.unit !== 'heading').map(s => ({ key: s.key, silo: 'interests' as const, sub: 'hobbies', flag: 'ok' as const, margin: 0.4 })), { model: 'embed:test', prompt: 'embed-v1' });
  }
  return root;
}

describe('"Draft it from my notes"', () => {
  it('leaves out notes no app may read and counts them; ticked, uses them and says how many', () => {
    const root = vault();
    const plain = notesForProfile(root);
    expect(plain.text).toMatch(/sailboats/);
    expect(plain.text).not.toMatch(/walks along the river/);
    expect(plain.privateLeft).toBe(1);
    expect(plain.privateUsed).toBe(0);
    const ticked = notesForProfile(root, 6000, { includePrivate: true });
    expect(ticked.text).toMatch(/walks along the river/);
    expect(ticked.privateLeft).toBe(0);
    expect(ticked.privateUsed).toBe(1);
  });

  it('with only private notes, the page is told why there is nothing to draft and how to use them', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-private-drafts-only-'));
    roots.push(root);
    const n = addItem({ kind: 'note', title: 'Journal', text: 'I prefer long walks along the river before work.', share: 'private' }, root);
    const a = analyzeVault(root).find(x => x.file.id === n.id)!;
    recordModel(root, n.id, a.spans.filter(s => s.unit !== 'heading').map(s => ({ key: s.key, silo: 'interests' as const, sub: 'hobbies', flag: 'ok' as const, margin: 0.4 })), { model: 'embed:test', prompt: 'embed-v1' });
    const port = await new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
    const server: http.Server = createUiServer({ port, mcpPort: port + 1, root });
    await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
    try {
      const origin = `http://127.0.0.1:${port}`;
      const r = await fetch(`${origin}/api/profile/from-notes`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: '{}' });
      expect(r.status).toBe(400);
      expect((await r.json() as { error: string }).error).toMatch(/1 sentence is in notes no app may read; tick "Also use notes no app may read" to draft from them too\./);
    } finally { server.close(); }
  });

  it('a draft that used private notes says so first, among the warnings the page shows before approving', async () => {
    const fake: FakeOllama = await startFakeOllama();
    try {
      const root = vault();
      fake.profile = () => ({ facts: ['I restore old wooden sailboats on weekends.'], preferences: ['I prefer long walks along the river before work.'], rules: [], skills: [], flags: [] });
      const r = await compileProfile('I restore old wooden sailboats on weekends.\nI prefer long walks along the river before work.', root, { model: 'granite4:tiny-h', ep: { url: fake.url, local: true, remoteAllowed: false }, source: 'notes', areas: ['interests'], privateUsed: 1 });
      expect(r.draft.flags[0]).toBe('Drawn partly from 1 line of notes no app may read (you ticked "Also use notes no app may read"). Every app you approve reads the profile: remove anything they should not see before approving.');
    } finally { await fake.close(); }
  });
});

describe('"Find suggestions in my notes"', () => {
  it('leaves out notes no app may read unless ticked, and counts them', () => {
    const root = vault();
    const skipped = { private: 0 };
    const plain = candidatesFromNotes(root, { skipped }).map(c => c.text);
    expect(plain.some(t => /sailboats/.test(t))).toBe(true);
    expect(plain.some(t => /walks along the river/.test(t))).toBe(false);
    expect(skipped.private).toBe(1);
    const ticked = candidatesFromNotes(root, { includePrivate: true }).map(c => c.text);
    expect(ticked.some(t => /walks along the river/.test(t))).toBe(true);
  });
});
