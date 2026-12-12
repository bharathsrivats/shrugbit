/** After "off" could not be saved because the tags lock cannot be taken, the retry on every read
 * and on the timer must not block the process; the setting still reads as off, and is saved once the lock is gone. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { getWholeNoteRaw, setWholeNoteRaw } from '../src/context/tags.js';

describe('a lock nobody will free does not freeze reads of the reader setting', () => {
  it('reads off quickly, then saves off when the lock is gone', { timeout: 30_000 }, () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-lock-'));
    setWholeNoteRaw({ rule: 'R', readers: [] }, root);
    const stored = fs.readdirSync(root, { recursive: true }).map(String).find(f => f.endsWith('tags.json'))!;
    const lock = path.join(root, `${stored}.lock`);
    fs.mkdirSync(lock);
    expect(() => setWholeNoteRaw(null, root)).toThrow();
    const t0 = Date.now();
    for (let i = 0; i < 5; i++) expect(getWholeNoteRaw(root)).toBeNull();
    expect(Date.now() - t0).toBeLessThan(1000);
    fs.rmdirSync(lock);
    expect(getWholeNoteRaw(root)).toBeNull();
    expect(JSON.parse(fs.readFileSync(path.join(root, stored), 'utf8')).wholeNote).toBeUndefined();
  });
});
