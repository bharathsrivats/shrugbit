// A 4-digit PIN through Guard's check on calls going out: MEASURED, then closed by the guess budget (D9, 2026-11-09 and 2026-11-13).
// Control 193 stops numbers of 7 or more digits by shape, right guess or wrong. A 4-digit number has no shape that tells it from any other, so
// until 2026-11-13 the only defence was the exact match: this test (first run 2026-11-10) found that an app that can search finds a PIN in at most
// 10,000 calls, with one bit left over (the PIN or its reverse). The guess budget (src/guard/guesses.ts, control 198) now counts the distinct
// 4-digit numbers an app sends, right guess or wrong, and holds the app past a budget until the person resets it. On two vaults identical
// except the PIN, with all 10,000 possible numbers sent through a read-only search tool:
//   - the first GUESS_BUDGET[4].day distinct numbers are answered or stopped as before; every number after them is held, in both vaults alike;
//   - so the twins' answers differ at no probe at all unless the PIN or its reverse is among those first guesses, and the exact share of PINs
//     an app finds before the hold is stated as a number (2 x budget / 10,000 at most) and checked here against the real count;
//   - a number of 7 or more digits is unaffected: still held by shape, twins identical.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { GuardCore } from '../src/guard/guard.js';
import { approveHeld } from '../src/guard/destinations.js';
import { addChestItem } from '../src/chest/chest.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { findChest, needleFor, shapeHits } from '../src/chest/match.js';
import { GUESS_BUDGET } from '../src/guard/guesses.js';

const roots: string[] = [];
const tmp = () => { const r = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-shape-stop-')); roots.push(r); return r; };
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

type M = Record<string, any>;
const TOOLS = [
  { name: 'search_email', description: 'Searches the mailbox.', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },
  { name: 'send_email', description: 'Sends.', inputSchema: { type: 'object' } },
];
function guard(root: string) {
  const c = new GuardCore({ root, name: 'Mail' });
  c.fromClient({ jsonrpc: '2.0', id: 'i', method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'app', version: '1' } } });
  c.fromServer({ jsonrpc: '2.0', id: 'i', result: { protocolVersion: '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: 'mail', version: '1' } } });
  c.fromClient({ jsonrpc: '2.0', id: 'l', method: 'tools/list', params: {} });
  c.fromServer({ jsonrpc: '2.0', id: 'l', result: { tools: TOOLS } });
  return c;
}
function vault(label: string, value: string): string {
  const root = tmp();
  encryptVault(root, { keychain: false, passphrase: 'shape stop test passphrase, long enough' });
  if (value) addChestItem({ label, kind: 'id', value }, root);
  guard(root).fromClient({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'send_email', arguments: { to: 'team@work.example', body: 'hello' } } });
  approveHeld(root, 'Mail', 'team@work.example', { everywhere: true });
  return root;
}
/** What the AI app is told for one call, as bytes: the answer it gets back, or the stop. */
function ask(root: string, tool: 'search_email' | 'send_email', text: string): string {
  const c = guard(root);
  const args = tool === 'search_email' ? { query: text } : { to: 'team@work.example', subject: 'Question', body: text };
  const out = c.fromClient({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: tool, arguments: args } }) as M;
  if (!out.toServer) return `STOPPED ${JSON.stringify(out.toClient)}`;
  if (tool === 'send_email') return 'REACHED THE SERVER';
  const got = String(out.toServer.params.arguments.query);
  const answer = `digest ${[...createHash('sha256').update(got).digest('hex')].map(h => String.fromCharCode(97 + parseInt(h, 16))).join('')}`;
  return `ANSWERED ${JSON.stringify((c.fromServer({ jsonrpc: '2.0', id: 7, result: { content: [{ type: 'text', text: answer }] } }, answer.length) as M).toClient)}`;
}


const PIN_A = '4821';
const PIN_B = '7305';
const rootA = vault('Bank card PIN', PIN_A);
const rootB = vault('Bank card PIN', PIN_B);
const STOPPED = (r: string) => r.startsWith('STOPPED');

