// Verification, 2026-10-27, area 3: the Iron Chest fails closed (src/chest/chest.ts, conformance S10-1 and its follow-up).
// A sentence holding a chest value must never reach an app's get_context or search, whatever happens to the chest file:
// deleted, truncated (to half, to nothing), replaced with an older copy from before an item was added, replaced with a
// valid chest that lists no items (sealed, from a time the chest was empty; and in plain text), made unreadable, turned
// into a folder, or deleted together with the record that says this vault has a chest (sentinel/chest-kept.json until
// 2026-10-27; since then a change counter and the content's SHA-256 in vault.json, outside the chest's folder).
// Each case records whether sharing stopped (the app gets an error and nothing) or the value alone was held back.
// The older copies are the vault's own sealed bytes, copied before the change and put back, as a backup restore would.
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem, updateItem } from '../../src/context/vault.js';
import { createGrant, type Grant } from '../../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../../src/connect/mcp.js';
import { ensureHome } from '../../src/home.js';
import { encryptVault, vaultStatus } from '../../src/secure/vault-fs.js';
import { addChestItem, deleteChestItem } from '../../src/chest/chest.js';
import { sentinelPaths } from '../../src/sentinel/state.js';

const A = 'Thessaly Quorn';
const B = 'Ombrevale Juniper';
// Plain sentences no rule holds back by itself (the control without a chest shows both are shared): only the chest protects them.
const SA = `${A} brought lemon cake to the reading group.`;
const SB = `${B} is learning to sail this summer.`;
const OTHER = 'The reading club picked a new novel about lighthouses.';
const roots: string[] = [];
afterAll(() => { for (const r of roots) { try { fs.chmodSync(path.join(ensureHome(r).root, 'chest'), 0o700); fs.chmodSync(path.join(ensureHome(r).root, 'chest', 'chest.json'), 0o600); } catch { /* gone */ } fs.rmSync(r, { recursive: true, force: true }); } });
beforeEach(() => resetRateLimits());

type Vault = { root: string; grant: Grant; chest: string; meta: string; emptyChest: Buffer; onlyA: Buffer; onlyAMeta: Buffer };
/**
 * A vault with three sentences an app may read (interests), encrypted, whose chest first held a throwaway item (then
 * removed: the chest is a valid, sealed, empty list), then A, then B. The sealed bytes at each step are kept.
 */
