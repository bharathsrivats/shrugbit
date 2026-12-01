import { ATTR_LABEL, describe as describeStatement, validStatement, type Attr, type Statement } from '../verify/protocol.js';
import { here, onServer } from './where.js';
import { DEALS, DEALS_NOT_YET } from '../verify/deals.js';
import { BUDGET_LIMIT, relayedSignIn, siteName, type Feasibility, type Pending, type WalletSummary } from '../verify/holder.js';
import { day, emptyState, esc, moreMenu, page, PRACTICE_HANDLER, PREVIEW_NOTE, when } from './layout.js';
import { AGENT_REWARDS_LABEL, SIMULATED_NOTE } from '../demand/rewards-setting.js';
import type { RewardCounts } from '../demand/rewards-ledger.js';
import { FLOOR_AREAS } from '../demand/rewards-pricing.js';

export interface VerifyView {
  summary: WalletSummary;
  cards: Array<{ p: Pending; items: Feasibility[]; overBudget: string[]; appOver?: string[]; via?: string | null; /** "And from now on" offered for this answer (2026-10-28). */ offer?: { allow: boolean; deny: boolean } }>;
  /** A question the person's standing answer just answered (the site sent them here), to say so and take them back. */
  answered?: Pending | null;
  focus: string | null;
  /** Connected apps by id, so the history can say which app passed a site's question on (and received the answer). */
  vendors?: Record<string, string>;
  /** A practice vault, where the demo shop asks; a person's own vault offers to open one instead (2026-10-11). */
  practice?: boolean;
  shopsUrl?: string;
  /** Agent-priced requests (experimental, simulated): the switch and the counts. Numbers only, never who asked or what. */
  rewards?: RewardCounts;
}

