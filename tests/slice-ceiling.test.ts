// An app's slice history has a ceiling (2026-10-20). An independent red-team wrote 120 versions of 15 KB in an hour, the most
// the rate limit allows, and history was never pruned: 2 MB an hour from one app, without end. Now an app's writes stop at
// 500 kept versions; nothing kept is deleted, and the person can still read and revert every one.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createGrant } from '../src/connect/grants.js';
import { KINDS } from '../src/context/doc.js';
import { readSlice, revertSlice, writeSlice } from '../src/connect/slices.js';

describe('an app\'s slice', () => {
  it('stops taking writes at the ceiling, keeps every version, and the person can still revert', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-slice-ceiling-'));
    const { grant } = createGrant({ vendor: 'Writer', kinds: [...KINDS], shares: ['personal'], allowSlice: true }, root);
    const start = Date.parse('2026-10-20T00:00:00Z');
    // Spread over time so the hourly limit never trips: only the ceiling can stop it.
    for (let i = 0; i < 500; i++) writeSlice(grant, { content: `note ${i}` }, root, new Date(start + i * 40_000));
    expect(readSlice(grant.id, root)!.versions).toBe(500);
    expect(() => writeSlice(grant, { content: 'one more' }, root, new Date(start + 600 * 40_000))).toThrow(/500 versions/);
    expect(readSlice(grant.id, root)!.content).toBe(`note 499`);
    // The person's own revert still works, and nothing kept was removed.
    expect(revertSlice(grant.id, 1, root).content).toBe('note 0');
    fs.rmSync(root, { recursive: true, force: true });
  });
});
