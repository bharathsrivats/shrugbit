// Audit fixes of 2026-11-19, lane ask-search: settings, the lock, the model server, the order and the words the model is shown.
//  ASK-03  a correction written 30 minutes after a note, the same day, is listed first.
//  ASK-07  a model server on another machine that the person has not allowed receives no request at all.
//  ASK-08  a vault locked while the model is thinking delivers no answer.
//  ASK-09  no embedding model is not "the local AI is not running".
//  ASK-12  a question longer than 500 characters is refused in words, never cut.
//  ASK-13  the answer mode setting: anything not exactly a known mode (trimmed, any case) means quote.
//  ASK-14  the "written" day is the day on this computer's clock.
//  ASK-18  everyday words ("who", "the", "is", "my") find nothing by themselves.
//  ASK-19  a word broken across a line by a scan is joined.
import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { addItem } from '../src/context/vault.js';
import { buildIndex } from '../src/understand/indexer.js';
import { answerMode, askNotes, MAX_QUESTION, NOT_FOUND, quoteSystem, type Answer } from '../src/understand/ask.js';
import { DEFAULT_FLOOR, deviceScope, retrieve } from '../src/understand/retrieve.js';
import { resetInteractive, type Endpoint } from '../src/understand/ollama.js';
import { encryptVault, lock, unlock } from '../src/secure/vault-fs.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { keepEnv } from './helpers/env.js';

const restoreEnv = keepEnv(['SHRUGBIT_OLLAMA_URL', 'SHRUGBIT_ANSWER_MODE', 'TZ']);
let fake: FakeOllama;
let ep: Endpoint;
const roots: string[] = [];
const vault = (tag: string) => { const r = fs.mkdtempSync(path.join(os.tmpdir(), `fix-ask-run-${tag}-`)); roots.push(r); return r; };
const PLUMBER = 'The plumber who fixed my kitchen sink is Mr Haverstock, he charged me forty pounds.';
const QUESTION = 'what is the name of the plumber who fixed my kitchen sink?';
const ask = (root: string, q: string, e = ep): Promise<Answer> => { resetInteractive(); return askNotes(root, q, { allow: deviceScope(e), audience: 'owner', ep: e }); };
const add = (root: string, text: string, created = '2026-11-01T09:00:00Z') => addItem({ kind: 'note', text, share: 'personal', created, now: created }, root);
const numberOf = (prompt: string, needle: string): number => {
  for (const part of prompt.split('\n\nQuestion:')[0].split(/\n\n(?=\[\d+\] )/)) {
    const m = /^(?:Excerpts:\n)?\[(\d+)\]/.exec(part);
    if (m && part.includes(needle)) return Number(m[1]);
  }
  return 0;
};
const until = async (f: () => boolean, ms: number) => { const t0 = Date.now(); while (!f() && Date.now() - t0 < ms) await new Promise(r => setTimeout(r, 20)); return f(); };
const answerCalls = () => fake.received.filter(x => x.startsWith('Excerpts:\n')).length;

