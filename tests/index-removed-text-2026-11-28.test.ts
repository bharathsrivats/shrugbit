// Text removed from the search index is gone from the bytes on disk and from the sealed snapshot (2026-11-28, audit G2-3).
// A note sent to Trash, or a line edited out, was deleted from the index tables, but SQLite only unlinks a deleted row's page:
// the text stayed in index.db (plain vault) and inside the sealed snapshot (encrypted vault), so a copy or backup of either carried
// what the person had removed (a password pasted into a note, say). secure_delete zeroes it; the write-ahead file is emptied; an
// index made before the fix is rebuilt once on its first opening. The canary is checked while the store is still open (stricter
// than after close, when SQLite would have folded the write-ahead file back) and after.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { IndexStore } from '../src/understand/store.js';
import { encryptVault, readDbSnapshot } from '../src/secure/vault-fs.js';
import type { Chunk } from '../src/understand/chunk.js';

const made: string[] = [];
afterAll(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
const vault = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-removed-text-')); made.push(d); return d; };
const CANARY = 'ZQXCANARY-made-up-diagnosis-7731';
const chunk = (id: string, text: string): Chunk => ({ id, fileId: `n-${id}`, ord: 0, heading: 'Made up', text, hash: `h-${id}`, kind: 'note', share: 'personal', title: 'Made up', tokens: 8, silo: 'health', bucket: 'health/misc', state: 'private', spans: [] });
const filler = () => Array.from({ length: 30 }, (_, i) => chunk(`f${i}`, 'ordinary filler text '.repeat(40)));
const rawFiles = (root: string) => fs.readdirSync(root).filter(f => f.startsWith('index.db')).map(f => path.join(root, f)).filter(f => fs.statSync(f).isFile());
const holding = (root: string) => rawFiles(root).filter(f => fs.readFileSync(f).includes(CANARY)).map(f => path.basename(f));

describe('removed text in the search index', () => {
  it('plain vault: after the note is replaced, no index file holds it, open or closed', () => {
    const root = vault();
    const s = new IndexStore(root);
    s.replaceChunks([chunk('c1', `I was told ${CANARY} today.`), ...filler()]);
    expect(rawFiles(root).some(f => fs.readFileSync(f).includes(CANARY))).toBe(true); // control: the canary was written
    s.replaceChunks(filler());
    expect(s.chunks().some(c => c.text.includes(CANARY))).toBe(false);
    expect(holding(root)).toEqual([]);
    s.close();
    expect(holding(root)).toEqual([]);
  });

  it('encrypted vault: the decrypted sealed snapshot does not hold it', () => {
    const root = vault();
    encryptVault(root, { keychain: false, passphrase: 'made up passphrase for this test, long enough' });
    const s = new IndexStore(root);
    s.replaceChunks([chunk('c1', `x ${CANARY} y`), ...filler()]);
    s.replaceChunks(filler());
    s.close();
    const snap = readDbSnapshot(path.resolve(root), 'index.db')!;
    expect(snap.length).toBeGreaterThan(4096);
    expect(snap.includes(CANARY)).toBe(false);
    expect(holding(root)).toEqual([]); // nothing plain beside the sealed file
    expect(fs.existsSync(path.join(root, 'index.db.sbe'))).toBe(true);
  });

  it('(control) the surviving text is still there and searchable', () => {
    const root = vault();
    const s = new IndexStore(root);
    s.replaceChunks([chunk('c1', `I was told ${CANARY} today.`), ...filler()]);
    s.replaceChunks(filler());
    expect(s.chunks().length).toBe(30);
    expect(s.chunks()[0].text).toContain('ordinary filler');
    s.close();
  });

  it('an index made before the fix is rebuilt once, on its first opening', () => {
    const root = vault();
    const s = new IndexStore(root);
    s.replaceChunks([chunk('c1', `I was told ${CANARY} today.`), ...filler()]);
    s.close();
    // Make it as an old build left it: secure_delete off, the text deleted, no mark that it was rebuilt.
    const old = new Database(path.join(root, 'index.db'));
    old.pragma('secure_delete = OFF');
    old.prepare('DELETE FROM chunks WHERE id = ?').run('c1');
    old.prepare("DELETE FROM meta WHERE key = 'scrubbed'").run();
    old.close();
    expect(holding(root)).toEqual(['index.db']); // control: the old file still carries it
    const again = new IndexStore(root);
    expect(holding(root)).toEqual([]);
    expect(again.chunks().length).toBe(30);
    again.close();
  });
});