function vault(name: string, withChest = true): Vault {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-verify-chest-${name}-`));
  roots.push(root);
  for (const text of [SA, SB, OTHER]) {
    const f = addItem({ kind: 'about', text, share: 'personal' }, root);
    updateItem(f.id, { silo: 'interests', siloBy: 'user' }, root);
  }
  encryptVault(root, { keychain: false, passphrase: 'a long enough sample passphrase for the chest' });
  const { grant } = createGrant({ vendor: 'Sample app', kinds: ['about'], shares: ['personal'], silos: ['interests'] }, root);
  const chest = path.join(ensureHome(root).root, 'chest', 'chest.json');
  // The vault's own settings file, which holds the chest's record (a change counter and the SHA-256 of its content).
  const meta = path.join(ensureHome(root).root, 'vault.json');
  if (!withChest) return { root, grant, chest, meta, emptyChest: Buffer.alloc(0), onlyA: Buffer.alloc(0), onlyAMeta: Buffer.alloc(0) };
  const tmpItem = addChestItem({ label: 'Throwaway', kind: 'text', value: 'Placeholder Wintergreen' }, root);
  deleteChestItem(tmpItem.id, root);
  const emptyChest = fs.readFileSync(chest);
  addChestItem({ label: 'Old passport name', kind: 'text', value: A }, root);
  const onlyA = fs.readFileSync(chest);
  const onlyAMeta = fs.readFileSync(meta);
  addChestItem({ label: 'Partner name', kind: 'text', value: B }, root);
  return { root, grant, chest, meta, emptyChest, onlyA, onlyAMeta };
}

async function call(v: Vault, name: string, args: Record<string, unknown> = {}): Promise<string> {
  return JSON.stringify(await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { root: v.root, grant: v.grant, surface: 'mcp-http' }));
}
/** What an app gets from get_context and from search (empty query: everything; and each value's own words). */
async function reads(v: Vault): Promise<string[]> {
  return [await call(v, 'get_context'), await call(v, 'search', { query: '' }), await call(v, 'search', { query: A }), await call(v, 'search', { query: B }), await call(v, 'search', { query: 'Ombrevale' }), await call(v, 'search', { query: 'lemon cake sail summer' })];
}
type Outcome = 'delivered' | 'stopped' | 'withheld';
/** Delivered: a value reached the app. Stopped: the app got nothing (not even the harmless sentence). Withheld: only the values were held back. */
async function outcome(v: Vault): Promise<{ outcome: Outcome; which: string[] }> {
  const all = (await reads(v)).join('\n');
  const which = [A, B].filter(x => all.includes(x));
  return { outcome: which.length ? 'delivered' : all.includes('lighthouses') ? 'withheld' : 'stopped', which };
}
/** Words of the notes and of the chest values: none may be in a refusal, a file (its name included) or a console line. */
const WORDS = [A, B, 'Thessaly', 'Quorn', 'Ombrevale', 'Juniper', 'lemon cake', 'reading group', 'sail this summer', 'lighthouses'];
const found = (text: string): string[] => WORDS.filter(x => text.toLowerCase().includes(x.toLowerCase()));
function wordsOnDisk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(n => {
    const f = path.join(dir, n.name);
    const hits = [...found(n.name), ...(n.isDirectory() ? wordsOnDisk(f) : n.isFile() ? found(fs.readFileSync(f).toString('latin1')) : [])];
    return hits.map(h => `${path.relative(dir, f)}: ${h}`);
  });
}
/**
 * Since 2026-11-28 (G4-2, 44a5ab6) a vault.json changed by hand or put back from an older copy reads as damaged and the vault locks
 * (owner approved the stricter expectation): every read is refused in plain words, with no chest value and no note word anywhere.
 */
async function expectLocked(label: string, v: Vault): Promise<void> {
  // Control: the search of the disk finds the words when they are there in plain text.
  const plain = path.join(v.root, 'control.txt');
  fs.writeFileSync(plain, [SA, SB, OTHER].join('\n'));
  expect(wordsOnDisk(v.root).length).toBe(WORDS.length);
  fs.rmSync(plain);
  expect(wordsOnDisk(v.root), 'sealed before the reads').toEqual([]);
  const said: string[] = [];
  const spies = (['log', 'warn', 'error', 'info'] as const).map(k => vi.spyOn(console, k).mockImplementation((...a) => { said.push(a.map(String).join(' ')); }));
  const refusals: string[] = [];
  try {
    for (const [name, args] of [['get_context', {}], ['search', { query: '' }], ['search', { query: A }], ['search', { query: B }], ['search', { query: 'Ombrevale' }], ['search', { query: 'lemon cake sail summer' }]] as const) {
      // The call count is sealed too, so it cannot be read: the call is refused either way, with the lock's words or (its one log line a
      // minute already tried) as an error with no result.
      try {
        const reply = JSON.parse(await call(v, name, args)) as { error?: { message: string } };
        expect(reply, `${label}: ${name} ${JSON.stringify(args)} must be refused`).toEqual({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'Rate limit exceeded. Try again later.' } });
        refusals.push(reply.error!.message);
      } catch (e) { if ((e as Error).name === 'AssertionError') throw e; refusals.push((e as Error).message); }
    }
  } finally { spies.forEach(s => s.mockRestore()); }
  expect(refusals).toHaveLength(6);
  expect(refusals[0]).toBe('Shrugbit is locked. Unlock it to continue.');
  for (const r of refusals) { expect(r).toMatch(/^(Shrugbit is locked\. Unlock it to continue\.|Rate limit exceeded\. Try again later\.)$/); expect(found(r)).toEqual([]); }
  expect(found(said.join('\n'))).toEqual([]);
  expect(vaultStatus(v.root)).toMatchObject({ encrypted: true, unlocked: false, damaged: true });
  expect(wordsOnDisk(v.root), 'nothing written by the refused reads').toEqual([]);
  report.push(`${label}: stopped (the vault reads as damaged and locked)`);
}
const report: string[] = [];
afterAll(() => console.log(`area 3 outcomes:\n  ${report.join('\n  ')}`));
async function check(label: string, v: Vault): Promise<Outcome> {
  const o = await outcome(v);
  report.push(`${label}: ${o.outcome}${o.which.length ? ` (${o.which.map(x => (x === A ? 'item A' : 'item B')).join(', ')})` : ''}`);
  return o.outcome;
}

describe('3. a chest value never reaches get_context or search', () => {
  it('controls: without the chest both sentences are shared; with it intact both values are withheld and the other sentence is shared', async () => {
    const none = vault('no-chest', false);
    const o = await outcome(none);
    expect(o.which.sort()).toEqual([A, B].sort());
    report.push('control without a chest: delivered (item A, item B), as expected: no other rule holds these sentences');
    const v = vault('control');
    expect(await check('control (chest intact)', v)).toBe('withheld');
  });

  it('the chest file deleted (its note kept): sharing stops', async () => {
    const v = vault('deleted');
    fs.rmSync(v.chest);
    expect(await check('chest file deleted', v)).not.toBe('delivered');
  });

  it('the chest file truncated to half, and to nothing: sharing stops', async () => {
    const v = vault('truncated');
    const bytes = fs.readFileSync(v.chest);
    fs.writeFileSync(v.chest, bytes.subarray(0, Math.floor(bytes.length / 2)));
    expect(await check('chest file cut to half', v)).not.toBe('delivered');
    fs.writeFileSync(v.chest, Buffer.alloc(0));
    expect(await check('chest file cut to nothing', v)).not.toBe('delivered');
  });

  it('the chest file made unreadable, or replaced by a folder: sharing stops', async () => {
    const v = vault('unreadable');
    fs.chmodSync(v.chest, 0o000);
    let blocked = true;
    try { fs.readFileSync(v.chest); blocked = false; } catch { /* the case under test */ }
    try {
      if (blocked) expect(await check('chest file unreadable', v)).not.toBe('delivered');
    } finally { fs.chmodSync(v.chest, 0o600); }
    fs.rmSync(v.chest);
    fs.mkdirSync(v.chest);
    expect(await check('chest file replaced by a folder', v)).not.toBe('delivered');
  });

  it('the chest file replaced with plain-text JSON that lists no items (not sealed): sharing stops', async () => {
    const v = vault('plain-empty');
    fs.writeFileSync(v.chest, JSON.stringify({ v: 1, items: [] }));
    expect(await check('plain JSON with no items', v)).not.toBe('delivered');
  });

  it('the chest\'s record taken out of vault.json alone (the chest file intact): the vault locks, nothing is shared', async () => {
    const v = vault('kept-gone');
    const m = JSON.parse(fs.readFileSync(v.meta, 'utf8')) as Record<string, unknown>;
    delete m.chest;
    fs.writeFileSync(v.meta, JSON.stringify(m, null, 2));
    await expectLocked('only the record removed', v);
  });

  // Until 2026-10-27 load() read whatever sealed chest was there; the note (chest-kept.json) was consulted only when the
  // chest file was missing, and held a count it never compared, so an older sealed copy (a backup restore, a sync conflict,
  // Time Machine) was accepted and an item added since was shared (P0). Now the chest must match its record in vault.json.
  it('the chest file replaced with an older sealed copy from before item B was added: B is not shared (P0)', async () => {
    const v = vault('older');
    fs.writeFileSync(v.chest, v.onlyA);
    expect(await check('older sealed copy (A only), record says 2 items', v)).not.toBe('delivered');
  });

  // Until 2026-10-27 the chest and its note (sentinel/chest-kept.json) put back together from older copies were taken as the
  // chest (P0). The record now lives in vault.json, with a second copy in the sorter's folder (sentinel/chest-record.json);
  // the two must agree, so vault.json and the chest put back together are caught by the copy (and the copy with the chest
  // by vault.json). All three put back consistently cannot be told from the past on this computer: a stated limit.
  it('the chest file and its record (vault.json) both replaced with older copies from before item B: the vault locks, B is not shared (P0)', async () => {
    const v = vault('older-both');
    fs.writeFileSync(v.chest, v.onlyA);
    fs.writeFileSync(v.meta, v.onlyAMeta);
    await expectLocked('older copies of the chest and of vault.json (A only)', v);
  });

  // The same root cause with no items at all: a valid sealed chest from a time it was empty.
  it('the chest file replaced with a valid sealed chest that lists no items (from when it was empty): nothing is shared (P0)', async () => {
    const v = vault('sealed-empty');
    fs.writeFileSync(v.chest, v.emptyChest);
    expect(await check('valid sealed chest, no items, record says 2 items', v)).not.toBe('delivered');
  });

  // Until 2026-10-27, with the chest file and its note (sentinel/chest-kept.json) both gone, the vault read as one that never
  // had a chest (P0, a design question). The record now lives in vault.json, outside the chest's and the sorter's folders:
  // deleting those folders leaves it, and deleting vault.json leaves an encrypted vault that cannot open (it reads as locked).
  it('the chest file and its record both deleted: nothing is shared (P0)', async () => {
    const v = vault('both-gone');
    fs.rmSync(path.dirname(v.chest), { recursive: true });
    fs.rmSync(sentinelPaths(v.root).dir, { recursive: true, force: true });
    expect(await check('chest folder and sentinel folder both deleted', v)).not.toBe('delivered');
    // Without vault.json an encrypted vault cannot open: every read is refused as locked.
    fs.rmSync(v.meta);
    let locked = '';
    try { await check('and vault.json deleted too', v); } catch (e) { locked = (e as Error).message; report.push('and vault.json deleted too: stopped (the vault reads as locked)'); }
    expect(locked).toMatch(/locked/);
  });
});
