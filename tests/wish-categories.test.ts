// Your own words for a wish: a category, a kind, details and a flexible budget. Only a label from the shared list, a city,
// a price band and the week can ever leave; the words, details and exact budget stay here and are used to check offers
// on this computer. A board refuses anything that is not a label from the list, whatever a client sends.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { labelFor, isKnown, TAXONOMY, norm } from '../src/demand/taxonomy.js';
import { judgeOffer, readDetails } from '../src/demand/fit.js';
import { addWish, previewWish } from '../src/demand/holder.js';
import { Board } from '../src/demand/board.js';
import { CELL_RE, cellId, cellsFor, isoWeek } from '../src/demand/protocol.js';
import { addChestItem } from '../src/chest/chest.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { addItem } from '../src/context/vault.js';

describe('the shared list', () => {
  it('names the kind people mean, in their own words', () => {
    const cases: Array<[string, string, string]> = [
      ['Furniture', 'Computer chair', 'furniture/office-chair'], ['', 'standing desk', 'furniture/desk'], ['', 'linen couch', 'furniture/sofa'],
      ['baby stuff', 'pram', 'baby/stroller'], ['Kitchen', 'espresso machine', 'appliances/coffee'], ['Cars', 'Tesla Model 3', 'vehicles/car'],
      ['bike', 'e-bike for commuting', 'bikes/ebike'], ['Electronics', 'iPhone 15 Pro', 'electronics/phone'], ['clothes', 'winter jacket', 'clothing/jacket'],
      ['Electronics', 'noise cancelling headphones', 'electronics/audio'], ['Home', 'floor lamp', 'home/lighting'],
    ];
    for (const [c, k, want] of cases) { const l = labelFor(c, k); expect(`${l.cat}/${l.kind}`, `${c} / ${k}`).toBe(want); expect(l.exact).toBe(true); }
  });
  it('words not on the list fall back to the category alone, or to "Something else": never to the words', () => {
    expect(labelFor('Furniture', 'chaise longue')).toMatchObject({ cat: 'furniture', kind: 'other', exact: false });
    expect(labelFor('Books', 'rare first edition')).toMatchObject({ cat: 'other', kind: 'other', exact: false });
    // A personal reason inside the words is not a label: it never leaves.
    const l = labelFor('', 'chair for my back after my spine surgery');
    expect(l.label).not.toMatch(/back|spine|surgery/);
  });
  it('every label is well formed, and plural and case do not matter', () => {
    for (const c of TAXONOMY) for (const k of c.kinds) { expect(isKnown(c.id, k.id)).toBe(true); expect(`${c.id}/${k.id}`).toMatch(/^[a-z]+(?:-[a-z]+)*\/[a-z0-9]+(?:-[a-z0-9]+)*$/); }
    expect(norm('Office Chairs')).toBe(norm('office chair'));
    expect(labelFor('FURNITURE', 'SOFAS').kind).toBe('sofa');
    expect(isKnown('furniture', 'my-secret-chair')).toBe(false);
  });
});

describe('your details, checked on this computer', () => {
  it('reads wants, alternatives and deal-breakers', () => {
    expect(readDetails('linen lining, no polyester, adjustable arms')).toMatchObject({ want: [['linen lining'], ['adjustable arm']], avoid: ['polyester'] });
    expect(readDetails('linen or cotton; must have wheels, nothing leather, PVC-free')).toMatchObject({ want: [['linen', 'cotton'], ['wheel']], avoid: ['leather', 'pvc'] });
    expect(readDetails('')).toMatchObject({ want: [], avoid: [] });
    // "don't want" was read as a want ("don t want polyester"), so an offer with polyester was not ruled out.
    for (const d of ["don't want polyester", 'I don’t like polyester', 'do not want polyester']) expect(readDetails(d), d).toMatchObject({ want: [], avoid: ['polyester'] });
    // A leading "I" or "we" hid both kinds: "I prefer oak" became the want "prefer oak", which no offer ever matched.
    expect(readDetails('I prefer oak, we hate glass')).toMatchObject({ want: [['oak']], avoid: ['glass'] });
    expect(judgeOffer('I prefer oak', 'Oak bookcase').verdict).toBe('fits');
  });
  it('an offer that names a deal-breaker is out; one that says it has none of it fits; one that says nothing is "check"', () => {
    const d = 'linen lining, no polyester, adjustable arms';
    expect(judgeOffer(d, 'Ergonomic chair. linen lining, adjustable arms, oak base').verdict).toBe('fits');
    expect(judgeOffer(d, 'Mesh chair. polyester mesh back, fixed arms')).toMatchObject({ verdict: 'no', broken: ['polyester'] });
    expect(judgeOffer(d, 'Office chair. linen lining, polyester-free, adjustable arms')).toMatchObject({ verdict: 'fits', met: ['no polyester', 'linen lining', 'adjustable arms'], unsaid: [] });
    expect(judgeOffer(d, 'Chair.')).toMatchObject({ verdict: 'check', unknown: ['linen lining', 'adjustable arms'] });
    // A deal-breaker the seller does not mention does not rule the offer out, but the page says it was not mentioned.
    expect(judgeOffer(d, 'Ergonomic chair. linen lining, adjustable arms')).toMatchObject({ verdict: 'fits', unsaid: ['no polyester'] });
    expect(judgeOffer("don't want polyester", 'Office chair, polyester blend cover')).toMatchObject({ verdict: 'no', broken: ['polyester'] });
    expect(judgeOffer('linen or cotton', 'Cotton sofa').verdict).toBe('fits');
    expect(judgeOffer('', 'anything').verdict).toBe('fits');
  });
  it('shows the person\'s own words back, not the matching form', () => {
    expect(judgeOffer('adjustable arms, no politics stickers', 'Chair with adjustable arms').met).toEqual(['adjustable arms']);
    expect(judgeOffer('posts from my friends', 'nothing').unknown).toEqual(['posts from friends']);
    expect(judgeOffer('no glass shelves', 'Bookcase, glass shelves')).toMatchObject({ verdict: 'no', broken: ['glass shelves'] });
  });
});

