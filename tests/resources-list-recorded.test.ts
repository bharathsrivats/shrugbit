// The list of notes an app can read is itself a read, recorded like one (2026-10-10). resources/list names every note by its
// first shared line, which for a one-line note is the whole note, and it went out with no access-log line, no entry in the
// tamper-evident egress log and no Iron Chest check: the Ledger, which promises every read, did not show it. Found by the
// red-team lens of the 2026-10-10 improvement pass.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { addItem } from '../src/context/vault.js';
import { createGrant, loadGrants, type Grant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { readAccess } from '../src/connect/ledger.js';
import { readChain } from '../src/sentinel/chain.js';
import { recordUser, sentinelPaths, spanKey } from '../src/sentinel/state.js';
import { KINDS } from '../src/context/doc.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-reslist-'));
const LINE = 'Prefers window seats on long flights.';
const f = addItem({ kind: 'note', title: 'Seats', text: LINE, share: 'personal' }, root);
recordUser(root, f.id, spanKey(f.id, LINE), { silo: 'interests', sub: 'hobbies' });
const g = createGrant({ vendor: 'Trip app', kinds: [...KINDS], shares: ['personal'], silos: ['interests'], days: null }, root).grant;
const call = (grant: Grant, method: string) =>
  handleMcp({ jsonrpc: '2.0', id: 1, method, params: {} }, { root, grant: loadGrants(root).find(x => x.id === grant.id)!, surface: 'mcp-stdio' }) as Promise<{ result?: any }>;

describe('the list of readable notes is a recorded read', () => {
  it('the list names the note, and the access log and the egress log both record it', async () => {
    resetRateLimits();
    const egressBefore = readChain(sentinelPaths(root).egress).entries.length;
    const res = (await call(g, 'resources/list')).result;
    const titles = (res.resources as Array<{ title: string }>).map(r => r.title);
    // The note's own title, since every word of it is in the line the app reads (titles, 2026-10-10).
    expect(titles).toContain('Seats');
    const access = readAccess(root, 50).filter(e => e.action === 'resources/list');
    expect(access.length).toBe(1);
    expect(access[0].ids).toContain(f.id);
    const egress = readChain(sentinelPaths(root).egress).entries.slice(egressBefore);
    const listed = egress.filter(e => (e.data as { tool?: string }).tool === 'resources/list');
    expect(listed.length).toBe(1);
    // The record holds the exact bytes' hash: the list sent is the list recorded.
    const { _meta, resultType, ttlMs, cacheScope, ...plain } = res as Record<string, unknown>;
    void _meta; void resultType; void ttlMs; void cacheScope;
    expect((listed[0].data as { sha256: string }).sha256).toBe(createHash('sha256').update(JSON.stringify(plain)).digest('hex'));
  });
});
