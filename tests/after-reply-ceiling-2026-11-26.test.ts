// Referee of 4657847 (2026-11-26): a model answer whose body stalls held its question for ever; a question whose reply never settled was
// never checked; a full queue dropped a question with no record. Made-up vaults, loopback stub servers, no Keychain.
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { addItem } from '../src/context/vault.js';
import { addChestItem, noteAppQuestion, settleAppQuestions, flushAppQuestions, ASKED_CEILING_MS, ASKED_SETTLE_MS } from '../src/chest/chest.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { readChain } from '../src/sentinel/chain.js';
import { sentinelPaths } from '../src/sentinel/state.js';
import { chat, embed, interactive } from '../src/understand/ollama.js';

const roots: string[] = [];
// The question queue and its one timer belong to the process. Each test starts with both empty: a real timer an earlier test left armed
// would keep a test with a faked clock from arming its own. flushAppQuestions takes every queued question and clears the timer.
beforeEach(() => { flushAppQuestions(); });
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
function vault(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-ceiling-')); roots.push(root);
  addItem({ kind: 'note', text: 'Ordinary note about the allotment.', share: 'personal' }, root);
  encryptVault(root, { keychain: false, passphrase: 'ceiling test passphrase, long enough' });
  addChestItem({ label: 'Account', kind: 'account', value: '482916375' }, root);
  return root;
}
const records = (root: string) => readChain(sentinelPaths(root).egress).entries.filter(e => e.type === 'chest-question').map(e => e.data as { checked: number; found: unknown[]; unchecked?: number });

describe('a model answer that stalls mid-body ends inside its time limit', () => {
  for (const which of ['chat', 'embed'] as const) {
    it(which, async () => {
      const srv = http.createServer((_req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.write('{"message":{"content":"par'); });
      await new Promise<void>(r => srv.listen(0, '127.0.0.1', () => r()));
      const ep = { url: `http://127.0.0.1:${(srv.address() as { port: number }).port}` } as never;
      const t0 = Date.now();
      const p = interactive(() => (which === 'chat' ? chat('m', [{ role: 'user', content: 'hi' }], { timeoutMs: 1500 }, ep) : embed('m', ['hi'], ep)), { budgetMs: 2000 })
        .then(() => 'resolved', (e: Error) => `rejected ${e.constructor.name}`);
      const out = await Promise.race([p, new Promise(r => setTimeout(() => r('still pending'), 6000))]);
      srv.closeAllConnections(); srv.close();
      expect(out).toBe('rejected ModelTimeout');
      expect(Date.now() - t0).toBeLessThan(4000);
    }, 15_000);
  }
});

describe('no question stays unchecked', () => {
  it('a reply that never settles: the question is checked by the ceiling, and its late reply is refused', async () => {
    const root = vault();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    let replied: () => boolean;
    try {
      replied = noteAppQuestion(root, 'an app', 'is my account number 482916375 still on file?');
      await vi.advanceTimersByTimeAsync(ASKED_CEILING_MS + 1000);
      for (let i = 0; i < 50 && !records(root).length; i++) await vi.advanceTimersByTimeAsync(20);
    } finally { vi.useRealTimers(); }
    for (let i = 0; i < 100 && !records(root).length; i++) await new Promise(r => setTimeout(r, 20));
    expect(records(root).reduce((n, d) => n + d.found.length, 0)).toBe(1);
    expect(replied!()).toBe(true);
  }, 30_000);
  it('a full queue checks the oldest replied questions instead of dropping one', async () => {
    const root = vault();
    await settleAppQuestions();
    for (let i = 0; i < 256; i++) noteAppQuestion(root, 'an app', `ordinary question ${i}`)();
    noteAppQuestion(root, 'an app', 'is my account number 482916375 still on file?')();
    for (let i = 0; i < 400 && records(root).reduce((n, d) => n + d.checked, 0) < 257; i++) await new Promise(r => setTimeout(r, 20));
    await settleAppQuestions();
    expect(records(root).reduce((n, d) => n + d.checked, 0)).toBe(257);
    expect(records(root).reduce((n, d) => n + d.found.length, 0)).toBe(1);
  }, 30_000);
  it('a full queue with nothing replied records how many went unchecked', async () => {
    const root = vault();
    await settleAppQuestions();
    const pending: Array<() => boolean> = [];
    for (let i = 0; i < 512; i++) pending.push(noteAppQuestion(root, 'an app', `waiting question ${i}`));
    pending.push(noteAppQuestion(root, 'an app', 'one more waiting question'));
    expect(records(root).reduce((n, d) => n + (d.unchecked ?? 0), 0)).toBeGreaterThanOrEqual(1);
    for (const p of pending) p();
    await settleAppQuestions();
  }, 60_000);
});

