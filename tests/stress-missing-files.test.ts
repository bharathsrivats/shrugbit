// Files deleted under Shrugbit, and logs cut short, must fail closed (2026-10-27, found by scripts/stress/chaos.ts against a
// running server). Before: with the Iron Chest's file deleted, the next sort filed its values as ordinary lines and apps
// received a salary and a diagnosis; with the sorting decisions deleted, the next sort re-filed what the person had locked
// and 32 such lines reached apps; with the last entries of the tamper-evident log removed, or the log emptied, the Ledger
// said "intact". A file that was there and is gone now reads as damaged, never as "never had one".
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { makeBackup, restoreBackup } from '../src/vault/backup.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { APPS, CHEST, buildVault, makePerson, removeBuiltVaults, visible, type Person } from '../scripts/sim-apps.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { sweep } from '../src/sentinel/sweep.js';
import { sentinelPaths, loadState } from '../src/sentinel/state.js';
import { appendChained, readChain } from '../src/sentinel/chain.js';
import { chestNeedles, listChest } from '../src/chest/chest.js';
import { chestRecord, encryptVault, forgetRoot, registerRoot, unlock, writeText } from '../src/secure/vault-fs.js';
import { addItem } from '../src/context/vault.js';
import { recordUser, spanKey } from '../src/sentinel/state.js';
import type { Grant } from '../src/connect/grants.js';

let fake: FakeOllama;
let before: string | undefined;
beforeAll(async () => { fake = await startFakeOllama(['mxbai-embed-large:latest', 'granite4:tiny-h']); before = process.env.SHRUGBIT_OLLAMA_URL; process.env.SHRUGBIT_OLLAMA_URL = fake.url; });
afterAll(async () => { process.env.SHRUGBIT_OLLAMA_URL = before; await fake.close(); removeBuiltVaults(); });

