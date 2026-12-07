import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseDoc, toContextFile } from '../src/context/doc.js';
import { addItem, addPaste, importFiles, listContext, getContext, updateItem, trashItem, splitItems, LIMITS } from '../src/context/vault.js';

const FIX = path.join(__dirname, 'fixtures');
const read = (name: string) => new Uint8Array(fs.readFileSync(path.join(FIX, name)));

let root: string;
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-ctx-')); });

describe('parseDoc', () => {
  it('reads nested Claude-memory frontmatter', () => {
    const d = parseDoc(fs.readFileSync(path.join(FIX, 'claude-memory.md'), 'utf8'));
    expect(d.hadFrontmatter).toBe(true);
    expect((d.meta.metadata as Record<string, unknown>).type).toBe('user');
    expect(d.body.startsWith('Alex is a landscape architect')).toBe(true);
  });
  it('strips BOM and CRLF', () => {
    const d = parseDoc(fs.readFileSync(path.join(FIX, 'windows-notes.md'), 'utf8'));
    expect(d.body.startsWith('# Windows note')).toBe(true);
    expect(d.body.includes('\r')).toBe(false);
  });
  it('keeps broken frontmatter as text instead of throwing', () => {
    const d = parseDoc(fs.readFileSync(path.join(FIX, 'bad-frontmatter.md'), 'utf8'));
    expect(d.warnings.length).toBe(1);
    expect(d.body).toContain('Body after broken frontmatter.');
  });
  it('refuses a YAML alias bomb without hanging', () => {
    const t0 = performance.now();
    const d = parseDoc(fs.readFileSync(path.join(FIX, 'yaml-bomb.md'), 'utf8'));
    expect(performance.now() - t0).toBeLessThan(500);
    expect(d.warnings.length).toBe(1);
  });
  it('handles empty frontmatter', () => {
    const d = parseDoc('---\n---\nhello');
    expect(d.hadFrontmatter).toBe(true);
    expect(d.body).toBe('hello');
  });
});

describe('kind detection on real-world shapes', () => {
  const kindOf = (name: string) => toContextFile(name, fs.readFileSync(path.join(FIX, name), 'utf8')).kind;
  it('Claude memory type:user becomes about', () => expect(kindOf('claude-memory.md')).toBe('about'));
  it('SKILL.md becomes skill', () => expect(kindOf('SKILL.md')).toBe('skill'));
  it('Obsidian preference note becomes preference', () => expect(kindOf('obsidian-reading.md')).toBe('preference'));
  it('Notion export name becomes preference', () => expect(kindOf('Reading Preferences 1f2e3d4c5b6a79808a1b2c3d4e5f6071.md')).toBe('preference'));
  it('Obsidian tags include inline hashtags', () => {
    const f = toContextFile('obsidian-reading.md', fs.readFileSync(path.join(FIX, 'obsidian-reading.md'), 'utf8'));
    expect(f.tags).toEqual(['focus', 'orchards', 'reading', 'woodworking']);
  });
  it('a file with no sharing level is private and unreviewed (fail closed)', () => {
    const f = toContextFile('SKILL.md', fs.readFileSync(path.join(FIX, 'SKILL.md'), 'utf8'));
    expect(f.share).toBe('private');
    expect(f.shareExplicit).toBe(false);
  });
});

describe('importFiles: the upload matrix', () => {
  const all = [
    'claude-memory.md', 'SKILL.md', 'obsidian-reading.md', 'Reading Preferences 1f2e3d4c5b6a79808a1b2c3d4e5f6071.md',
    'chatgpt-memories.txt', 'windows-notes.md', 'latin1.md', 'empty.md', 'bad-frontmatter.md', 'injection.md',
    'share-claim.md', 'yaml-bomb.md', 'photo-renamed.md',
  ];
  it('accepts text files, rejects binary, non-UTF-8 and empty with a reason', () => {
    const r = importFiles(all.map(n => ({ name: n, data: read(n) })), {}, root);
    const rejected = Object.fromEntries(r.rejected.map(x => [x.name, x.reason]));
    expect(rejected['photo-renamed.md']).toBe('binary content, not text');
    expect(rejected['latin1.md']).toBe('not UTF-8 text');
    expect(rejected['empty.md']).toBe('empty file');
    expect(r.added.length).toBe(all.length - 3);
    expect(r.added.length + r.rejected.length).toBe(all.length);
  });
  it('every upload lands private and unreviewed, even one that claims public', () => {
    const r = importFiles([{ name: 'share-claim.md', data: read('share-claim.md') }], {}, root);
    const f = r.added[0];
    expect(f.share).toBe('private');
    expect(f.shareExplicit).toBe(false);
    expect((f.meta.shrugbit as Record<string, unknown>).suggested_share).toBe('public');
  });
  it('restoring a trusted backup keeps the sharing level', () => {
    const r = importFiles([{ name: 'share-claim.md', data: read('share-claim.md') }], { trustShare: true }, root);
    expect(r.added[0].share).toBe('public');
    expect(r.added[0].shareExplicit).toBe(true);
  });
  it('path traversal names are flattened into the vault folder', () => {
    const r = importFiles([{ name: '../../../etc/passwd.md', data: new TextEncoder().encode('hi there') }], {}, root);
    expect(r.added[0].file).toBe('passwd.md');
    expect(fs.existsSync(path.join(root, 'context', 'passwd.md'))).toBe(true);
  });
  it('rejects other extensions and oversize files', () => {
    const big = new Uint8Array(LIMITS.fileBytes + 1).fill(97);
    const r = importFiles([
      { name: 'notes.pdf', data: new TextEncoder().encode('x') },
      { name: 'big.md', data: big },
    ], {}, root);
    expect(r.rejected.map(x => x.reason)).toEqual(['only .md, .markdown or .txt files are accepted', 'larger than 512 KB']);
  });
  it('name collisions get a numeric suffix, never overwrite', () => {
    const data = new TextEncoder().encode('same name');
    importFiles([{ name: 'a.md', data }, { name: 'a.md', data }], {}, root);
    expect(listContext(root).map(f => f.file)).toEqual(['a-2.md', 'a.md']);
  });
  it('strips the Notion id from the stored name', () => {
    const r = importFiles([{ name: 'Reading Preferences 1f2e3d4c5b6a79808a1b2c3d4e5f6071.md', data: read('Reading Preferences 1f2e3d4c5b6a79808a1b2c3d4e5f6071.md') }], {}, root);
    expect(r.added[0].file).toBe('reading-preferences.md');
  });
});

