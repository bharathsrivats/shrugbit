// The note page puts the note's id into its script as data. Like the three values beside it, it must not be able to close the script:
// an id that holds a quote and angle brackets is written with `<` as \u003c.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem, listContext } from '../src/context/vault.js';
import { analyzeFile } from '../src/sentinel/analyze.js';
import { renderNote } from '../src/ui/note.js';

const made: string[] = [];
afterAll(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });

describe('a note whose id holds a quote and angle brackets', () => {
  it('cannot close the page script or add markup', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-note-id-')); made.push(root);
    const n = addItem({ kind: 'note', text: 'Garden plan for spring.', share: 'personal' }, root);
    const f = { ...listContext(root).find(x => x.id === n.id)!, id: 'x"</script><img src=x onerror=alert(1)>' };
    const analysis = analyzeFile(f, root);
    const html = renderNote({ analysis, apps: [] } as never, 'n0nce');
    expect(html).not.toContain('</script><img');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('const FILE = "x\\"\\u003c/script>\\u003cimg src=x onerror=alert(1)>";');
  });
});