const ATTRS: Attr[] = ['birth_date', 'birth_year', 'balance_usd', 'region', 'budget_usd'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** A held value as a person reads it: a date of birth as a date, a balance in dollars. */
function shown(a: Attr, v: string): string {
  if (a === 'birth_date' && /^\d{8}$/.test(v)) return `${Number(v.slice(6))} ${MONTHS[Number(v.slice(4, 6)) - 1]} ${v.slice(0, 4)}`;
  if (a === 'balance_usd') return `$${Number(v).toLocaleString('en-US')}`;
  return v;
}

const label = (a: string) => ATTR_LABEL[a as Attr] ?? a;

/**
 * A question as the history records it ("atLeast:balance_usd:6000"), in the words of its consent card, at the time it was
 * asked ("Bank balance is at least $6,000"). Anything it cannot read is shown as recorded.
 */
export function askedText(key: string, at: string): string {
  // A shop-market answer's budget, per category (one wallet, 2026-10-10).
  const mb = /^atLeast:market_budget_([a-z]+):(\d+)$/.exec(key);
  if (mb) return `${mb[1][0].toUpperCase()}${mb[1].slice(1)} budget is at least $${Number(mb[2]).toLocaleString('en-US')}`;
  const [type, attr, ...rest] = key.split(':');
  const v = rest.join(':');
  let st: Statement | null = null;
  if (type === 'signin') st = { type: 'signin' };
  else if (type === 'atLeast' && /^\d+$/.test(v)) st = { type: 'atLeast', attr: attr as 'balance_usd', min: Number(v) };
  else if (type === 'atMost' && /^\d+$/.test(v)) st = { type: 'atMost', attr: attr as 'birth_date', max: Number(v) };
  else if (type === 'inSet' && v) st = { type: 'inSet', attr: 'region', set: v.split(',') };
  else if (type === 'chest' && rest.length >= 2) {
    const [op, val] = [rest[0], rest.slice(1).join(':')];
    st = op === 'inSet' ? { type: 'chest', ask: attr, op: 'inSet', set: val.split('|') } : op === 'atLeast' || op === 'atMost' ? { type: 'chest', ask: attr, op, ...(op === 'atLeast' ? { min: Number(val) } : { max: Number(val) }) } : null;
  }
  if (!st || !validStatement(st)) return key;
  const when = new Date(at);
  return describeStatement(st, Number.isFinite(when.getTime()) ? when : new Date());
}

/** A reason as a sentence: capital first letter, one full stop. */
const sentence = (t: string): string => { const x = t.trim().replace(/[.;:,\s]+$/, ''); return x ? `${x[0].toUpperCase()}${x.slice(1)}.` : ''; };

function card(c: VerifyView['cards'][number], focus: boolean): string {
  const r = c.p.request;
  const asker = askerName(c.p, c.via);
  const blocked = c.overBudget.length > 0 || (c.appOver?.length ?? 0) > 0 || c.items.some(i => !i.can);
  const note = c.p.keyNote === 'KEY CHANGED'
    ? '<div class="notice"><b>Careful:</b> this site signed with a different key than last time. It may not be who it says.</div>'
    : c.p.keyNote === 'first time' ? '<p class="hint">First time this site asks. Its key will be remembered.</p>' : '';
  return `<div class="card" id="${esc(c.p.id)}" ${focus ? 'style="box-shadow:0 0 0 2px var(--accent)"' : ''}>
    <h2>${esc(r.rp.name)} asks</h2>
    <p class="hint">${esc(r.rp.id.startsWith('app:') ? 'a connected app' : r.rp.id)} · ${esc(r.purpose)}</p>
    ${note}
    ${c.p.source === 'web' && c.p.arrival?.fromAsker === false ? `<div class="notice" data-relayed><b>You did not open this from ${esc(siteName(r.rp.id))}.</b> The link came from somewhere else. ${relayedSignIn(c.p) ? `If someone sent it to you, allowing could sign them in as you. Allow asks you to confirm a second time.` : 'Allow only if you meant to answer this site.'}</div>` : ''}
    ${r.thanks ? `<div class="notice" data-thanks><b>For a yes, ${esc(r.rp.name)} offers:</b> ${esc(r.thanks.what)}${r.thanks.until ? ` (until ${esc(r.thanks.until.slice(0, 10))})` : ''}. These are its own words; you get it only if you allow, and ${esc(r.rp.name)} honours it at its own service. It does not change the answer, and Shrugbit holds no money.</div>` : ''}
    <ul style="margin-left:1rem">${c.items.map(i => `<li>${esc(i.text)}: <span class="${i.can ? 'ok' : 'bad'}">${i.can ? 'can be proven.' : 'cannot be proven.'}</span> <span class="muted">${esc(sentence(i.why))} ${i.newBit ? (i.warning ? '' : 'Reveals at most one yes or no.') : 'Answered before: reveals nothing new.'}</span></li>`).join('')}</ul>${c.items.map(i => (i.warning ? `<div class="notice" data-list-warning><b>Careful:</b> ${esc(i.warning)}</div>` : '')).join('')}
    ${c.via ? `<div class="notice">Passed on by <b>${esc(c.via)}</b>, an app you connected. ${esc(c.via)} receives the answer, not the site directly. The private name in it is made for ${esc(c.via)} and this site together, so it cannot sign you in as yourself there.</div>` : ''}
    <p class="hint">${c.via ? `${esc(c.via)} receives` : r.rp.id.startsWith('app:') ? `${esc(r.rp.name)} receives` : 'The site receives'} only yes for each line, a proof, and a private name. ${c.items.some(i => i.warning) ? 'The value itself is not sent, but a yes can give it away, as said above.' : 'Never the values.'}</p>
    ${c.overBudget.length ? `<div class="notice">Privacy budget reached for ${esc(c.overBudget.map(label).join(', '))}: too many different questions about it this month. Allowing will be refused.</div>` : ''}
    ${c.appOver?.length ? `<div class="notice">This app has already asked about ${esc(c.appOver.map(label).join(', '))} ${BUDGET_LIMIT} different ways this month. Allowing will be refused.</div>` : ''}
    <div class="row">
      <button class="primary" data-action="allow" data-id="${esc(c.p.id)}" ${relayedSignIn(c.p) ? `data-relayed="${esc(siteName(r.rp.id))}" ` : ''}${blocked ? `disabled title="${c.overBudget.length || c.appOver?.length ? 'Over the limit on questions: allowing would be refused' : 'Some statements cannot be proven'}"` : ''}>Allow</button>
      ${c.offer?.allow && !blocked ? `<button data-action="allow-always" data-id="${esc(c.p.id)}">Allow, and answer this for ${esc(asker)} from now on</button>` : ''}
      <button data-action="deny" data-id="${esc(c.p.id)}">Deny</button>
      ${c.offer?.deny ? `<button class="link" data-action="deny-always" data-id="${esc(c.p.id)}">Deny, and refuse this for ${esc(asker)} from now on</button>` : ''}
    </div>
    ${c.offer?.allow || c.offer?.deny ? `<p class="hint">You gave ${esc(asker)} this answer before. "From now on" answers this same question from ${esc(asker)} without asking you, still within the monthly limit; a different question, or a site whose key changed, still asks. Stop it any time below.</p>` : ''}
  </div>`;
}

/** Who asks, as the card names them: the app that passes a site's question on, the app itself, or the site. */
const askerName = (p: Pending, via?: string | null) => (via ? `${via} (for ${p.request.rp.name})` : p.request.rp.name);

/** What these proofs are for, in the words of a deal (src/verify/deals.ts): what you get, what they learn, what they never do. */
function dealsCard(): string {
  const who = (b: string) => (b === 'issuer' ? 'An issuer vouches (simulated in this demo)' : b === 'own word' ? 'Your own word, and the shop is told so' : 'No one needs to');
  return `<div class="card adv" id="deals">
  <h2>What you can prove</h2>
  <p class="hint">Shops and apps can ask these without seeing the value behind them. You answer each time, or set a standing answer for one asker.</p>
  <div class="table-wrap"><table><thead><tr><th>Deal</th><th>The shop learns</th><th>It never learns</th><th>Who vouches</th></tr></thead><tbody>${DEALS.map(d => `<tr><td><b>${esc(d.title)}</b><div class="muted">${esc(d.gets)}</div></td><td>${esc(d.shopLearns)}</td><td>${esc(d.neverLearns)}</td><td>${esc(who(d.backing))}</td></tr>`).join('')}</tbody></table></div>
  <p class="hint">Not available yet, because no issuer offers the credential: ${DEALS_NOT_YET.map(d => esc(d.title)).join('; ')}.</p>
</div>`;
}

/** The question a standing answer just answered, and the way back to the site (2026-10-28). */
function answeredCard(p: Pending): string {
  const r = p.request;
  const back = p.status === 'allowed' && p.source === 'web' && r.callback;
  return `<div class="card" id="answered" data-callback="${back ? '1' : ''}" data-id="${esc(p.id)}">
    <h2>Answered for you</h2>
    <p>${esc(r.rp.name)} asked: ${esc(r.statements.map(s => describeStatement(s, new Date(p.created))).join('; '))}. Your standing answer ${p.status === 'allowed' ? 'allowed it: the site receives a yes and a proof, never the value' : 'refused it: nothing was sent'}.</p>
    ${back ? `<p class="hint">Taking you back to ${esc(r.rp.id)}...</p><div class="row"><button class="primary" data-action="return" data-id="${esc(p.id)}">Back to ${esc(r.rp.id)}</button></div>` : ''}
    <p class="hint adv">To be asked again each time, stop the standing answer under "Standing answers" below.</p>
  </div>`;
}

/** What askers gave for a yes: each code is the asker's own, used at its own service. */
function thanksCard(list: WalletSummary['thanks']): string {
  if (!list?.length) return '';
  return `<div class="card" id="thanks">
  <h2>Thanks you were given</h2>
  <p class="hint adv">For yes answers you chose to give. Each is honoured by the app or site that offered it, at its own service. Shrugbit holds no money and sends no code anywhere.</p>
  <ul>${list.map(t => `<li><b>${esc(t.rpName)}</b>: ${esc(t.what)}. Code <code>${esc(t.code)}</code>${t.until ? `, until ${esc(t.until.slice(0, 10))}` : ''}. <span class="muted">${day(t.at)}</span></li>`).join('')}</ul>
</div>`;
}

/**
 * Agent-priced requests (experimental, simulated), in Advanced settings: the switch, and counts of receipts. Never an asker, a request,
 * a question or a value: only how many, and the total of credits (simulated).
 */
export function rewardsCard(r: RewardCounts | undefined): string {
  if (!r) return '';
  // The warning stands outside the advanced-only card (2026-11-26): on, with a ledger that cannot be checked, a connected app's priced
  // requests are refused (a website's request is not checked against the ledger), and the simple view says so too. Off, nothing is refused and there is nothing to warn about.
  const warning = r.on && !r.usable
    ? `<p class="notice" data-rewards="unusable"><b>Agent-priced requests (experimental):</b> ${esc(r.why ?? 'The ledger cannot be checked.')}</p>`
    : '';
  const counts = !r.usable
    ? ''
    : `<div class="table-wrap"><table data-rewards="counts"><tbody>
    <tr><td>Requests with a receipt</td><td>${r.requests}</td></tr>
    <tr><td>Answered</td><td>${r.answered}</td></tr>
    <tr><td>Refused, and still charged</td><td>${r.refused}</td></tr>
    <tr><td>Total</td><td>${r.credits} ${esc(r.unit)}</td></tr>
  </tbody></table></div>`;
  return `${warning}<section class="card adv" data-setting="agent-rewards">
  <h2>Agent-priced requests (experimental)</h2>
  <p class="hint"><b>${esc(SIMULATED_NOTE)}</b></p>
  <p class="hint">Off by default. On, an app or AI agent may say what it would give you for each yes-or-no question, in credits (simulated). Every question you decide then gets a signed receipt on ${here()}, answered or refused: a refusal is charged like an answer. Receipts hold who asked, the price, the decision and the time, never your answer or any value. Receipts stay after you revoke the app that asked: the signed record cannot drop an entry without breaking, so the app's id stays in it. Off, prices are ignored and nothing is written.</p>
  <div class="row"><span id="rewards-state"><b>${esc(AGENT_REWARDS_LABEL)}:</b> ${r.on ? 'on' : 'off'}</span>
    <button type="button" id="rewards-toggle" data-action="rewards-setting" data-on="${r.on ? '0' : '1'}">${r.on ? 'Turn off' : 'Turn on'}</button></div>
  ${counts}${r.on && r.rules ? pricingForm(r.rules, r.rulesUnreadable) : ''}${r.on && r.usable && r.requests ? `<div data-rewards="statement"><h3>Data-dividend statement (experimental, simulated)</h3>
  <p class="hint">Receipts by month, app and credits (simulated), signed with this vault's receipt key. A saved copy names who asked. Check a saved file with: shrugbit rewards verify &lt;file&gt;</p>
  <button type="button" data-action="rewards-statement">Show statement</button> <button type="button" data-action="rewards-save" data-what="statement">Save statement file</button> <button type="button" data-action="rewards-save" data-what="ledger">Save ledger export</button>
  <pre id="rewards-statement-view" hidden></pre></div>` : ''}
</section>`;
}

/** Pricing rules (experimental, simulated): shown only while the experiment is on. */
function pricingForm(p: NonNullable<RewardCounts['rules']>, unreadable?: boolean): string {
  return `<div data-rewards="pricing"><h3>Pricing rules (experimental, simulated)</h3>
  ${unreadable ? '<p class="hint" data-rewards="rules-unreadable"><b>The saved pricing rules cannot be read, so no priced question is answered, and standing yes answers wait for you, until you save them again.</b></p>' : ''}
  <p class="hint">No receipt ever charges more than was offered. A priced question that offers less than your floor is not answered, even if you press Allow: the asker sees a refusal, the card does not warn you first, and it counts toward that fact's monthly limit for all apps and sites. While a floor covers an area, a standing yes does not answer questions there, priced or not: they wait for you. A question with no price that you allow is answered.</p>
  <label>A yes-or-no proof costs this percent of the asked price (100 = no discount) <input type="number" id="rewards-proof" min="0" max="100" step="1" value="${p.proofPercent}"></label>
  <p class="hint">Floor: the least offer you answer for a question in an area, in credits (simulated); 0 is none.</p>
  ${FLOOR_AREAS.map(a => `<div><label>${esc(a === 'chest' ? 'Iron Chest' : a)} <input type="number" class="rewards-floor" data-area="${esc(a)}" min="0" max="10000" step="1" value="${p.floors[a] ?? 0}"></label></div>`).join('')}
  <div><label><input type="checkbox" id="rewards-fair"${p.fairAsker ? ' checked' : ''}> Fair asker (needs a floor): each further different question from the same asker in 30 days adds a quarter of your floor, to at most three times the floor, reached at the ninth different question</label></div>
  <button type="button" data-action="rewards-pricing">Save pricing rules</button></div>`;
}

function rulesCard(rules: WalletSummary['rules'], vendors?: Record<string, string>): string {
  if (!rules?.length) return '';
  return `<div class="card" id="standing">
  <h2>Standing answers</h2>
  <p class="hint adv">Questions answered for you without asking, because you chose "from now on". Each still counts against the monthly limit, and a different question asks you again.</p>
  <ul>${rules.map(r => `<li><b>${esc(r.via ? `${vendors?.[r.via] ?? 'a connected app'} (for ${r.name})` : r.name)}</b>: ${esc(r.text)}. ${r.decision === 'allow' ? '<span class="ok">allowed</span>' : 'refused'} automatically${r.uses ? `, ${r.uses} time${r.uses === 1 ? '' : 's'} so far` : ''}. <button type="button" class="link" data-action="rule-stop" data-id="${esc(r.id)}">Stop</button></li>`).join('')}</ul>
</div>`;
}

export function renderVerify(v: VerifyView, nonce: string): string {
  const s = v.summary;
  const pending = v.cards.filter(c => c.p.status === 'pending');
  // The year of birth alone appears only for credentials issued before 2026-10-09.
  const wallet = ATTRS.filter(a => a !== 'birth_year' || s.values.birth_year).map(a => {
    const val = a === 'budget_usd' ? (s.self.budget_usd !== undefined ? `$${s.self.budget_usd.toLocaleString('en-US')} (stated by you)` : 'not set') : s.values[a] ? `${shown(a, s.values[a]!)} (${s.unused[a]} unused credentials)` : 'no credential';
    const b = s.budget[a];
    const since = b.resetAt ? ` <span class="muted">(since you reset it, ${when(b.resetAt, false)})</span>` : '';
    const reset = b.used ? ` <button type="button" class="link" data-action="reset-month" data-attr="${a}" aria-label="${esc(`Reset the count for ${ATTR_LABEL[a]}`)}">Reset</button>` : '';
    return `<tr><td>${esc(ATTR_LABEL[a])}</td><td>${esc(val)}</td><td class="adv">${b.used} of ${b.limit} asked this month${since}${reset}</td></tr>`;
  }).join('') + (() => {
    // One budget book (2026-10-11): the budgets by kind the Market proves are kept here too, and edited on the Market page.
    const kinds = Object.entries(s.budgets ?? {}).sort(([x], [y]) => x.localeCompare(y)).map(([k, v]) => `${k} $${v.toLocaleString('en-US')}`).join(', ');
    return `<tr><td>budgets by kind</td><td>${esc(kinds ? `${kinds} (stated by you)` : 'not set')}</td><td class="adv">proven only when you answer a Market offer; set them on the <a href="/market">Market</a> page</td></tr>`;
  })();
  const history = s.history.length ? `<div class="table-wrap"><table><thead><tr><th>When</th><th>Who</th><th>Asked</th><th>You</th><th>New bits</th></tr></thead><tbody>
    ${s.history.map(h => `<tr><td>${when(h.at, false)}</td><td>${esc(h.rpName)}${h.via && h.rp !== `app:${h.via}` ? ` <span class="muted">via ${esc(v.vendors?.[h.via] ?? 'a connected app')}</span>` : ''}</td><td>${esc(h.keys.map(k => askedText(k, h.at)).join('; '))}</td><td>${h.decision === 'allow' ? '<span class="ok">allowed</span>' : h.below ? 'allowed; the price offered did not meet your pricing rules, so the app saw a refusal' : h.failed ? 'allowed; not true, so the app saw a refusal' : 'denied'}${h.rule ? ' <span class="muted">(standing answer)</span>' : ''}</td><td>${h.bits}</td></tr>`).join('')}
  </tbody></table></div>` : '<p class="hint">No questions answered yet.</p>';
  const body = `
<h1><span class="adv">Verify</span><span class="basic">Proofs</span></h1>
${PREVIEW_NOTE}
<p class="lead basic">Apps ask yes-or-no questions about you. You decide each time.</p>
<p class="lead adv">Apps and sites can ask yes-or-no questions about you: are you 21 or older, is your balance at least $2,000, do you live in the US or Canada. You decide each time. They get a zero-knowledge proof, never the value, and a proof is a free answer: nothing is bought or sold here. Proof of concept; the cryptography is not audited.</p>
${v.answered ? answeredCard(v.answered) : ''}
${pending.length ? pending.map(c => card(c, c.p.id === v.focus)).join('') : (v.practice
    ? `<div class="card adv"><p class="hint">No questions waiting. Try the demo shop at <a href="${esc(v.shopsUrl ?? 'http://127.0.0.1:3470')}" target="_blank" rel="noopener">its own page</a>: it asks "21 or older?", and the question appears here.</p></div>`
    : '<div class="card adv"><p class="hint">No questions waiting. To see one, try the demo shop in the practice vault, a vault of its own where nothing made up joins your notes.</p><div class="row"><button type="button" data-action="practice" data-path="/demo">Open the practice vault</button></div></div>')}
${pending.length ? '' : `<div class="basic">${emptyState('No questions waiting.', ' When an app or site asks, it appears here.')}</div>`}
<div class="actions basic">${moreMenu([
    { label: 'Add demo credentials', reveal: '#creds-part' },
    { label: 'What you can prove', reveal: '#deals' },
    ...(s.history.length ? [{ label: 'History of answers', reveal: '#history' }] : []),
    ...(v.practice ? [{ label: 'Try the demo shop', href: v.shopsUrl ?? 'http://127.0.0.1:3470', attrs: 'target="_blank" rel="noopener"' }] : [{ label: 'Open the practice vault', action: 'practice', attrs: 'data-path="/demo"' }]),
  ])}</div>
${rulesCard(s.rules, v.vendors)}
${thanksCard(s.thanks)}
<div class="card">
  <h2>Your wallet</h2>
  <div class="table-wrap"><table><thead><tr><th>Fact</th><th>What you hold</th><th class="adv">Privacy budget</th></tr></thead><tbody>${wallet}</tbody></table></div>
  <p class="hint adv">Credentials are signed statements from an issuer, each usable once so two sites cannot match them up. In this demo the issuers are simulated.</p>
  <p class="hint adv">The monthly count includes questions you refused and answers that were not true, so no one learns a value from where the refusals stop. If strangers' questions use up a month, Reset starts that fact's count again; each app keeps its own limit.</p>
  <div class="adv" id="creds-part">
  <form id="creds" class="row">
    <label class="hint">Date of birth <input type="date" name="birthDate" min="1900-01-01" aria-label="Date of birth"></label>
    <input type="number" name="balance" placeholder="Bank balance $" min="0" aria-label="Bank balance">
    <input type="text" name="region" placeholder="Region (US)" maxlength="2" style="width:6rem" aria-label="Region">
    <button type="submit">Get demo credentials</button>
  </form>
  <form id="budget" class="row" style="margin-top:0.5rem">
    <input type="number" name="budget" placeholder="Shopping budget $" min="0" aria-label="Shopping budget">
    <button type="submit">State my budget</button>
  </form>
  </div>
</div>
${dealsCard()}
${rewardsCard(v.rewards)}
${s.history.length ? `<p class="hint basic">${s.history.length} answered so far. <button type="button" class="link" data-reveal="#history">Show history</button></p>` : ''}
<div class="adv" id="history">
<h3>History</h3>
${history}
</div>`;
  const script = `
const toNum = (x) => x === '' ? undefined : Number(x);
document.getElementById('creds').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  try {
    await api('/api/verify/credentials', { birthDate: f.birthDate.value || undefined, balance: toNum(f.balance.value), region: f.region.value || undefined });
    toast('Credentials received from the demo issuers.'); setTimeout(() => location.reload(), 500);
  } catch (err) { toast(err.message, true); }
});
document.getElementById('budget').addEventListener('submit', async (e) => {
  e.preventDefault();
  try { await api('/api/verify/budget', { budget: e.target.budget.value }); toast('Budget saved. It is only ever proven, never shown.'); setTimeout(() => location.reload(), 500); }
  catch (err) { toast(err.message, true); }
});
function backToSite(r) {
  const form = document.createElement('form');
  form.method = 'POST'; form.action = r.callback;
  const add = (n, v) => { const i = document.createElement('input'); i.type = 'hidden'; i.name = n; i.value = v; form.appendChild(i); };
  add('request', JSON.stringify(r.request)); add('response', JSON.stringify(r.response));
  document.body.appendChild(form); form.submit();
}
async function allow(el, always) {
  const relayed = el.dataset.relayed;
  if (relayed && !(await askFirst('You did not open this from ' + relayed + '. If someone sent you this link, allowing signs them in as you. Sign in anyway?', 'Sign in anyway'))) return;
  el.disabled = true;
  const r = await api('/api/verify/decide', { id: el.dataset.id, decision: 'allow', always, confirmRelayed: !!relayed });
  // The person's decision keeps its line across the reload (UX walk 2026-11-26, F1): fixed words only; a server's error text is shown, never kept.
  if (r.status !== 'allowed') { toast(r.error || 'Could not prove it.', true); setTimeout(() => reloadSaying('It could not be proven, so it was not sent.'), 1500); return; }
  if (r.callback) { backToSite(r); return; }
  reloadSaying(r.rule ? 'Proven and sent. From now on this question is answered for you.' : 'Proven and sent.');
}
handlers.allow = (el) => allow(el, false);
handlers['allow-always'] = (el) => allow(el, true);
handlers['deny-always'] = async (el) => { await api('/api/verify/decide', { id: el.dataset.id, decision: 'deny', always: true }); reloadSaying('Denied. Nothing was sent, and this question is refused for you from now on.'); };
handlers['rule-stop'] = async (el) => { await api('/api/verify/rule-stop', { id: el.dataset.id }); toast('Stopped. That question will ask you again.'); setTimeout(() => location.reload(), 600); };
// Answered by a standing answer: back to the site that asked, with its proof, as Allow does (2026-10-28).
handlers.return = async (el) => { const r = await api('/api/verify/answered', { id: el.dataset.id }); if (r.callback) backToSite(r); };
{ const done = document.getElementById('answered'); if (done && done.dataset.callback === '1') setTimeout(() => handlers.return(done), 1200); }
${PRACTICE_HANDLER}
handlers['reset-month'] = async (el) => {
  if (!(await askFirst('Start the count for this fact again? Each app keeps its own limit.', 'Start again'))) return;
  await api('/api/verify/reset', { attr: el.dataset.attr });
  toast('The count starts again.'); setTimeout(() => location.reload(), 500);
};
handlers['rewards-pricing'] = async (el) => { el.disabled = true; try { await api('/api/rewards/pricing', { proofPercent: Number(document.getElementById('rewards-proof').value), floors: Object.fromEntries([...document.querySelectorAll('.rewards-floor')].map(i => [i.dataset.area, Number(i.value)])), fairAsker: document.getElementById('rewards-fair').checked }); location.reload(); } catch (err) { el.disabled = false; toast(err.message, true); } };
handlers['rewards-statement'] = async (el) => { el.disabled = true; try { const s = await api('/api/rewards/statement', {}); const view = document.getElementById('rewards-statement-view'); view.textContent = s.body.months.map(m => [m.month + ': ' + m.credits + ' ' + s.body.unit + ', ' + m.requests + ' requests'].concat(m.apps.map(a => '    ' + (s.body.names[a.app] || a.app) + ': ' + a.credits + ' credits, ' + a.answered + ' answered, ' + a.refused + ' refused')).join('\\n')).join('\\n') + '\\n' + s.body.note; view.hidden = false; } catch (err) { toast(err.message, true); } el.disabled = false; };
handlers['rewards-save'] = async (el) => { el.disabled = true; try { const what = el.dataset.what; const s = await api('/api/rewards/' + what, {}); const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(s, null, 2)], { type: 'application/json' })); a.download = 'shrugbit-rewards-' + what + '-' + new Date().toISOString().slice(0, 10) + '.json'; a.click(); URL.revokeObjectURL(a.href); } catch (err) { toast(err.message, true); } el.disabled = false; };
handlers['rewards-setting'] = async (el) => { el.disabled = true; try { await api('/api/rewards/setting', { on: el.dataset.on === '1' }); location.reload(); } catch (err) { el.disabled = false; toast(err.message, true); } };
handlers.deny = async (el) => { await api('/api/verify/decide', { id: el.dataset.id, decision: 'deny' }); reloadSaying('Denied. Nothing was sent.'); };
if (location.hash) { const el = document.getElementById(location.hash.slice(1)); if (el) el.scrollIntoView(); }`;
  return page({ title: 'Verify', tab: 'verify', body, script, nonce });
}

export { describeStatement };