describe('typed and pasted items', () => {
  it('addItem writes an atomic file with explicit sharing', () => {
    const f = addItem({ kind: 'preference', stance: 'more', text: 'privacy, open source, self-hosting', share: 'personal', now: '2026-09-25T00:00:00.000Z' }, root);
    expect(f.file).toBe('preference-privacy-open-source-self-hosting.md');
    expect(f.share).toBe('personal');
    expect(f.shareExplicit).toBe(true);
    expect(f.stance).toBe('more');
    const mode = fs.statSync(path.join(root, 'context', f.file)).mode & 0o777;
    expect(mode).toBe(0o600);
  });
  it('rejects empty text, unknown kinds and oversize typed text', () => {
    expect(() => addItem({ kind: 'about', text: '   ', share: 'personal' }, root)).toThrow('text is empty');
    expect(() => addItem({ kind: 'bogus' as never, text: 'x', share: 'personal' }, root)).toThrow('unknown kind');
    expect(() => addItem({ kind: 'about', text: 'x'.repeat(LIMITS.typedChars + 1), share: 'personal' }, root)).toThrow('longer than');
  });
  it('splitItems splits a ChatGPT memory paste and drops duplicates', () => {
    const items = splitItems(fs.readFileSync(path.join(FIX, 'chatgpt-memories.txt'), 'utf8'));
    expect(items).toEqual([
      'Is a landscape architect working on public parks.',
      'Prefers concise answers with numbers.',
      'Lives in California.',
      'Is learning Rust on weekends.',
    ]);
  });
  it('addPaste with split creates one file per memory, typed the way ChatGPT writes them', () => {
    const files = addPaste({ text: fs.readFileSync(path.join(FIX, 'chatgpt-memories.txt'), 'utf8'), share: 'personal', split: true }, root);
    expect(files.length).toBe(4);
    expect(listContext(root).length).toBe(4);
    // "Is a landscape architect..." / "Prefers concise..." / "Lives in..." / "Is learning Rust..."
    expect(files.map(f => f.kind)).toEqual(['about', 'preference', 'about', 'about']);
  });
  it('third-person dislikes become avoid preferences', () => {
    const [f] = addPaste({ text: 'Dislikes long meetings without an agenda.', share: 'personal', split: true }, root);
    expect([f.kind, f.stance]).toEqual(['preference', 'avoid']);
  });
  it('update and trash only touch files the listing returned', () => {
    const f = addItem({ kind: 'about', text: 'Works on parks', share: 'personal' }, root);
    expect(updateItem(f.id, { share: 'private' }, root).share).toBe('private');
    expect(() => updateItem('../../etc/passwd', { share: 'public' }, root)).toThrow('not found');
    expect(trashItem('../../etc/passwd', root)).toBe(false);
    expect(trashItem(f.id, root)).toBe(true);
    expect(getContext(f.id, root)).toBeNull();
    expect(fs.readdirSync(path.join(root, 'trash')).length).toBe(1);
  });
  it('symlinks in the vault folder are ignored', () => {
    const target = path.join(root, 'outside.md');
    fs.writeFileSync(target, '---\nshrugbit:\n  share: public\n---\nsecret outside the vault');
    fs.mkdirSync(path.join(root, 'context'), { recursive: true });
    fs.symlinkSync(target, path.join(root, 'context', 'link.md'));
    expect(listContext(root).find(f => f.id === 'link')).toBeUndefined();
  });
});
