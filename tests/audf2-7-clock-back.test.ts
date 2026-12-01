// AUDF2-7 (audit 2026-11-26): a clock set back brought an ended connection, or an area said yes to until a date, back to life, and
// the Recall view said "active" for a connection whose end date could not be read. Graded by what the app can do (a real request
// to the local app server) and by what the person's pages read, before and after the clock goes back.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import { addItem } from '../src/context/vault.js';
import { activeLeases, authenticate, createGrant, grantActive, grantSilos, loadGrants, setLeases } from '../src/connect/grants.js';
import { startMcpHttp } from '../src/connect/mcp-http.js';
import { resetRateLimits } from '../src/connect/mcp.js';
import { appendAccess } from '../src/connect/ledger.js';
import { deliveriesOf } from '../src/connect/recall.js';

const DAY = 86_400_000;
let root = '';
let server: http.Server | null = null;
let base = '';

beforeEach(async () => {
  resetRateLimits();
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-clockback-'));
  addItem({ kind: 'about', text: 'CLOCKBACK-7731: the planted line.', share: 'personal' }, root);
  const s = await startMcpHttp({ port: 0, root });
  server = s.server;
  base = `http://127.0.0.1:${s.port}/mcp`;
});
afterEach(async () => {
  vi.useRealTimers();
  await new Promise<void>(r => { if (!server) return r(); server.close(() => r()); (server as any).closeAllConnections?.(); });
  fs.rmSync(root, { recursive: true, force: true });
});

const ping = async (token: string) => (await fetch(base, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }) })).status;

