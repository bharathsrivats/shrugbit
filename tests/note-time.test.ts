// A note keeps its time when an update changes nothing: a sort that may only tighten, asked to file a note where it already
// is, used to rewrite and restamp it, and that time reached apps (the life simulator, 2026-10-02).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem, getContext, updateItem } from '../src/context/vault.js';

describe('a note\'s time', () => {
  it('stays when an update changes nothing, and moves when it does', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-note-time-'));
    const f = addItem({ kind: 'note', text: 'The standup moved to Monday mornings.', share: 'personal', now: '2026-09-01T09:00:00.000Z' }, root);
    const file = path.join(root, 'context', getContext(f.id, root)!.file);
    const bytes = fs.readFileSync(file, 'utf8');
    updateItem(f.id, { share: 'personal', now: '2026-10-02T09:00:00.000Z' }, root);
    updateItem(f.id, { silo: 'work', siloBy: 'model', now: '2026-10-02T09:00:01.000Z' }, root);
    // The model asks for work, then for something looser: refused, so nothing changes.
    updateItem(f.id, { silo: 'other', siloBy: 'model', now: '2026-10-02T09:00:02.000Z' }, root);
    expect(getContext(f.id, root)!.updated).toBe('2026-10-02T09:00:01.000Z');
    expect(fs.readFileSync(file, 'utf8')).not.toBe(bytes);
    const after = fs.readFileSync(file, 'utf8');
    updateItem(f.id, { silo: 'work', siloBy: 'model', now: '2026-10-02T09:00:03.000Z' }, root);
    expect(fs.readFileSync(file, 'utf8')).toBe(after);
    updateItem(f.id, { share: 'private', now: '2026-10-02T09:00:04.000Z' }, root);
    expect(getContext(f.id, root)!.updated).toBe('2026-10-02T09:00:04.000Z');
  });
});
