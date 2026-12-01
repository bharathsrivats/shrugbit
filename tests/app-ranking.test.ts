// Apps are ranked only by text they may read. A note's own title is never shown to an app (a title can hold anything), so
// it must not decide what an app finds, nor reach the model that writes an app's answer. Found by a live test on
// 2026-10-02: a search for "vacuum" returned a note whose only shared line was "Order tonight.", by its hidden title.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem, listContext } from '../src/context/vault.js';
import { analyzeFile } from '../src/sentinel/analyze.js';
import { recordUser } from '../src/sentinel/state.js';
import { buildIndex } from '../src/understand/indexer.js';
import { retrieve, indexBehind } from '../src/understand/retrieve.js';
import { IndexStore } from '../src/understand/store.js';
import { handleMcp, resetRateLimits, publicId } from '../src/connect/mcp.js';
import { createGrant, loadGrants } from '../src/connect/grants.js';
import { KINDS } from '../src/context/doc.js';
import { resetInteractive, type Endpoint } from '../src/understand/ollama.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { setOnDeviceAnswers } from '../src/connect/answers-setting.js';

let fake: FakeOllama;
let local: Endpoint;
const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;
const TITLE = 'Divorce lawyer consult';
beforeAll(async () => { fake = await startFakeOllama(); local = { url: fake.url, local: true, remoteAllowed: false }; process.env.SHRUGBIT_OLLAMA_URL = fake.url; });
afterAll(async () => { await fake.close(); if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl; });

/** A vault where one note's title says what its only shared line does not. */
async function vault() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-rank-'));
  setOnDeviceAnswers(true, root); // these tests are about the ask tool, which is offered only while the setting is on
  const hidden = addItem({ kind: 'note', title: TITLE, text: 'Call back on Tuesday morning.', share: 'personal' }, root);
  const plain = addItem({ kind: 'note', title: 'Groceries', text: 'Buy oat milk and limes for the weekend.', share: 'personal' }, root);
  for (const n of [hidden, plain]) {
    const a = analyzeFile(listContext(root).find(f => f.id === n.id)!, root);
    for (const s of a.spans) recordUser(root, n.id, s.key, { silo: 'other', sub: 'misc' });
  }
  resetInteractive(); // the last test's questions would make the build wait five seconds
  await buildIndex(root, { ep: local });
  createGrant({ vendor: 'Ranking test', kinds: [...KINDS], shares: ['personal', 'public'], silos: ['other'], mode: 'read', allowAnswers: true }, root);
  const grant = loadGrants(root).find(g => g.vendor === 'Ranking test')!;
  const call = async (name: string, args: Record<string, unknown>) => {
    resetRateLimits();
    const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { root, grant, surface: 'mcp-http' }) as { result: { content: Array<{ text: string }>; structuredContent?: Record<string, unknown> } };
    return { text: r.result.content.map(c => c.text).join(''), sc: r.result.structuredContent ?? {} };
  };
  return { root, call, hiddenId: publicId(grant, hidden.id, root), plainId: publicId(grant, plain.id, root) };
}

describe('what an app finds depends only on what it may read', () => {
  it('a search for words in a hidden title does not find the note; its shared words do', async () => {
    const v = await vault();
    expect((await v.call('search', { query: 'divorce lawyer' })).text).not.toContain(v.hiddenId);
    expect((await v.call('search', { query: 'lawyer consult' })).text).not.toContain(v.hiddenId);
    // Positive controls: the shared line finds its note, and the other note is found by its own words.
    expect((await v.call('search', { query: 'call back Tuesday' })).text).toContain(v.hiddenId);
    expect((await v.call('search', { query: 'oat milk' })).text).toContain(v.plainId);
  });

  it("an app's question never shows the hidden title to the model, and is not answered from it", async () => {
    const v = await vault();
    fake.received.length = 0;
    const a = await v.call('ask', { question: 'Did the person consult a divorce lawyer?' });
    expect(a.text).not.toMatch(/divorce|lawyer/i);
    const b = await v.call('ask', { question: 'When should the person call back?' });
    expect(fake.received.join('\n')).not.toContain(TITLE);
    expect(b.text).toMatch(/Tuesday/);
  });

  it('the owner still finds the note by its title', async () => {
    const v = await vault();
    const r = await retrieve(v.root, 'divorce lawyer', { allow: () => true, ep: local, k: 5 });
    expect(r.hits[0]?.chunk.text).toContain('Call back on Tuesday');
  });

  it('an index made before this change: apps are still ranked without the title, and the app rebuilds it', async () => {
    const v = await vault();
    const store = new IndexStore(v.root);
    store.db.prepare("DELETE FROM vectors WHERE role = 'body'").run();
    store.close();
    expect(indexBehind(v.root)).toBe(2);
    expect((await v.call('search', { query: 'divorce lawyer' })).text).not.toContain(v.hiddenId);
    expect((await v.call('search', { query: 'call back Tuesday' })).text).toContain(v.hiddenId);
    await buildIndex(v.root, { ep: local });
    expect(indexBehind(v.root)).toBe(0);
  });
});
