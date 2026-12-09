// Started took "active" as false when this computer's list of ended connections could not be read at that instant,
// and sinceThen then skipped the end check, so a revoke during the wait did not stop the reply. Now the end check always runs, and an
// unreadable list counts as ended (fail closed). The list is made unreadable from just after the key check by a mock; no timer.
import { describe, it, expect, afterAll, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const flip = vi.hoisted(() => ({ on: false, calls: 0 }));
vi.mock('../src/connect/grants.js', async orig => {
  const real = await orig<typeof import('../src/connect/grants.js')>();
  // The first ask of a request (the key check, onFileNow) reads the list; every later one finds it unreadable, which reads as ended.
  return { ...real, endedOnThisComputer: (g: Parameters<typeof real.endedOnThisComputer>[0]) => (flip.on ? flip.calls++ >= 1 : real.endedOnThisComputer(g)) };
});

import { addItem, listContext, updateItem } from '../src/context/vault.js';
import { createGrant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { sortAllLikePlacement } from './helpers/sort-like-placement.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-p3-bc2-'));
const oldUrl = process.env.SHRUGBIT_OLLAMA_URL;
process.env.SHRUGBIT_OLLAMA_URL = 'http://127.0.0.1:9';
afterAll(() => { if (oldUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = oldUrl; fs.rmSync(root, { recursive: true, force: true }); });

addItem({ kind: 'preference', text: 'Favorite editor is Helix.', share: 'personal' }, root);
for (const f of listContext(root)) updateItem(f.id, { silo: 'interests', siloBy: 'user' }, root);
// The placement alone no longer shares a line; the sorter's filing of each line in the same area does, as it would.
sortAllLikePlacement(root);
const { grant } = createGrant({ vendor: 'Sample app', kinds: ['preference'], shares: ['personal'] }, root);
const search = () => handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search', arguments: { query: 'editor' } } }, { root, grant, surface: 'mcp-http', fromKey: true });

describe('The ended list unreadable after the key check', () => {
  it('(control) with the list readable, the search finds the note', async () => {
    resetRateLimits();
    flip.on = false;
    expect(JSON.stringify(await search())).toContain('Helix');
  }, 30_000);
  it('the reply is stopped as ended', async () => {
    resetRateLimits();
    flip.on = true; flip.calls = 0;
    const r = JSON.stringify(await search());
    flip.on = false;
    expect(r).not.toContain('Helix');
    expect(r).toContain('ended');
  }, 30_000);
});
