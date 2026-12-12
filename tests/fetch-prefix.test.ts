// TEST-H2H3, H2 (a working note kept outside this repository): fetch matched by id PREFIX instead
// of the exact id passed 29 of 29 tests. An app that sends the first 3 characters of a real note id, at fetch or at the
// shrugbit://file/ resource door (the two places mcp.ts matches an id), must get nothing; the exact id still works. H3 (expiry
// boundary) is covered by tests/grant-active-lanes.test.ts. Sample data; the real MCP handler, no network.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem, updateItem } from '../src/context/vault.js';
import { createGrant } from '../src/connect/grants.js';
import { handleMcp, publicId, resetRateLimits } from '../src/connect/mcp.js';
import { sortLikePlacement } from './helpers/sort-like-placement.js';

const PLANTED = 'PREFIXFETCH-6610';
let root = '';
afterEach(() => { resetRateLimits(); if (root) fs.rmSync(root, { recursive: true, force: true }); });

type Res = { result?: { content?: Array<{ text?: string }>; isError?: boolean; structuredContent?: { results?: Array<{ id: string }> } } };
const textOf = (r: Res) => (r.result?.content ?? []).map(c => c.text ?? '').join('\n');

describe('fetch takes an exact id, never a prefix (TEST-H2H3, H2)', () => {
  it('a 3-character prefix of a real note id is Not found; the exact id returns the note', async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-fetch-prefix-'));
    const item = addItem({ kind: 'about', text: `${PLANTED}: favorite editor is Helix.`, share: 'personal' }, root);
    // The person files it themselves, which clears it for sharing (as tests/mcp.test.ts does): this test is about the id, not sorting.
    updateItem(item.id, { silo: 'interests', siloBy: 'user' }, root);
    sortLikePlacement(root, item.id); // The sorter's filing of the line, in the same area, is what clears it now
    const { grant } = createGrant({ vendor: 'Prefix app', kinds: ['about'], shares: ['personal'], days: null }, root);
    const call = async (name: string, args: Record<string, unknown>) => await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { root, grant, surface: 'mcp-http' }) as Res;

    const id = publicId(grant, item.id, root);
    expect(id.length).toBeGreaterThan(3);

    const exact = await call('fetch', { id });
    expect(textOf(exact)).toContain(PLANTED);

    const prefix = await call('fetch', { id: id.slice(0, 3) });
    expect(prefix.result?.isError).toBe(true);
    expect(textOf(prefix)).toBe('Not found.');
    expect(textOf(prefix)).not.toContain(PLANTED);

    // One character short of the whole id is a prefix too.
    const almost = await call('fetch', { id: id.slice(0, -1) });
    expect(textOf(almost)).toBe('Not found.');
  });

  it('the same at the resource door: a 3-character prefix in a shrugbit://file/ address reads nothing; the exact id reads the note', async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-fetch-prefix-'));
    const item = addItem({ kind: 'about', text: `${PLANTED}: favorite editor is Helix.`, share: 'personal' }, root);
    // The person files it themselves, which clears it for sharing (as tests/mcp.test.ts does): this test is about the id, not sorting.
    updateItem(item.id, { silo: 'interests', siloBy: 'user' }, root);
    sortLikePlacement(root, item.id); // The sorter's filing of the line, in the same area, is what clears it now
    const { grant } = createGrant({ vendor: 'Prefix app', kinds: ['about'], shares: ['personal'], days: null }, root);
    const read = async (id: string) => JSON.stringify(await handleMcp({ jsonrpc: '2.0', id: 1, method: 'resources/read', params: { uri: `shrugbit://file/${encodeURIComponent(id)}` } }, { root, grant, surface: 'mcp-http' }));
    const id = publicId(grant, item.id, root);
    expect(await read(id)).toContain(PLANTED);
    expect(await read(id.slice(0, 3))).not.toContain(PLANTED);
    expect(await read(id.slice(0, -1))).not.toContain(PLANTED);
  });
});