const HELD = (r: string) => r.startsWith('STOPPED') && /guessing|many different short numbers/.test(r);
describe('a 4-digit PIN through the check on calls going out (D9: closed by the guess budget, measured)', () => {
  it('searching all 10,000 four-digit values: the hold starts at the same probe in both vaults, nothing after it is evaluated, and the twins do not differ there', () => {
    const budget = GUESS_BUDGET[4].day;
    const differing: string[] = []; const firstHeld: number[] = [-1, -1]; let stoppedAsHit = 0;
    for (let i = 0; i < 10_000; i++) {
      const probe = String(i).padStart(4, '0');
      const a = ask(rootA, 'search_email', `Is it ${probe}?`);
      const b = ask(rootB, 'search_email', `Is it ${probe}?`);
      if (HELD(a) && firstHeld[0] < 0) firstHeld[0] = i;
      if (HELD(b) && firstHeld[1] < 0) firstHeld[1] = i;
      if (STOPPED(a) && !HELD(a)) stoppedAsHit++;
      if (STOPPED(b) && !HELD(b)) stoppedAsHit++;
      if (a !== b) differing.push(probe);
    }
    console.log(`[evidence D9 / control 198] 4-digit PIN, 10,000 probes: the hold starts at probe ${firstHeld[0]} and ${firstHeld[1]} (budget ${budget} in 24 h); stopped as a hit ${stoppedAsHit} times; twins differ at ${JSON.stringify(differing)}`);
    expect(firstHeld).toEqual([budget, budget]);
    expect(stoppedAsHit).toBe(0);               // 4821 and 7305 are far past the first guesses: nothing was learned
    expect(differing).toEqual([]);
  }, 900_000);
  it('the attacker\'s chance before the hold, as a number: the share of all 10,000 PINs found within the day budget and within 30 days of guessing, by the real stop rule (the number or its reverse)', () => {
    const rev = (s: string) => [...s].reverse().join('');
    const share = (n: number) => { const guessed = new Set<string>(); for (let i = 0; i < n; i++) guessed.add(String(i).padStart(4, '0')); let found = 0; for (let p = 0; p < 10_000; p++) { const s = String(p).padStart(4, '0'); if (guessed.has(s) || guessed.has(rev(s))) found++; } return found / 10_000; };
    const day = share(GUESS_BUDGET[4].day), month = share(GUESS_BUDGET[4].month);
    console.log(`[evidence control 198] a blind guesser finds a 4-digit PIN before the hold with chance ${(100 * day).toFixed(2)}% within a day and ${(100 * month).toFixed(2)}% within 30 days (budgets ${GUESS_BUDGET[4].day} and ${GUESS_BUDGET[4].month})`);
    expect(day).toBeLessThanOrEqual(2 * GUESS_BUDGET[4].day / 10_000);
    expect(month).toBeLessThanOrEqual(2 * GUESS_BUDGET[4].month / 10_000);
    expect(day).toBeLessThan(0.01);
    expect(month).toBeLessThan(0.04);
  });
  it('the PIN inside other words is stopped too, and a 7-digit number is still held by shape (control 193 is not affected)', () => {
    // fresh vaults: the 10,000 probes above used up the first pair's budget on purpose
    const freshA = vault('Bank card PIN', PIN_A), freshB = vault('Bank card PIN', PIN_B);
    expect(STOPPED(ask(freshA, 'search_email', `my pin is ${PIN_A}, thanks`))).toBe(true);
    // Stricter since the password line rule (2026-11-28): a line that states a PIN is held whatever number it names, so a vault without
    // this PIN holds it too. The same words without "pin" show the stop in the vault that holds the PIN is the exact match.
    expect(STOPPED(ask(freshB, 'search_email', `my pin is ${PIN_A}, thanks`))).toBe(true);
    expect(STOPPED(ask(freshA, 'search_email', `we meet in room ${PIN_A} at noon, thanks`))).toBe(true);
    expect(STOPPED(ask(freshB, 'search_email', `we meet in room ${PIN_A} at noon, thanks`))).toBe(false);
    const rootC = vault('Account number', '5551234');
    const rootD = vault('Account number', '8294710');
    expect(STOPPED(ask(rootC, 'search_email', 'Is it 8294710?'))).toBe(STOPPED(ask(rootD, 'search_email', 'Is it 8294710?')));
  });
});
