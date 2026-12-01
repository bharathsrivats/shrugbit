import { describe, it, expect } from 'vitest';
import { grantActive, laneIntact, type Grant } from '../src/connect/grants.js';

// Pure checks of grantActive and laneIntact, with no server and no vault (referee survivors TEST-LANE and TEST-H2H3, 2026-11-22).
// Removing the laneIntact line from grantActive left 143 tests green: a lane grant with damaged lane fields was active again, which is
// the 2026-10-30 red-team finding "one read every lane's part at /mcp". A grant is built by hand here, so a damaged shape is exact.
const NOW = new Date('2026-11-22T09:00:00.000Z');
const grant = (over: Record<string, unknown> = {}): Grant => ({ id: 'g1', vendor: 'Test app', revoked: false, paused: false, expires: null, ...over }) as unknown as Grant;

describe('a lane grant with damaged lane fields reads nothing (S: lanes)', () => {
  // Static titles (the conformance map finds a test by its exact title, so none is built from a template).
  it('a work-lane connection that names the shopping lane is not active, and laneIntact says so', () => {
    const f = { preset: 'lane:work', lane: 'shopping' };
    expect(laneIntact(grant(f) as Pick<Grant, 'preset' | 'lane' | 'lanes'>)).toBe(false);
    expect(grantActive(grant(f), NOW)).toBe(false);
  });
  it('a soft lanes connection with a single lane is not active', () => {
    const f = { preset: 'lanes', lanes: ['work'] };
    expect(laneIntact(grant(f) as Pick<Grant, 'preset' | 'lane' | 'lanes'>)).toBe(false);
    expect(grantActive(grant(f), NOW)).toBe(false);
  });
  it('a soft lanes connection with an unknown lane id is not active', () => {
    const f = { preset: 'lanes', lanes: ['work', 'nope'] };
    expect(laneIntact(grant(f) as Pick<Grant, 'preset' | 'lane' | 'lanes'>)).toBe(false);
    expect(grantActive(grant(f), NOW)).toBe(false);
  });
  it('a hard lane with a lane id this code does not know is not active', () => {
    const f = { preset: 'lane:work', lane: 'not-a-lane' };
    expect(laneIntact(grant(f) as Pick<Grant, 'preset' | 'lane' | 'lanes'>)).toBe(false);
    expect(grantActive(grant(f), NOW)).toBe(false);
  });
  it('intact lane grants and grants with no lane are active (the check is not a general switch-off)', () => {
    expect(grantActive(grant({ preset: 'lane:work', lane: 'work' }), NOW)).toBe(true);
    expect(grantActive(grant({ preset: 'lanes', lanes: ['work', 'health'] }), NOW)).toBe(true);
    expect(grantActive(grant(), NOW)).toBe(true);
  });
});

describe('a revoked or paused connection is not active (grantActive itself, not a deeper layer)', () => {
  // The restore fix also refuses a revoked token through a list outside the vault, so a test that only sends a revoked token to the
  // server passes even with this check removed (recorded mutation S4-7 survived, 2026-11-22): the check is asserted here directly.
  it('a revoked connection is not active, and a paused one is not active', () => {
    expect(grantActive(grant({ revoked: true }), NOW)).toBe(false);
    expect(grantActive(grant({ paused: true }), NOW)).toBe(false);
    expect(grantActive(grant({ revoked: false, paused: false }), NOW)).toBe(true);
  });
});

describe('a connection ends at its end time, not after it (grantActive expiry boundary)', () => {
  it('a connection whose end time is exactly now is not active; one millisecond later it is', () => {
    expect(grantActive(grant({ expires: NOW.toISOString() }), NOW)).toBe(false);
    expect(grantActive(grant({ expires: new Date(NOW.getTime() + 1).toISOString() }), NOW)).toBe(true);
    expect(grantActive(grant({ expires: new Date(NOW.getTime() - 1).toISOString() }), NOW)).toBe(false);
  });
  it('an end time that cannot be read counts as passed', () => {
    expect(grantActive(grant({ expires: 'not a date' }), NOW)).toBe(false);
  });
});
