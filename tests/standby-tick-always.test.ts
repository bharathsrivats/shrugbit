// The standby tick on this Mac (AUD21-20, army round 1, 2026-11-21). It was started only if standby was on when Shrugbit started
// (and that check threw on a locked vault), so standby set up later, or a removal or panic made meanwhile, waited for a restart of
// Shrugbit before the person's server heard of it. Now `shrugbit serve` always starts it and every tick reads the settings afresh;
// before standby is set up a tick does nothing and builds no connection (rule 6: nothing starts a call to the server on its own).
// Graded on what the standby server answers. Made-up data; an in-memory wire stands in for SSH; real timers, short intervals.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { addItem } from '../src/context/vault.js';
import { createGrant } from '../src/connect/grants.js';
import { KINDS } from '../src/context/doc.js';
import { SILOS } from '../src/context/silo.js';
import { addSlot, loadStandby, removeSlot, saveStandby, standbyOn, standbySetUp, startStandbyHere, type StandbyWire } from '../src/standby/sync.js';
import { ENDED_TEXT, StandbyCore } from '../src/standby/core.js';

const KDF = { t: 1, m: 8192, p: 1 };
const PASS = 'standby tick always test passphrase';
const made: string[] = [];
afterAll(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const until = async (ok: () => boolean, ms: number) => { const end = Date.now() + ms; while (Date.now() < end) { if (ok()) return true; await new Promise(r => setTimeout(r, 25)); } return ok(); };

function world() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-tick-always-')); made.push(dir);
  const root = path.join(dir, 'mac');
  const inDir = path.join(dir, 'server', 'backups', 'standby');
  const outDir = path.join(dir, 'server', 'backups', 'standby-log');
  let built = 0;
  const wire: StandbyWire = {
    async upload(n, d) { fs.mkdirSync(inDir, { recursive: true }); fs.writeFileSync(path.join(inDir, n), d); },
    async sha256(n) { return sha(fs.readFileSync(path.join(inDir, n))); },
    async rename(a, b) { fs.renameSync(path.join(inDir, a), path.join(inDir, b)); },
    async remove(n) { fs.rmSync(path.join(inDir, n), { force: true }); },
    async list() { try { return fs.readdirSync(inDir); } catch { return []; } },
    async downloadLog() { return null; },
    async rotateLog() { /* not used */ },
  };
  addItem({ kind: 'note', text: 'Made-up note for the tick test.', share: 'personal' }, root);
  return { root, inDir, outDir, wire, factory: () => { built++; return wire; }, built: () => built };
}

describe('the standby tick runs from the start of Shrugbit and reads the settings each time (AUD21-20)', () => {
  it('before standby is set up, ticks do nothing and build no connection', async () => {
    const w = world();
    const t = startStandbyHere(w.root, w.factory, { revokeEvery: 40, every: 60 });
    try {
      await new Promise(r => setTimeout(r, 400));
      await t.tickNow();
      expect(w.built()).toBe(0);
      expect(standbySetUp(w.root)).toBe(false); // and it wrote no standby settings of its own
      expect(t.lastError()).toBeNull();
    } finally { t.stop(); }
  });
  it('standby set up after the tick started: a removal reaches the server by the next tick, without a restart', async () => {
    const w = world();
    const t = startStandbyHere(w.root, w.factory, { revokeEvery: 100, every: 3_600_000 }); // as `shrugbit serve` starts it, before standby exists
    try {
      const g = createGrant({ vendor: 'Example App', kinds: [...KINDS], shares: ['personal'], silos: [...SILOS] }, w.root).grant;
      const slot = addSlot(w.root, g.id, 'My AI app on my phone').id;
      await standbyOn(w.root, PASS, 'shrugbit-vault-test', w.wire, new Date(), KDF); // typed in another terminal
      const core = new StandbyCore({ inDir: w.inDir, outDir: w.outDir });
      expect(core.unlock(PASS, 8)).toMatchObject({ ok: true });
      const get = () => core.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_offer', arguments: {} } }, slot) as { result?: { isError?: boolean }; error?: { message: string } };
      expect(get().result?.isError).toBeUndefined(); // the control: it reads
      removeSlot(w.root, slot); // ended on this Mac; the running tick must tell the server
      expect(await until(() => get().error?.message === ENDED_TEXT, 90_000)).toBe(true);
      expect(t.lastError()).toBeNull();
      core.lock();
    } finally { t.stop(); }
  }, 180_000);
  it('standby set up and then turned off, with nothing to tell: no tick builds a connection or touches the server (AUD21-27)', async () => {
    const w = world();
    const g = createGrant({ vendor: 'Example App', kinds: [...KINDS], shares: ['personal'], silos: [...SILOS] }, w.root).grant;
    addSlot(w.root, g.id, 'My AI app on my phone');
    await standbyOn(w.root, PASS, 'shrugbit-vault-test', w.wire, new Date(), KDF);
    // Turned off and fully told: nothing pending (what `shrugbit standby off` leaves after the server answered).
    saveStandby(w.root, { ...loadStandby(w.root), on: false, slots: [], paused: [], revokePending: false, copyPending: false });
    expect(standbySetUp(w.root)).toBe(true); // the control: it was set up, so the tick is not idle for that reason
    const calls: string[] = [];
    const trap = (n: string) => async (): Promise<never> => { calls.push(n); throw new Error(`the server was touched: ${n}`); };
    const stub: StandbyWire = { upload: trap('upload'), sha256: trap('sha256'), rename: trap('rename'), remove: trap('remove'), list: trap('list'), downloadLog: trap('downloadLog'), rotateLog: trap('rotateLog') };
    let built = 0;
    const t = startStandbyHere(w.root, () => { built++; return stub; }, { revokeEvery: 30, every: 30 }); // both ticks fast, so the pack tick runs many times
    try {
      await new Promise(r => setTimeout(r, 500));
      await t.tickNow();
      expect(built).toBe(0);
      expect(calls).toEqual([]);
      expect(t.lastError()).toBeNull();
    } finally { t.stop(); }
  });
});

