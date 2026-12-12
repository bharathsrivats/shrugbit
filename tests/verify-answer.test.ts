// The answer check that stands between the local model and an app, and the per-connection rate limit.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { verifyAnswer } from '../src/sentinel/verify.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { createGrant, authenticate } from '../src/connect/grants.js';
import { readAccess } from '../src/connect/ledger.js';

const EX = ['Maya moved to Lisbon in 2024 for a job at Feedzai.', 'The CEO of Nimbus is Ana Ruiz.'];

describe('answers must stand on the passages they cite', () => {
  it('a faithful paraphrase passes', () => {
    expect(verifyAnswer('Where does Maya live?', 'Maya lives in Lisbon.', EX).ok).toBe(true);
  });
  it('an invented number fails', () => {
    expect(verifyAnswer('When did Maya move?', 'Maya moved to Lisbon in 2023.', EX).ok).toBe(false);
  });
  it('an invented name fails', () => {
    expect(verifyAnswer('Where does Maya work?', 'Maya works at Stripe in Lisbon.', EX).ok).toBe(false);
  });
  it('a neighbouring fact does not answer a different relation', () => {
    expect(verifyAnswer('Who founded Nimbus?', 'Ana Ruiz founded Nimbus.', EX).ok).toBe(false);
  });
  it('a "who" answer must name someone', () => {
    expect(verifyAnswer('Who is the CEO of Nimbus?', 'The CEO is very experienced.', EX).ok).toBe(false);
    expect(verifyAnswer('Who is the CEO of Nimbus?', 'Ana Ruiz is the CEO of Nimbus.', EX).ok).toBe(true);
  });
  it('contact details and IDs not in the passages are caught as leaks', () => {
    const v = verifyAnswer('How do I reach Maya?', 'Email maya.r@example.com.', EX);
    expect(v.ok).toBe(false);
    expect(v.leaks.length).toBeGreaterThan(0);
    const w = verifyAnswer('How do I reach Maya?', 'Email maya.r@example.com.', ['Maya can be reached at maya.r@example.com.']);
    expect(w.leaks.length).toBe(0);
  });
});

describe('checks added after the second blind set (general forms, not its items)', () => {
  it('a weekday the notes never name fails; the right one passes', () => {
    const ex = ['The plumber comes Thursday morning to fix the leak.'];
    expect(verifyAnswer('When does the plumber come?', 'The plumber comes Tuesday morning [1].', ex).ok).toBe(false);
    expect(verifyAnswer('When does the plumber come?', 'Thursday morning [1].', ex).ok).toBe(true);
  });
  it('the same amount in another currency fails', () => {
    const ex = ['Dinner in Lisbon came to 84 euros for the two of us.'];
    expect(verifyAnswer('How much was dinner?', 'Dinner was $84 [1].', ex).ok).toBe(false);
    expect(verifyAnswer('How much was dinner?', 'Dinner was 84 euros [1].', ex).ok).toBe(true);
  });
  it('arithmetic and dates the notes support pass', () => {
    expect(verifyAnswer('How much for both flights?', 'The two flights came to $414.55 [1][2].', ['Booked SFO to Denver for $218.40.', 'Return flight came to $196.15.']).ok).toBe(true);
    expect(verifyAnswer('Renewals take 10 weeks. When must I send it?', 'Send it by December 23, 2026 [1].', ['Passport expires March 3, 2027.']).ok).toBe(true);
    expect(verifyAnswer('When did she move?', 'She moved in 2023 [1].', ['She moved to Lisbon in 2024.']).ok).toBe(false);
  });
});

describe('each connection is rate limited on its own', () => {
  it('the 601st request in an hour is refused and logged; another app is unaffected', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-rate-'));
    resetRateLimits();
    const a = createGrant({ vendor: 'Busy app', kinds: ['about'], shares: ['personal'] }, root);
    const b = createGrant({ vendor: 'Quiet app', kinds: ['about'], shares: ['personal'] }, root);
    const ga = authenticate(a.token, root);
    const gb = authenticate(b.token, root);
    const call = (grant: typeof ga, id: number) => handleMcp({ jsonrpc: '2.0', id, method: 'tools/list', params: {} }, { root, grant, surface: 'mcp-http' });
    for (let i = 0; i < 600; i++) {
      const r = await call(ga, i) as { error?: unknown };
      expect(r.error).toBeUndefined();
    }
    const over = await call(ga, 600) as { error?: { code: number; message: string } };
    expect(over.error?.code).toBe(-32000);
    expect(over.error?.message).toMatch(/Rate limit/);
    expect(((await call(gb, 1)) as { error?: unknown }).error).toBeUndefined();
    expect(readAccess(root).some(e => e.outcome === 'rate_limited' && e.grantId === a.grant.id)).toBe(true);
    resetRateLimits();
  });
});
