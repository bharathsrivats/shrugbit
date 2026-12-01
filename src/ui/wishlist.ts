import { page, esc, moreMenu, PREVIEW_NOTE } from './layout.js';
import { TAXONOMY } from '../demand/taxonomy.js';

/**
 * Wishlist: say what you want in your own words; sellers see only a coarse, anonymous label; offers are checked against
 * your details on this computer, and you buy the one you want on the seller's own site. The page shows, as you type,
 * exactly what would leave and what stays. Shrugbit moves information, never money (2026-10-27). Since 2026-10-28 a seller may
 * reward a signal with a discount at its own checkout: the page lists the codes, and Shrugbit never touches money.
 */
/** `autoClaim`: the person's switch as saved, drawn by the server so it never shows off while it is on (or the reverse). */
export function renderWishlist(nonce: string, opts: { autoClaim?: boolean } = {}): string {
  const cats = TAXONOMY.filter(c => c.id !== 'other');
  const body = `
<style>
#rewards-card .plain { font-size: var(--t-16); line-height: var(--lh-16); margin: 0.2rem 0 0.7rem; }
.reward-line { font-size: var(--t-14); line-height: var(--lh-14); margin: 0.35rem 0; padding: 0.35rem 0.6rem; border-radius: 8px; background: var(--ok-bg); overflow-wrap: anywhere; }
input.code-box { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: var(--t-12); line-height: var(--lh-12); width: min(100%, 26rem); }
</style>
<h1><span class="adv">Wishlist</span><span class="basic">Market</span></h1>
${PREVIEW_NOTE}
<p class="lead basic">Say what you want. Sellers never learn who you are. The board does see your network address.</p>
<p class="lead adv">Say what you want to buy, in your own words. Offers that fit come to you; sellers never learn who you are; you buy on the seller's own site. The board does see your network address. <span class="muted">(The sellers here are a demo.)</span></p>

<div class="card">
  <h2>What are you looking for?</h2>
  <p class="hint adv" id="examples">New here? Try one: <button type="button" class="chip chip-btn" data-example="0">An office chair</button> <button type="button" class="chip chip-btn" data-example="1">A linen duvet cover</button> <button type="button" class="chip chip-btn" data-example="2">A rain jacket</button> <span class="muted">(fills the form; nothing is saved)</span></p>
  <form id="add" class="stack-form" autocomplete="off">
    <div class="field-row">
      <label class="field adv wish-opt"><span>Category</span><input type="text" name="category" list="cat-list" placeholder="e.g. Furniture" maxlength="60"></label>
      <label class="field"><span>What exactly</span><input type="text" name="kind" list="kind-list" placeholder="e.g. Computer chair" maxlength="80" required></label>
    </div>
    <datalist id="cat-list">${cats.map(c => `<option value="${esc(c.label)}"></option>`).join('')}</datalist>
    <datalist id="kind-list"></datalist>
    <label class="field adv wish-opt"><span>Details that matter <em>only you see these</em></span>
      <textarea name="details" rows="3" maxlength="500" placeholder="e.g. linen lining, no polyester, adjustable arms"></textarea></label>
    <div class="field-row">
      <label class="field"><span>Budget ($)</span><input type="number" name="budget" min="1" max="500000" step="1" placeholder="200" required></label>
      <label class="field adv wish-opt"><span>Flexibility</span><select name="tolerance"><option value="0">exact</option><option value="5">± 5%</option><option value="10" selected>± 10%</option><option value="20">± 20%</option><option value="30">± 30%</option></select></label>
      <label class="field"><span>City</span><input type="text" name="region" placeholder="Oakland" maxlength="40" required></label>
      <label class="field adv wish-opt"><span>For</span><select name="weeks"><option value="2">2 weeks</option><option value="4" selected>4 weeks</option><option value="8">8 weeks</option><option value="12">12 weeks</option></select></label>
    </div>
    <div class="leaves" id="preview" aria-live="polite"><p class="muted">Fill in what you want to see what sellers would learn.</p></div>
    <div class="row"><button class="primary" type="submit">Save wish</button> <span class="hint">Saved wishes stay on this device until you switch one on.</span></div>
  </form>
</div>

<div class="actions basic">${moreMenu([
    { label: 'Optional details', reveal: '.wish-opt' },
    { label: 'Try an example', reveal: '#examples' },
    { label: 'This week', reveal: '#week-card' },
    { label: 'How wishes stay private', reveal: '#explain' },
  ])}</div>

<div class="card">
  <h2>Your wishes</h2>
  <div id="wishes"><p class="muted">Loading...</p></div>
</div>

<div class="card">
  <h2>Offers for you</h2>
  <p class="hint">Checked against your details right here: sellers never learn which offers fit you.</p>
  <div id="matches"></div>
</div>

<div class="card" id="rewards-card">
  <h2>Rewards for your signals</h2>
  <p class="plain">Sellers reward you for your signal: a discount at their own checkout. Shrugbit never touches money.</p>
  <div class="row"><label class="switch"><input type="checkbox" id="auto-claim"${opts.autoClaim ? ' checked' : ''}><span></span><span class="sw-text">Claim rewards for my switched-on wishes automatically</span></label></div>
  <div id="rewards"><p class="muted">Loading...</p></div>
  <p class="hint">Each code works once, at that seller's own checkout, until the date shown. The seller can check that a code is real and unused, never which of your signals it came from. A claim goes only to the board your wish already uses, and is written to your <a href="/ledger">log of what left this computer</a>, as is each code you copy.</p>
</div>

<div class="card adv" id="week-card">
  <h2>This week</h2>
  <div id="week"></div>
</div>

<details class="card explain adv" id="explain">
  <summary><b>How your wishes stay private</b></summary>
  <ul>
    <li>Until you switch a wish on, nothing leaves this device: Shrugbit does not contact the board at all.</li>
    <li>For a wish you switch on, sellers see only a label from a shared list ("Furniture › Office chairs"), your city, a price band ("up to $250") and the week. Never your words, your details, your exact budget, or who you are. Words that are not on the list are never sent: then only the category is.</li>
    <li>Each signal is ring-signed: the board can check that one of its verified people sent it, never which one. Each person can send at most 3 a week. Sellers see counts only when at least 5 people are behind them, with random noise added.</li>
    <li>Offers are checked against your details on this device. When you say you are interested, the seller gets a name only they see and a zero-knowledge proof that your budget covers their price, never the budget itself.</li>
    <li>Buying happens on the seller's own site: "Buy at seller" opens their page, and Shrugbit takes no part in the payment. It holds no balance and sees nothing of what you pay.</li>
    <li>A seller may reward your signal with a discount at its own checkout. To claim it, Shrugbit shows the board which of your signals qualifies (one claim per signal) and gets a code the seller signs without being able to read it; at the checkout the seller can check the code, never link it to the claim or your signal. No money passes through Shrugbit.</li>
    <li><b>Limit of this prototype:</b> the board sees your internet address when Shrugbit contacts it. A real launch sends these through a relay (Oblivious HTTP, RFC 9458) at random times.</li>
  </ul>
  <p class="hint">Everything the wishlist sends is written to a tamper-evident log: <a href="/ledger">see it on the Ledger page</a>.</p>
</details>`;

  const script = `
const TAX = ${JSON.stringify(cats.map(c => ({ label: c.label, kinds: c.kinds.map(k => k.label) }))).replace(/</g, '\\u003c')};
const dollars = (n) => '$' + Number(n).toLocaleString('en-US');
// "$15 off" or "10% off (up to $15)": a seller's discount at its own checkout.
const rewardWords = (r) => r.kind === 'amount' ? dollars(r.value) + ' off' : r.value + '% off (up to ' + dollars(r.cap) + ')';
const form = document.getElementById('add');
function kindOptions() {
  const c = TAX.find(x => x.label.toLowerCase() === form.category.value.trim().toLowerCase());
  const list = c ? c.kinds : TAX.flatMap(x => x.kinds);
  document.getElementById('kind-list').innerHTML = list.map(k => '<option value="' + esc(k) + '"></option>').join('');
}
function fields() {
  return { category: form.category.value, kind: form.kind.value, details: form.details.value, budget: Number(form.budget.value), tolerance: Number(form.tolerance.value), region: form.region.value, weeks: Number(form.weeks.value) };
}
let pending;
function preview() {
  clearTimeout(pending);
  pending = setTimeout(async () => {
    const f = fields();
    const box = document.getElementById('preview');
    if (!(f.kind || f.category) || !f.budget || !f.region) { box.innerHTML = '<p class="muted">Fill in what you want, a budget and a city to see what sellers would learn.</p>'; return; }
    try {
      const p = await api('/api/wishlist/preview', f);
      box.innerHTML = '<div class="leaves-out"><span class="lbl">Sellers would see</span> ' + esc(p.sellersSee) + '</div>'
        + '<div class="leaves-in"><span class="lbl">Stays on this device</span> ' + p.staysHere.map(esc).join(', ') + '</div>';
    } catch (err) { box.innerHTML = '<p class="bad">' + esc(err.message) + '</p>'; }
  }, 250);
}
form.category.addEventListener('input', () => { kindOptions(); preview(); });
// One click fills the form with an example, so the preview shows what would leave; the person still decides to save.
const EXAMPLES = [
  { category: 'Furniture', kind: 'Computer chair', details: 'linen lining, no polyester, adjustable arms', budget: 250, tolerance: 10, region: 'Oakland' },
  { category: 'Home', kind: 'Duvet cover', details: '100% linen, no polyester, queen size', budget: 150, tolerance: 20, region: 'Oakland' },
  { category: 'Clothing', kind: 'Rain jacket', details: 'PFC-free, pit zips, size M', budget: 180, tolerance: 10, region: 'Oakland' },
];
document.querySelectorAll('[data-example]').forEach(b => b.addEventListener('click', () => {
  const x = EXAMPLES[Number(b.getAttribute('data-example'))];
  for (const k of Object.keys(x)) form[k].value = String(x[k]);
  kindOptions(); preview(); form.kind.focus();
}));
form.addEventListener('input', preview);
kindOptions();

function fitChips(fit) {
  return fit.met.map(m => '<span class="chip chip-ok">✓ ' + esc(m) + '</span>').join('')
    + fit.unknown.map(u => '<span class="chip chip-ask">? ' + esc(u) + '</span>').join('')
    + fit.broken.map(b => '<span class="chip chip-no">' + esc(b) + '</span>').join('')
    + (fit.unsaid || []).map(u => '<span class="chip" title="The seller did not say. Ask before you buy.">' + esc(u) + ': not mentioned</span>').join('');
}
const REWARD_STATE = {
  yours: '<span class="pill pill-ok">yours</span> <span class="muted">the code is under Rewards for your signals</span>',
  waiting: '<span class="muted">claimed; the answer is not in yet, and is asked for again next time</span>',
  taken: '<span class="muted">One reward per signal: your signals for this went to other rewards.</span>',
  none: '<span class="muted">Switch on a wish for this to get it.</span>',
  full: '<span class="muted">All claimed.</span>',
  ended: '<span class="muted">Ended.</span>',
};
function rewardLine(x) {
  const r = x.offer.reward;
  if (!r) return '';
  const act = x.reward === 'claimable' ? '<button data-action="claim" data-id="' + esc(x.offer.id) + '">Claim reward</button>' : (REWARD_STATE[x.reward] || '');
  return '<div class="reward-line"><b>Reward for your signal:</b> ' + esc(rewardWords(r)) + ' at ' + esc(x.offer.seller) + '\\'s own checkout. ' + act + '</div>';
}
function offerCard(x) {
  const verdict = x.fit.verdict === 'fits' ? ((x.fit.unsaid || []).length ? '<span class="pill pill-plain" title="Nothing it says breaks your details, but it does not mention everything you ruled out. Ask before you buy.">fits what the seller says</span>' : '<span class="pill pill-ok">fits your details</span>') : x.fit.verdict === 'check' ? '<span class="pill pill-plain">ask the seller</span>' : '<span class="pill pill-bad">breaks a deal-breaker</span>';
  const sellerLink = x.offer.url ? '<a class="btn btn-primary" href="' + esc(x.offer.url) + '" target="_blank" rel="noopener">Buy at seller</a> <span class="muted">opens the seller\\'s own page; Shrugbit takes no part in what happens there</span>' : '';
  const action = x.interested ? '<span class="pill pill-ok">you said you are interested</span> ' + sellerLink : '<button data-action="interest" data-id="' + esc(x.offer.id) + '">I am interested, anonymously</button>';
  return '<div class="offer"><div class="offer-top"><b>' + esc(x.offer.item) + '</b> ' + verdict + '</div>'
    + '<div class="offer-meta">' + esc(x.offer.seller) + ' · ' + dollars(x.offer.price) + ', the seller\\'s own price' + (x.price === 'under' ? ' <span class="muted">(under your range)</span>' : '') + '</div>'
    + (x.fit.met.length + x.fit.unknown.length + x.fit.broken.length + (x.fit.unsaid || []).length ? '<div class="chips">' + fitChips(x.fit) + '</div>' : '')
    + (x.offer.details ? '<div class="hint">Seller says: ' + esc(x.offer.details) + '</div>' : '')
    + rewardLine(x)
    + '<div class="row">' + action + '</div></div>';
}
function localDate(iso) { return localDay(iso); }
async function loadRewards() {
  const v = await api('/api/wishlist/rewards', {});
  document.getElementById('auto-claim').checked = !!v.autoClaim;
  const box = document.getElementById('rewards');
  if (!v.rewards.length) {
    box.innerHTML = '<p class="muted">No rewards yet. When a seller offers one for something you switched on, ' + (v.autoClaim ? 'Shrugbit claims it for you and its code appears here.' : 'press Claim reward on the offer, or switch on automatic claiming above.') + '</p>' + (v.waiting ? '<p class="hint">' + v.waiting + ' claim(s) waiting for the board to answer.</p>' : '');
    return;
  }
  const live = v.rewards.filter(c => !c.ended);
  const upTo = v.bySeller.reduce((n, t) => n + t.upTo, 0);
  const sellers = v.bySeller.map(t => '<div><span>' + esc(t.seller) + '</span>' + t.codes + ' code' + (t.codes === 1 ? '' : 's') + ': '
    + [t.dollarsOff ? dollars(t.dollarsOff) + ' off' : '', ...t.percentages.map(p => p.value + '% off (up to ' + dollars(p.cap) + ')')].filter(Boolean).map(esc).join(', ') + '</div>').join('');
  box.innerHTML = '<div class="stats adv"><div><span>' + live.length + '</span>code' + (live.length === 1 ? '' : 's') + ' ready to use, up to ' + dollars(upTo) + ' off in all</div>' + sellers + '</div>'
    + v.rewards.map(c => '<div class="offer reward-code' + (c.ended ? ' muted' : '') + '"><div class="offer-top"><b>' + esc(rewardWords(c)) + '</b> at ' + esc(c.seller) + '\\'s own checkout'
      + (c.ended ? ' <span class="pill pill-plain">ended</span>' : '') + '</div>'
      + '<div class="offer-meta">Use by ' + esc(localDate(c.expires)) + (c.shown ? ' · copied ' + esc(localDate(c.shown)) : '') + '</div>'
      + '<div class="row"><input class="code-box" readonly aria-label="Reward code for ' + esc(c.seller) + '" value="' + esc(c.masked) + '" data-code="' + esc(c.serial) + '"> '
      + (c.ended ? '' : '<button data-action="copy-code" data-serial="' + esc(c.serial) + '">Copy code</button> ')
      + (c.checkout && !c.ended ? '<a class="btn" href="' + esc(c.checkout) + '" target="_blank" rel="noopener">Open ' + esc(c.seller) + '\\'s checkout</a>' : '') + '</div></div>').join('')
    + (v.waiting ? '<p class="hint">' + v.waiting + ' claim(s) waiting for the board to answer.</p>' : '');
}
async function load() {
  const v = await api('/api/wishlist/list', {});
  document.getElementById('wishes').innerHTML = v.wishes.length ? v.wishes.map(w => '<div class="wish"><div class="wish-top"><b>' + esc(w.what) + '</b>'
    + ' <span class="muted">' + dollars(w.minPrice) + (w.maxPrice !== w.minPrice ? ' to ' + dollars(w.maxPrice) : '') + ' · ' + esc(w.region) + '</span></div>'
    + (w.details ? '<div class="chips">' + w.details.split(/[,;\\n]+/).map(d => d.trim()).filter(Boolean).map(d => '<span class="chip">' + esc(d) + '</span>').join('') + '</div>' : '')
    + '<div class="row"><label class="switch"><input type="checkbox" data-share="' + esc(w.id) + '"' + (w.share ? ' checked' : '') + '><span></span><span class="sw-text">' + (w.share ? 'Sellers see: <b>' + esc(w.label) + '</b>, anonymously' : 'Private: sellers see nothing') + '</span></label>'
    + ' <button class="link" data-action="del" data-id="' + esc(w.id) + '">Delete</button></div></div>').join('') : '<p class="muted">No wishes yet. Add one above.</p>';
  const a = v.activity;
  document.getElementById('week').innerHTML = '<div class="stats"><div><span>' + a.signalsThisWeek + ' of ' + a.slots + '</span>anonymous signals sent this week</div><div><span>' + a.interests + '</span>offers you said you are interested in</div></div><p class="hint">What sellers get from you: a fit already checked and, when they ask, a proof. What you get: offers that fit, proofs without the number, and sellers who never learn who you are.</p>';
  try {
    const m = await api('/api/wishlist/matches', {});
    if (m.offline) document.getElementById('matches').innerHTML = '<p class="muted">Switch a wish on to see offers. Until then Shrugbit does not contact sellers at all.</p>';
    else {
      const good = m.matches.filter(x => x.fit.verdict !== 'no');
      const out = m.matches.filter(x => x.fit.verdict === 'no');
      document.getElementById('matches').innerHTML = (good.length ? good.map(offerCard).join('') : '<p class="muted">No offers fit your wishes yet.</p>')
        + (out.length ? '<details class="ruled-out"><summary>' + out.length + ' offer' + (out.length > 1 ? 's' : '') + ' left out because ' + (out.length > 1 ? 'they break' : 'it breaks') + ' a deal-breaker</summary>' + out.map(offerCard).join('') + '</details>' : '');
    }
  } catch (err) { document.getElementById('matches').innerHTML = '<p class="bad">' + esc(err.message) + '</p>'; }
  // Rewards are kept on this device: shown whether or not the board answered, after the offers (which may have claimed one).
  try { await loadRewards(); } catch (err) { document.getElementById('rewards').innerHTML = '<p class="bad">' + esc(err.message) + '</p>'; }
}
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  await api('/api/wishlist/add', fields());
  form.reset(); kindOptions(); preview(); toast('Saved. It stays on this device until you switch it on.'); await load();
});
document.getElementById('wishes').addEventListener('change', async (e) => {
  const id = e.target.dataset.share; if (!id) return;
  // On a server, changing what goes to the board takes the vault passphrase again (2026-11-27); asked only when the server says so.
  const shareWith = async (body) => { try { return await api('/api/wishlist/share', body); } catch (err) { if (!/^passphrase must be text/.test(err.message)) throw err; const secret = prompt('Your vault passphrase (the one you sign in with), to change what is sent to the demand board.'); if (!secret) throw new Error('Nothing was changed or sent.'); return await api('/api/wishlist/share', Object.assign({}, body, { secret })); } };
  try { const r = await shareWith({ id, share: e.target.checked }); toast(e.target.checked ? (r.sent ? 'Sellers now see it, anonymously.' + (r.rewards && r.rewards.claimed ? ' A seller\\'s reward for it was claimed: see Rewards for your signals.' : '') : (r.skipped[0] || 'Already sent this week.')) : 'Switched off. Nothing more will be sent.'); }
  catch (err) { toast(err.message, true); }
  await load();
});
handlers.del = async (el) => { await api('/api/wishlist/delete', { id: el.dataset.id }); await load(); };
handlers.interest = async (el) => { const r = await api('/api/wishlist/interest', { offerId: el.dataset.id }); toast('Sent anonymously. A seller sees interest only after the week closes.'); await load(); };
handlers.claim = async (el) => { const r = await api('/api/wishlist/claim', { offerId: el.dataset.id }); toast('Claimed: ' + rewardWords(r) + ' at ' + r.seller + '\\'s own checkout. The code is under Rewards for your signals.'); await load(); };
handlers['copy-code'] = async (el) => {
  const r = await api('/api/wishlist/reward-code', { serial: el.dataset.serial });
  const box = document.querySelector('.code-box[data-code="' + CSS.escape(el.dataset.serial) + '"]');
  if (box) { box.value = r.code; box.select(); }
  let copied = false;
  try { await navigator.clipboard.writeText(r.code); copied = true; } catch (e) { copied = false; }
  toast(copied ? 'Copied. Paste it at ' + r.seller + '\\'s own checkout.' : 'Selected: press Command-C (or Ctrl-C) to copy it, then paste it at ' + r.seller + '\\'s own checkout.');
  await loadRewards();
  const again = document.querySelector('.code-box[data-code="' + CSS.escape(el.dataset.serial) + '"]');
  if (again) { again.value = r.code; if (!copied) again.select(); }
};
document.getElementById('auto-claim').addEventListener('change', async (e) => {
  try { const r = await api('/api/wishlist/auto-claim', { on: e.target.checked }); toast(r.autoClaim ? 'Rewards for switched-on wishes will be claimed automatically.' : 'Rewards will be claimed only when you press Claim reward.'); }
  catch (err) { toast(err.message, true); }
  await load();
});
load().catch(err => toast(err.message, true));
`;
  return page({ title: 'Wishlist', tab: 'wishlist', nonce, body, script });
}
