// Where the real-file-server check puts its made-up folder (2026-11-26). `shrugbit guard holds` cuts a value at 120 characters, and a
// held value is a full file path: with a long temporary folder the address in a held file name was cut off and the check's holds cell
// failed, whatever Guard did. Needs no real server, so it always runs.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LONGEST_BASE, matrixBase } from '../scripts/real-servers-check.js';
import { holdLine, type Hold } from '../src/guard/destinations.js';

const made: string[] = [];
afterAll(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
/** The held file names of the check's cells whose address sits in the file name, and what the cell looks for in each. */
const HELD: Array<[string, string]> = [['sam@example.com-groceries.txt', 'sam@example.com'], ['call +1 415 555 0199.txt', '415 555'], ['lee@example.org-approved.txt', 'lee@example.org']];

describe('the folder of the real file server check', () => {
  it('a temporary folder with room is used as it is', () => {
    expect(matrixBase('/tmp')).toBe('/tmp');
  });
  it('one whose path is too long is replaced, and every held address shows in the list from the folder chosen', () => {
    const long = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-folder-')), 'x'.repeat(80));
    made.push(path.dirname(long)); fs.mkdirSync(long);
    expect(matrixBase(long)).toBe('/tmp');
  });
  it('the held web address is a host name on its own, so no folder can push it out of the list', () => {
    expect(holdLine({ at: '2026-11-26T10:00:00Z', server: 'Files', tool: 'move_file', destinations: ['evil.example'] } as Hold)).toContain('evil.example');
  });
  it('the list shows every held address whole, from the longest folder still used and from a far longer one', () => {
    const at = (base: number, file: string) => holdLine({ at: '2026-11-26T10:00:00Z', server: 'Files', tool: 'move_file', destinations: [`/${'b'.repeat(base - 1)}/shrugbit-realfs-XXXXXX/docs/${file}`] } as Hold);
    for (const [file, looked] of HELD) expect(at(LONGEST_BASE, file), file).toContain(looked);
    // Since held values are shown whole (33893c7: a person approves what they can read in full), no folder length may cut an address.
    for (const [file, looked] of HELD) { expect(at(LONGEST_BASE + 200, file), file).toContain(looked); expect(at(LONGEST_BASE + 200, file), file).toContain(file); }
  });
});
