// INB-2 (2026-11-28, cov2/inbox.md): approving a suggestion whose file is damaged returned the JSON parser's own text (which quotes the
// file's start). Now it says in plain words that the suggestion is damaged, and Discard removes the file. Made-up home folder.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { approveProposal, rejectProposal } from '../src/connect/inbox.js';
import { ensureHome } from '../src/home.js';
import { listContext } from '../src/context/vault.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-inb2-'));
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

describe('INB-2: a damaged suggestion is said plainly and can be discarded', () => {
  it('approve: a plain sentence, no parser text, nothing added; discard: the file is gone', () => {
    const inbox = ensureHome(root).inbox;
    fs.mkdirSync(inbox, { recursive: true });
    const id = 'p_0123456789abcdef';
    const file = path.join(inbox, `${id}.json`);
    for (const body of ['Quillfeather {not json', '"just a string"', '{"id":"p_0123456789abcdef"}']) {
      fs.writeFileSync(file, body);
      let msg = '';
      try { approveProposal(id, 'personal', root); } catch (e) { msg = (e as Error).message; }
      expect(msg, body).toContain('damaged');
      expect(msg, body).not.toMatch(/JSON|Unexpected|Quill|undefined/);
      expect(listContext(root).length, body).toBe(0);
    }
    expect(rejectProposal(id, root)).toBe(true);
    expect(fs.existsSync(file)).toBe(false);
  });
});
