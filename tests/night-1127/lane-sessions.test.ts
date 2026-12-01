// Night audit A-6 (2026-11-27): one connected app could push every other connection's soft-lane session out of the shared table
// (2000 in all, oldest dropped). Now each connection keeps at most LANE_SESSIONS_PER_CONNECTION and can push out only its own.
import { describe, it, expect } from 'vitest';
import { LaneSessions, LANE_SESSIONS_PER_CONNECTION } from '../../src/connect/lanes.js';

describe('A-6: one connection cannot evict another connection\'s lane sessions', () => {
  it('2001 new sessions by one connection leave the victim\'s session live, as in the audit\'s probe', () => {
    const t = new LaneSessions();
    t.create('victim-session', 'victim-grant');
    for (let i = 0; i < 2001; i++) t.create(`other-${i}`, 'other-grant');
    expect(t.get('victim-session', 'victim-grant')).not.toBeNull();
  });

  it('the flooding connection keeps only its newest sessions, never more than its cap; a used one counts as newest', () => {
    const t = new LaneSessions();
    t.create('keep-me', 'g');
    for (let i = 0; i < LANE_SESSIONS_PER_CONNECTION - 1; i++) t.create(`s-${i}`, 'g');
    expect(t.get('keep-me', 'g')).not.toBeNull(); // used: now the most recent
    t.create('one-more', 'g');
    expect(t.get('s-0', 'g')).toBeNull(); // least recently used of this connection went
    expect(t.get('keep-me', 'g')).not.toBeNull();
    let live = 0;
    for (let i = 0; i < LANE_SESSIONS_PER_CONNECTION - 1; i++) if (t.get(`s-${i}`, 'g')) live++;
    expect(live + 2).toBe(LANE_SESSIONS_PER_CONNECTION);
  });

  it('a session is still bound to its own connection, and the overall cap still holds', () => {
    const t = new LaneSessions(100);
    const s = t.create('x', 'a');
    expect(t.get('x', 'b')).toBeNull();
    expect(t.get('x', 'a')).toBe(s);
    for (let g = 0; g < 10; g++) for (let i = 0; i < 20; i++) t.create(`${g}-${i}`, `grant-${g}`);
    let n = 0;
    for (let g = 0; g < 10; g++) for (let i = 0; i < 20; i++) if (t.get(`${g}-${i}`, `grant-${g}`)) n++;
    expect(n).toBeLessThanOrEqual(100);
  });
});
