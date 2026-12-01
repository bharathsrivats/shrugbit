// Referee of fix-c (change 4, 2026-11-26): the standby copy asked only the vault's own list of connections. A revoke rolled back by
// copying the connections file back made the connection live again there, so the next standby copy carried it to the person's
// server, which cannot see this computer's list of ended connections. Now every standby place treats a connection on that list as
// ended, and a list that cannot be read stops the copy (nothing is built, no slot is ended for ever on a read error).
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { KINDS } from '../src/context/doc.js';
import { createGrant, revokeGrant, type Grant } from '../src/connect/grants.js';
import { addSlot, endLapsed, loadStandby } from '../src/standby/sync.js';
import { buildPack } from '../src/standby/pack.js';

let root = '';
let rolledBack: Grant;
let live: Grant;
let slots: { rolledBack: string; live: string };
const savedList = process.env.SHRUGBIT_REVOKED_FILE;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-standby-ended-'));
  addItem({ kind: 'note', text: 'STANDBY-ENDED-3307: a planted line.', share: 'personal' }, root);
  const make = (vendor: string) => createGrant({ vendor, kinds: [...KINDS], shares: ['personal'] }, root).grant;
  rolledBack = make('Rolled back app');
  live = make('Live app');
  slots = { rolledBack: addSlot(root, rolledBack.id, 'Rolled back on my phone').id, live: addSlot(root, live.id, 'Live on my phone').id };
  const file = path.join(root, 'grants.json');
  const before = fs.readFileSync(file, 'utf8');
  expect(revokeGrant(rolledBack.id, root)).toBe(true);
  fs.writeFileSync(file, before);
});
afterEach(() => {
  process.env.SHRUGBIT_REVOKED_FILE = savedList;
  fs.rmSync(root, { recursive: true, force: true });
});

describe('standby treats a connection on this computer\'s ended list as ended', () => {
  it('the copy leaves it out and puts its slot on the server\'s ended list; the live one goes in', () => {
    const { pack } = buildPack(root, loadStandby(root).slots, [], { seq: 1 });
    expect.soft(pack.slots.map(s => s.slot), 'slots in the copy').toEqual([slots.live]);
    expect.soft(pack.revoked, 'ended on the server').toContain(slots.rolledBack);
  });
  it('a new standby slot for it is refused', () => {
    expect(() => addSlot(root, rolledBack.id, 'Again')).toThrow(/revoked, paused or ended/);
  });
  it('the next tick ends its slot', () => {
    expect(endLapsed(root)).toBe(true);
    const s = loadStandby(root);
    expect.soft(s.slots.map(x => x.id), 'kept').toEqual([slots.live]);
    expect.soft(s.removed, 'ended').toContain(slots.rolledBack);
  });
  it('a list that cannot be read: no copy is built and no slot is ended for ever', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-unreadable-list-'));
    process.env.SHRUGBIT_REVOKED_FILE = dir; // a folder where the file should be: there, and cannot be read
    expect.soft(() => buildPack(root, loadStandby(root).slots, [], { seq: 2 }), 'copy').toThrow(/cannot be read/);
    // Audit round 1 of 4b0c4c3, finding 1: the tick used to throw here and so never told the server of a revoke. It now holds every
    // live slot instead (stricter: the server refuses them), and still ends nothing for ever on a read error.
    expect.soft(endLapsed(root), 'tick').toBe(true);
    expect.soft(loadStandby(root).paused?.sort(), 'held, not kept open').toEqual([slots.rolledBack, slots.live].sort());
    expect.soft(loadStandby(root).removed, 'nothing ended for ever').toEqual([]);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
