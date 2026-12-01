// r3 A-1 (2026-11-28): a standby log this Mac cannot take back (over the cap, or a pull that fails) stopped the copy, so what the person
// took out stayed readable in the old copy for up to 30 days; and a connection past its limit could fill the log with refusal lines.
// Now the copy never waits on the log, the failure is said on every page, and refusals are folded. Made-up data, an in-memory wire.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { addItem } from '../src/context/vault.js';
import { createGrant } from '../src/connect/grants.js';
import { KINDS } from '../src/context/doc.js';
import { SILOS } from '../src/context/silo.js';
import { addSlot, MAX_LOG_BYTES, packKey, pullLog, removeSlot, standbyOn, standbySendTrouble, startStandbySync, type StandbyWire } from '../src/standby/sync.js';
import { StandbyCore } from '../src/standby/core.js';
import { LOG_FILE } from '../src/standby/log.js';
import { openLogLine } from '../src/standby/seal.js';

const KDF = { t: 1, m: 8192, p: 1 };
const PASS = 'standby log cap passphrase words';
const sha = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');
const dirs: string[] = [];
afterAll(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

async function world() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-cap-mac-'));
  const server = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-cap-srv-'));
  dirs.push(root, server);
  const inDir = path.join(server, 'standby'); const outDir = path.join(server, 'standby-log');
  const clock = { t: Date.parse('2026-11-20T09:00:00Z') };
  const now = () => new Date(clock.t);
  const log = { fn: null as null | (() => string | null) };
  const wire: StandbyWire = {
    async upload(n, d) { fs.mkdirSync(inDir, { recursive: true }); fs.writeFileSync(path.join(inDir, n), d); },
    async sha256(n) { return sha(fs.readFileSync(path.join(inDir, n))); },
    async rename(a, b) { fs.renameSync(path.join(inDir, a), path.join(inDir, b)); },
    async remove(n) { fs.rmSync(path.join(inDir, n), { force: true }); },
    async list() { try { return fs.readdirSync(inDir); } catch { return []; } },
    async downloadLog(n) { if (log.fn) return log.fn(); try { return fs.readFileSync(path.join(outDir, n), 'utf8'); } catch { return null; } },
    async rotateLog() { /* not used */ },
  };
  addItem({ kind: 'note', text: 'First made-up note.', share: 'personal' }, root);
  const a = createGrant({ vendor: 'Example App', kinds: [...KINDS], shares: ['personal'], silos: [...SILOS] }, root).grant;
  const slot = addSlot(root, a.id, 'My app', now()).id;
  await standbyOn(root, PASS, 'shrugbit-cap-test', wire, now(), KDF);
  return { root, inDir, outDir, clock, now, wire, log, slot };
}
type W = Awaited<ReturnType<typeof world>>;
const until = async (ok: () => boolean, ms = 15_000) => { const end = Date.now() + ms; while (Date.now() < end) { if (ok()) return true; await new Promise(r => setTimeout(r, 25)); } return ok(); };
const copies = (w: W) => fs.readdirSync(w.inDir).filter(n => n.endsWith('.sbp')).sort().join();

describe('a log that cannot be taken back never stops the copy', () => {
  for (const [name, fn] of [
    ['a pull that throws (over the cap)', () => { throw new Error('The server\'s log is larger than this Mac takes back. Nothing was imported.'); }],
    ['an over-size log on any wire', () => 'x'.repeat(MAX_LOG_BYTES + 1)],
  ] as Array<[string, () => string | null]>) {
    it(name, async () => {
      const w = await world();
      w.log.fn = fn;
      // The person ends a connection: the copy that still carries it must be replaced.
      removeSlot(w.root, w.slot);
      const before = copies(w);
      const sync = startStandbySync(w.root, () => w.wire, { now: w.now, every: 25, revokeEvery: 3_600_000 });
      try {
        expect(await until(() => copies(w) !== before), 'a fresh copy must reach the server').toBe(true);
        expect(await until(() => !!standbySendTrouble(w.root, w.now())), 'the person is told').toBe(true);
        expect(standbySendTrouble(w.root, w.now())).toMatch(/log of reads is failing/);
        // Once the log comes back, the mark goes.
        w.log.fn = null;
        expect(await until(() => standbySendTrouble(w.root, w.now()) === null)).toBe(true);
      } finally { sync.stop(); await new Promise(r => setTimeout(r, 200)); }
    }, 180_000);
  }
});

describe('refusals are folded', () => {
  it('a flood past the limit writes a few lines a minute, with the count, and the Mac takes them back', async () => {
    const w = await world();
    const core = new StandbyCore({ inDir: w.inDir, outDir: w.outDir, now: w.now });
    expect(core.unlock(PASS, 8)).toMatchObject({ ok: true });
    const call = () => core.handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, w.slot) as { error?: { message: string } };
    (core as unknown as { hits: Map<string, number[]> }).hits.set(w.slot, Array.from({ length: 600 }, () => w.clock.t)); // its hour is used up
    const key = packKey(w.root)!;
    const lines = () => { try { return fs.readFileSync(path.join(w.outDir, LOG_FILE), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(openLogLine(key, l)!).data as { outcome: string; detail?: string }); } catch { return []; } };
    for (let i = 0; i < 200; i++) expect(call().error?.message).toMatch(/Rate limit/);
    expect(lines().filter(l => l.outcome === 'rate_limited').length).toBeLessThanOrEqual(3);
    w.clock.t += 61_000;
    call();
    expect(lines().at(-1)!.detail).toBe('and 197 more refused, counted and not listed');
    for (let i = 0; i < 12; i++) call();
    const n = lines().length;
    core.lock(); // closing writes what was only counted
    expect(lines().length).toBe(n + 1);
    expect(lines().at(-1)!.detail).toBe('and 10 more refused, counted and not listed');
    const r = await pullLog(w.root, w.wire);
    expect(r).toMatchObject({ ok: true, imported: lines().length });
  }, 120_000);
  it('an ended connection that keeps asking writes a bounded number of lines too', async () => {
    const w = await world();
    const core = new StandbyCore({ inDir: w.inDir, outDir: w.outDir, now: w.now });
    expect(core.unlock(PASS, 8)).toMatchObject({ ok: true });
    for (let i = 0; i < 100; i++) core.refuseEnded('sb_madeupmadeup');
    expect(fs.readFileSync(path.join(w.outDir, LOG_FILE), 'utf8').split('\n').filter(Boolean).length).toBeLessThanOrEqual(3);
    core.lock();
  }, 120_000);
});
