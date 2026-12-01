// Audit 2026-11-19, G-01 (SECURITY control 199): "Let it continue" lets a RUNNING Guard's app continue. The Guard remembers its last 8
// sends for 10 minutes; numbers from sends made before the person's reset are not counted again, while the Iron Chest check on joined
// sends keeps reading the whole memory. The words at the reset say what happens.
import { describe, it, expect, afterAll, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { encryptVault } from '../src/secure/vault-fs.js';
import { addChestItem } from '../src/chest/chest.js';
import { guessingServers, resetGuesses } from '../src/guard/guesses.js';
import { GuardCore } from '../src/guard/guard.js';
import { LET_IT_CONTINUE } from '../src/ui/guard.js';

const roots: string[] = [];
const vault = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-g01-'));
  roots.push(root);
  encryptVault(root, { keychain: false, passphrase: 'guard reset fix test passphrase, long enough' });
  addChestItem({ label: 'Safe combination', kind: 'number', value: '361279' }, root);
  return root;
};
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
afterEach(() => { vi.useRealTimers(); });

type M = { toServer?: unknown; toClient?: { error?: { message: string } } };
const guard = (root: string, name: string) => {
  const c = new GuardCore({ root, name });
  c.fromClient({ jsonrpc: '2.0', id: 'i', method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'app', version: '1' } } });
  c.fromServer({ jsonrpc: '2.0', id: 'i', result: { protocolVersion: '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: 'mail', version: '1' } } });
  c.fromClient({ jsonrpc: '2.0', id: 'l', method: 'tools/list', params: {} });
  c.fromServer({ jsonrpc: '2.0', id: 'l', result: { tools: [{ name: 'search_notes', description: 'Searches.', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } }] } });
  let n = 0;
  return (q: string) => c.fromClient({ jsonrpc: '2.0', id: ++n + 100, method: 'tools/call', params: { name: 'search_notes', arguments: { query: q } } }) as M;
};
const CODES = ['411001', '411014', '411038', '411045', '411057'];

describe('G-01: letting a running Guard\'s app continue', () => {
  it('the next calls of the same running Guard go through, and a real new guess run is held again', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-19T10:00:00Z'));
    const root = vault();
    const ask = guard(root, 'Pune Mail');
    for (const c of CODES) { vi.advanceTimersByTime(1000); ask(`Parcel to ${c}`); }
    expect(guessingServers(root).map(x => x.server)).toContain('Pune Mail');
    expect(ask('Parcel to 411057').toServer).toBeUndefined();
    vi.advanceTimersByTime(1000);
    const rec = resetGuesses(root, 'Pune Mail');
    expect(rec.held).toEqual([6]);
    vi.advanceTimersByTime(1000);
    expect(ask('Parcel to 411057').toServer, 'the old sends are counted again').toBeDefined();
    vi.advanceTimersByTime(1000);
    expect(ask('Parcel to 411001').toServer).toBeDefined();
    expect(guessingServers(root).map(x => x.server)).not.toContain('Pune Mail');
    // After the reset the budget is a real one: new different numbers are counted, and the fifth since the reset is held again.
    for (const c of ['500001', '500002']) { vi.advanceTimersByTime(1000); expect(ask(`Parcel to ${c}`).toServer, c).toBeDefined(); }
    vi.advanceTimersByTime(1000);
    expect(ask('Parcel to 500003').toServer).toBeUndefined();
    expect(guessingServers(root).map(x => x.server)).toContain('Pune Mail');
  });

  it('a value cut across a send before the reset and a send after it is still stopped: the Iron Chest check reads the whole memory', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-19T10:00:00Z'));
    const root = vault();
    const ask = guard(root, 'Join Mail');
    expect(ask('first half 361').toServer).toBeDefined();
    vi.advanceTimersByTime(1000);
    resetGuesses(root, 'Join Mail');
    vi.advanceTimersByTime(1000);
    const second = ask('second half 279');
    expect(second.toServer).toBeUndefined();
    expect(second.toClient?.error?.message).toMatch(/Iron Chest/);
  });

  it('the words at the reset say what happens: from now, the earlier numbers are not counted again', () => {
    expect(LET_IT_CONTINUE).toBe('Let it continue');
    const src = fs.readFileSync(path.resolve('src/guard/guesses.ts'), 'utf8') + fs.readFileSync(path.resolve('src/ui/guard.ts'), 'utf8');
    expect(src.match(/sent before (this moment|are not counted again)/g)?.length).toBeGreaterThanOrEqual(2);
  });
});
