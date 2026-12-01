/**
 * Areas of life the person closed, in their own words (2026-11-02). Until now "never share anything medical" typed on the
 * Profile page became a line in rules.md: a request an app could ignore, while the same app still received the sentences.
 * A closed area is enforced: no app reads it through any path, whatever its tick boxes, lease or lane, and Guard withholds
 * what it finds of it in tool answers.
 *
 * Code decides. Reading a sentence (readClosing) needs no model: a table of words, and for a topic it cannot place, the small
 * sorting model, whose answer is only ever a suggestion the person sees and ticks. Closing can only tighten: nothing here
 * opens anything, and "apps can see my work" in the same sentence is reported, not acted on. Only the person opens an area
 * again, on the Profile page, with the same check as seeing an Iron Chest value.
 *
 * Fail closed: a file that cannot be read means every area is closed, until the person fixes it. So does a file that is gone
 * once one was written (S-2, 2026-11-28): the first save records in vault.json that this vault holds a list of closed areas
 * (vaultHeld, as the sorting decisions do), so a sync tool, a partial copy or a deletion that drops the file no longer reopens
 * every area. A vault with no vault.json (plain, never encrypted) records nothing, and there a missing file still reads as none.
 */
import path from 'node:path';
import { ensureHome, writePrivate } from '../home.js';
import { markVaultHeld, readTextIfExists, vaultHeld } from '../secure/vault-fs.js';
import { SILOS, SILO_INFO, isSilo, type Silo } from './silo.js';

export * from './closed-words.js';

export interface ClosedArea { silo: Silo; said: string; at: string }

const file = (root?: string) => path.join(ensureHome(root).root, 'closed-areas.json');
const HELD = 'closed-areas';

/** The record, or null when it is there and cannot be read: the callers then close everything. */
function load(root?: string): ClosedArea[] | null {
  let raw: string | null;
  try { raw = readTextIfExists(file(root)); } catch { return null; }
  if (raw === null) {
    try { return vaultHeld(ensureHome(root).root, HELD) ? null : []; } catch { return null; }
  }
  try {
    const d = JSON.parse(raw) as { v?: unknown; closed?: unknown };
    if (d?.v !== 1 || !Array.isArray(d.closed)) return null;
    const list = d.closed as ClosedArea[];
    return list.every(c => isSilo(c?.silo)) ? list : null;
  } catch { return null; }
}

/** The areas closed now. A record that cannot be read closes all of them. */
export function closedAreas(root?: string): Silo[] {
  const list = load(root);
  return list ? SILOS.filter(s => list.some(c => c.silo === s)) : [...SILOS];
}

/** Closed areas as the person sees them; `damaged`: the record cannot be read, so all are closed. */
export function closedView(root?: string): { damaged: boolean; areas: Array<ClosedArea & { label: string }> } {
  const list = load(root);
  if (!list) return { damaged: true, areas: SILOS.map(silo => ({ silo, said: '', at: '', label: SILO_INFO[silo].label })) };
  return { damaged: false, areas: list.map(c => ({ ...c, label: SILO_INFO[c.silo].label })) };
}

// Recorded before the file is written: a stop between the two leaves the record and no file, which closes everything (stricter).
const save = (list: ClosedArea[], root?: string) => (markVaultHeld(ensureHome(root).root, HELD), writePrivate(file(root), `${JSON.stringify({ v: 1, closed: list }, null, 2)}\n`, { durable: true }));

/** Close these areas. Only ever adds. A record that cannot be read is not overwritten: the person sees that first. */
export function closeAreas(silos: Silo[], said: string, root?: string, now = new Date()): Silo[] {
  const list = load(root);
  if (!list) throw new Error('Your list of closed areas cannot be read, so every area is closed. Restore closed-areas.json from a backup, or write {"v":1,"closed":[]} in it yourself to start the list again.');
  for (const silo of new Set(silos)) {
    if (!isSilo(silo)) throw new Error('that is not an area');
    if (!list.some(c => c.silo === silo)) list.push({ silo, said: said.slice(0, 500), at: now.toISOString() });
  }
  save(list, root);
  return list.map(c => c.silo);
}

/** Open an area again: the person's act alone; the caller has checked it is them. */
export function openArea(silo: Silo, root?: string): Silo[] {
  const list = load(root);
  if (!list) throw new Error('Your list of closed areas cannot be read, so nothing can be opened.');
  const left = list.filter(c => c.silo !== silo);
  save(left, root);
  return left.map(c => c.silo);
}

