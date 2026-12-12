// End-to-end finding: an app allowed only Style searched "stretching knee health"; the reply had no results, and the
// Ledger said it "found it in a search and saw its title". First: the app really got no title (that would be a leak). Then: the
// Ledger's words, in both views, follow the count the search's record keeps.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import type http from 'node:http';
import { addItem, updateItem } from '../src/context/vault.js';
import { createGrant, loadGrants, type Grant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { readChain } from '../src/sentinel/chain.js';
import { sentinelPaths } from '../src/sentinel/state.js';
import { createUiServer } from '../src/server.js';
import { letBrowserIn, ownOriginOf } from './helpers/own-host-open.js';
import { freePort } from './helpers/ports.js';
import { sortAllLikePlacement } from './helpers/sort-like-placement.js';

let root = '';
let server: http.Server | null = null;
let app: Grant;
let zero: { results: Array<{ title: string }>; total?: number };
let ledger = '';
afterAll(() => { server?.close(); });

const search = async (query: string) => {
  resetRateLimits();
  const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search', arguments: { query } } }, { root, grant: loadGrants(root).find(x => x.id === app.id)!, surface: 'mcp-stdio' }) as { result: { isError?: boolean; structuredContent: any; content: Array<{ text: string }> } };
  expect(r.result.isError ?? false).toBe(false);
  return r.result;
};

beforeAll(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-search-zero-'));
  const knee = addItem({ kind: 'note', title: 'Knee physio', text: 'Stretching the left knee twice a day after the health check.', share: 'personal' }, root);
  updateItem(knee.id, { silo: 'health', siloBy: 'user' }, root);
  const style = addItem({ kind: 'note', title: 'Writing style', text: 'Short sentences, plain words.', share: 'personal' }, root);
  updateItem(style.id, { silo: 'style', siloBy: 'user' }, root);
  // A placement alone shares no line; the sorter's filing of each line in the same area does (the knee note stays in Health).
  sortAllLikePlacement(root);
  app = createGrant({ vendor: 'Style app', kinds: ['note'], shares: ['personal'], silos: ['style'] }, root).grant;
  const r = await search('stretching knee health');
  zero = r.structuredContent;
  expect(r.content[0].text).not.toContain('Knee');
  await search('sentences');
  const port = await freePort();
  server = createUiServer({ port, mcpPort: port + 1, root, localAuth: true });
  await new Promise<void>(res => server!.listen(port, '127.0.0.1', () => res()));
  const origin = ownOriginOf(root, port);
  const cookie = await letBrowserIn(port, root, '/'); // own host only; plain localhost gets no cookie
  const page = await fetch(`${origin}/ledger`, { headers: { Cookie: cookie }, redirect: 'manual' });
  expect(page.status).toBe(200);
  ledger = await page.text();
});

describe('a search that found nothing', () => {
  it('the app received no title at all (no leak)', () => {
    expect(zero.total).toBe(0);
    expect(zero.results.filter(x => !x.title.endsWith('(written by the user)'))).toEqual([]);
    const searches = readChain<any>(sentinelPaths(root).egress).entries.filter(e => e.type === 'egress' && e.data.tool === 'search');
    expect(searches.map(e => e.data.delivered)).toEqual([[], []]);
  });

  it('the Ledger never says it saw a title for it, in either view, and says it found nothing', () => {
    expect.soft(ledger, 'old fixed phrase').not.toContain('found it in a search and saw its title');
    expect.soft(ledger, 'table (advanced view)').toContain('searched your notes and found nothing');
    expect.soft(ledger, 'list (simple view)').toContain('got nothing: it searched your notes and no note matched');
  });

  it('a search that listed one note says one title, no text', () => {
    expect(ledger).toContain('searched your notes and saw one title');
    expect(ledger).toContain('got one title from a search of your notes, no text');
  });
});
