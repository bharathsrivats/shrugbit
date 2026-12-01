/**
 * How the pages are drawn (2026-11-20): the simple view for everyone, or with "Advanced features" on, which draws every
 * explanation, table, counter and rarely used button as well.
 *
 * This is a display preference and nothing else. It never changes what is shared, checked, logged or refused: the server
 * sends the same page either way, and the preference only decides which parts of it the browser draws. It is kept with the
 * vault's other settings (one small file in the vault folder, beside the names apps call the person by and Guard's settings),
 * written the same way, so it is sealed when the vault is encrypted and travels with a backup.
 *
 * A file that is missing, damaged, sealed while the vault is locked, or holding anything but a plain yes means the simple
 * view. That protects nothing (the pages hold the same words either way), so it is not a privacy decision: it is the view
 * a first-time person should meet.
 */
import path from 'node:path';
import { ensureHome } from '../home.js';
import { readTextIfExists, writeText } from '../secure/vault-fs.js';

const file = (root?: string) => path.join(ensureHome(root).root, 'display.json');

/** Is "Advanced features" on for this vault? Anything unreadable or unexpected: no, the simple view. */
export function advancedOn(root?: string): boolean {
  try {
    const raw = readTextIfExists(file(root));
    if (raw === null) return false;
    const j = JSON.parse(raw) as { v?: unknown; advanced?: unknown } | null;
    return !!j && j.v === 1 && j.advanced === true;
  } catch {
    return false;
  }
}

/** The person turns "Advanced features" on or off. Throws when the vault folder cannot be written (the page then says so). */
export function setAdvanced(on: boolean, root?: string): boolean {
  writeText(file(root), JSON.stringify({ v: 1, advanced: on }));
  return on;
}
