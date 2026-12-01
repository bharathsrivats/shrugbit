// Conformance, docs/SPEC.md section 3 (sentences): what a sentence's key is made of, and that decisions follow the exact
// words. Each test makes its own vault folder with invented sample notes.
import { describe, it, expect } from 'vitest';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem, listContext } from '../../src/context/vault.js';
import { analyzeFile } from '../../src/sentinel/analyze.js';
import { recordUser } from '../../src/sentinel/state.js';
import { ensureHome } from '../../src/home.js';

const tmpRoot = (name: string): string => fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-conf-${name}-`));
const sha256 = (s: string): string => crypto.createHash('sha256').update(s).digest('hex');
const analysis = (root: string, id: string) => analyzeFile(listContext(root).find(f => f.id === id)!, root);

describe('S3-1: a sentence key is made of its note and its exact words', () => {
  it('each unit key is the start of sha256 over the note id, a NUL byte and the exact words, computed here without Shrugbit\'s code', () => {
    const root = tmpRoot('key');
    const f = addItem({ kind: 'note', text: '# Garden\n\nThe tomatoes went in on Saturday.\n\n- Basil by the door\n- Mint in a pot', share: 'personal' }, root);
    const a = analysis(root, f.id);
    expect(a.spans.length).toBeGreaterThanOrEqual(3);
    for (const s of a.spans) {
      // Shrugbit stores the first 24 hex characters of the digest (see the finding on S3-1 in docs/CONFORMANCE.md).
      expect(sha256(`${f.id}\0${s.text}`).startsWith(s.key), s.text).toBe(true);
      expect(s.key).toMatch(/^[0-9a-f]{24,64}$/);
    }
    // The same words in another note are another sentence.
    const g = addItem({ kind: 'note', text: 'The tomatoes went in on Saturday.', share: 'personal' }, root);
    const other = analysis(root, g.id).spans.find(s => s.text === 'The tomatoes went in on Saturday.')!;
    const mine = a.spans.find(s => s.text === 'The tomatoes went in on Saturday.')!;
    expect(other.key).not.toBe(mine.key);
  });

  it('editing a sentence clears its decisions; an unchanged sentence beside it keeps them', () => {
    const root = tmpRoot('edit');
    const f = addItem({ kind: 'note', text: 'The tomatoes went in on Saturday.\n\nThe basil goes by the back door.', share: 'personal' }, root);
    const before = analysis(root, f.id);
    for (const s of before.spans) recordUser(root, f.id, s.key, { silo: 'interests', sub: 'hobbies' });
    const filed = analysis(root, f.id);
    expect(filed.spans.map(s => s.state)).toEqual(['shareable', 'shareable']);
    expect(filed.spans.every(s => s.user?.silo === 'interests')).toBe(true);

    // The person edits the first sentence in their own editor (a vault is a folder of Markdown notes).
    const file = path.join(ensureHome(root).context, `${f.id}.md`);
    const raw = fs.readFileSync(file, 'utf8');
    expect(raw).toContain('\n\nThe tomatoes went in on Saturday.');
    fs.writeFileSync(file, raw.replace('\n\nThe tomatoes went in on Saturday.', '\n\nThe tomatoes went in on Sunday.'));
    const after = analysis(root, f.id);
    const edited = after.spans.find(s => s.text.includes('Sunday'))!;
    const kept = after.spans.find(s => s.text.includes('basil'))!;
    expect(edited.user).toBeNull();
    expect(edited.state).not.toBe('shareable');
    expect(kept.user?.silo).toBe('interests');
    expect(kept.state).toBe('shareable');
  });
});
