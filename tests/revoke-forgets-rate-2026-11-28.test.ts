// STD-4 (2026-11-28, cov2/stdio.md): revoking a connection left its hourly call counts (guard/rate-<hash>.json) on disk for ever. Now the
// revoke removes them once the revoke is saved; another connection's counts stay. Made-up connections in a temporary home.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createGrant, revokeGrant } from '../src/connect/grants.js';
import { withinRate } from '../src/connect/mcp.js';
import { KINDS } from '../src/context/doc.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-std4-'));
/** Where the counts live, worked out here (not from the code under test), so the old code fails on behaviour. */
const rateFilePath = (r: string, id: string) => path.join(r, 'guard', `rate-${createHash('sha256').update(id).digest('hex').slice(0, 32)}.json`);
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

describe('STD-4: revoke deletes the connection\'s call counts', () => {
  it('after a call each connection has a counts file; revoking one removes only its own', async () => {
    const a = createGrant({ vendor: 'App A', kinds: [...KINDS], shares: ['personal'], silos: ['family'], mode: 'read' }, root).grant;
    const b = createGrant({ vendor: 'App B', kinds: [...KINDS], shares: ['personal'], silos: ['family'], mode: 'read' }, root).grant;
    // The real counter every connection's call goes through (mcp-http and stdio).
    for (const g of [a, b]) expect(withinRate(g.id, undefined, root)).toBe(true);
    const fa = rateFilePath(root, a.id), fb = rateFilePath(root, b.id);
    expect(fs.existsSync(fa)).toBe(true);
    expect(fs.existsSync(fb)).toBe(true);
    expect(revokeGrant(a.id, root)).toBe(true);
    expect(fs.existsSync(fa)).toBe(false);
    expect(fs.existsSync(fb)).toBe(true);
  });
});
