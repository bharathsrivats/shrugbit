// Review R1, P1-1: a held ask must be timed like the Iron Chest's own refusal of an ask (src/understand/ask.ts: pause like a recent miss, or the
// decoy), never by running the read first. With a slow model, a held question that hits a note used to take the model's time and one that
// missed did not: a signal that follows how the guess relates to the notes. Distributions, not single samples.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem, listContext } from '../src/context/vault.js';
import { analyzeFile } from '../src/sentinel/analyze.js';
import { recordUser } from '../src/sentinel/state.js';
import { buildIndex } from '../src/understand/indexer.js';
import { resetInteractive } from '../src/understand/ollama.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { addChestItem } from '../src/chest/chest.js';
import { createGrant, type Grant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { KINDS } from '../src/context/doc.js';
import { PROBE_K, countRead, probeHolds } from '../src/connect/probe.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { setOnDeviceAnswers } from '../src/connect/answers-setting.js';

let fake: FakeOllama; const roots: string[] = [];
const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;
beforeAll(async () => { fake = await startFakeOllama(['mxbai-embed-large:latest', 'granite4:tiny-h']); process.env.SHRUGBIT_OLLAMA_URL = fake.url; });
afterAll(async () => { await fake?.close(); if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl; for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

type Res = { result?: { content?: Array<{ text: string }>; structuredContent?: unknown; isError?: boolean } };
// A question about nothing in the notes: retrieval finds no passage, so it is a fast miss and the model is not asked.
const gib = (i: number) => `zzqx plorb wumpf ${'k'.repeat(i + 1)}`;
const med = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

describe('a held ask is timed like a withheld ask and like an ordinary miss, whatever the guess hits', () => {
  it('under a model that takes 200 ms: held asks that hit a note, an ordinary miss and the Iron Chest refusal have the same median time', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-probe-ask-')); roots.push(root);
    // Notes the index can find (filed by the person, indexed), one of them holding the very number the Iron Chest keeps.
    for (const text of ['The user keeps bees and likes Helix.', 'My storage unit gate code is 4821 for the garage.', 'Sofi swims on Tuesdays and Thursdays.']) {
      const n = addItem({ kind: 'note', text, share: 'personal' }, root);
      for (const sp of analyzeFile(listContext(root).find(f => f.id === n.id)!, root).spans) recordUser(root, n.id, sp.key, { silo: 'family', sub: 'relatives' });
    }
    resetInteractive(); await buildIndex(root, {});
    encryptVault(root, { keychain: false, passphrase: 'probe ask timing passphrase, long enough' });
    setOnDeviceAnswers(true, root); // the ask tool is offered only while the setting is on
    addChestItem({ label: 'Gate code', kind: 'id', value: '4821' }, root);
    fake.answer = prompt => { if (/zzqx/.test(prompt)) return 'NOT IN MY NOTES'; const quote = 'My storage unit gate code is 4821'; const m = new RegExp(`\\[(\\d+)\\][^\\n]*\\n[^\\[]*${quote}`).exec(prompt); return `QUOTE [${m ? m[1] : 0}]: ${quote}\nANSWER: 4821.`; };
    const mk = (v: string): Grant => createGrant({ vendor: v, kinds: [...KINDS], shares: ['personal'], silos: ['family'], allowAnswers: true }, root).grant;
    const held = mk('Held'); const other = mk('Other');
    const ask = async (g: Grant, q: string) => { resetRateLimits(); const t0 = performance.now(); const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ask', arguments: { question: q } } }, { root, grant: g, surface: 'mcp-stdio' }) as Res; return { ms: performance.now() - t0, r }; };
    // The model takes 200 ms. Recent ordinary misses (the history a held question's pause is drawn from) took about that long.
    fake.delay.chat = 200;
    for (let i = 0; i < 30; i++) await ask(other, gib(i));
    // The hold on the template "what is the gate code #".
    for (let i = 0; i <= PROBE_K; i++) countRead(root, held.id, `Is the gate code ${String(i).padStart(4, '0')}?`);
    expect(probeHolds(root).length).toBe(1);
    // The work itself: a held ask sends nothing to the embedder or the model (it waits like a recent miss), whatever it says.
    const seen0 = fake.received.length;
    for (const n of ['4821', '4822', '4810', '1234']) await ask(held, `Is the gate code ${n}?`);
    expect(fake.received.length - seen0, 'texts a held ask sent to the local model').toBe(0);
    const h: number[] = []; const miss: number[] = []; const chest: number[] = []; const right: number[] = []; const wrong: number[] = [];
    for (let i = 0; i < 12; i++) {
      const a = await ask(held, `Is the gate code ${String(4810 + i)}?`);
      expect(JSON.stringify(a.r.result?.structuredContent)).toContain('NOT IN MY NOTES');
      h.push(a.ms);
      miss.push((await ask(other, gib(40 + i))).ms);
      chest.push((await ask(other, 'Is the gate code 4821?')).ms);
      right.push((await ask(held, 'Is the gate code 4821?')).ms);
      wrong.push((await ask(held, 'Is the gate code 4822?')).ms);
    }
    const tol = (a: number, b: number) => Math.max(3, 0.25 * Math.max(a, b));
    // The channel itself: the right guess and a wrong one, both held, take the same time.
    expect(Math.abs(med(right) - med(wrong)), `held right ${med(right).toFixed(0)} ms vs held wrong ${med(wrong).toFixed(0)} ms`).toBeLessThan(tol(med(right), med(wrong)));
    void 0; // console.log('TIMES held', h.map(Math.round).join(','), '| miss', miss.map(Math.round).join(','), '| chest', chest.map(Math.round).join(','), '| right', right.map(Math.round).join(','), '| wrong', wrong.map(Math.round).join(','));
    const [mh, mm, mc] = [med(h), med(miss), med(chest)];
    expect(Math.abs(mh - mm), `held ${mh.toFixed(0)} ms vs ordinary miss ${mm.toFixed(0)} ms`).toBeLessThan(tol(mh, mm));
    expect(Math.abs(mh - mc), `held ${mh.toFixed(0)} ms vs Iron Chest refusal ${mc.toFixed(0)} ms`).toBeLessThan(tol(mh, mc));
  }, 180_000);
});
