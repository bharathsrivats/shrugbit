// Night audit A-5 (2026-11-27): lifetimes on the phone door and in OAuth counted on the raw date, so a date set back revived what had
// expired. Now they use steadyNow (never behind what this process has seen). The date is moved with a stand-in for Date.now, installed
// before anything is made, the way a moved system date reaches every reader of Date.now.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { steadyNow, resetSteadyClock } from '../../src/secure/steady-clock.js';
import { createGrant } from '../../src/connect/grants.js';
import { askLinks, setAskLink } from '../../src/phone/ask-link.js';
import { Codes, issueTokens, tokenIsLive, grantForAccess, accessTokenInfo } from '../../src/connect/oauth.js';

const real = Date.now.bind(Date);
let shift = 0;
// The steady clock keeps the latest time this process has seen, so each test starts it afresh: otherwise a date one test moved forward
// would already be past the lifetimes the next test makes.
beforeEach(() => { resetSteadyClock(); });
afterEach(() => { vi.restoreAllMocks(); shift = 0; });
const moveTo = (ms: number) => { shift = ms; steadyNow(); }; // the process sees the date as it passes
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-night-clock-'));

describe('A-5: a date set back revives nothing', () => {
  it('an ask link past its 10 minutes stays dead when the date goes back a day or a year', () => {
    vi.spyOn(Date, 'now').mockImplementation(() => real() + shift);
    process.env.SHRUGBIT_HOME = root;
    const { grant } = createGrant({ vendor: 'Made-up Phone App', kinds: ['note'], shares: ['personal'], silos: ['work'], days: 30 } as any, root);
    setAskLink(true, root);
    const links = askLinks(root);
    links.setOrigin('https://shrugbit-zz9.tailaaaa.ts.net');
    const url = links.issue(root, grant, { areas: ['interests'], reason: 'made up', days: 7 }, false)!;
    const t = new URL(url).searchParams.get('t');
    expect(links.view(t)).not.toBeNull();
    moveTo(11 * 60_000);
    expect(links.view(t)).toBeNull();
    moveTo(-24 * 3600_000);
    expect(links.view(t)).toBeNull();
    moveTo(-365 * 24 * 3600_000);
    expect(links.view(t)).toBeNull();
  });

  it('an authorization code past its minute stays dead when the date goes back', () => {
    vi.spyOn(Date, 'now').mockImplementation(() => real() + shift);
    const codes = new Codes();
    const code = codes.issue({ clientId: 'c', clientName: 'n', redirectUri: 'https://x.example/cb', challenge: 'x', resource: 'https://h.example/mcp', preset: 'p' } as any);
    moveTo(2 * 24 * 3600_000); // well past the code's minute
    moveTo(-24 * 3600_000);
    expect(codes.redeem(code)).toBeNull();
  });

  it('an access token past its life stays dead when the date goes back', () => {
    vi.spyOn(Date, 'now').mockImplementation(() => real() + shift);
    const r2 = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-night-clock-tok-'));
    const resource = 'https://h.example/mcp';
    // Issued with the date at the latest time this process has seen: tokens are stamped from the raw date and checked by the steady one
    // (referee R-2), so the two must agree when the token is made.
    moveTo(3 * 24 * 3600_000);
    const tok = issueTokens('grant-1', 'client-1', resource, r2);
    expect(tokenIsLive(tok.access_token, r2)).toBe(true);
    moveTo(60 * 24 * 3600_000);
    expect(tokenIsLive(tok.access_token, r2)).toBe(false);
    moveTo(3 * 24 * 3600_000);
    expect(tokenIsLive(tok.access_token, r2)).toBe(false);
    expect(grantForAccess(tok.access_token, resource, r2)).toBeNull();
    expect(accessTokenInfo(tok.access_token, r2)).toBeNull();
  });
});
