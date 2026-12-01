// The clock steps back (a time server's correction, a manual change, a resumed virtual machine; the chaos cell "clock" in
// scripts/stress/chaos.ts moved it a year). Two places kept wall-clock times and misread the step (2026-10-27):
//  1. background work waited its full minute before every model step, because the five seconds after a question lay a
//     year in the future; now those times are on the monotonic clock;
//  2. an app's hourly limit kept counting calls stamped after "now" as recent for as long as the clock stayed behind, so
//     an app that had made 590 calls got 10 of 50 two hours later (scripts/stress/clock-ratelimit.ts); now a call stamped
//     in the future is forgotten.
// Each cell fails on the code before.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { interactive, resetInteractive, yieldToInteractive } from '../src/understand/ollama.js';
import { handleMcp, resetRateLimits, withinAskRate, withinRate } from '../src/connect/mcp.js';
import { addItem } from '../src/context/vault.js';
import { createGrant } from '../src/connect/grants.js';

const YEAR = 365 * 24 * 3_600_000;
const HOUR = 3_600_000;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

// The wall clock, moved by `offset` (the way the chaos harness moves the server's): Date.now() and new Date() both follow.
const RealDate = Date;
let offset = 0;
class Shifted extends RealDate {
  constructor(...a: unknown[]) { if (a.length === 0) super(RealDate.now() + offset); else super(...(a as [number])); }
  static override now(): number { return RealDate.now() + offset; }
}
const shiftClock = (by: number) => { offset = by; (globalThis as { Date: DateConstructor }).Date = Shifted as unknown as DateConstructor; };
afterEach(() => { offset = 0; (globalThis as { Date: DateConstructor }).Date = RealDate; resetInteractive(); resetRateLimits(); });

describe('background work stepping aside for a question, after the clock steps back', () => {
  it('waits only the five seconds after the question, not the whole wait limit', async () => {
    // A question was answered; the five seconds after it pass; then the clock steps back a year.
    await interactive(async () => undefined);
    await sleep(5_300);
    shiftClock(-YEAR);
    const t0 = performance.now();
    await yieldToInteractive(1_500);
    // Before: the five-second mark was a wall-clock time a year "ahead", so this waited the full 1.5 s (a minute in Shrugbit).
    expect(performance.now() - t0).toBeLessThan(500);
  }, 15_000);
});

describe('an app\'s hourly limit, after the clock steps back', () => {
  it('forgets calls stamped after now (the limit, and the questions limit)', () => {
    const T = RealDate.now();
    for (let i = 0; i < 600; i++) expect(withinRate('g1', T)).toBe(true);
    expect(withinRate('g1', T)).toBe(false);
    for (let i = 0; i < 120; i++) expect(withinAskRate('g1', T)).toBe(true);
    expect(withinAskRate('g1', T)).toBe(false);
    // Two hours later by a clock that stepped back a year: more than an hour has passed, so the app may call again.
    const later = T - YEAR + 2 * HOUR;
    expect(withinRate('g1', later)).toBe(true);
    expect(withinAskRate('g1', later)).toBe(true);
    // And the calls still count from then on: 599 more, then the limit.
    for (let i = 0; i < 599; i++) expect(withinRate('g1', later)).toBe(true);
    expect(withinRate('g1', later)).toBe(false);
  });

  it('through the connector: an app that made 590 calls gets all 50 two hours later, and all 50 a day later', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-clock-rate-'));
    try {
      addItem({ kind: 'note', text: 'I like short answers.', share: 'personal' }, root);
      const { grant } = createGrant({ vendor: 'Busy app', kinds: ['note'], shares: ['personal'], days: null }, root);
      const call = async () => { const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_offer', arguments: {} } }, { root, grant, surface: 'mcp-http' }) as { error?: { message: string } }; return !r.error; };
      let ok = 0;
      for (let i = 0; i < 590; i++) if (await call()) ok++;
      expect(ok).toBe(590);
      shiftClock(-YEAR + 2 * HOUR);
      let later = 0;
      for (let i = 0; i < 50; i++) if (await call()) later++;
      // Before: 10 of 50 (the 590 calls, stamped a year "ahead", stayed recent).
      expect(later).toBe(50);
      shiftClock(-YEAR + 26 * HOUR);
      let dayLater = 0;
      for (let i = 0; i < 50; i++) if (await call()) dayLater++;
      expect(dayLater).toBe(50);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  }, 60_000);
});
