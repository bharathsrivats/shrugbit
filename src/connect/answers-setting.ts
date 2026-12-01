/**
 * "On-device answers (experimental)": the one setting that lets Shrugbit's own small model write answers (2026-11-22).
 *
 * Shrugbit decides what each AI may see, hands it the right passages, and withholds the rest. It does not write answers with a small
 * model unless the person turns this on: the first blind run of the on-device answer path was right on 90 of 201 questions (45 percent),
 * 16 of them wrong by fact (pm wave 4, path P3). Off means: no connection is offered the `ask` tool, whatever its grant says, and the
 * person's own Ask page shows the matching passages and no generated answer. The answer-check code stays in the tree and is reached
 * only behind this setting.
 *
 * Off by default, and off whenever the setting cannot be read (a missing file is off, an unreadable, damaged or locked one is off).
 * Only an exact `true` in a file Shrugbit wrote turns it on.
 */
import fs from 'node:fs';
import path from 'node:path';
import { homePaths, writePrivate } from '../home.js';
import { readTextIfExists } from '../secure/vault-fs.js';

/** The words the person sees next to the switch. */
export const ON_DEVICE_ANSWERS_LABEL = 'On-device answers (experimental): a small model on this Mac writes answers; first blind run about 45 percent right; off unless you turn it on';

const FILE = 'on-device-answers.json';
const file = (root?: string) => path.join(homePaths(root).root, FILE);

/**
 * Whether the setting file in this folder says on: a real file (a link in its place is not one Shrugbit wrote), readable, holding exactly
 * `{"on":true}`. Anything else, an error included, is off. The app and a restore read it the same way (restore-strict.ts).
 */
export function onDeviceAnswersOnIn(dir: string): boolean {
  try {
    const f = path.join(dir, FILE);
    try { if (fs.lstatSync(f).isSymbolicLink()) return false; } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return false; }
    const raw = readTextIfExists(f);
    if (raw === null) return false;
    const v = JSON.parse(raw) as { on?: unknown } | null;
    return !!v && typeof v === 'object' && v.on === true;
  } catch {
    return false;
  }
}

/** Whether the person turned on-device answers on. False unless the saved setting says exactly true; false on any error (fail closed). */
export function onDeviceAnswersOn(root?: string): boolean {
  try { return onDeviceAnswersOnIn(homePaths(root).root); } catch { return false; }
}

/** Saves the person's choice. Anything that is not exactly true is saved as off. */
export function setOnDeviceAnswers(on: boolean, root?: string): void {
  writePrivate(file(root), `${JSON.stringify({ on: on === true, at: new Date().toISOString() })}\n`);
}
