// cov2 F1 (2026-11-28): a standby server put back to an older state (a provider snapshot restored: copies, the ended list and its own
// seen.json together) served a removed connection again, and the Mac never repaired it, because a copy tick with unchanged content sent
// nothing. Refuting test: snapshot the server before a removal, remove, send, restore the snapshot, run one standby copy tick through the
// real background sync: the removed connection answers "ended". Made-up data, an in-memory wire, no network, no Keychain.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { addItem } from '../src/context/vault.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { createGrant } from '../src/connect/grants.js';
import { KINDS } from '../src/context/doc.js';
import { SILOS } from '../src/context/silo.js';
import { addSlot, loadStandby, pushNow, removeSlot, standbyOn, startStandbySync, type StandbyWire } from '../src/standby/sync.js';
import { ENDED_TEXT, StandbyCore } from '../src/standby/core.js';

const KDF = { t: 1, m: 8192, p: 1 };
const PASS = 'standby rollback passphrase words';
const FACT = 'My dentist is Dr Quillfeather on Larch Street';
const sha = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');
const dirs: string[] = [];
afterAll(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

async function world() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-rb-mac-'));
  const server = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-rb-srv-'));
  dirs.push(root, server);
  const inDir = path.join(server, 'standby'); const outDir = path.join(server, 'standby-log');
  const clock = Date.parse('2026-11-20T09:00:00Z');
  const now = () => new Date(clock);
  const uploads: string[] = [];
  const wire: StandbyWire = {
    async upload(n, d) { uploads.push(n); fs.mkdirSync(inDir, { recursive: true }); fs.writeFileSync(path.join(inDir, n), d); },
    async sha256(n) { return sha(fs.readFileSync(path.join(inDir, n))); },
    async rename(a, b) { fs.renameSync(path.join(inDir, a), path.join(inDir, b)); },
    async remove(n) { fs.rmSync(path.join(inDir, n), { force: true }); },
    async list() { try { return fs.readdirSync(inDir); } catch { return []; } },
    async downloadLog(n) { try { return fs.readFileSync(path.join(outDir, n), 'utf8'); } catch { return null; } },
    async rotateLog() { /* not used */ },
  };
  addItem({ kind: 'note', text: `${FACT}.`, share: 'personal' }, root);
  encryptVault(root, { keychain: false, passphrase: 'standby rollback mac vault passphrase' });
  const a = createGrant({ vendor: 'Example App', kinds: [...KINDS], shares: ['personal'], silos: [...SILOS] }, root).grant;
  const b = createGrant({ vendor: 'Other App', kinds: [...KINDS], shares: ['personal'], silos: [...SILOS] }, root).grant;
  const keep = addSlot(root, a.id, 'Kept app', now()).id;
  const gone = addSlot(root, b.id, 'Removed app', now()).id;
  await standbyOn(root, PASS, 'shrugbit-rollback-test', wire, now(), KDF);
  return { root, server, inDir, outDir, now, wire, uploads, keep, gone };
}
const snapshot = (from: string) => { const to = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-rb-snap-')); dirs.push(to); fs.cpSync(from, to, { recursive: true }); return to; };
const restore = (snap: string, into: string) => { fs.rmSync(into, { recursive: true, force: true }); fs.cpSync(snap, into, { recursive: true }); };
const reads = (r: { result?: unknown; error?: { message: string } }) => r.error === undefined && r.result !== undefined;
const ctx = (core: StandbyCore, slot: string) => core.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_context', arguments: {} } }, slot) as { result?: { content: Array<{ text: string }> }; error?: { message: string } };
const open = (w: Awaited<ReturnType<typeof world>>) => { const c = new StandbyCore({ inDir: w.inDir, outDir: w.outDir, now: w.now }); expect(c.unlock(PASS, 8)).toMatchObject({ ok: true }); return c; };

/** One copy tick of the real background sync (pull the log, then a copy), then stop. */
async function oneCopyTick(w: Awaited<ReturnType<typeof world>>): Promise<string | null> {
  const before = JSON.stringify(loadStandby(w.root));
  const sync = startStandbySync(w.root, () => w.wire, { now: w.now, every: 25, revokeEvery: 3_600_000 });
  try {
    const n0 = w.uploads.length;
    for (let i = 0; i < 40; i++) { await new Promise(r => setTimeout(r, 25)); if (w.uploads.length > n0 || (JSON.stringify(loadStandby(w.root)) !== before)) break; }
    await new Promise(r => setTimeout(r, 150)); // let the tick that started finish
    return sync.lastError();
  } finally { sync.stop(); }
}

describe('a standby server rolled back to an older state', () => {
  it('serves the removed connection "ended" again after one copy tick', async () => {
    const w = await world();
    expect(reads(ctx(open(w), w.gone))).toBe(true);
    const snap = snapshot(w.server); // the provider snapshot, taken before the removal
    removeSlot(w.root, w.gone);
    await pushNow(w.root, w.wire, w.now());
    expect(ctx(open(w), w.gone).error?.message).toBe(ENDED_TEXT);
    restore(snap, w.server); // the server is put back: copies, the ended list and seen.json together
    expect(reads(ctx(open(w), w.gone))).toBe(true); // the hole, before the Mac repairs it
    expect(await oneCopyTick(w)).toBeNull();
    const after = open(w);
    expect(ctx(after, w.gone).error?.message).toBe(ENDED_TEXT);
    expect(reads(ctx(after, w.keep))).toBe(true); // the kept connection still reads
  });
  it('a server that only lost the ended list (copy kept) is told again on the next copy tick', async () => {
    const w = await world();
    removeSlot(w.root, w.gone);
    await pushNow(w.root, w.wire, w.now());
    const list = path.join(w.inDir, 'standby-revoked.json');
    fs.writeFileSync(list, JSON.stringify({ v: 1, n: 1, at: '2026-11-19T00:00:00.000Z', revoked: [], paused: [] }));
    const n0 = w.uploads.length;
    await pushNow(w.root, w.wire, w.now());
    expect(w.uploads.slice(n0).some(n => n.startsWith('standby-revoked.json'))).toBe(true);
    expect(JSON.parse(fs.readFileSync(list, 'utf8')).revoked).toContain(w.gone);
  });
  it('the negative: a server that holds what the Mac sent gets nothing on a tick with unchanged content', async () => {
    const w = await world();
    await pushNow(w.root, w.wire, w.now());
    const n0 = w.uploads.length;
    const r = await pushNow(w.root, w.wire, w.now());
    expect(r.sent).toBe(false);
    expect(w.uploads.length).toBe(n0);
  });
});
