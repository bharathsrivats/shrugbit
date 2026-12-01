// An opening on the standby server ends by itself (AUDF2-4, audit round 2, 2026-11-26). The key and the opened copy stayed in the
// server's memory after the end of the opening until some request happened to arrive, and a server clock set back made the opening
// last longer. Now a timer wipes both when the time is up, with nothing asked of the server, and the opening also ends once that much
// time has really passed, whatever the clock says. Made-up data only; an in-memory wire stands in for SSH.
import { describe, it, expect, afterAll, vi, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { addItem } from '../src/context/vault.js';
import { createGrant } from '../src/connect/grants.js';
import { KINDS } from '../src/context/doc.js';
import { addSlot, standbyOn, type StandbyWire } from '../src/standby/sync.js';
import { StandbyCore } from '../src/standby/core.js';

const KDF = { t: 1, m: 8192, p: 1 };
const PASS = 'standby opening end test passphrase';
const HOUR = 3600_000;
const dirs: string[] = [];
afterAll(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
afterEach(() => { vi.useRealTimers(); });
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

async function server() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-opening-end-')); dirs.push(dir);
  const root = path.join(dir, 'mac'), inDir = path.join(dir, 'in'), outDir = path.join(dir, 'out');
  const wire: StandbyWire = {
    async upload(n, d) { fs.mkdirSync(inDir, { recursive: true }); fs.writeFileSync(path.join(inDir, n), d); },
    async sha256(n) { return sha(fs.readFileSync(path.join(inDir, n))); },
    async rename(a, b) { fs.renameSync(path.join(inDir, a), path.join(inDir, b)); },
    async remove(n) { fs.rmSync(path.join(inDir, n), { force: true }); },
    async list() { try { return fs.readdirSync(inDir); } catch { return []; } },
    async downloadLog() { return null; },
    async rotateLog() { /* not used */ },
  };
  addItem({ kind: 'note', text: 'I like replies that are short and plain.', share: 'personal' }, root);
  const g = createGrant({ vendor: 'Example App', kinds: [...KINDS], shares: ['personal', 'public'] }, root).grant;
  const slot = addSlot(root, g.id, 'My AI app on my phone').id;
  await standbyOn(root, PASS, 'made-up-host', wire, new Date(), KDF);
  // The server's two clocks, moved by hand: the wall clock (can be set to anything) and the time that has really passed.
  const t = { wall: Date.now(), passed: 1000 };
  const core = new StandbyCore({ inDir, outDir, now: () => new Date(t.wall), passed: () => t.passed });
  const held = core as unknown as { key: Uint8Array | null; pack: unknown };
  const read = () => core.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_offer', arguments: {} } }, slot) as { result?: unknown; error?: { message: string } };
  return { core, held, read, t };
}

describe('an opening ends by itself', () => {
  it('when its time is up the key is wiped and the copy dropped, with nothing asked of the server', async () => {
    const s = await server();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    expect(s.core.unlock(PASS, 1)).toMatchObject({ ok: true });
    const key = s.held.key!;
    expect(key.some(b => b !== 0)).toBe(true);
    vi.advanceTimersByTime(HOUR - 1000);
    expect(s.held.key).not.toBeNull(); // the control: not before its time
    vi.advanceTimersByTime(1000);
    // Looked at in memory only: no request, no status call.
    expect(s.held.key).toBeNull();
    expect(s.held.pack).toBeNull();
    expect(key.every(b => b === 0)).toBe(true);
  }, 60_000);

  it('a server clock set back does not make it last longer: closed once the hour has really passed', async () => {
    const s = await server();
    expect(s.core.unlock(PASS, 1)).toMatchObject({ ok: true });
    s.t.wall -= 5 * HOUR; // the clock is set back
    s.t.passed += HOUR - 1000;
    expect(s.read().error).toBeUndefined(); // the control: still inside the real hour
    s.t.passed += 1000;
    expect(s.read().error?.message).toMatch(/locked/i);
    expect(s.held.key).toBeNull();
  }, 60_000);

  it('a clock that moves forward past the end still closes it, though less time has passed (a machine that slept)', async () => {
    const s = await server();
    expect(s.core.unlock(PASS, 1)).toMatchObject({ ok: true });
    s.t.wall += HOUR;
    expect(s.core.isOpen()).toBe(false);
    expect(s.held.key).toBeNull();
  }, 60_000);

  it('the timer of an opening that was closed does not end the next one early', async () => {
    const s = await server();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    expect(s.core.unlock(PASS, 1)).toMatchObject({ ok: true });
    vi.advanceTimersByTime(HOUR / 2);
    s.core.lock();
    expect(s.core.unlock(PASS, 2)).toMatchObject({ ok: true });
    vi.advanceTimersByTime(HOUR); // past the first opening's end
    expect(s.held.key).not.toBeNull();
    vi.advanceTimersByTime(HOUR);
    expect(s.held.key).toBeNull();
  }, 60_000);

  it('after a sleep that carried past the end (the wall clock moved, no time ran), it is wiped within a minute, nothing asked', async () => {
    const s = await server();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    expect(s.core.unlock(PASS, 1)).toMatchObject({ ok: true });
    vi.advanceTimersByTime(60_000);
    expect(s.held.key).not.toBeNull(); // the control: still inside the opening
    s.t.wall += 2 * HOUR; // the machine slept
    vi.advanceTimersByTime(60_000);
    expect(s.held.key).toBeNull();
    expect(s.held.pack).toBeNull();
  }, 60_000);

  it('with the real clocks (nothing injected) the timer is set and does not keep the process alive', async () => {
    const set = vi.spyOn(globalThis, 'setTimeout');
    const s = await server();
    expect(s.core.unlock(PASS, 12)).toMatchObject({ ok: true });
    const i = set.mock.calls.findIndex(c => c[1] === 12 * HOUR);
    expect(i).toBeGreaterThanOrEqual(0);
    expect((set.mock.results[i].value as NodeJS.Timeout).hasRef()).toBe(false);
    s.core.lock(); set.mockRestore();
  }, 60_000);
});