describe('what leaves, and what does not', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-wish-cat-'));
  it('the preview shows the label, the city and the band; your words, details and exact budget stay', () => {
    const p = previewWish({ category: 'Furniture', kind: 'Computer chair', details: 'linen lining, no polyester', budget: 200, tolerance: 10, region: 'Oakland', weeks: 4 }, root);
    expect(p).toMatchObject({ label: 'Furniture › Office chairs', exact: true, band: 250, minPrice: 180, maxPrice: 220 });
    expect(p.sellersSee).toBe('Furniture › Office chairs · Oakland · up to $250 · this week');
    // The top band was $100,000, so a $500,000 wish at 50% flexibility read "up to $100,000".
    expect(previewWish({ category: 'vehicles', kind: 'car', budget: 500000, tolerance: 50, region: 'Oakland', weeks: 4 })).toMatchObject({ band: 1000000, maxPrice: 750000 });
    expect(previewWish({ category: 'vehicles', kind: 'car', budget: 120000, tolerance: 0, region: 'Oakland', weeks: 4 }).band).toBe(250000);
    expect(p.sellersSee).not.toMatch(/linen|polyester|Computer|200|180|220/);
    expect(p.staysHere.join(' ')).toMatch(/Computer chair.*details.*\$180 to \$220/);
  });
  it('the signal is only the label, the city, the band and the week; unknown words send only the category', () => {
    const w = addWish({ category: 'Furniture', kind: 'chaise longue', details: 'velvet, PLANTED-PRIVATE', budget: 900, tolerance: 20, region: 'San Francisco', weeks: 2 }, root);
    const cell = cellId(cellsFor(w)[0]);
    expect(cell).toBe(`furniture/other|san-francisco|<=2500|${isoWeek()}`); // $900 + 20% = $1,080: the next band up
    expect(cell).not.toMatch(/chaise|velvet|PLANTED|900|1080/);
  });
  it('budgets and flexibility are checked; the top of the range decides the band', () => {
    expect(() => addWish({ category: 'Furniture', kind: 'desk', budget: 0, region: 'Oakland', weeks: 4 }, root)).toThrow(/budget/);
    expect(() => addWish({ category: 'Furniture', kind: 'desk', budget: 600_000, region: 'Oakland', weeks: 4 }, root)).toThrow(/500,000/);
    expect(() => addWish({ category: 'Furniture', kind: 'desk', budget: 100, tolerance: 60, region: 'Oakland', weeks: 4 }, root)).toThrow(/flexibility/);
    expect(() => addWish({ category: '', kind: '', budget: 100, region: 'Oakland', weeks: 4 }, root)).toThrow(/looking for/);
    const w = addWish({ category: 'Furniture', kind: 'desk', budget: 240, tolerance: 10, region: 'Oakland', weeks: 4 }, root);
    expect([w.minPrice, w.maxPrice]).toEqual([216, 264]);
    expect(cellsFor(w)[0].band).toBe(500);
  });
  it('an Iron Chest item cannot go into a wish, not even into the details that stay here', () => {
    const r2 = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-wish-chest-'));
    addItem({ kind: 'note', text: 'Vault for the wish test.', share: 'personal' }, r2);
    encryptVault(r2, { keychain: false, passphrase: 'wish test passphrase long enough' });
    addChestItem({ label: 'Diagnosis', value: 'multiple sclerosis', kind: 'text' }, r2);
    expect(() => addWish({ category: 'Furniture', kind: 'office chair', details: 'good for multiple sclerosis', budget: 200, region: 'Oakland', weeks: 4 }, r2)).toThrow(/Iron Chest/);
  });
  it('a board refuses anything that is not a label from the list, whatever a client sends', () => {
    const board = new Board({ port: 0, dir: fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-wish-board-')) });
    const week = isoWeek();
    const fake = { claimHash: 'a'.repeat(64), ringId: 'r0', week, slot: 0, sig: { c0: '0', r: [], tag: '0' } };
    for (const cell of [`furniture/linen-chair-for-my-back|oakland|<=250|${week}`, `furniture/office-chair|oakland|<=251|${week}`, `couch|oakland|<=100|${week}`, `furniture/office chair|oakland|<=250|${week}`]) {
      expect(() => board.signal({ cell, ...fake }), cell).toThrow(/bad cell/);
    }
    expect(CELL_RE.test(`furniture/office-chair|oakland|<=250|${week}`)).toBe(true);
    expect(() => board.offer({ seller: 'x', cat: 'furniture', kind: 'made-up', region: 'Oakland', item: 'x', price: 10 })).toThrow(/unknown kind/);
    expect(() => board.report('x', 'furniture', 'made-up', 'Oakland')).toThrow(/unknown kind/);
  });
});
