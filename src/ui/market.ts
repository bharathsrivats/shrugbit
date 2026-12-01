import {
  MARKET_CATEGORIES, MERCHANTS, PACKS, localMatch, visibleOffers, type PrivateProfile,
} from '../market/market.js';
import { esc, page, PREVIEW_NOTE, when } from './layout.js';

/**
 * The Market page: offers from made-up merchants, matched on this computer against the person's private budgets and
 * region, and proven with zero-knowledge proofs when the person chooses. A buyer who wants an offer buys it on the
 * merchant's own site. Shrugbit moves information, never money (2026-10-27): no fee, no bounty, no earnings here.
 * `unused`: the Verify wallet's unused region credentials for the profile's region (one wallet, 2026-10-10).
 */
export function renderMarket(prof: PrivateProfile, book: { overall?: number; byCategory: Record<string, number> }, unused: number, nonce: string): string {
  const merchant = (id: string) => MERCHANTS.find(m => m.id === id);

  const offers = visibleOffers(prof).map(o => {
    const local = localMatch(prof, o, book.byCategory);
    const rec = prof.matches[o.id];
    const m = merchant(o.merchantId);
    const result = rec ? `<div class="result">
      <div class="${rec.verified ? 'ok' : 'bad'}"><b>${rec.verified ? 'Merchant verified your proof' : 'Verification failed'}</b> · ${rec.proofBytes.toLocaleString()} bytes · proved in ${rec.proveMs} ms · checked in ${rec.verifyMs} ms</div>
      <ul class="checks">${rec.checks.map(c => `<li class="${c.pass ? 'ok' : 'bad'}">${c.pass ? 'pass' : 'fail'}: ${esc(c.name)}</li>`).join('')}</ul>
      <div class="two">
        <div><div class="label">They learned</div><ul>${rec.learned.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>
        <div><div class="label">They did not learn</div><ul>${rec.hidden.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>
      </div>
      <div class="row">${rec.verified && m ? `<a class="btn btn-primary" href="${esc(m.url)}" target="_blank" rel="noopener">Buy at seller</a><span class="muted">opens ${esc(m.name)}'s own page; what happens there is between you and them (this merchant is made up, so the address goes nowhere)</span>` : ''}
        ${rec.verified ? `<span class="pill pill-plain">${rec.firstMatch ? 'the merchant had not seen you before' : 'the merchant had seen this proof from you before'}</span>` : ''}</div>
    </div>` : '';
    return `<div class="offer">
      <div class="o-head"><b>${esc(o.title)}</b> <span class="muted">· ${esc(m?.name ?? o.merchantId)} · $${o.price}, the seller's own price</span>${o.hidden ? ' <span class="pill pill-ok">answered your signal</span>' : ''}</div>
      <div class="muted">Wants: ${esc(o.category)} budget of at least $${o.minBudget}, region in ${esc(o.regions.join(', '))}. Offers: ${esc(o.perk)}.</div>
      <div class="local ${local.match ? 'ok' : 'bad'}">On this device: ${local.match ? 'you match' : 'no match'} (${esc(local.reasons.join('; '))})</div>
      <div class="row"><button type="button" class="${local.match ? 'primary' : ''}" data-action="respond" data-id="${esc(o.id)}"${local.match ? '' : ' disabled'}>${rec ? 'Prove again' : 'Prove match privately'}</button>
        ${local.match ? '' : '<span class="muted">Nothing is sent for a non-match.</span>'}</div>
      ${result}
    </div>`;
  }).join('');

  // One budget book (2026-10-11): these are the wallet's budgets, the same ones Verify shows. Empty until the person states one.
  const budgets = MARKET_CATEGORIES.map(c => `<label class="check">${esc(c)} $<input type="number" name="b_${esc(c)}" min="0" max="16777215" value="${book.byCategory[c] ?? ''}" placeholder="not set" aria-label="${esc(c)} budget"></label>`).join('');
  const overall = `<p class="hint adv">These budgets are kept in your Verify wallet, beside your overall shopping budget (${book.overall !== undefined ? `$${book.overall.toLocaleString('en-US')}` : 'not set'}): one book, shown on both pages.</p>`;

  const signals = prof.signals.slice().reverse().map(s => `<li>${when(s.at, false)}: ${esc(s.category)}, budget at least $${s.floor}, ${s.verified ? '<span class="ok">verified</span>' : '<span class="bad">rejected</span>'}, ${s.unlocked.length} offer${s.unlocked.length === 1 ? '' : 's'} came back · ${s.proofBytes.toLocaleString()} bytes</li>`).join('');

  const packs = PACKS.map(p => `<div class="offer">
    <div class="o-head"><b>${esc(p.name)}</b> <span class="muted">by ${esc(p.creator)}</span></div>
    <div class="muted">${esc(p.description)} ${p.items.length} items, added as personal.</div>
    <div class="row">${prof.packs.includes(p.id) ? '<span class="pill pill-ok">added</span>' : `<button type="button" data-action="pack" data-id="${esc(p.id)}">Add to my vault</button>`}</div>
  </div>`).join('');

  const proven = Object.values(prof.matches).filter(m => m.verified).length;

  const body = `
<h1><span class="adv">Market</span><span class="basic">Proof market</span></h1>
${PREVIEW_NOTE}
<p class="lead basic">Offers matched on this device. Merchants see proofs, never your numbers.</p>
<p class="lead adv">Offers that fit you, found on this device. A merchant that needs to know something gets a proof, never the number, and never learns who you are. You buy on the merchant's own site; Shrugbit holds no money and sees no payment. The merchants here are made up; the zero-knowledge proofs are real and run on this machine.</p>

<section class="card">
  <h2>Your private terms</h2>
  <p class="hint">These numbers never leave this device. Merchants only ever see proofs about them.</p>
  <form id="terms">
    <div>${budgets}</div>
    ${overall}
    <div class="row" style="margin-top:0.4rem">
      <label class="check">Region <input type="text" name="region" maxlength="2" size="3" value="${esc(prof.region)}" placeholder="US" aria-label="Region code"></label>
      <button type="submit">Save</button>
    </div>
  </form>
  <div class="row" style="margin-top:0.6rem"><span>Region credentials: <b>${unused}</b> unused</span>
    <button type="button" data-action="creds">Get 5 from the demo issuer</button></div>
  <p class="hint adv">A credential is a signed, sealed statement of your region. Each one is used once, so two merchants cannot link you by it.</p>
</section>

<section class="card">
  <h2>Offers</h2>
  ${offers}
</section>

<section class="card">
  <h2>Say what you want, anonymously</h2>
  <form id="signal" class="row">
    <select name="category" aria-label="Category">${MARKET_CATEGORIES.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('')}</select>
    <label class="check">prove budget at least $<input type="number" name="floor" min="1" value="200" aria-label="Floor to prove"></label>
    <button type="submit">Broadcast signal</button>
  </form>
  <p class="hint">Merchants see the category, a proof that your budget clears the floor, and a proof that your region is in a list of seven. In this demo you are the only user; real anonymity needs many people signalling at once.</p>
  ${signals ? `<ul class="plain">${signals}</ul>` : ''}
</section>

<section class="card">
  <h2>Packs</h2>
  <p class="hint">Ready-made values and rules, added to your notes as personal.</p>
  ${packs}
</section>

<section class="card adv">
  <h2>What you get</h2>
  <p>Offers that fit, proofs without the number, and sellers who never learn who you are. <b>${proven}</b> ${proven === 1 ? 'proof' : 'proofs'} verified so far on this device; each is also in your <a href="/verify">Verify history</a>.</p>
</section>`;

  const css = `<style>
.offer { border-top: 1px solid var(--border); padding: 0.75rem 0; }
.offer:first-of-type { border-top: none; }
.o-head { margin-bottom: 0.15rem; }
.local { font-size: var(--t-13); line-height: var(--lh-13); margin: 0.3rem 0; }
.result { margin-top: 0.6rem; background: var(--card2); border-radius: 8px; padding: 0.6rem 0.8rem; font-size: var(--t-13); line-height: var(--lh-13); }
.result ul { margin: 0.2rem 0 0.4rem 1.1rem; }
.checks { list-style: none; margin-left: 0 !important; }
.two { display: grid; grid-template-columns: 1fr 1fr; gap: 0.8rem; }
@media (max-width: 520px) { .two { grid-template-columns: 1fr; } }
.label { font-size: var(--t-12); line-height: var(--lh-12); text-transform: uppercase; letter-spacing: 0.05em; color: var(--fg3); font-weight: 700; }
ul.plain { list-style: none; font-size: var(--t-13); line-height: var(--lh-13); }
</style>`;

  const script = `
document.getElementById('terms').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  const budgets = {};
  for (const el of f.querySelectorAll('input[name^=b_]')) if (el.value !== '') budgets[el.name.slice(2)] = Number(el.value);
  try {
    await api('/api/market/profile', { budgets, region: f.region.value.trim() || undefined });
    location.reload();
  } catch (err) { toast(err.message, true); }
});
handlers.creds = async () => { const r = await api('/api/market/credentials', {}); toast(r.unused + ' credentials ready'); setTimeout(() => location.reload(), 500); };
handlers.respond = async (el) => {
  el.disabled = true; el.textContent = 'Proving...';
  try { await api('/api/market/respond', { offerId: el.dataset.id }); location.reload(); }
  catch (err) { el.disabled = false; el.textContent = 'Prove match privately'; throw err; }
};
handlers.pack = async (el) => { const r = await api('/api/market/pack', { packId: el.dataset.id }); toast('Added ' + r.added + ' items to Me'); setTimeout(() => location.reload(), 700); };
document.getElementById('signal').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const r = await api('/api/market/signal', { category: e.target.category.value, floor: Number(e.target.floor.value) });
    toast(r.verified ? ('Signal verified; ' + r.unlocked.length + ' offer(s) came back') : 'Signal rejected');
    setTimeout(() => location.reload(), 900);
  } catch (err) { toast(err.message, true); }
});
`;
  return page({ title: 'Market', tab: 'market', body: css + body, script, nonce });
}
