// An offer was labelled "fits your details" while a chip beside it said one of the person's deal-breakers was "not mentioned".
// The match rule is unchanged (an offer that does not mention a deal-breaker is not ruled out); the label now says only what
// is known: "fits your details" when every want is met and every deal-breaker is answered, "fits what the seller says" when
// some deal-breaker is not mentioned.
import { describe, it, expect } from 'vitest';
import vm from 'node:vm';
import { renderWishlist } from '../src/ui/wishlist.js';
import { judgeOffer } from '../src/demand/fit.js';
import { runPage } from './helpers/page-vm.js';

const page = runPage(renderWishlist('n'), { path: '/wishlist' });
const card = (fit: unknown, price = 'inside') => vm.runInContext(`offerCard(${JSON.stringify({ offer: { id: 'o1', item: 'Ergonomic office chair', seller: 'Maple & Pine', price: 180, details: 'Mesh back, adjustable arms.' }, fit, price, interested: false })})`, page.ctx) as string;

describe('the Wishlist fit label', () => {
  it('the rule: a deal-breaker the offer does not mention is listed as not mentioned, and the verdict stays "fits"', () => {
    const fit = judgeOffer('adjustable arms, no leather', 'Ergonomic office chair. Mesh back, adjustable arms.');
    expect(fit.verdict).toBe('fits');
    expect(fit.unsaid.length).toBe(1);
  });
  it('with a deal-breaker not mentioned the label does not say "fits your details"', () => {
    const fit = judgeOffer('adjustable arms, no leather', 'Ergonomic office chair. Mesh back, adjustable arms.');
    const html = card(fit, 'under');
    expect(html).not.toMatch(/fits your details/);
    expect(html).toMatch(/fits what the seller says/);
    expect(html).toMatch(/not mentioned/);
  });
  it('with every want met and nothing unmentioned the label is still "fits your details"', () => {
    const fit = judgeOffer('adjustable arms', 'Ergonomic office chair. Mesh back, adjustable arms.');
    expect(fit.unsaid.length).toBe(0);
    expect(card(fit)).toMatch(/fits your details/);
  });
  it('a want the offer does not mention still says "ask the seller", and a broken deal-breaker still says so', () => {
    expect(card(judgeOffer('headrest', 'Ergonomic office chair.'))).toMatch(/ask the seller/);
    expect(card(judgeOffer('no leather', 'Leather office chair.'))).toMatch(/breaks a deal-breaker/);
  });
});
