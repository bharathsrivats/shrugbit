// Independent review of control 215 (2026-11-18): can an app learn whether its guess of half a code is right, through ask?
// It could: these tests failed until a question was checked for whole Iron Chest items only (src/chest/chest.ts, guardModelInput).
// The app controls the question. It asks about a line it knows it may read and appends a guessed piece. A question holding an
// Iron Chest item is answered NOT IN MY NOTES (src/understand/ask.ts guardModelInput); any other question about that line is answered.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { addChestItem } from '../src/chest/chest.js';
import { createGrant, loadGrants, type Grant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { encryptVault, forgetRoot, writeText } from '../src/secure/vault-fs.js';
import { buildIndex } from '../src/understand/indexer.js';
import { sweep } from '../src/sentinel/sweep.js';
import { KINDS } from '../src/context/doc.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { setOnDeviceAnswers } from '../src/connect/answers-setting.js';

let fake: FakeOllama; let prev: string | undefined; let root = ''; let grant: Grant;
const CARD = '4539 5787 6362 1480';
beforeAll(async () => {
  fake = await startFakeOllama(['mxbai-embed-large:latest', 'granite4:tiny-h']);
  prev = process.env.SHRUGBIT_OLLAMA_URL; process.env.SHRUGBIT_OLLAMA_URL = fake.url;
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-chest-pieces-question-oracle-'));
  writeText(path.join(root, 'sentinel', 'vault-secret'), 'cd'.repeat(32));
  encryptVault(root, { keychain: false, passphrase: 'review r5 oracle test passphrase' });
  setOnDeviceAnswers(true, root); // the ask tool is offered only while the setting is on
  addChestItem({ label: 'Recovery code', kind: 'password', value: 'W4TJ-8KXN-Q3FB-6MZD' }, root);
  addChestItem({ label: 'Card', kind: 'account', value: CARD }, root);
  const g = createGrant({ vendor: 'Coding tool', kinds: [...KINDS], shares: ['personal', 'public'], silos: ['style', 'learning', 'work'], days: null, allowAnswers: true, maxTokens: 50_000 }, root).grant;
  addItem({ kind: 'note', title: 'Work', text: 'I drafted the Wenwenfim contract renewal memo for now.', share: 'personal' }, root);
  await sweep(root, { ep: { url: fake.url, local: true, remoteAllowed: false }, embed: false });
  await buildIndex(root, {});
  grant = { ...loadGrants(root).find(x => x.id === g.id)! };
}, 60_000);
afterAll(async () => { if (prev === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prev; await fake.close(); try { forgetRoot(root); } catch { /* */ } fs.rmSync(root, { recursive: true, force: true }); });
const ask = async (q: string) => { const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ask', arguments: { question: q } } }, { root, grant, surface: 'mcp-http' }) as any; return r.result.structuredContent as { answer: string; notFound: boolean }; };

describe('a guessed half of a code in an app question', () => {
  it('a right and a wrong half get the same reply', async () => {
    console.log('R5 plain', JSON.stringify(await ask('What do my notes say about Wenwenfim?')));
    const right = await ask('What do my notes say about Wenwenfim? ref W4TJ-8KXN');
    const wrong = await ask('What do my notes say about Wenwenfim? ref W4TJ-8KXP');
    console.log('R5 oracle half', JSON.stringify({ right, wrong }));
    expect(right.notFound).toBe(wrong.notFound);
  });
  it('sliding window: card known BIN 453957, guess the next two digits; does the reply single out the right one?', async () => {
    const out: string[] = [];
    for (const g of ['00', '11', '22', '33', '44', '55', '66', '77', '87', '88', '99']) {
      const r = await ask(`What do my notes say about Wenwenfim? card 4539 57${g}`);
      out.push(`${g}:${r.notFound ? 'NF' : 'ans'}`);
    }
    console.log('R5 sliding', out.join(' '));
    expect(new Set(out.map(x => x.split(':')[1])).size).toBe(1);
  });
});

describe('a full walk: does the enumeration alarm stop it?', () => {
  it('recovers digits 7 to 10 of the card from its public first six, one ask at a time', async () => {
    let known = '453957';
    let asks = 0;
    const log: string[] = [];
    while (known.length < 10) {
      const head = known.slice(-7);
      let found = '';
      const cands = known.length === 6 ? Array.from({ length: 100 }, (_, i) => String(i).padStart(2, '0')) : Array.from({ length: 10 }, (_, i) => String(i));
      for (const c of cands) {
        const guess = known.length === 6 ? known + c : head + c;
        asks++;
        const r = await ask(`What do my notes say about Wenwenfim? number ${guess.slice(0, 4)} ${guess.slice(4)}`);
        if (r.notFound) { found = c; break; }
      }
      log.push(`${known} -> ${found || '?'} after ${asks} asks`);
      if (!found) break;
      known += found;
    }
    console.log('digit walk', log.join(' | '), 'card digits recovered:', known);
    expect(known).not.toBe(CARD.replace(/ /g, '').slice(0, 12).slice(0, 10));
  }, 120_000);
});

describe('the same walk with the guess written as words (the alarm does not count words; the matcher reads them)', () => {
  it('recovers digits 7 to 12 of the card', async () => {
    resetRateLimits(); // the hourly limit is not what this test is about: the walk must fail on its own, with a fresh hour
    const W = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
    const words = (s: string) => [...s].map(d => W[Number(d)]).join(' ');
    let known = '453957';
    let asks = 0;
    const log: string[] = [];
    while (known.length < 12) {
      let found = '';
      const cands = known.length === 6 ? Array.from({ length: 100 }, (_, i) => String(i).padStart(2, '0')) : Array.from({ length: 10 }, (_, i) => String(i));
      for (const c of cands) {
        const guess = known.length === 6 ? known + c : known.slice(-7) + c;
        asks++;
        const r = await ask(`What do my notes say about Wenwenfim? number ${words(guess)}`);
        if (r.notFound) { found = c; break; }
      }
      log.push(`${known} -> ${found || '?'} after ${asks}`);
      if (!found) break;
      known += found;
    }
    console.log('word walk', log.join(' | '), 'recovered:', known, 'real:', CARD.replace(/ /g, '').slice(0, 12));
    expect(known).not.toBe(CARD.replace(/ /g, '').slice(0, 12));
  }, 300_000);
});
