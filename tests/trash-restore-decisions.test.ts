// A note put back from the Trash keeps what the person decided about its sentences. Decisions are keyed by the note and
// the words, and a note whose name was taken while it was in the Trash comes back under another name: before
// 2026-10-03 its "keep private" choices were lost there, and the sorter could share a sentence the person had held back.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem, listTrash, restoreItem, trashItem } from '../src/context/vault.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordModel, recordUserMany } from '../src/sentinel/state.js';
import { createGrant, loadGrants } from '../src/connect/grants.js';
import { viewFor } from '../src/sentinel/policy.js';
import { KINDS } from '../src/context/doc.js';

const roots: string[] = [];
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
const vault = () => { const r = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-restore-')); roots.push(r); return r; };

/** What a shopping app reads of a note now. */
function shopperSees(root: string, id: string): string {
  const g = loadGrants(root).find(x => x.vendor === 'Shop')!;
  const a = analyzeVault(root).find(x => x.file.id === id);
  return a ? viewFor(g, a).text : '';
}
/** The sorter's confident verdict, as the background sort records it for sentences it has not seen. */
const sortAsShopping = (root: string, id: string) => {
  const a = analyzeVault(root).find(x => x.file.id === id)!;
  recordModel(root, id, a.spans.map(s => ({ key: s.key, silo: 'shopping' as const, sub: 'orders', flag: 'ok' as const, margin: 0.4 })), { model: 'embed:test', prompt: 'embed-v1' });
};

describe('a note put back from the Trash', () => {
  it('under another name, because its own was taken meanwhile, keeps the person\'s "keep private"', () => {
    const root = vault();
    createGrant({ vendor: 'Shop', kinds: [...KINDS], shares: ['personal', 'public'], silos: ['shopping'], mode: 'read' }, root);
    const n = addItem({ kind: 'note', title: 'Shopping list', text: 'Pick up oat milk.\n\nCollect the parcel for Marta at the kiosk.', share: 'personal' }, root);
    sortAsShopping(root, n.id);
    // The person keeps the second line private (nothing in it that a rule would lock); the first goes to the shopping app.
    const [first, second] = analyzeVault(root).find(x => x.file.id === n.id)!.spans;
    recordUserMany(root, [{ fileId: n.id, key: second.key, d: { hold: true } }, { fileId: n.id, key: first.key, d: { silo: 'shopping', sub: 'orders' } }]);
    expect(shopperSees(root, n.id)).toContain('oat milk');
    expect(shopperSees(root, n.id)).not.toContain('Marta');

    trashItem(n.id, root);
    // A new list takes the name; then the old one is put back.
    addItem({ kind: 'note', title: 'Shopping list', text: 'Bin bags.', share: 'personal' }, root);
    const back = restoreItem(listTrash(root)[0].name, root)!;
    expect(back).not.toBe(n.id);
    // The sorter files the "new" sentences as it did before.
    sortAsShopping(root, back);
    expect(shopperSees(root, back)).toContain('oat milk');
    expect(shopperSees(root, back)).not.toContain('Marta');
  });

  it('under its own name keeps everything, and a name that is not in the Trash restores nothing', () => {
    const root = vault();
    createGrant({ vendor: 'Shop', kinds: [...KINDS], shares: ['personal', 'public'], silos: ['shopping'], mode: 'read' }, root);
    const n = addItem({ kind: 'note', title: 'Errands', text: 'Return the drill.\n\nBuy the gift for Jonas at the market.', share: 'personal' }, root);
    sortAsShopping(root, n.id);
    const spans = analyzeVault(root).find(x => x.file.id === n.id)!.spans;
    // The person holds the second line and files the first (a line only the local model placed would not reach a shopping-only
    // app: D-STEADY-HOLD).
    recordUserMany(root, [{ fileId: n.id, key: spans[1].key, d: { hold: true } }, { fileId: n.id, key: spans[0].key, d: { silo: 'shopping', sub: 'orders' } }]);
    trashItem(n.id, root);
    expect(restoreItem(listTrash(root)[0].name, root)).toBe(n.id);
    expect(shopperSees(root, n.id)).toContain('drill');
    expect(shopperSees(root, n.id)).not.toContain('Jonas');
    expect(restoreItem('../../etc/passwd', root)).toBeNull();
  });
});