beforeAll(async () => {
  fake = await startFakeOllama();
  ep = { url: fake.url, local: true, remoteAllowed: false };
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
  delete process.env.SHRUGBIT_ANSWER_MODE;
});
afterAll(async () => { await fake.close(); restoreEnv(); for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
afterEach(() => { fake.answer = undefined; fake.delay.chat = 0; delete process.env.SHRUGBIT_ANSWER_MODE; process.env.TZ = 'UTC'; });

describe('ASK-03 and ASK-14: the order and the day the model is shown', () => {
  it('ASK-03 a correction written 30 minutes later the same day is listed first', async () => {
    const root = vault('order');
    add(root, 'Ward swap Friday night: I am on ward 4B Friday night, ward 4B handover 19:30, Friday night ward 4B.', '2026-11-18T03:10:00Z');
    add(root, 'Correction, ward 5A instead.', '2026-11-18T03:40:00Z');
    await buildIndex(root, { ep });
    let seen = '';
    fake.answer = p => { seen = p; return NOT_FOUND; };
    await ask(root, 'Which ward am I on Friday night?');
    const newer = numberOf(seen, 'ward 5A');
    const older = numberOf(seen, 'ward 4B');
    expect(newer).toBeGreaterThan(0);
    expect(older).toBeGreaterThan(0);
    expect(newer).toBeLessThan(older);
  });
  it('ASK-14 a New Year\'s Eve note written in Los Angeles is not "in the past"; the "written" day shown stays the stored day in every zone (audit TZ1)', async () => {
    process.env.TZ = 'America/Los_Angeles';
    const root = vault('tz');
    add(root, 'Swim kit goes in the blue bag, pool day is Thursday.', '2026-11-19T07:50:00Z');
    await buildIndex(root, { ep });
    let seen = '';
    fake.answer = p => { seen = p; return `QUOTE [${numberOf(p, 'Swim kit')}]: Swim kit goes in the blue bag, pool day is Thursday\nANSWER: Thursday.`; };
    await ask(root, 'When is pool day?');
    expect(/\(([^)]*), written (\d{4}-\d{2}-\d{2})\)\nSwim kit/.exec(seen)?.[2]).toBe('2026-11-19');
    const r2 = vault('newyear');
    add(r2, 'Next board meeting is on 31 December 2026 at 23:59 in the office.', '2027-01-01T07:50:00Z');
    await buildIndex(r2, { ep });
    fake.answer = p => `QUOTE [${numberOf(p, 'board meeting')}]: Next board meeting is on 31 December 2026 at 23:59 in the office\nANSWER: 31 December 2026 at 23:59.`;
    const a = await ask(r2, 'When is the next board meeting?');
    expect(a.notFound, `held as: ${a.withheld ?? '-'}`).toBe(false);
    expect(a.answer).toContain('31 December 2026');
  });
});

describe('ASK-07 and ASK-09: the model server', () => {
  it('ASK-07 a server on another machine that is not allowed receives no request of any kind; the answer is the plain miss', async () => {
    const requests: string[] = [];
    const server = http.createServer((req, res) => { requests.push(`${req.method} ${req.url}`); req.resume(); res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(req.url === '/api/tags' ? JSON.stringify({ models: [{ name: 'mxbai-embed-large:latest' }, { name: 'granite4:tiny-h' }] }) : '{}'); });
    await new Promise<void>(r => server.listen(0, '127.0.0.1', () => r()));
    try {
      const remote: Endpoint = { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, local: false, remoteAllowed: false };
      const root = vault('remote');
      add(root, PLUMBER);
      await expect(buildIndex(root, { ep: remote })).rejects.toThrow(/not on this Mac/);
      const a = await ask(root, QUESTION, remote);
      expect(a.notFound).toBe(true);
      expect(a.answer).toBe(NOT_FOUND);
      await retrieve(root, QUESTION, { allow: () => true, ep: remote });
      expect(requests).toEqual([]);
      // The control: allowed, the same server is asked.
      await ask(root, QUESTION, { ...remote, remoteAllowed: true }).catch(() => null);
      expect(requests.length).toBeGreaterThan(0);
    } finally { server.closeAllConnections(); await new Promise<void>(r => server.close(() => r())); }
  });
  it('ASK-09 no embedding model installed: keywords answer, and the note says what is missing, not "not running"', async () => {
    const half = await startFakeOllama(['granite4:tiny-h']);
    try {
      const e: Endpoint = { url: half.url, local: true, remoteAllowed: false };
      const root = vault('noembed');
      add(root, PLUMBER);
      const a = await ask(root, QUESTION, e);
      expect(a.answer).toContain('Haverstock');
      expect(a.mode).toBe('keyword');
      expect(a.fallback).toMatch(/no embedding model is installed/);
      expect(a.fallback).not.toMatch(/not running/);
    } finally { await half.close(); }
  });
});

describe('ASK-08: locked while the model is thinking', () => {
  it('no answer text is delivered; unlocked again, the same question answers', async () => {
    const root = vault('lock');
    const pass = 'fix ask lock mid answer passphrase, long enough 8812';
    encryptVault(root, { keychain: false, passphrase: pass });
    add(root, PLUMBER);
    await buildIndex(root, { ep });
    fake.delay.chat = 600;
    const n = answerCalls();
    const settled = ask(root, QUESTION).then(a => ({ a, e: null as Error | null }), e => ({ a: null as Answer | null, e: e as Error }));
    expect(await until(() => answerCalls() - n >= 1, 5_000)).toBe(true);
    lock(root);
    const out = await settled;
    expect(out.a, `delivered: ${out.a?.answer}`).toBeNull();
    expect(out.e!.message).toMatch(/locked/i);
    expect(out.e!.message).not.toContain('Haverstock');
    expect(unlock(root, pass)).toBe(true);
    fake.delay.chat = 0;
    expect((await ask(root, QUESTION)).answer).toContain('Haverstock');
  });
});

describe('ASK-12 and ASK-13: the question and the mode setting', () => {
  it('ASK-12 a question over 500 characters is refused in words and nothing is sent to the model; 500 exactly is answered', async () => {
    const root = vault('long');
    add(root, PLUMBER);
    await buildIndex(root, { ep });
    const n = fake.received.length;
    const long = `${'Thank you so much for helping me with this, I really appreciate it. '.repeat(9)}${QUESTION}`;
    const refused = await ask(root, long);
    expect(refused.notFound).toBe(true);
    expect(refused.answer).toMatch(/longer than 500 characters; shorten it/);
    expect(refused.answer).not.toContain('Haverstock');
    expect(fake.received.length).toBe(n);
    const exact = `${'x'.repeat(MAX_QUESTION - QUESTION.length - 1)} ${QUESTION}`;
    expect(exact.length).toBe(500);
    await expect(ask(root, exact)).resolves.toMatchObject({ mode: expect.any(String) }); // 500 characters exactly is answered, not refused
  });
  it('ASK-13 unknown, empty or differently written mode names mean quote; the known names, trimmed and in any case, still choose', async () => {
    for (const v of ['', 'Quote', 'quote ', 'qoute', 'QUOTE', 'freee', 'free quote', undefined]) expect(answerMode(v), JSON.stringify(v)).toBe('quote');
    expect(answerMode('free')).toBe('free');
    expect(answerMode(' FREE ')).toBe('free');
    expect(answerMode('Free+Quote')).toBe('free+quote');
    const root = vault('mode');
    add(root, PLUMBER);
    await buildIndex(root, { ep });
    const QUOTE_SYSTEM = quoteSystem('owner').slice(0, 120);
    for (const value of ['', 'Quote', 'quote ', 'qoute', 'QUOTE']) {
      process.env.SHRUGBIT_ANSWER_MODE = value;
      let system = '';
      fake.answer = (_p, s) => { system = s; return NOT_FOUND; };
      await ask(root, QUESTION);
      expect(system, JSON.stringify(value)).toContain(QUOTE_SYSTEM);
    }
  });
});

describe('ASK-18 and ASK-19: the words search reads', () => {
  it('ASK-18 a profile line sharing only "is" and "my" with the question is not shown; one sharing a naming word is', async () => {
    const root = vault('stop');
    add(root, PLUMBER);
    await buildIndex(root, { ep });
    let prompt = '';
    fake.answer = p => { prompt = p; return NOT_FOUND; };
    resetInteractive();
    await askNotes(root, QUESTION, { allow: deviceScope(ep), audience: 'owner', ep, extra: [{ id: 'profile:style', title: 'style', text: '- My favourite colour is teal\n- How I like answers: short' }] });
    expect(prompt).toContain('Haverstock');
    expect(prompt).not.toMatch(/teal|How I like answers/);
    fake.answer = p => { prompt = p; return NOT_FOUND; };
    resetInteractive();
    await askNotes(root, 'What is my favourite colour?', { allow: deviceScope(ep), audience: 'owner', ep, extra: [{ id: 'profile:style', title: 'style', text: '- My favourite colour is teal\n- How I like answers: short' }] });
    expect(prompt).toContain('favourite colour is teal');
  });
  it('ASK-19 "appoint-" and "ment" on the next line are one word to search and to the model', async () => {
    const root = vault('scan');
    add(root, "Dr Abara's clinic is on Elm Road. The next appoint-\nment is on Thursday at 4:30, bring the insur-\nance card.");
    await buildIndex(root, { ep });
    resetInteractive();
    const got = await retrieve(root, 'when is the appointment?', { allow: deviceScope(ep), k: 5, floor: DEFAULT_FLOOR, ep });
    expect(got.hits.length).toBeGreaterThan(0);
    expect(got.hits.some(h => h.keywordRank !== null)).toBe(true);
    for (const h of got.hits) expect(h.chunk.text).not.toMatch(/\p{L}-\n\p{Ll}/u);
    expect(got.hits.map(h => h.chunk.text).join(' ')).toContain('appointment');
  });
});
