import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createGrant, grantSilos, loadGrants, removeLane } from '../src/connect/grants.js';

// A connection whose area list is missing or empty reads no areas (fail closed). Before 2026-12-03 a connection with no
// list on disk got every everyday area, so a hand-edited or very old connection file widened what an app could read.
const base = { kinds: ['note' as const], shares: ['personal' as const] };

function stripSilos(root: string, id: string, to: 'missing' | 'empty'): void {
  const file = path.join(root, 'grants.json');
  const stored = JSON.parse(fs.readFileSync(file, 'utf8')) as Array<Record<string, any>>;
  const rec = stored.find(x => x.id === id)!;
  if (to === 'missing') delete rec.scope.silos; else rec.scope.silos = [];
  fs.writeFileSync(file, JSON.stringify(stored));
}

describe('a connection with no area list reads no areas', () => {
  for (const to of ['missing', 'empty'] as const) {
    it(`area list ${to}: no areas`, () => {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-noarea-'));
      const g = createGrant({ vendor: 'Old app', ...base, silos: ['style', 'work'] }, root).grant;
      expect(grantSilos(g)).toEqual(['style', 'work']); // control: a listed connection still reads its areas
      stripSilos(root, g.id, to);
      const loaded = loadGrants(root).find(x => x.id === g.id)!;
      expect(grantSilos(loaded)).toEqual([]);
    });
  }

  it('a lease still opens only its own area on a connection with no list', () => {
    const g = { scope: { ...base }, leases: [{ silo: 'work', until: '2999-01-01T00:00:00.000Z' }] } as any;
    expect(grantSilos(g)).toEqual(['work']);
  });

  it('taking a lane off a connection with no list leaves it with no areas', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-noarea-lane-'));
    const g = createGrant({ vendor: 'Lanes app', ...base, silos: ['style', 'work', 'interests'], lanes: ['shopping', 'work', 'general'] }, root).grant;
    expect(g.lanes).toEqual(['shopping', 'work', 'general']);
    stripSilos(root, g.id, 'missing');
    expect(removeLane(g.id, 'shopping', root)).toBe('removed');
    const after = loadGrants(root).find(x => x.id === g.id)!;
    expect(after.scope.silos).toEqual([]);
  });
});
