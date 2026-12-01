// A NEW note's id never holds an Iron Chest value (control 186, extended 2026-11-19, persona test D3). Each note row on the Me page
// carries data-id="note-<slug of the first words>", so a first sentence that held a chest value put the value in the page's source.
// Now a new note whose title holds an item, and an imported file named by one, get a neutral id. Existing notes keep their ids.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem, listContext } from '../src/context/vault.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { addChestItem } from '../src/chest/chest.js';

const PASS = 'note ids test passphrase, long enough';
const made: string[] = [];
afterAll(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });

const COMBO = '36-12-79';
const ROUTING = '325081403';
const LONG = 'AB-4417-9082-5531';
const SAFE_NOTE = `The office safe combination is ${COMBO} left right left. Spare lanyards live in the second drawer.`;
const WIRE_NOTE = `Wire instructions routing ${ROUTING} account 441700 for the landlord. Rent is due on the first.`;
const LONG_NOTE = `Parcel reference ${LONG} was on the slip. The depot closes at five.`;
const PLAIN_NOTE = 'Lunch Fridays at the oyster counter. Bring cash for the tip jar.';

function vault(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-note-ids-'));
  made.push(d);
  return path.join(d, 'vault');
}
const addItems = (root: string) => {
  addChestItem({ label: 'Safe combination', kind: 'password', value: COMBO }, root);
  addChestItem({ label: 'Routing number', kind: 'number', value: ROUTING }, root);
  addChestItem({ label: 'Parcel account', kind: 'id', value: LONG }, root);
};
const alnum = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const pieces = (v: string) => { const a = alnum(v); const out: string[] = []; for (let i = 0; i + 8 <= a.length; i++) out.push(a.slice(i, i + 8)); return out; };

describe('a new note whose first sentence holds a chest value gets a neutral id', () => {
  it('the id is "note-" and random characters; the value and its pieces are in no id and no file name; the control keeps its name', () => {
    const root = vault();
    addItem({ kind: 'note', text: 'Starter note.', share: 'personal' }, root);
    encryptVault(root, { keychain: false, passphrase: PASS });
    addItems(root);
    const a = addItem({ kind: 'note', text: SAFE_NOTE, share: 'personal' }, root);
    const b = addItem({ kind: 'note', text: WIRE_NOTE, share: 'personal' }, root);
    const c = addItem({ kind: 'note', text: LONG_NOTE, share: 'personal' }, root);
    const p = addItem({ kind: 'note', text: PLAIN_NOTE, share: 'personal' }, root);
    for (const n of [a, b, c]) expect(n.id).toMatch(/^note-[0-9a-f]{12}$/);
    expect(p.id).toMatch(/^note-lunch-fridays-at-the-oyster-counter-bring-cash/);
    const ids = listContext(root).map(f => f.id).join(' ');
    for (const v of [COMBO, ROUTING, LONG, ...pieces(LONG)]) expect(alnum(ids)).not.toContain(alnum(v));
    // The note itself is unchanged: its text and title are as written.
    expect(listContext(root).find(f => f.id === a.id)!.body).toContain(COMBO);
    expect(listContext(root).find(f => f.id === a.id)!.title).toContain('office safe');
  });
  it('an imported file named after a chest value is not named by it either', async () => {
    const { importFiles } = await import('../src/context/vault.js');
    const root = vault();
    addItem({ kind: 'note', text: 'Starter note.', share: 'personal' }, root);
    encryptVault(root, { keychain: false, passphrase: PASS });
    addItems(root);
    const r = importFiles([{ name: `${COMBO} safe.md`, data: new TextEncoder().encode('Some text about a safe.') }, { name: 'groceries.md', data: new TextEncoder().encode('Milk and eggs.') }], {}, root);
    expect(r.added[0].id).toMatch(/^note-[0-9a-f]{12}$/);
    expect(r.added[1].id).toBe('groceries');
  });
});

