// A question an app asks by the person's own name is read as being about the person, once they have given the names.
// A person's notes say "I" and "my", almost never their own name: in a live test with a second code-blind person
// (2026-10-03) every question asked as "Eilidh's ..." came back "not in my notes", and the same question with "she"
// worked. The names stay on the computer; no app is given them.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem, listContext } from '../src/context/vault.js';
import { analyzeFile } from '../src/sentinel/analyze.js';
import { recordUser } from '../src/sentinel/state.js';
import { buildIndex } from '../src/understand/indexer.js';
import { resetInteractive } from '../src/understand/ollama.js';
import { createGrant, loadGrants } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { KINDS } from '../src/context/doc.js';
import { asAboutThePerson, ownerNames, setOwnerNames } from '../src/profile/owner.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { setOnDeviceAnswers } from '../src/connect/answers-setting.js';

const roots: string[] = [];
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
const vault = () => { const r = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-owner-')); roots.push(r); setOnDeviceAnswers(true, r); /* the ask tool is offered only while the setting is on */ return r; };

describe('reading a question as being about the person', () => {
  it('turns the given names, longest first, into "the person", and leaves other names alone', () => {
    expect(asAboutThePerson("When is Eilidh's mum's birthday?", ['Eilidh'])).toBe("When is the person's mum's birthday?");
    expect(asAboutThePerson('Did Eilidh Fyfe book the ferry for eilidh?', ['Eilidh', 'Eilidh Fyfe'])).toBe('Did the person book the ferry for the person?');
    expect(asAboutThePerson("When is Eileen's party, and is Eilidhs a word?", ['Eilidh'])).toBe("When is Eileen's party, and is Eilidhs a word?");
    expect(asAboutThePerson('What did Ana say?', [])).toBe('What did Ana say?');
  });

  it('keeps up to three names of letters, and forgets them when cleared', () => {
    const root = vault();
    expect(setOwnerNames([' Eilidh ', 'Eilidh  Fyfe', 'Eilidh'], root)).toEqual(['Eilidh', 'Eilidh Fyfe']);
    expect(ownerNames(root)).toEqual(['Eilidh', 'Eilidh Fyfe']);
    expect(() => setOwnerNames(['a', 'b', 'c', 'd'], root)).toThrow(/at most three/);
    expect(() => setOwnerNames(['<script>'], root)).toThrow(/letters/);
    setOwnerNames([], root);
    expect(ownerNames(root)).toEqual([]);
  });
});

describe('an app asking by the person\'s name', () => {
  let fake: FakeOllama;
  const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;
  beforeAll(async () => { fake = await startFakeOllama(); process.env.SHRUGBIT_OLLAMA_URL = fake.url; });
  afterAll(async () => { await fake.close(); if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl; });

  it('is answered once the person has given the name; before, it is "not in my notes"', async () => {
    const root = vault();
    const n = addItem({ kind: 'note', text: 'Mum turns 70 on 3 March. Ring her at 18:00 her time.', share: 'personal' }, root);
    for (const s of analyzeFile(listContext(root).find(f => f.id === n.id)!, root).spans) recordUser(root, n.id, s.key, { silo: 'family', sub: 'relatives' });
    resetInteractive();
    await buildIndex(root, {});
    createGrant({ vendor: 'Owner test', kinds: [...KINDS], shares: ['personal', 'public'], silos: ['family'], mode: 'read', allowAnswers: true }, root);
    const grant = loadGrants(root).find(g => g.vendor === 'Owner test')!;
    // The model answers from the excerpt about Mum, whatever the question's wording.
    fake.answer = p => { const m = /\[(\d+)\] \([^)]*\)\n[^\n]*Mum turns 70/.exec(p); return m ? `On 3 March [${m[1]}].` : 'NOT IN MY NOTES'; };
    const ask = async () => {
      resetRateLimits();
      const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ask', arguments: { question: "When is Eilidh's mum's birthday?" } } }, { root, grant, surface: 'mcp-http' }) as { result: { content: Array<{ text: string }> } };
      return r.result.content[0].text;
    };
    try {
      expect(await ask()).toBe('NOT IN MY NOTES');
      setOwnerNames(['Eilidh'], root);
      expect(await ask()).toMatch(/On 3 March/);
    } finally { fake.answer = undefined; }
  }, 60_000);
});
