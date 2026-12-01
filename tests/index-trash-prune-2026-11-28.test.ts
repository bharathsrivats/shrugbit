// A note moved to Trash leaves the search index at once, with no model running (2026-11-28, audit IDX-1).
// Before: passages were deleted only by a rebuild, and a rebuild first needs the local model server, so with it closed the note's
// text stayed in index.db (plain vault) and in the sealed snapshot (encrypted vault), and in any backup, until some later rebuild.
// The background check counted only sentences the index had not reached, never passages whose note was gone, so even with the
// model running a plain Trash started no rebuild. Made-up data, scratch folders, a fake model on a system-picked port for the first
// build, then an address nothing listens on.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem, trashItem, listContext } from '../src/context/vault.js';
import { buildIndex, pruneRemovedNotes } from '../src/understand/indexer.js';
import { indexBehind } from '../src/understand/retrieve.js';
import { IndexStore } from '../src/understand/store.js';
import { encryptVault, readDbSnapshot } from '../src/secure/vault-fs.js';
import { startFakeOllama } from './helpers/fake-ollama.js';

const made: string[] = [];
afterAll(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
const CANARY = 'ZQXTRASH-made-up-diagnosis-4417';
const DOWN = { url: 'http://127.0.0.1:9', local: true, remoteAllowed: false }; // nothing listens on the discard port
const rawHolding = (root: string) => fs.readdirSync(root).filter(f => f.startsWith('index.db') && !f.endsWith('.sbe'))
  .map(f => path.join(root, f)).filter(f => fs.statSync(f).isFile() && fs.readFileSync(f).includes(CANARY)).map(f => path.basename(f));

async function indexedVault(encrypted: boolean): Promise<{ root: string; id: string }> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-trash-prune-'));
  made.push(root);
  if (encrypted) encryptVault(root, { keychain: false, passphrase: 'made up passphrase for this test, long enough' });
  for (let i = 0; i < 6; i++) addItem({ kind: 'note', text: `Ordinary made-up note number ${i} about gardening and bread. `.repeat(8), share: 'personal' }, root);
  const n = addItem({ kind: 'note', text: `The clinic said ${CANARY} on Monday.`, share: 'personal' }, root);
  const fake = await startFakeOllama();
  try { await buildIndex(root, { ep: { url: fake.url, local: true, remoteAllowed: false } }); } finally { await fake.close(); }
  const s = new IndexStore(root);
  try { expect(s.chunks().some(c => c.text.includes(CANARY))).toBe(true); } finally { s.close(); } // control: it was indexed
  return { root, id: n.id };
}

describe('a note moved to Trash leaves the search index without a model', () => {
  it('plain vault: index.db holds no trace after Trash, with the model server unreachable', async () => {
    const { root, id } = await indexedVault(false);
    expect(rawHolding(root).length).toBeGreaterThan(0); // control: the canary is on disk before
    expect(trashItem(id, root)).toBe(true);
    await expect(buildIndex(root, { ep: DOWN })).rejects.toThrow(/not available/);
    const s = new IndexStore(root);
    try { expect(s.chunks().some(c => c.text.includes(CANARY))).toBe(false); expect(s.chunks().length).toBeGreaterThan(0); } finally { s.close(); }
    expect(rawHolding(root)).toEqual([]);
    expect(indexBehind(root)).toBe(0);
  });

  it('encrypted vault: the decrypted sealed snapshot holds no trace after Trash, with the model server unreachable', async () => {
    const { root, id } = await indexedVault(true);
    expect(readDbSnapshot(path.resolve(root), 'index.db')!.includes(CANARY)).toBe(true); // control
    expect(trashItem(id, root)).toBe(true);
    await expect(buildIndex(root, { ep: DOWN })).rejects.toThrow(/not available/);
    const snap = readDbSnapshot(path.resolve(root), 'index.db')!;
    expect(snap.length).toBeGreaterThan(4096);
    expect(snap.includes(CANARY)).toBe(false);
    expect(rawHolding(root)).toEqual([]);
  });

  it('a note removed while Shrugbit was closed is counted as behind, and the start prune clears it with no model', async () => {
    const { root, id } = await indexedVault(false);
    const file = listContext(root).find(f => f.id === id)!.file;
    fs.rmSync(path.join(root, 'context', file)); // gone outside the app: no Trash call ran
    expect(indexBehind(root)).toBeGreaterThan(0);
    expect(pruneRemovedNotes(root)).toBeGreaterThan(0);
    expect(rawHolding(root)).toEqual([]);
    expect(indexBehind(root)).toBe(0);
    expect(pruneRemovedNotes(root)).toBe(0); // nothing left to do
  });

  it('(control) live notes keep their passages and vectors through a prune', async () => {
    const { root } = await indexedVault(false);
    const s = new IndexStore(root);
    const before = s.chunks().length;
    s.close();
    expect(pruneRemovedNotes(root)).toBe(0);
    const t = new IndexStore(root);
    try { expect(t.chunks().length).toBe(before); expect(t.lackingRole('body')).toBe(0); } finally { t.close(); }
  });
});
