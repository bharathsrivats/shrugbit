// A note whose first line is a secret (2026-11-06, lay-user runs): the note page printed the raw line as its heading, while the Me page
// masked it, and the note's file name, link and address in the browser's history were made from the same line, so a pasted key sat in
// the URL. Now the heading is the masked title and such a note is called "untitled" in its name and link.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem, listContext } from '../src/context/vault.js';
import { analyzeFile } from '../src/sentinel/analyze.js';
import { renderNote } from '../src/ui/note.js';

const KEY = 'sk-live-9d8c7b6a5f4e3d2c1b0a9f8e7d6c5b4a';
const made: string[] = [];
afterAll(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
const vault = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-note-secret-')); made.push(d); return d; };

describe('a note whose first line is a secret', () => {
  it('its id, file name and note page carry no part of the key; an ordinary title keeps its name', () => {
    const root = vault();
    const n = addItem({ kind: 'note', text: `My API key is ${KEY} keep it handy.`, share: 'personal' }, root);
    const o = addItem({ kind: 'note', text: 'Garden plan for spring.\nPlant beans in May.', share: 'personal' }, root);
    expect(n.id).toMatch(/^note-untitled/);
    expect(n.id).not.toContain('9d8c7b6a');
    expect(fs.readdirSync(path.join(root, 'context')).join(' ')).not.toContain('9d8c7b6a');
    expect(o.id).toBe('note-garden-plan-for-spring');
    const f = listContext(root).find(x => x.id === n.id)!;
    const html = renderNote({ analysis: analyzeFile(f, root), apps: [] } as never, 'n0nce');
    expect(html).not.toContain(KEY);
    expect(html).not.toContain('9d8c7b6a5f4e');
  });
});
