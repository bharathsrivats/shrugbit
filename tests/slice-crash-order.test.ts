// A slice reports the content of the version it has on record (2026-11-07, launch audit). A commit writes the numbered version file,
// then current.md, then records the version; a crash between current.md and the record left current.md ahead of the number reported
// with it, so an app read new content under the old version number and could build its next write on it. The crash is staged exactly:
// the numbered file and current.md of the next version are on disk, its record is not.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createGrant } from '../src/connect/grants.js';
import { readSlice, writeSlice } from '../src/connect/slices.js';
import { ensureHome } from '../src/home.js';

const roots: string[] = [];
const tmp = () => { const r = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-slice-crash-')); roots.push(r); return r; };
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

describe('a slice after a crash between writing its content and recording its version', () => {
  it('reports the recorded version with that version\'s own content, not the newer current.md', () => {
    const root = tmp();
    const { grant } = createGrant({ vendor: 'Notes app', kinds: ['note'], shares: ['personal'], allowSlice: true }, root);
    const first = writeSlice(grant, { content: 'First draft of the app note.' }, root);
    expect(first.version).toBe(1);
    const dir = path.join(ensureHome(root).root, 'slices', grant.id);
    // The crash: version 2's numbered file and current.md are written, its line in versions.jsonl never is.
    fs.writeFileSync(path.join(dir, 'v', '000002.md'), 'Second draft, never recorded.');
    fs.writeFileSync(path.join(dir, 'current.md'), 'Second draft, never recorded.');
    const s = readSlice(grant.id, root)!;
    expect(s.version).toBe(1);
    expect(s.content).toBe('First draft of the app note.');
  });

  it('(control) without a crash, the latest recorded version and its content agree', () => {
    const root = tmp();
    const { grant } = createGrant({ vendor: 'Notes app', kinds: ['note'], shares: ['personal'], allowSlice: true }, root);
    writeSlice(grant, { content: 'One.' }, root);
    const two = writeSlice(grant, { content: 'Two.', baseVersion: 1 }, root);
    expect(two.version).toBe(2);
    expect(readSlice(grant.id, root)!.content).toBe('Two.');
  });
});
