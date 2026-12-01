// A pending "pause every app" is applied under the connections lock, from the file as it is inside the lock (2026-11-07, launch
// audit). It used to be read and saved with no lock: a revoke that another Shrugbit process wrote between that read and that save was
// overwritten, and the revoked app came back merely paused, which one click on Resume undoes. The race is staged exactly: the next
// read of the connections file returns the list from before the revoke, as it would for a process that read it a moment earlier.
import { describe, it, expect, vi, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const hook = vi.hoisted(() => ({ stale: null as null | { file: string; text: string } }));
vi.mock('../src/secure/vault-fs.js', async (orig) => {
  const m = await orig<typeof import('../src/secure/vault-fs.js')>();
  return {
    ...m,
    readTextIfExists: (p: string) => {
      if (hook.stale && path.resolve(p) === path.resolve(hook.stale.file)) { const t = hook.stale.text; hook.stale = null; return t; }
      return m.readTextIfExists(p);
    },
  };
});

import { createGrant, loadGrants, pauseAllAtNextOpening, pauseAllPending, revokeGrant } from '../src/connect/grants.js';
import { ensureHome } from '../src/home.js';

const roots: string[] = [];
const tmp = () => { const r = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-pause-race-')); roots.push(r); return r; };
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

describe('a pending pause-all never turns a revoke into a pause', () => {
  it('a revoke written by another process after this one read the list stays a revoke', () => {
    const root = tmp();
    const { grant } = createGrant({ vendor: 'Some app', kinds: ['note'], shares: ['personal'] }, root);
    const file = ensureHome(root).grants;
    const before = fs.readFileSync(file, 'utf8');
    expect(revokeGrant(grant.id, root)).toBe(true);
    pauseAllAtNextOpening(root);
    hook.stale = { file, text: before };
    loadGrants(root);
    const after = loadGrants(root).find(g => g.id === grant.id)!;
    expect(after.revoked, 'the revoke must survive the pause-all').toBeTruthy();
    expect(pauseAllPending(root)).toBe(false);
  });

  it('(control) with no race, a pending pause-all pauses the active apps and is then gone', () => {
    const root = tmp();
    const { grant } = createGrant({ vendor: 'Other app', kinds: ['note'], shares: ['personal'] }, root);
    pauseAllAtNextOpening(root);
    const g = loadGrants(root).find(x => x.id === grant.id)!;
    expect(g.paused).toBeTruthy();
    expect(g.revoked).toBeFalsy();
    expect(pauseAllPending(root)).toBe(false);
  });
});