// Audit C of 9e56139 (2026-11-26): each repeat of a queued question raised its shared ceiling, and a repeat asked before the delay ran out
// kept its shared reply count above zero, so a question asked again every few seconds was never checked. Fails on 9e56139: no record.
// Only the clock is faked; each second the test makes the call the module's own timer makes (settleAppQuestions(now - delay, now)), so the
// result does not depend on a timer another test left armed.
describe('repeating a question never postpones its check for ever', () => {
  const Q = 'is my account number 482916375 still on file?';
  const tick = () => settleAppQuestions(Date.now() - ASKED_SETTLE_MS, Date.now());
  it('asked again every 10 s for 5 minutes, each reply sent before the next: checked within the bound from the first asking', async () => {
    const root = vault();
    await settleAppQuestions();
    const found = () => records(root).reduce((n, d) => n + d.found.length, 0);
    vi.useFakeTimers({ toFake: ['Date'] });
    const t0 = Date.now();
    let firstAt = Infinity;
    const late: boolean[] = [];
    try {
      let replied = noteAppQuestion(root, 'an app', Q);
      for (let i = 0; i < 30; i++) {
        for (let j = 0; j < 10; j++) {
          vi.setSystemTime(Date.now() + 1000);
          await tick();
          if (firstAt === Infinity && found() > 0) firstAt = Date.now() - t0;
        }
        late.push(replied()); // this ask's reply is sent now, 10 s after it was asked: never refused
        replied = noteAppQuestion(root, 'an app', Q);
      }
      late.push(replied());
    } finally { vi.useRealTimers(); }
    await settleAppQuestions();
    expect(found(), 'the repeated question was checked').toBeGreaterThan(0);
    // The bound: the join window plus the ceiling, from the first asking.
    expect(firstAt, 'checked by askedAt + join window + ceiling').toBeLessThanOrEqual(ASKED_SETTLE_MS + ASKED_CEILING_MS);
    expect(late.every(x => x === false), 'no reply of a repeat was refused').toBe(true);
  }, 60_000);
  it('a repeat inside the window still waits for its own reply: no check while that reply can be sent, and the reply is not refused', async () => {
    const root = vault();
    await settleAppQuestions();
    vi.useFakeTimers({ toFake: ['Date'] });
    let second = false;
    let before = -1;
    try {
      const a = noteAppQuestion(root, 'an app', Q);
      vi.setSystemTime(Date.now() + 5000);
      const b = noteAppQuestion(root, 'an app', Q);
      vi.setSystemTime(Date.now() + 1000);
      expect(a()).toBe(false);
      for (let j = 0; j < 30; j++) { vi.setSystemTime(Date.now() + 1000); await tick(); }
      before = records(root).length; // 36 s in: the first reply went 30 s ago, the second is still being made (its ceiling is at 65 s)
      second = b();
    } finally { vi.useRealTimers(); }
    expect(before).toBe(0);
    expect(second).toBe(false);
    await settleAppQuestions();
    expect(records(root).reduce((n, d) => n + d.found.length, 0)).toBe(1);
  }, 30_000);
});
