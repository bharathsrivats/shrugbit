/** Night audit C-3: the Docs page must not follow a symbolic link out of the package folder. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { DOCS, readDoc } from '../../src/ui/docs.js';

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });

describe('readDoc: a link is never followed', () => {
  it('reads a real file and refuses a link to a planted file elsewhere', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-docs-link-'));
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-docs-out-'));
    dirs.push(root, outside);
    const d = DOCS[0];
    fs.mkdirSync(path.dirname(path.join(root, d.file)), { recursive: true });
    fs.writeFileSync(path.join(root, d.file), 'real text');
    expect(readDoc(d, root)).toBe('real text');
    fs.rmSync(path.join(root, d.file));
    fs.writeFileSync(path.join(outside, 'planted.md'), 'PLANTED-CANARY');
    fs.symlinkSync(path.join(outside, 'planted.md'), path.join(root, d.file));
    expect(readDoc(d, root)).toBeNull();
  });
});
