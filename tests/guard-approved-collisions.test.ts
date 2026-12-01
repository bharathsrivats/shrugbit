// Found by the third red-team (2026-10-22): approved lists were filed under a lossy slug, so a tool server named "mail!" or
// "MAIL" inherited the approvals of a trusted server named "Mail" and sent without a hold.
import { describe, expect, it, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { approveDestination, approvedFor, approvedLists, listId } from '../src/guard/destinations.js';

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });

describe('approved lists per exact server name', () => {
  it('look-alike names do not share approvals', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-coll-')); dirs.push(root);
    approveDestination(root, 'Mail', 'sam@approved.example');
    for (const other of ['mail!', 'MAIL', 'mail', 'Mail ', 'mail-', '!!!']) expect(approvedFor(root, other).destinations, other).toEqual([]);
    expect(approvedFor(root, 'Mail').destinations).toEqual(['email:sam@approved.example']);
  });
  it('different names get different ids, and the page shows each by its own name', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-coll-')); dirs.push(root);
    expect(new Set(['Mail', 'mail!', 'MAIL', '!!!', '@@@'].map(listId)).size).toBe(5);
    approveDestination(root, 'Mail', 'a@x.example');
    approveDestination(root, 'mail!', 'b@y.example');
    expect(approvedLists(root).map(l => [l.name, l.destinations]).sort()).toEqual([['Mail', ['email:a@x.example']], ['mail!', ['email:b@y.example']]]);
  });
  it('a long server name still gets an id the Guard page can send back', () => {
    const id = listId('A tool server with a very long name, longer than forty characters in all');
    expect(id.length).toBeLessThanOrEqual(53);
    expect(id).toMatch(/^[a-z0-9-]{1,40}-[0-9a-f]{12}$/);
  });
});