describe('AUDF2-7: an end once seen stays ended', () => {
  it('a connection past its end date is refused, and stays refused when the clock is set back', async () => {
    const t0 = Date.now();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(t0);
    const { grant, token } = createGrant({ vendor: 'One day app', kinds: ['about'], shares: ['personal'], days: 1 }, root);
    expect(await ping(token)).toBe(200);
    vi.setSystemTime(t0 + 2 * DAY);
    expect(await ping(token)).toBe(401);
    // The clock goes back to before the end date.
    vi.setSystemTime(t0 + 60_000);
    expect.soft(await ping(token), 'request after the clock went back').toBe(401);
    expect.soft(grantActive(loadGrants(root).find(g => g.id === grant.id)!), 'grantActive after the clock went back').toBe(false);
  });

  it('a connections file copied back from before the end, with the clock set back: still refused (fix-c change 2, agreed by the maintainer 2026-11-26)', async () => {
    const t0 = Date.now();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(t0);
    const { grant: copied, token } = createGrant({ vendor: 'Copied back app', kinds: ['about'], shares: ['personal'], days: 1 }, root);
    const read = addItem({ kind: 'about', text: 'CLOCKBACK-3: read before the end.', share: 'personal' }, root);
    appendAccess({ grantId: copied.id, vendor: copied.vendor, surface: 'mcp-stdio', action: 'fetch', ids: [read.id], bytes: 10, outcome: 'ok' }, root);
    const file = path.join(root, 'grants.json');
    const before = fs.readFileSync(file, 'utf8');
    expect(await ping(token)).toBe(200);
    vi.setSystemTime(t0 + 2 * DAY);
    expect(await ping(token)).toBe(401);
    fs.writeFileSync(file, before);
    vi.setSystemTime(t0 + 60_000);
    expect(await ping(token), 'after the copy-back and the clock set back').toBe(401);
    // Recall calls it expired, not disconnected: this computer's list says how it ended (referee of fix-c 2d3aae6, Q1).
    expect.soft(deliveriesOf(read.id, { root }).deliveries.find(d => d.grantId === copied.id)?.status, 'Recall status').toBe('expired');
  });

  it('an area lent until a date, its end seen, then the connections file copied back and the clock set back: still closed; the other lent area and a new yes are not touched; an unreadable list lends no area', () => {
    const t0 = Date.now();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(t0);
    const { grant } = createGrant({ vendor: 'Copied back lease app', kinds: ['about'], shares: ['personal'], silos: ['style'], days: 30 }, root);
    setLeases(grant.id, () => [{ silo: 'work', until: new Date(t0 + 3_600_000).toISOString() }, { silo: 'shopping', until: new Date(t0 + 5 * 3_600_000).toISOString() }], root);
    const file = path.join(root, 'grants.json');
    const before = fs.readFileSync(file, 'utf8');
    const now = () => loadGrants(root).find(g => g.id === grant.id)!;
    expect(grantSilos(now())).toEqual(expect.arrayContaining(['work', 'shopping']));
    vi.setSystemTime(t0 + 2 * 3_600_000);
    expect(grantSilos(now())).not.toContain('work');
    fs.writeFileSync(file, before);
    vi.setSystemTime(t0 + 60_000);
    expect.soft(grantSilos(now()), 'work after the copy-back and the clock set back').not.toContain('work');
    expect.soft(grantSilos(now()), 'the other lent area').toContain('shopping');
    expect.soft(grantSilos(now()), 'the connection\'s own area').toContain('style');
    // A new yes for the same area, with its own date, is a new lease and opens it.
    setLeases(grant.id, g => [...(g.leases ?? []).filter(l => l.silo !== 'work'), { silo: 'work', until: new Date(t0 + 9 * 3_600_000).toISOString() }], root);
    expect.soft(grantSilos(now()), 'a new yes for work').toContain('work');
    // This computer's list cannot be read: no lent area is open; the connection's own area is (the token is refused anyway).
    const saved = process.env.SHRUGBIT_REVOKED_FILE;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-unreadable-areas-'));
    process.env.SHRUGBIT_REVOKED_FILE = dir;
    try {
      expect.soft(activeLeases(now()), 'lent areas with an unreadable list').toEqual([]);
    } finally { process.env.SHRUGBIT_REVOKED_FILE = saved; fs.rmSync(dir, { recursive: true, force: true }); }
  });

  it('the vault folder cannot be written when the end is seen: the end still goes on this computer\'s list, and a clock set back does not revive it (referee 2d3aae6, Q2)', () => {
    const t0 = Date.now();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(t0);
    const { token } = createGrant({ vendor: 'Read-only vault app', kinds: ['about'], shares: ['personal'], days: 1 }, root);
    expect(authenticate(token, root)).not.toBeNull();
    vi.setSystemTime(t0 + 2 * DAY);
    // The connections file and its folder read-only: the vault's copy of the end cannot be saved (the file is written in place, so the
    // folder alone is not enough).
    const grantsFile = path.join(root, 'grants.json');
    expect(fs.existsSync(grantsFile)).toBe(true);
    fs.chmodSync(grantsFile, 0o444);
    fs.chmodSync(root, 0o555);
    try {
      expect(authenticate(token, root), 'after the end, the vault read-only').toBeNull();
      expect(fs.readFileSync(grantsFile, 'utf8'), 'the vault copy has no record (the save failed)').not.toContain('"ended"');
    } finally { fs.chmodSync(root, 0o755); fs.chmodSync(grantsFile, 0o644); }
    // No read of the connections between here and the clock going back: a read with the clock still ahead would save the end itself.
    vi.setSystemTime(t0 + 60_000);
    expect(authenticate(token, root), 'after the clock set back').toBeNull();
  });

  it('an area said yes to until a date ends on it, and stays ended when the clock is set back', () => {
    const t0 = Date.now();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(t0);
    const { grant } = createGrant({ vendor: 'Lease app', kinds: ['about'], shares: ['personal'], silos: ['style'], days: 30 }, root);
    setLeases(grant.id, () => [{ silo: 'work', until: new Date(t0 + 3_600_000).toISOString() }], root);
    const now = () => loadGrants(root).find(g => g.id === grant.id)!;
    expect(grantSilos(now())).toContain('work');
    vi.setSystemTime(t0 + 2 * 3_600_000);
    expect(grantSilos(now())).not.toContain('work');
    vi.setSystemTime(t0 + 60_000);
    expect.soft(activeLeases(now()), 'leases after the clock went back').toEqual([]);
    expect.soft(grantSilos(now()), 'areas after the clock went back').not.toContain('work');
  });

  it('the Recall view says expired for a connection whose end date cannot be read, or whose end was seen before the clock went back', () => {
    const t0 = Date.now();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(t0);
    const note = addItem({ kind: 'about', text: 'CLOCKBACK-2: a second line.', share: 'personal' }, root);
    const bad = createGrant({ vendor: 'Unreadable end app', kinds: ['about'], shares: ['personal'], days: 30 }, root).grant;
    const short = createGrant({ vendor: 'Short app', kinds: ['about'], shares: ['personal'], days: 1 }, root).grant;
    for (const g of [bad, short]) appendAccess({ grantId: g.id, vendor: g.vendor, surface: 'mcp-stdio', action: 'fetch', ids: [note.id], bytes: 10, outcome: 'ok' }, root);
    const file = path.join(root, 'grants.json');
    fs.writeFileSync(file, JSON.stringify(loadGrants(root).map(g => (g.id === bad.id ? { ...g, expires: 'not a date' } : g))));
    const status = (id: string) => deliveriesOf(note.id, { root }).deliveries.find(d => d.grantId === id)?.status;
    expect.soft(status(bad.id), 'unreadable end date').toBe('expired');
    vi.setSystemTime(t0 + 2 * DAY);
    expect(status(short.id)).toBe('expired');
    vi.setSystemTime(t0 + 60_000);
    expect.soft(status(short.id), 'after the clock went back').toBe('expired');
    // No date later than the clock is shown: not the end date, and not the time Shrugbit saw the end, which was taken under the
    // clock that ran ahead (referee of fix-c 2d3aae6, Q6; this replaces the check of f5baf6a, which expected that time).
    const at = deliveriesOf(note.id, { root }).deliveries.find(d => d.grantId === short.id)?.statusAt ?? null;
    expect.soft(at, 'no date ahead of the clock').toBeNull();
    // Once the clock has passed the end date again, that date is shown.
    vi.setSystemTime(t0 + 3 * DAY);
    expect.soft(deliveriesOf(note.id, { root }).deliveries.find(d => d.grantId === short.id)?.statusAt, 'the end date, once passed').toBe(loadGrants(root).find(g => g.id === short.id)!.expires);
  });
});