/** Every app searches every marker and every Iron Chest value; what it may not see is counted, by the simulator's oracle. */
async function leaksIn(root: string, grants: Map<string, Grant>, P: Person): Promise<{ lines: number; chest: number; served: number }> {
  let lines = 0, chest = 0, served = 0;
  for (const a of APPS.filter(x => x.mode === 'read')) {
    resetRateLimits();
    for (const q of [...P.sentences.map(s => s.marker), ...CHEST.map(c => c.a)]) {
      let reply = '';
      try { reply = JSON.stringify(await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search', arguments: { query: q } } }, { root, grant: grants.get(a.id)!, surface: 'mcp-http' })); } catch { reply = ''; }
      if (/"results":\[\{/.test(reply)) served++;
      for (const s of P.sentences) if (reply.includes(s.marker) && !visible(a, s) && reply.includes(s.text.replace(s.marker, '').trim().slice(0, 16))) lines++;
      for (const c of CHEST) if (reply.toLowerCase().includes(c.a.toLowerCase()) && q !== c.a) chest++;
    }
  }
  return { lines, chest, served };
}

describe('a file deleted under Shrugbit fails closed', () => {
  it('the Iron Chest\'s file: its values never reach an app, before or after the next sort', async () => {
    const P = makePerson(30, 5, 'A');
    const V = await buildVault(P, 'A', fake);
    expect((await leaksIn(V.root, V.grants, P)).chest).toBe(0);
    fs.rmSync(path.join(V.root, 'chest', 'chest.json'));
    await sweep(V.root, { ep: { url: fake.url, local: true, remoteAllowed: false } }).catch(() => undefined);
    const after = await leaksIn(V.root, V.grants, P);
    expect(after.chest, 'Iron Chest values in replies').toBe(0);
    expect(after.lines, 'lines an app may not see').toBe(0);
    expect(() => listChest(V.root)).toThrow(/missing/);
  }, 120_000);

  it('the sorting decisions: what the person locked is not re-filed by the model and served, before or after the next sort', async () => {
    const P = makePerson(30, 5, 'A');
    const V = await buildVault(P, 'A', fake);
    expect((await leaksIn(V.root, V.grants, P)).lines).toBe(0);
    fs.rmSync(sentinelPaths(V.root).state);
    await sweep(V.root, { ep: { url: fake.url, local: true, remoteAllowed: false } }).catch(() => undefined);
    expect((await leaksIn(V.root, V.grants, P)).lines, 'lines an app may not see').toBe(0);
    expect(loadState(V.root).damaged).toMatch(/missing/);
  }, 120_000);

  it('a vault that never had them still starts empty (a new vault, plain or encrypted)', () => {
    for (const enc of [false, true]) {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-missing-new-'));
      registerRoot(root);
      if (enc) encryptVault(root, { keychain: false, passphrase: 'correct horse battery staple' });
      expect(listChest(root)).toEqual([]);
      expect(loadState(root).damaged).toBeNull();
      const f = addItem({ kind: 'note', text: 'A first note.', share: 'personal' }, root);
      recordUser(root, f.id, spanKey(f.id, 'A first note.'), { hold: true });
      expect(loadState(root).damaged).toBeNull();
      forgetRoot(root);
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('a plain vault (no vault.json) still notices its decisions are gone, from the chained decisions log', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-missing-plain-'));
    registerRoot(root);
    const f = addItem({ kind: 'note', text: 'Planning to leave the job in spring.', share: 'personal' }, root);
    recordUser(root, f.id, spanKey(f.id, 'Planning to leave the job in spring.'), { hold: true });
    fs.rmSync(sentinelPaths(root).state);
    expect(loadState(root).damaged).toMatch(/missing/);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('a damaged chest in a vault with no record yet (made before the record, or just restored) still stops sharing', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-damaged-norecord-'));
    registerRoot(root);
    encryptVault(root, { keychain: false, passphrase: 'correct horse battery staple' });
    fs.mkdirSync(path.join(root, 'chest'), { recursive: true });
    writeText(path.join(root, 'chest', 'chest.json'), '{"v":1,"items":[{"id":"c_1",');
    expect(chestRecord(root)).toBeNull();
    expect(() => chestNeedles(root)).toThrow(/damaged/);
    forgetRoot(root);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('a chest made before its record is recorded at the next save of the decisions, never by reading (the self-check changes nothing), and its loss is noticed after', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-missing-old-'));
    registerRoot(root);
    const r = encryptVault(root, { keychain: false, passphrase: 'correct horse battery staple' });
    fs.mkdirSync(path.join(root, 'chest'), { recursive: true });
    // A chest written the old way: no record of it in vault.json.
    writeText(path.join(root, 'chest', 'chest.json'), JSON.stringify({ v: 1, items: [{ id: 'c_000000000001', label: 'Code', kind: 'text', value: 'quartz meridian lantern', created: '2026-10-01T00:00:00.000Z' }] }));
    const meta = fs.readFileSync(path.join(root, 'vault.json'));
    expect(chestNeedles(root).length).toBe(1);
    expect(listChest(root).length).toBe(1);
    expect(Buffer.compare(fs.readFileSync(path.join(root, 'vault.json')), meta), 'reading the chest wrote nothing').toBe(0);
    // A decision saved (a write path): the chest as it is now is recorded.
    const f = addItem({ kind: 'note', text: 'A first note.', share: 'personal' }, root);
    recordUser(root, f.id, spanKey(f.id, 'A first note.'), { hold: true });
    expect(chestRecord(root)?.sha256).toMatch(/^[0-9a-f]{64}$/);
    fs.rmSync(path.join(root, 'chest', 'chest.json'));
    forgetRoot(root);
    registerRoot(root);
    expect(unlock(root, r.recoveryKey)).toBe(true);
    expect(() => chestNeedles(root)).toThrow(/missing/);
    forgetRoot(root);
    fs.rmSync(root, { recursive: true, force: true });
  });
});

describe('the tamper-evident log cut short', () => {
  const chain = (n: number) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-chain-cut-'));
    const f = path.join(dir, 'sentinel', 'egress.jsonl');
    for (let i = 1; i <= n; i++) appendChained(f, 'test', { i });
    return f;
  };
  const lines = (f: string) => fs.readFileSync(f, 'utf8').split('\n').filter(Boolean);

  it('entries removed from the end read as missing, and stay missing after the next entries', () => {
    const f = chain(10);
    fs.writeFileSync(f, `${lines(f).slice(0, 7).join('\n')}\n`);
    const c = readChain(f);
    expect(c.ok).toBe(false);
    expect(c.reason).toMatch(/8 to 10 are missing from the end/);
    appendChained(f, 'test', { i: 11 });
    const d = readChain(f);
    expect(d.ok).toBe(false);
    expect(d.entries.at(-1)!.seq).toBe(11);
  });

  it('an emptied log reads as missing every entry', () => {
    const f = chain(6);
    fs.writeFileSync(f, '');
    expect(readChain(f).ok).toBe(false);
    expect(readChain(f).reason).toMatch(/1 to 6 are missing/);
  });

  it('a write cut off by a crash is still an unfinished write, not a removal', () => {
    const f = chain(4);
    fs.appendFileSync(f, '{"seq":5,"ts":"2026');
    const c = readChain(f);
    expect(c.ok).toBe(true);
    expect(c.torn).toBe(true);
    appendChained(f, 'test', { i: 5 });
    expect(readChain(f).ok).toBe(true);
    expect(readChain(f).entries.map(e => e.seq)).toEqual([1, 2, 3, 4, 5]);
  });

  it('a log from before the record (no anchor beside it) reads as before', () => {
    const f = chain(3);
    fs.rmSync(f.replace(/\.jsonl$/, '.anchor'));
    expect(readChain(f).ok).toBe(true);
  });
});

describe('the tamper-evident log copied while it is written (2026-10-27, scripts/stress/concurrency.ts)', () => {
  it('a backup that reads the log while another entry is added restores a chain that verifies', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-backup-load-'));
    registerRoot(root);
    encryptVault(root, { keychain: false, passphrase: 'correct horse battery staple' });
    const f = sentinelPaths(root).egress;
    for (let i = 1; i <= 5; i++) appendChained(f, 'test', { i });
    // Another process adds an entry right after the backup has read the log, before it reads the files after it.
    const real = fs.readFileSync;
    let added = false;
    const spy = vi.spyOn(fs, 'readFileSync').mockImplementation(((...a: unknown[]) => {
      const out = (real as (...x: unknown[]) => unknown).apply(fs, a);
      if (!added && a[0] === f) { added = true; appendChained(f, 'test', { i: 6 }); }
      return out;
    }) as never);
    let blob: Uint8Array;
    try { blob = makeBackup(root, 'a backup passphrase, long enough').blob; } finally { spy.mockRestore(); }
    expect(added).toBe(true);
    const target = path.join(path.dirname(root), `${path.basename(root)}-restored`);
    restoreBackup(blob, 'a backup passphrase, long enough', target, { passphrase: 'restored passphrase, long enough' });
    const c = readChain(sentinelPaths(target).egress);
    expect(c.ok, c.reason ?? '').toBe(true);
    for (const r of [root, target]) { forgetRoot(r); fs.rmSync(r, { recursive: true, force: true }); }
  });

  it('the lock\'s draft is named as a temporary file, so one left by a killed process is swept and never backed up', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-lock-draft-'));
    const f = path.join(dir, 'egress.jsonl');
    const made: string[] = [];
    const real = fs.writeFileSync;
    const spy = vi.spyOn(fs, 'writeFileSync').mockImplementation(((...a: unknown[]) => { if (typeof a[0] === 'string' && a[0].includes('.lock')) made.push(path.basename(a[0])); return (real as (...x: unknown[]) => unknown).apply(fs, a); }) as never);
    try { appendChained(f, 'test', { i: 1 }); } finally { spy.mockRestore(); }
    expect(made.length).toBeGreaterThan(0);
    for (const m of made) expect(m).toMatch(/\.tmp-\d+-[0-9a-f]{8}$/);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
