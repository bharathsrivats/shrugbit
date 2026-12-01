// Referee R-2 (2026-11-27): after a date jumped more than 30 days forward and was corrected, the steady clock (A-5) made the next
// connection delete every other app's renewal token for good, and tokens made meanwhile outlived a restart by the size of the jump.
// Now nothing is deleted or stamped by the steady clock: while it runs ahead the answer is a refusal, and a restart clears it.
// The date is moved for the whole process (Date.now replaced before the product modules load); a restart is a fresh module load.
import { describe, it, expect, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const real = Date.now.bind(Date);
let shift = 0;
afterEach(() => { vi.restoreAllMocks(); shift = 0; });
const DAY = 24 * 3600_000;

describe('R-2: a clock moved forward and back destroys no credential and revives nothing', () => {
  it('app A keeps its renewal token through app B connecting during the jump; B\'s tokens do not outlive a restart', async () => {
    vi.spyOn(Date, 'now').mockImplementation(() => real() + shift);
    vi.resetModules();
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-night-fwd-'));
    let o = await import('../../src/connect/oauth.js');
    const sc = await import('../../src/secure/steady-clock.js');
    const resource = 'https://h.example/mcp';
    const a = o.issueTokens('grant-a', 'client-a', resource, root);
    shift = 40 * DAY; sc.steadyNow(); // the date jumps 40 days forward and one request is served
    shift = 0; // the date is corrected
    const b = o.issueTokens('grant-b', 'client-b', resource, root); // app B connects: the sign-in file is written and pruned
    const stored = JSON.parse(fs.readFileSync(path.join(root, 'connect', 'oauth.json'), 'utf8'));
    expect(stored.tokens.length).toBe(4); // A's two and B's two: nothing deleted by the clock that ran ahead
    // Restart (fresh modules: the steady clock starts again from the real date).
    vi.resetModules();
    o = await import('../../src/connect/oauth.js');
    expect(o.tokenIsLive(a.refresh_token, root)).toBe(true);
    shift = 2 * 3600_000;
    expect(o.tokenIsLive(b.access_token, root)).toBe(false); // a one-hour key is dead two hours on
  });
});
