import { esc, moreMenu, page } from './layout.js';
import { HELPER_LABEL, HELPER_NOTE } from '../connect/helper.js';
import { GRID_CSS, GRID_JS } from './grid.js';

/** The Review page. Everything is drawn in the browser from /api/tags/list and /api/review/list. */
export function renderTags(nonce: string): string {
  const body = `
<div class="page-head"><div>
<h1>Review</h1>
<p class="lead basic">Lines Shrugbit is unsure about wait for your OK.</p>
<p class="lead adv">Name the kinds of information in your notes, then tick which tags each app may read. Shrugbit checks every sentence against your tags, sends an app only sentences whose every tag it may read, and asks you about the rest with one tap.</p>

</div><div class="actions basic">${moreMenu([
    { label: 'Make a tag', reveal: '#make-card' },
    { label: 'Your tags', reveal: '#tags-card' },
    { label: 'What each app may read', reveal: '#apps-card' },
    { label: 'How sure Shrugbit must be', reveal: '#strict-card' },
    { label: 'Second opinion', reveal: '#second-card' },
    { label: 'Helper (experimental)', reveal: '#helper-card' },
  ])}</div></div>

<div class="card adv" id="apps-card">
  <h2>1. What each app may read</h2>
  <div id="apps"><p class="hint">Loading...</p></div>
  <p class="hint">An app gets a sentence only if it is allowed every tag on it. Nothing else leaves this computer. Connect a new app on the <a href="/share">Apps</a> page.</p>
</div>

<div class="card" id="review-card">
  <h2><span class="adv">2. </span>Needs your OK <span class="pill pill-plain" id="review-count">0</span></h2>
  <p class="hint basic">Lines marked <b>private on a close call</b> stay private unless you pick an everyday tag.</p>
  <p class="hint adv">Shrugbit is not sure which of your tags these carry, so no app whitelisted by tag sees them yet. One tap answers it, and teaches Shrugbit for next time. Lines marked <b>private on a close call</b> were put in a private area by a narrow margin: they stay private unless you pick an everyday tag. Where Shrugbit has a clear guess among your everyday tags, it is shown as a suggestion: Approve files the line under it, the same as tapping that tag. Nothing is suggested for a private area.</p>
  <div id="area-check"></div>
  <div id="confirmed"></div>
  <div id="quickstart"></div>
  <div id="grid" data-grid></div>
  <div id="phones"></div>
  <div id="review"></div>
  <div id="ntf"></div>
</div>



<div class="card adv" id="tags-card">
  <h2>3. Your tags</h2>
  <div id="tags"></div>
</div>

<div class="card adv" id="make-card">
  <h2>4. Make a tag</h2>
  <form id="make" class="stack-form">
    <div class="row"><input class="grow" name="name" maxlength="40" placeholder="Name, e.g. Social media preferences" aria-label="Tag name" required></div>
    <div class="row"><input class="grow" name="description" maxlength="200" placeholder="In one line, what belongs here? e.g. which apps I use, what I like to see, who I mute" aria-label="What belongs in this tag"></div>
    <div class="row"><button type="submit">Find matching notes</button></div>
  </form>
  <div id="suggest"></div>
</div>

<div class="card adv" id="strict-card">
  <h2>How sure Shrugbit must be</h2>
  <div class="row" id="strictness" role="radiogroup" aria-label="Strictness">
    <label class="check"><input type="radio" name="strict" value="strict"> Strict: deliver only clear cases; ask me about the rest</label>
    <label class="check"><input type="radio" name="strict" value="balanced"> Balanced</label>
    <label class="check"><input type="radio" name="strict" value="relaxed"> Relaxed: ask me less, accept more mistakes</label>
  </div>
  <p class="hint"><b>Apps ticked by tag</b> (above). The figures for how often Shrugbit files a line wrongly, and how much it files without a tap, are measured on simulated notes and reported with their definitions in docs/RESULTS.md. Every answer you give teaches Shrugbit. These are test notes written by a model, not yours: expect it to be less sure at first.</p>
  <p class="hint"><b>Apps ticked by area</b> (the Apps page): the measured figures for this way of sharing are in docs/RESULTS.md.</p>
</div>

<div class="card" id="strict-filing-card" aria-live="polite"></div>

<div class="card" id="automatic-filing-card" aria-live="polite"></div>

<div class="card adv" id="second-card">
  <h2>Second opinion</h2>
  <div class="row" id="second" role="radiogroup" aria-label="Second opinion">
    <label class="check"><input type="radio" name="second" value="on"> On (recommended): a sentence reaches an app without a tap only when both sorting models agree on its tag</label>
    <label class="check"><input type="radio" name="second" value="off"> Off for everyday areas: the first sorting model alone decides</label>
  </div>
  <p class="hint"><b>Locked areas always keep the second opinion, whatever you choose here:</b> identity, health, money and beliefs. A sentence that the second model puts in a locked area keeps it too. <b>Off loosens only the everyday areas</b> (family, work, shopping, style, interests, learning and other) and never the four locked areas. Off only changes which everyday sentences go out without a tap; Shrugbit still records the second model's opinion, so turning it back On takes effect at once.</p>
  <p class="hint"><b>What it costs and what it buys.</b> On asks you about more sentences. Off, or one sorting model, asks you less and accepts more mistakes. The measured figures, on simulated notes written by a model, are in docs/RESULTS.md.</p>
  <p class="hint" id="second-missing"></p>
</div>

<div class="card adv" id="helper-card" data-setting="helper">
  <h2>Helper (experimental)</h2>
  <div class="row"><span id="helper-state"><b>${esc(HELPER_LABEL)}:</b> <span id="helper-onoff">off</span></span>
    <button type="button" id="helper-toggle" data-helper="on">Turn on</button>
    <button type="button" id="helper-run" data-helper="run" hidden>Look at what waits now</button>
    <button type="button" class="link" id="helper-forget" data-helper="forget" hidden>Turn off and forget helper suggestions</button></div>
  <p class="hint" id="helper-detail"></p>
  <p class="hint">${esc(HELPER_NOTE)}</p>
  <div id="helper-rule" hidden>
    <h3>Standing rule, one tag at a time (experimental; off unless you turn it on)</h3>
    <p class="hint" id="helper-rule-note"></p>
    <div id="helper-rule-tags"></div>
    <div id="helper-rule-recent"></div>
  </div>
  <p class="hint">Measured on one simulated person's test notes that had been used before (development data, not a result on your notes): of 437 sentences that waited, a 14B model checked against the sorter was offered for 252, right on 235 and wrong on 17; an 8B model for 291, right on 238 and wrong on 53. The rest kept waiting.</p>
</div>`;

  const script = `
let view = null;
const $ = (id) => document.getElementById(id);
async function load() {
  view = await api('/api/tags/list', {});
  drawApps(); drawTags(); drawStrictness(); drawSecond(); drawPairNotice(); drawStrictFiling(); drawAutomaticFiling();
  const r = await api('/api/review/list', { limit: 1000 });
  drawPhones(r.phones || []);
  wantedTotal = r.askedTotal || r.wantedTotal || 0;
  unreadable = !!r.fallback;
  lastBatches = r.batches || [];
  takeQuick(r);
  drawHelper(r.helper);
  unsorted = r.unsorted || null;
  drawReview(r.items);
  drawNtf(r.nothingToFile || []);
  await drawAreaCheck();
  await drawConfirmed();
  await drawGrid('grid', { where: 'below' });
  drawQuick();
}
// "Let me check" from the import screen (D-FIRSTRUN-CONFIRM): /tags?area=work lists every line of the last import the local model put
// in that area, each with Keep private, and one "Looks right" for the rest. The server decides which lines are offered.
const checkArea = (() => { try { return new URLSearchParams(location.search).get('area'); } catch (e) { return null; } })();
let areaView = null;
async function drawAreaCheck() {
  const box = $('area-check');
  if (!box || !checkArea) return;
  let r = null;
  try { r = await api('/api/import/sorted', { area: checkArea }); } catch (e) { box.innerHTML = '<p class="hint">' + esc(e.message) + '</p>'; return; }
  areaView = (r.areas || [])[0] || null;
  if (!areaView) { box.innerHTML = '<p class="hint">' + (r.ready ? 'Nothing from your last import waits in this area.' : 'Sorting is not finished yet.') + '</p>'; return; }
  const a = areaView;
  box.innerHTML = '<div class="review-note" id="area-lines"><div class="row"><b>' + esc(a.label) + ': ' + a.count + (a.count === 1 ? ' line' : ' lines') + '</b></div>'
    + a.lines.map(l => '<div class="review-item"><div>' + esc(l.text) + '</div><div class="row"><button type="button" data-action="confirm-line" data-file="' + esc(l.fileId) + '" data-key="' + esc(l.key) + '">' + esc(a.label) + ' is right</button><button type="button" class="link" data-action="decide" data-file="' + esc(l.fileId) + '" data-key="' + esc(l.key) + '" data-hold="1">Keep private</button></div></div>').join('')
    + (a.oneTap ? '<div class="row"><button type="button" class="primary" data-action="confirm-area-here">Looks right: all ' + a.count + (a.count === 1 ? ' line' : ' lines') + '</button></div>' : '') + '</div>';
}
handlers['confirm-line'] = async (el) => {
  if (!areaView) return;
  await api('/api/import/confirm-area', { area: areaView.area, sig: areaView.sig, lines: [{ fileId: el.dataset.file, key: el.dataset.key }] });
  toast('Filed in ' + areaView.label + '.');
  await load();
};
handlers['confirm-area-here'] = async () => {
  if (!areaView) return;
  const r = await api('/api/import/confirm-area', { area: areaView.area, sig: areaView.sig });
  toast(areaView.label + ': ' + r.filed + (r.filed === 1 ? ' line filed.' : ' lines filed.'));
  await load();
};
// Every "Looks right" that can still be undone: its lines go back to waiting for you.
async function drawConfirmed() {
  const box = $('confirmed');
  if (!box) return;
  let r = null;
  try { r = await api('/api/import/confirmed', {}); } catch (e) { box.innerHTML = ''; return; }
  if (!r.items || !r.items.length) { box.innerHTML = ''; return; }
  box.innerHTML = '<div class="review-note"><div class="row"><b>You said these look right</b></div>'
    + r.items.map(it => '<div class="review-item"><div>' + esc(it.label) + ': ' + it.count + (it.count === 1 ? ' line' : ' lines') + '</div><div class="row"><button type="button" class="link" data-action="confirm-undo" data-area="' + esc(it.area) + '" data-at="' + esc(it.at) + '">Undo</button></div></div>').join('') + '</div>';
}
handlers['confirm-undo'] = async (el) => {
  const r = await api('/api/import/confirm-undo', { area: el.dataset.area, at: el.dataset.at });
  toast('Undone: ' + r.undone + (r.undone === 1 ? ' line waits' : ' lines wait') + ' for you again.');
  await load();
};
// One line under the strictness choice while the second sorting model is not installed; nothing when it is.
async function drawPairNotice() {
  let r = null;
  try { r = await api('/api/tags/sorting', {}); } catch (e) { return; }
  try {
    // What the Second opinion setting does while the second model is missing: nothing, and why.
    const sm = $('second-missing');
    if (sm) sm.textContent = r && r.second === 'missing' ? 'This setting has no effect yet: the second sorting model is not installed, so one model already decides every sentence. It takes effect once the second model is installed (see the line under "How sure Shrugbit must be").' : '';
    const old = $('pair-notice');
    if (old && typeof old.remove === 'function') old.remove();
    if (!r || !r.notice) return;
    const p = document.createElement('p');
    p.className = 'hint';
    p.id = 'pair-notice';
    p.innerHTML = esc(r.notice.line) + ' <code>' + esc(r.notice.command) + '</code>';
    const at = $('strictness');
    if (at && typeof at.insertAdjacentElement === 'function') at.insertAdjacentElement('afterend', p);
  } catch (e) { /* the line is advice only; the page works without it */ }
}
// Lines held only for a phone number: listed together; keep any personal one private, then one tap files the rest.
let lastPhones = [];
function drawPhones(lines) {
  lastPhones = lines;
  const box = $('phones');
  if (!lines.length) { box.innerHTML = ''; return; }
  box.innerHTML = '<div class="review-note"><div class="row"><b>Phone numbers</b></div><p class="hint">' + lines.length + (lines.length === 1 ? ' line is' : ' lines are') + ' held back only because ' + (lines.length === 1 ? 'it holds' : 'they hold') + ' a phone number, mostly shops, services and colleagues. Keep private any that are personal, then file the rest where Shrugbit would have put them: apps allowed that area will read them.</p>'
    + lines.map(l => '<div class="review-item"><div>' + esc(l.text) + ' <span class="hint">(' + esc(l.where || l.area) + ')</span></div><div class="row"><button type="button" class="link" data-action="decide" data-file="' + esc(l.fileId) + '" data-key="' + esc(l.key) + '" data-hold="1">Keep private</button></div></div>').join('')
    + '<div class="row"><button type="button" class="primary" data-action="file-phones">File ' + (lines.length === 1 ? 'this line' : 'these ' + lines.length + ' lines') + '</button></div></div>';
}
// Lines Shrugbit found nothing to file under (the local reader named no tag and the labeller said none of your tags). Their card
// left the queue; each stays unshared as a waiting line does, nothing is deleted, and one tap brings it back as a normal card.
function drawNtf(lines) {
  const box = $('ntf');
  if (!box) return;
  if (!lines.length) { box.innerHTML = ''; return; }
  box.innerHTML = '<details class="review-note"><summary><b>Nothing to file (' + lines.length + ')</b></summary><p class="hint">Shrugbit found none of your tags in ' + (lines.length === 1 ? 'this line' : 'these lines') + ', so ' + (lines.length === 1 ? 'it does' : 'they do') + ' not wait for a tap. No app reads ' + (lines.length === 1 ? 'it' : 'them') + '. Bring one back if it should carry a tag.</p>'
    + lines.map(l => '<div class="review-item"><div>' + esc(l.text) + ' <span class="hint">(' + esc(l.title) + ')</span></div><div class="row"><button type="button" class="link" data-action="ntf-back" data-file="' + esc(l.fileId) + '" data-key="' + esc(l.key) + '">Bring back as a card</button></div></div>').join('')
    + '</details>';
}
handlers['ntf-back'] = async (el) => {
  await api('/api/review/nothing-to-file/back', { fileId: el.dataset.file, key: el.dataset.key });
  toast('Back as a card.');
  await load();
};
handlers['file-phones'] = async () => {
  const r = await api('/api/review/file-phones', { lines: lastPhones.map(l => ({ fileId: l.fileId, key: l.key })) });
  toast('Filed ' + r.filed + (r.filed === 1 ? ' line.' : ' lines.'));
  await load();
};
function drawApps() {
  const box = $('apps');
  if (!view.apps.length) { box.innerHTML = '<p class="hint">No apps connected yet.</p>'; return; }
  const head = '<tr><th>App</th>' + view.tags.map(t => '<th title="' + esc(t.description) + '">' + esc(t.name) + (t.sensitive ? ' *' : '') + '</th>').join('') + '<th></th></tr>';
  const rows = view.apps.map(a => '<tr data-app="' + esc(a.id) + '"><td><b>' + esc(a.vendor) + '</b></td>' + view.tags.map(t => '<td><input type="checkbox" aria-label="' + esc(a.vendor + ' may read ' + t.name) + '" value="' + esc(t.id) + '"' + (a.tags.includes(t.id) ? ' checked' : '') + '></td>').join('') + '<td><button type="button" data-action="save-app" data-id="' + esc(a.id) + '">Save</button></td></tr>').join('');
  box.innerHTML = '<div class="table-wrap"><table class="matrix">' + head + rows + '</table></div><p class="hint">* sensitive: locked unless you tick it for an app.</p>';
}
handlers['save-app'] = async (el) => {
  const row = document.querySelector('tr[data-app="' + el.dataset.id + '"]');
  const tags = [...row.querySelectorAll('input:checked')].map(i => i.value);
  // A locked area the app does not hold yet (a locked tag ticked, or a ticked tag since moved into one) is refused until the person
  // says yes to that area here (, 2026-12-06); the yes names only the locked areas of the ticked tags, and Touch ID follows.
  let r;
  try { r = await api('/api/tags/app', { id: el.dataset.id, tags }); }
  catch (e) {
    const msg = String(e && e.message || e);
    if (!/a locked area/.test(msg) || !/Nothing was changed/.test(msg)) throw e;
    const lockedAreas = [...new Set(view.tags.filter(t => t.sensitive && tags.includes(t.id)).flatMap(t => t.inAreas || []))];
    if (!(await askFirst(msg.replace(/ Nothing was changed\\..*$/, '') + ' Give it that area?', 'Give that area'))) { toast('Nothing was changed.'); return; }
    r = await api('/api/tags/app', { id: el.dataset.id, tags, lockedAreas });
  }
  toast('Saved. It now reads ' + r.tags.length + ' tag(s).');
};
let lastItems = [];
const oneByOne = new Set();
// The lines one app waits for in one area (2026-10-28): what it looked for, and lines of that area still waiting quietly, with no
// sign of a private area. One answer covers every ticked line; untick any that is something else, and it is asked on its own.
let lastBatches = [];
const splitBatches = new Set();
const pulledOut = new Set();
function liveBatches() {
  return lastBatches.filter(b => !splitBatches.has(b.id)).map(b => Object.assign({}, b, { lines: b.lines.filter(l => !pulledOut.has(l.fileId + ' ' + l.key)) }))
    .filter(b => b.lines.length >= 2 && b.lines.some(l => l.wanted));
}
// One card for both: lines an app looked for, and the cards of Quick start (b.quick), which no app asked for. A Quick start card
// files under its own tag only; its unticked boxes are remembered while the page is open, so a redraw never ticks one again.
function batchCard(b) {
  const looked = b.lines.filter(l => l.wanted).length;
  const notes = new Set(b.lines.map(l => l.fileId)).size;
  const from = 'From ' + notes + ' note' + (notes === 1 ? '' : 's') + '. ';
  const head = b.quick ? b.lines.length + (b.lines.length === 1 ? ' line that looks like ' : ' lines that look like ') + esc(b.choice.name)
    : esc(b.apps.join(', ')) + ' looked for ' + (looked === b.lines.length ? 'these ' + looked + ' lines' : looked + ' of these ' + b.lines.length + ' lines');
  const hint = b.quick ? from + 'Shrugbit\\'s first guess for each of these is ' + esc(b.choice.name) + ', and none shows a sign of a private area. Read each one. Untick any that is something else: this tap does not file it. It keeps waiting, though later sorting, which learns from your answers, may still file it by itself. Or <button type="button" class="link" data-action="skip-quick" data-batch="' + esc(b.id) + '">skip this card</button>.'
    : from + 'The app\\'s searches chose these lines, so read each one. Shrugbit\\'s guess for each of them is ' + esc(b.choice.name) + ', and none shows a sign of a private area. One answer covers every ticked line: untick any that is something else and it is asked on its own, or <button type="button" class="link" data-action="split-batch" data-batch="' + esc(b.id) + '">answer them one by one</button>.';
  const answers = b.quick ? '<button type="button" class="primary" data-action="decide-batch" data-batch="' + esc(b.id) + '" data-tags="' + esc(b.choice.tag) + '">File the ticked lines under ' + esc(b.choice.name) + '</button>'
    : b.choices.map(c => '<button type="button" data-action="decide-batch" data-batch="' + esc(b.id) + '" data-tags="' + esc(c.tag) + '">' + esc(c.name) + '</button>').join('')
      + '<button type="button" data-action="decide-batch" data-batch="' + esc(b.id) + '" data-tags="misc" title="Apps that read Everything else will see them">Everything else (everyday)</button>';
  return '<div class="review-note review-batch" data-batch="' + esc(b.id) + '"><div class="row"><b>' + head + '</b></div>'
    + '<p class="hint">' + hint + '</p>'
    + '<div class="batch">' + b.lines.map((l, i) => '<label class="check"><input type="checkbox" data-batch-line="' + esc(b.id) + '" value="' + i + '"' + (b.quick && quickOff.has(l.fileId + ' ' + l.key) ? '' : ' checked') + '> ' + esc(l.text) + ' <span class="hint">(' + esc(l.title) + (l.wanted ? '; looked for' : '') + ')</span></label>').join('') + '</div>'
    + '<div class="row">' + answers
    + '<button type="button" class="link" data-action="decide-batch" data-batch="' + esc(b.id) + '" data-hold="1">Keep these private</button></div></div>';
}
// Quick start: a short setup session offered once you have a tag of your own. The server builds the cards and checks every tap again.
let lastQuick = [];
let quickOn = false;
let quickBase = 0;
let quickAnswers = 0;
let selfFiled = 0;
let sortingNow = false;
let quickMoved = false;
let quickPoll = 0;
const quickOff = new Set();
const quickSkipped = new Set();
const LATER = 'shrugbit-quickstart-later';
const putOff = () => { try { return localStorage.getItem(LATER) === '1'; } catch (e) { return false; } };
const setPutOff = (on) => { try { if (on) localStorage.setItem(LATER, '1'); else localStorage.removeItem(LATER); } catch (e) { /* remembered only where the browser allows it */ } };
function takeQuick(r) {
  lastQuick = (r.quick || []).map(c => Object.assign({}, c, { quick: true }));
  selfFiled = r.selfFiled || 0;
  sortingNow = !!r.sorting;
  quickMoved = false;
}
function liveQuick() {
  const out = (l) => pulledOut.has(l.fileId + ' ' + l.key) || quickSkipped.has(l.fileId + ' ' + l.key);
  return lastQuick.map(b => Object.assign({}, b, { lines: b.lines.filter(l => !out(l)) })).filter(b => b.lines.length);
}
function quickProgress() {
  if (!quickAnswers) return '';
  const n = Math.max(0, selfFiled - quickBase);
  if (!n && sortingNow) return 'Shrugbit is sorting again with your answers.';
  return n + (n === 1 ? ' more sentence now files itself.' : ' more sentences now file themselves.') + (sortingNow ? ' Still sorting.' : '');
}
function drawQuick() {
  const box = $('quickstart');
  if (!box) return;
  for (const id of ['review', 'grid']) { const el = $(id); if (el) el.hidden = quickOn; }
  const cards = liveQuick();
  const lines = cards.reduce((n, c) => n + c.lines.length, 0);
  if (!quickOn) {
    if (!cards.length) box.innerHTML = '';
    else if (putOff()) box.innerHTML = '<p class="hint"><button type="button" class="link" data-action="quick-start">Quick start: ' + lines + ' waiting lines in ' + cards.length + (cards.length === 1 ? ' card' : ' cards') + '</button></p>';
    else box.innerHTML = '<div class="review-note" id="quick-offer"><div class="row"><b>Quick start</b></div><p class="hint">' + lines + ' waiting lines can be answered in ' + cards.length + (cards.length === 1 ? ' card' : ' cards') + ', each holding lines that look like the same tag. Nothing is filed unless you tap.</p>'
      + '<div class="row"><button type="button" class="primary" data-action="quick-start">Start</button><button type="button" class="link" data-action="quick-later">Later</button></div></div>';
    return;
  }
  box.innerHTML = '<div class="row"><b>Quick start</b> <button type="button" class="link" data-action="quick-done">Done</button></div>'
    + '<p class="hint" id="quick-progress" role="status">' + esc(quickProgress()) + '</p>'
    + '<div id="quick-moved">' + movedLine() + '</div>'
    + (cards.length ? cards.slice(0, 3).map(batchCard).join('') + (cards.length > 3 ? '<p class="hint">' + (cards.length - 3) + ' more ' + (cards.length === 4 ? 'card' : 'cards') + ' after these.</p>' : '')
      : '<p class="hint">No more cards for now.</p>');
}
const movedLine = () => (quickMoved ? '<p class="hint">Sorting moved some lines. <button type="button" class="link" data-action="quick-refresh">Show the new cards</button></p>' : '');
// After an answer the tag layer sorts again. Only the progress line is updated by itself: cards are never swapped under your finger.
async function watchQuick() {
  const mine = ++quickPoll;
  for (let i = 0; i < 80 && quickOn && mine === quickPoll; i++) {
    await new Promise(done => setTimeout(done, 1500));
    let r = null;
    try { r = await api('/api/review/list', { limit: 1000 }); } catch (e) { return; }
    if (!quickOn || mine !== quickPoll) return;
    selfFiled = r.selfFiled || 0;
    sortingNow = !!r.sorting;
    quickMoved = (r.quick || []).map(c => c.id).join() !== lastQuick.map(c => c.id).join();
    const p = $('quick-progress'); if (p) p.textContent = quickProgress();
    const m = $('quick-moved'); if (m) m.innerHTML = movedLine();
    if (!sortingNow) return;
  }
}
handlers['quick-start'] = async () => { setPutOff(false); await load(); quickOn = true; quickBase = selfFiled; quickAnswers = 0; quickSkipped.clear(); drawQuick(); };
handlers['quick-later'] = () => { setPutOff(true); drawQuick(); };
handlers['quick-done'] = async () => { quickOn = false; quickPoll++; await load(); };
handlers['quick-refresh'] = async () => { await load(); };
handlers['skip-quick'] = (el) => { const b = liveQuick().find(x => x.id === el.dataset.batch); if (b) for (const l of b.lines) quickSkipped.add(l.fileId + ' ' + l.key); drawQuick(); };
document.addEventListener('change', (e) => {
  const d = e.target && e.target.dataset;
  if (!d || d.batchLine === undefined) return;
  const b = liveQuick().find(x => x.id === d.batchLine);
  const l = b && b.lines[Number(e.target.value)];
  if (!l) return;
  if (e.target.checked) quickOff.delete(l.fileId + ' ' + l.key); else quickOff.add(l.fileId + ' ' + l.key);
});
handlers['decide-batch'] = async (el) => {
  const b = liveBatches().find(x => x.id === el.dataset.batch) || (quickOn ? liveQuick().find(x => x.id === el.dataset.batch) : null);
  if (!b) return;
  const ticked = new Set([...document.querySelectorAll('input[data-batch-line="' + b.id + '"]')].filter(i => i.checked).map(i => Number(i.value)));
  const lines = b.lines.filter((l, i) => ticked.has(i));
  for (const [i, l] of b.lines.entries()) if (!ticked.has(i)) pulledOut.add(l.fileId + ' ' + l.key);
  if (!lines.length) { await load(); return; }
  const body = { lines: lines.map(l => ({ fileId: l.fileId, key: l.key })) };
  if (b.quick) body.quick = b.id;
  if (el.dataset.hold) body.hold = true; else body.tags = el.dataset.tags.split(',');
  let sent = false;
  try { await api('/api/review/decide-batch', body); sent = true; } catch (err) { toast(err.message, true); }
  if (sent && b.quick) quickAnswers++;
  await load();
  if (sent && b.quick) await watchQuick();
};
handlers['split-batch'] = (el) => { splitBatches.add(el.dataset.batch); drawReview(lastItems); };
// Ask on demand: only lines an app looked for, or whose note an app read and got back without them because Shrugbit was unsure,
// are asked; the rest wait quietly, held as they are, and come forward here the day an app needs one. "Show everything that is
// waiting" is always there. When Shrugbit cannot read which lines apps were refused (\`unreadable\`), everything is listed.
let showQuiet = false;
// The page of cards shown (every card can be reached, twelve at a time).
let reviewPage = 0;
// Lines the local model has not sorted yet (walk 2026-11-27, D1): a different queue from "needs your OK". Never "nothing waiting"
// while any wait: the count, that no app reads them meanwhile, and what to do if no model can sort them, from the server's one line.
let unsorted = null;
const unsortedLine = () => (unsorted && (unsorted.count === null || unsorted.count > 0) && unsorted.line ? unsortedHtml(unsorted.line) : '');
// The count and that no app reads them stay in sight; why, and what to do, open under them (open already in Advanced).
const unsortedHtml = (line) => { const m = /^(.*?private until sorted\\.) (.+)$/.exec(line); return '<p class="hint unsorted-line" id="unsorted-line" role="status">' + esc(m ? m[1] : line) + '</p>' + (m ? '<details class="explain"' + (document.documentElement.classList.contains('adv') ? ' open' : '') + '><summary>Why, and what to do</summary><p class="hint">' + esc(m[2]) + '</p></details>' : ''); };
let wantedTotal = 0;
let unreadable = false;
const isAsked = (it) => !!(it.wanted || it.refused);
// Shown without asking: what an app asked for, the local reader's suggestion cards, filings strict filing held for a tap, and the card fill
// (both sorting models agree).
const byDefault = (it) => isAsked(it) || !!(it.suggest && (it.suggest.reader || it.suggest.strict || it.suggest.agree));
function drawReview(items) {
  lastItems = items;
  const box = $('review');
  if (!items.length) {
    $('review-count').textContent = '0';
    box.innerHTML = unsortedLine() || '<p class="empty"><b>All sorted</b>Nothing waits for your OK. Everything is sorted or locked.</p>';
    return;
  }
  const wanted = items.filter(byDefault);
  const quiet = Math.max(0, view.review - Math.max(wantedTotal, wanted.length));
  const all = showQuiet || unreadable;
  $('review-count').textContent = String(all ? view.review : Math.max(wantedTotal, wanted.length));
  const quietLine = unreadable ? '<p class="hint quiet-line">Shrugbit could not read which lines your apps were refused, so everything that is waiting is listed. Each stays private as it is until you answer.</p>'
    // Never "nothing needs you" while lines wait (persona test 2026-11-18, D4): a first-time person read it as "all done" while
    // everyday facts were still held. The count is said plainly, with what it costs: no app reads a waiting line until you answer.
    : '<p class="hint quiet-line">' + (showQuiet ? 'No app has asked for ' + quiet + ' of these yet: answer them whenever you like, or never; each stays private as it is until you do. '
      : '<b>' + (wanted.length ? 'Also ' : '') + quiet + ' line' + (quiet === 1 ? ' waits' : 's wait') + ' for your OK.</b> No app reads ' + (quiet === 1 ? 'it' : 'them') + ' until you answer' + (wanted.length ? '; no app has looked for ' + (quiet === 1 ? 'it' : 'them') + ' yet. ' : ', and no app has looked for ' + (quiet === 1 ? 'it' : 'any of them') + ' yet. '))
      + '<button type="button" class="' + (showQuiet ? 'link' : wanted.length ? 'link' : 'primary') + '" data-action="' + (showQuiet ? 'hide-quiet' : 'show-quiet') + '">' + (showQuiet ? 'Show only what apps asked for' : 'Show everything that is waiting') + '</button></p>';
  if (!all) {
    if (!wanted.length) { box.innerHTML = quietLine + unsortedLine(); return; }
    items = wanted;
  }
  // Batches across notes first; their lines are not asked again below unless the person chose to answer them one by one.
  const batches = liveBatches();
  const inBatch = new Set(batches.flatMap(b => b.lines.map(l => l.fileId + ' ' + l.key)));
  items = items.filter(it => !inBatch.has(it.fileId + ' ' + it.key));
  const batchHtml = batches.map(batchCard).join('');
  // A batch the person chose to answer one by one becomes a question per line, with the same choices.
  items = items.flatMap(it => it.lines && oneByOne.has(it.fileId + ' ' + it.key) ? it.lines.map(l => Object.assign({}, it, { key: l.key, text: l.text, lines: undefined })) : [it]);
  const attrs = (it) => ' data-file="' + esc(it.fileId) + '" data-key="' + esc(it.key) + '"' + (it.lines ? ' data-keys="' + esc(it.lines.map(l => l.key).join(',')) + '"' : '');
  // The sorter's own clear first guess among everyday tags (never for a close call into a private area): shown pre-selected, and
  // Approve is the same answer as tapping that tag. The server sends a suggestion only when the tag layer itself scored it.
  // A reader's suggestion is shown on a close call too, with Keep private first.
  const suggested = (it) => it.suggest && (it.kind !== 'locked' || it.suggest.reader) ? it.suggest : null;
  // A line that may be private (safeguards): one line per tap, Keep private is the first button.
  const keepFirst = (it) => it.kind === 'locked' || !!it.oneLine || !!(suggested(it) && suggested(it).noBulk);
  // Every control names its line for a screen reader (UI final pass 2026-11-27, item 4): aria-describedby points at the line's text.
  const about = (it) => ' aria-describedby="' + esc(lineId(it)) + '"';
  const tagButton = (it, c) => '<button type="button" data-action="decide"' + attrs(it) + about(it) + ' data-tags="' + esc(c.tag) + '"' + (c.sensitive ? ' title="Stays private: only apps you allow this area read it"' : suggested(it) && suggested(it).tag === c.tag ? ' class="picked" title="Suggested"' : '') + '>' + esc(c.name) + (c.sensitive ? ' (private)' : '') + '</button>';
  const warnLine = (s) => s.warn ? '<p class="hint warn" data-private-sign>This line may be about <b>' + esc(s.warn.subject) + '</b>. If you approve ' + esc(s.name) + ', ' + (s.warn.apps.length ? esc(s.warn.apps.join(', ')) + ' could then read it' : 'any app you later give ' + esc(s.name) + ' could read it') + '. Keep private unless you are sure.</p>' : '';
  const suggestRow = (it) => { const s = suggested(it); return s ? warnLine(s) + '<div class="suggest-row"' + (s.reader ? ' data-reader-card' : '') + (s.strict ? ' data-strict-card' : '') + (s.noBulk ? ' data-one-line' : '') + '><span>Suggested: <b>' + esc(s.name) + '</b></span>' + (keepFirst(it) ? keep(it, true) : '') + '<button type="button" class="' + (keepFirst(it) ? 'link' : 'primary') + '" data-action="decide"' + attrs(it) + ' data-tags="' + esc(s.tag) + '" aria-describedby="' + esc(lineId(it)) + ' why-' + esc(it.key) + '">Approve ' + esc(s.name) + '</button><span class="hint" id="why-' + esc(it.key) + '">' + (s.helper ? '<span class="pill pill-plain" data-from-helper>Helper</span> ' : '') + (s.reader ? '<span class="pill pill-plain" data-from-reader>Reader</span> ' : '') + esc(s.reason) + '</span></div>' : ''; };
  const keep = (it, first) => '<button type="button" class="' + (first ? 'primary' : 'link') + '" data-action="decide"' + attrs(it) + about(it) + ' data-hold="1">Keep private</button>';
  // A tick for a single line with a clear everyday suggestion only: never for a close call into a private area, never for a group of
  // lines, and never ticked by the page. "Approve N ticked" files only what the person ticked, each under its own suggestion.
  // Never for a suggestion marked noBulk (a locked-area or sensitive tag, or a line that shows a sign of one): it is approved on its own card only.
  // Never for a reader's card or a line that may be private: "Approve N ticked" files across notes.
  const tick = (it) => { const s = suggested(it); return s && !it.lines && !s.noBulk && !s.reader && !it.oneLine ? '<label class="check review-tick"><input type="checkbox" data-review-tick data-file="' + esc(it.fileId) + '" data-key="' + esc(it.key) + '" data-tag="' + esc(s.tag) + '" data-name="' + esc(s.name) + '"' + about(it) + '> Tick to file as ' + esc(s.name) + '</label>' : ''; };
  // Several lines of one note read alike: all of them shown, one answer for all, or one by one.
  const batch = (it) => '<p class="hint">These ' + it.lines.length + ' lines read alike. One answer covers all of them, or <button type="button" class="link" data-action="one-by-one"' + attrs(it) + '>answer them one by one</button>.</p><ul class="batch">' + it.lines.map(l => '<li>' + esc(l.text) + '</li>').join('') + '</ul>';
  // What an app looked for (2026-10-11): which app, and how often, so the person knows why this one comes first.
  const looked = (it) => (it.wanted ? ' <span class="pill pill-plain">' + esc(it.wanted.apps.join(', ')) + ' looked for this' + (it.wanted.count > 1 ? ' (' + it.wanted.count + ' times)' : '') + '</span>' : '')
    + (it.refused && !it.wanted ? ' <span class="pill pill-plain">' + esc(it.refused.apps.join(', ')) + ' read this note without this line</span>' : '');
  const item = (it) => '<div class="review-item" data-key="' + esc(it.key) + '">' + (it.lines ? '<div id="' + esc(lineId(it)) + '">' + batch(it) + '</div>' + looked(it) : '<div id="' + esc(lineId(it)) + '">' + esc(it.text) + (it.kind === 'locked' ? ' <span class="pill share-private">private on a close call</span>' : '') + looked(it) + '</div>')
    + (it.why ? '<p class="hint">' + esc(it.why) + '</p>' : '')
    // The same line in other notes: one answer covers them all, and the page says where else it is.
    + (it.also && it.also.length ? '<p class="hint">Also in ' + it.also.map(a => '"' + esc(a.title) + '"').join(', ') + ': your answer covers ' + (it.also.length === 1 ? 'that copy' : 'those copies') + ' too.</p>' : '')
    + tick(it)
    + suggestRow(it)
    // At most three controls on a line (UI final pass 2026-11-27, item 4): Approve the suggestion, Something else (every tag, Everything
    // else, and several tags at once, behind one menu), Keep private. A close call into a private area: Keep private comes first.
    + '<div class="row">'
    + (keepFirst(it) && !suggested(it) ? keep(it, true) : '')
    + '<details class="review-else"><summary' + about(it) + '>Something else</summary><div class="row">'
    + it.choices.map(c => tagButton(it, c)).join('')
    // Filing as "Everything else" shares it with apps that read that tag, so the button says so ("None of my tags" did not).
    + '<button type="button" data-action="decide"' + attrs(it) + about(it) + ' data-tags="misc" title="Apps that read Everything else will see it">Everything else (everyday)</button></div>'
    + '<details class="adv"><summary class="hint">It is about more than one thing</summary><div class="row" data-many="' + esc(it.key) + '">'
    + view.tags.map(t => '<label class="check"><input type="checkbox" value="' + esc(t.id) + '"' + (it.choices[0] && it.choices[0].tag === t.id ? ' checked' : '') + '> ' + esc(t.name) + '</label>').join('')
    + '<button type="button" data-action="decide-many"' + attrs(it) + '>Save these tags</button></div></details></details>'
    + (keepFirst(it) ? '' : keep(it, false)) + '</div></div>';
  // Grouped by note: the title once, and for a note with lines on a close call, one tap to keep the whole note private.
  const pages = Math.max(1, Math.ceil(items.length / 12));
  reviewPage = Math.min(Math.max(0, reviewPage), pages - 1);
  const shown = items.slice(reviewPage * 12, reviewPage * 12 + 12);
  const groups = [];
  for (const it of shown) { const g = groups[groups.length - 1]; if (g && g.fileId === it.fileId && g.wanted === isAsked(it)) g.items.push(it); else groups.push({ fileId: it.fileId, title: it.title, items: [it], wanted: isAsked(it) }); }
  // Apps' wants first, then a line saying the rest can wait: each stays held as it is until answered, however long that takes.
  const anyWanted = groups.some(g => g.wanted);
  const head = anyWanted ? '<p class="hint adv"><b>Asked first: what your apps looked for.</b> While these lines waited for you, an app searched for words they hold, or read their note and got it back without them. Your answer decides where each goes, and Keep private is always there.</p>' : '';
  // With the record unreadable Shrugbit does not know what apps asked for, so it does not say "no app has asked".
  const restHint = unreadable ? '' : '<p class="hint adv">' + (anyWanted ? 'No app has asked for the rest yet.' : 'No app has asked for any of these yet.') + ' Answer them whenever you like, or never: until you do, each stays held as it is now.</p>';
  let restShown = false;
  box.innerHTML = batchHtml + head + groups.map(g => (!g.wanted && !restShown ? (restShown = true, restHint) : '') + '<div class="review-note"><div class="row"><b>' + esc(g.title) + '</b>'
    + (g.items.some(it => it.kind === 'locked') ? ' <button type="button" class="link" data-action="keep-note-private" data-file="' + esc(g.fileId) + '" title="No app reads any of this note; you can change it on the Notes page">Keep this whole note private</button>' : '')
    + '</div>' + g.items.map(item).join('') + '</div>').join('')
    + (items.length > 12 ? '<p class="hint review-pager">Cards ' + (reviewPage * 12 + 1) + ' to ' + Math.min(items.length, reviewPage * 12 + 12) + ' of ' + items.length + '. '
      + (reviewPage > 0 ? '<button type="button" class="link" data-action="review-page" data-page="' + (reviewPage - 1) + '">Previous 12</button> ' : '')
      + (reviewPage < pages - 1 ? '<button type="button" class="link" data-action="review-page" data-page="' + (reviewPage + 1) + '">Next ' + Math.min(12, items.length - (reviewPage + 1) * 12) + '</button>' : '') + '</p>' : '')
    + (shown.some(it => tick(it)) ? '<div class="review-footer" id="review-footer"><button type="button" class="primary" id="review-approve" data-action="approve-review-ticked" disabled>Approve 0 ticked</button><span class="hint" aria-live="polite" id="review-ticked-note">Nothing is filed unless you tick it.</span></div>' : '')
    + (quiet > 0 || unreadable ? quietLine : '') + unsortedLine();
}
/** The id of a line's text, which its controls point at. */
function lineId(it) { return 'line-' + String(it.fileId + '-' + it.key).replace(/[^A-Za-z0-9_-]/g, '_'); }
function reviewTicked() { return [...document.querySelectorAll('input[data-review-tick]')].filter(i => i.checked); }
function reviewCount() {
  const b = document.getElementById('review-approve');
  if (!b) return;
  const t = reviewTicked();
  const names = [...new Set(t.map(i => i.dataset.name))];
  b.textContent = 'Approve ' + t.length + ' ticked' + (t.length && names.length === 1 ? ' as ' + names[0] : '');
  b.disabled = t.length === 0;
}
document.addEventListener('change', (e) => { if (e.target && e.target.dataset && e.target.dataset.reviewTick !== undefined) reviewCount(); });
// Files only the ticked lines, each under the suggestion shown beside it, through the batch path in groups of 8; the server files a line
// only while its suggestion is still that tag, and the rest keep waiting.
handlers['approve-review-ticked'] = async (el) => {
  const byTag = new Map();
  for (const i of reviewTicked()) { const k = i.dataset.tag; if (!byTag.has(k)) byTag.set(k, []); byTag.get(k).push({ fileId: i.dataset.file, key: i.dataset.key }); }
  if (!byTag.size) { toast('Tick the lines to approve first.', true); return; }
  el.disabled = true;
  let filed = 0, skipped = 0;
  try {
    for (const [tag, lines] of byTag) for (let i = 0; i < lines.length; i += 8) {
      const r = await api('/api/review/decide-batch', { lines: lines.slice(i, i + 8), suggested: tag });
      filed += r.filed; skipped += r.skipped;
    }
    toast('Filed ' + filed + (filed === 1 ? ' line.' : ' lines.') + (skipped ? ' ' + skipped + ' changed meanwhile and still wait for you.' : ''));
  // The groups filed before a failure are said with the failure, never lost.
  } catch (err) { let all = 0; for (const l of byTag.values()) all += l.length; toast((filed || skipped ? 'Filed ' + filed + ' of ' + all + ' lines before this stopped; the rest still wait for you. ' : '') + err.message, true); }
  await load();
};
handlers['show-quiet'] = () => { showQuiet = true; drawReview(lastItems); };
handlers['review-page'] = (el) => { reviewPage = Number(el.dataset.page) || 0; drawReview(lastItems); };
handlers['hide-quiet'] = () => { showQuiet = false; drawReview(lastItems); };
handlers['keep-note-private'] = async (el) => {
  await api('/api/review/keep-note-private', { fileId: el.dataset.file });
  toast('Kept private: no app reads any of this note.');
  await load();
};
handlers['one-by-one'] = (el) => { oneByOne.add(el.dataset.file + ' ' + el.dataset.key); drawReview(lastItems); };
handlers.decide = async (el) => {
  const body = { fileId: el.dataset.file, key: el.dataset.key };
  if (el.dataset.keys) body.keys = el.dataset.keys.split(',');
  if (el.dataset.hold) body.hold = true; else body.tags = el.dataset.tags.split(',');
  await api('/api/review/decide', body);
  await load();
};
handlers['decide-many'] = async (el) => {
  const box = document.querySelector('[data-many="' + el.dataset.key + '"]');
  const tags = [...box.querySelectorAll('input:checked')].map(i => i.value);
  if (!tags.length || tags.length > 3) { toast('Tick one to three tags.', true); return; }
  await api('/api/review/decide', Object.assign({ fileId: el.dataset.file, key: el.dataset.key, tags }, el.dataset.keys ? { keys: el.dataset.keys.split(',') } : {}));
  await load();
};
function drawTags() {
  $('tags').innerHTML = '<div class="table-wrap"><table><tr><th>Tag</th><th>What goes here</th><th>Sentences</th><th></th></tr>'
    + view.tags.map(t => '<tr><td><b>' + esc(t.name) + '</b> ' + (t.sensitive ? '<span class="pill share-private">sensitive</span>' : '') + (t.custom ? ' <span class="pill pill-plain">yours</span>' : '') + '</td><td class="muted">' + esc(t.description) + '</td><td>' + t.count + '</td><td>'
      + '<button type="button" class="link" data-action="teach" data-id="' + esc(t.id) + '">Teach</button> '
      + (t.custom ? '<button type="button" class="link" data-action="delete-tag" data-id="' + esc(t.id) + '">Delete</button>' : '') + '</td></tr>'
      + (t.custom && t.areaConfirmed === false ? areaRow(t) : '')
      + '<tr class="teach-row" data-teach="' + esc(t.id) + '" hidden><td colspan="4"><textarea rows="3" placeholder="Sentences that belong here, one per line" aria-label="Sentences for ' + esc(t.name) + '"></textarea> <button type="button" class="primary" data-action="teach-save" data-id="' + esc(t.id) + '">Add</button></td></tr>').join('') + '</table></div>'
    + '<p class="hint">Teach a tag with a few sentences of your own (six is plenty): it learns what you mean by "' + esc(view.tags[0].name) + '" or "Medical" far better than from its name alone.</p>';
}
// A tag whose area Shrugbit proposed files nothing by itself until you confirm the area or change it, once.
const areaName = (id) => { const a = (view.areas || []).find(x => x.id === id); return a ? a.label : id; };
function areaRow(t) {
  const opts = (view.areas || []).map(a => '<option value="' + esc(a.id) + '"' + (a.id === t.silo ? ' selected' : '') + '>' + esc(a.label) + (a.locked ? ' (private area)' : '') + '</option>').join('');
  return '<tr class="area-row" data-area-of="' + esc(t.id) + '"><td colspan="4"><p class="hint">Shrugbit put <b>' + esc(t.name) + '</b> in <b>' + esc(areaName(t.silo)) + '</b>. Until you confirm its area, nothing is filed under it without your tap.</p>'
    + '<div class="row"><button type="button" class="primary" data-action="area-ok" data-id="' + esc(t.id) + '" data-silo="' + esc(t.silo) + '">' + esc(areaName(t.silo)) + ' is right</button> '
    + '<label>or change it to <select aria-label="Area for ' + esc(t.name) + '">' + opts + '</select></label> <button type="button" data-action="area-set" data-id="' + esc(t.id) + '">Save the area</button></div></td></tr>';
}
async function setArea(id, silo) {
  let r = await api('/api/tags/area', { id, silo });
  if (r && r.confirm) {
    const c = r.confirm;
    const msg = 'You filed ' + c.lines + (c.lines === 1 ? ' line' : ' lines') + ' under this tag. Changing its area from ' + areaName(c.from) + ' to ' + areaName(c.to) + ' keeps ' + (c.lines === 1 ? 'it' : 'them') + ' private: no app reads ' + (c.lines === 1 ? 'it' : 'them') + ' until you file ' + (c.lines === 1 ? 'it' : 'each one') + ' again. Apps that read ' + areaName(c.to) + ' or this tag: ' + (c.apps.length ? c.apps.join(', ') : 'none') + '. Change the area?';
    if (!(await askFirst(msg, 'Change the area'))) return;
    r = await api('/api/tags/area', { id, silo, moveLines: c.lines });
  }
  if (r && r.done) { toast(r.from === r.to ? 'Area confirmed. Its sentences are being sorted again.' : 'Area changed' + (r.held ? '; ' + r.held + (r.held === 1 ? ' line is' : ' lines are') + ' kept private until you file them again.' : '.')); await load(); }
}
handlers['area-ok'] = async (el) => { await setArea(el.dataset.id, el.dataset.silo); };
handlers['area-set'] = async (el) => { const sel = document.querySelector('tr[data-area-of="' + el.dataset.id + '"] select'); await setArea(el.dataset.id, sel.value); };
handlers['delete-tag'] = async (el) => { await api('/api/tags/delete', { id: el.dataset.id }); toast('Deleted. Its sentences are being sorted again.'); await load(); };
handlers.teach = (el) => { const row = document.querySelector('tr[data-teach="' + el.dataset.id + '"]'); row.hidden = !row.hidden; };
handlers['teach-save'] = async (el) => {
  const row = document.querySelector('tr[data-teach="' + el.dataset.id + '"]');
  const examples = row.querySelector('textarea').value.split('\\n').map(x => x.trim()).filter(Boolean);
  if (!examples.length) { toast('Type at least one sentence.', true); return; }
  await api('/api/tags/teach', { id: el.dataset.id, examples });
  toast('Added ' + examples.length + '. Shrugbit is sorting your notes again.');
  await load();
};
function drawStrictness() {
  document.querySelectorAll('input[name=strict]').forEach(i => { i.checked = i.value === view.strictness; });
}
document.getElementById('strictness').addEventListener('change', async (e) => {
  if (e.target.name !== 'strict') return;
  view = await api('/api/tags/strictness', { value: e.target.value });
  toast('Saved.');
  await load();
});
// Helper (experimental): its switch, what it stored, and the one button that turns it off and deletes what it stored.
function drawHelper(h) {
  h = h || { on: false, model: null, stored: 0 };
  // With no choice saved it is on while a supported model is installed on this computer; the card says which reason holds.
  $('helper-onoff').textContent = h.on ? 'on' : 'off';
  const why = h.choice === 'unset' ? (h.found ? 'On because ' + h.found + ' is installed on this computer; turning it off keeps it off. ' : 'Off: no supported model is installed on this computer (in a terminal: shrugbit models status). ') : h.choice === 'damaged' ? 'Off: its setting could not be read, so it stays off until you choose. ' : '';
  $('helper-onoff').dataset.choice = h.choice || 'unset';
  const t = $('helper-toggle');
  t.textContent = h.on ? 'Turn off' : 'Turn on';
  t.dataset.helper = h.on ? 'off' : 'on';
  $('helper-run').hidden = !h.on || !h.model;
  $('helper-forget').hidden = !h.on && !h.stored;
  $('helper-detail').textContent = why + (h.model ? 'Model: ' + h.model + '.' : 'No model is named or installed yet. In a terminal: shrugbit models status (a download starts only after you say yes).')
    + ' Stored suggestions: ' + (h.stored || 0) + '.' + (h.running ? ' It is looking at what waits now.' : '');
  drawRule(h);
}
// The standing rule (connect/helper-rule.ts): per everyday tag, off unless the person turns it on here; what it approved, each with Undo.
function drawRule(h) {
  const r = h.rule || { tags: [], recent: [] };
  $('helper-rule').hidden = !(h.on && r.tags.length) && !r.recent.length;
  $('helper-rule-note').textContent = r.note || '';
  $('helper-rule-tags').innerHTML = h.on ? r.tags.map(t => '<div class="row"><span><b>' + esc(t.name) + '</b>: ' + (t.on ? 'on until ' + esc(localDay(t.until)) + ', at most ' + (t.bound * 100) + ' wrong in 100' + (t.threshold ? '' : ' (approving nothing yet: your own answers to its cards have not shown that yet; ' + r.answered.cards + ' counted, ' + r.answered.wrong + ' not as suggested)') : t.paused ? 'paused (you took back several of its approvals)' : 'off') + '</span>'
    + '<button type="button" data-rule-tag="' + esc(t.id) + '" data-rule-on="' + (t.on ? '0' : '1') + '">' + (t.on ? 'Turn off' : esc(r.label) + ' (' + r.days + ' days)') + '</button></div>').join('') : '';
  $('helper-rule-recent').innerHTML = r.recent.length ? '<p class="hint">Approved for you by a standing rule (newest first):</p>' + r.recent.map(a => '<div class="row"><span>' + esc(a.name) + ': ' + esc(a.text || 'a sentence') + '</span>'
    + '<button type="button" data-rule-undo="' + esc(a.fileId) + '" data-rule-key="' + esc(a.key) + '">Undo</button></div>').join('') : '';
}
document.getElementById('helper-rule').addEventListener('click', async (e) => {
  const b = e.target && e.target.dataset ? e.target : null;
  if (!b) return;
  if (b.dataset.ruleTag) {
    const on = b.dataset.ruleOn === '1';
    // Turning it on is a loosening: the person reads what it does and says yes here, on this page.
    if (on && !(await askFirst($('helper-rule-note').textContent + ' Turn it on for this tag?', 'Turn it on'))) return;
    // The route takes the owner again (REPROOF_ROUTES): on a hosted vault that is the passphrase, asked here and sent once.
    try { await api('/api/helper/rule', { tag: b.dataset.ruleTag, on }); } catch (err) {
      if (!/^passphrase must be text/.test(err.message)) throw err;
      const secret = prompt('Your vault passphrase (the one you sign in with), to change the standing rule.');
      if (!secret) throw new Error('Nothing was changed.');
      await api('/api/helper/rule', { tag: b.dataset.ruleTag, on, secret });
    }
    toast(on ? 'On for this tag. Each approval is listed here with Undo.' : 'Off for this tag. It waits for your own tap again.');
  } else if (b.dataset.ruleUndo) {
    await api('/api/helper/rule-undo', { fileId: b.dataset.ruleUndo, key: b.dataset.ruleKey });
    toast('Taken back. That sentence waits for your answer again.');
  } else return;
  e.stopPropagation();
  await load();
});
document.getElementById('helper-card').addEventListener('click', async (e) => {
  const b = e.target && e.target.dataset && e.target.dataset.helper ? e.target : null;
  if (!b) return;
  const what = b.dataset.helper;
  if (what === 'on' || what === 'off') { await api('/api/helper/setting', { on: what === 'on' }); toast(what === 'on' ? 'Helper is on. It only suggests; nothing reaches an app without your answer.' : 'Helper is off.'); }
  else if (what === 'forget') { await api('/api/helper/setting', { on: false, forget: true }); toast('Helper is off and its suggestions are forgotten.'); }
  else if (what === 'run') { b.disabled = true; try { const r = await api('/api/helper/run', {}); toast(r.message, !r.ok); } finally { b.disabled = false; } }
  await load();
});
// Strict filing (sentinel/strict-filing.ts): its state and switch in plain words. Turning it off asks first and sends the confirmation the
// server requires (it also asks for Touch ID where that is on); turning it on asks nothing.
function drawStrictFiling() {
  const sf = view.strictFiling || { on: true, why: 'unreadable' };
  const how = sf.why === 'default' ? ' (as Shrugbit comes)' : sf.why === 'unreadable' ? ' (its setting could not be read, so it counts as on)' : '';
  const auto = view.automaticFiling && view.automaticFiling.state !== 'off';
  $('strict-filing-card').innerHTML = '<h2>Strict filing</h2>'
    + (sf.on
      ? (auto
        ? '<p><b>Strict filing is on' + esc(how) + '.</b> Automatic filing (below) is on, so the lines it is sure about are filed without your tap. Every other line Shrugbit would have filed under an everyday tag, or shared into an everyday area, waits on Review as a one-tap card.</p>'
        : '<p><b>Strict filing is on' + esc(how) + '.</b> Nothing is filed under an everyday tag, or shared into an everyday area, unless you tap it. Each line Shrugbit would have filed by itself waits on Review as a one-tap card.</p>')
        + '<p class="hint">Turning it off means Shrugbit files everyday lines it is sure about by itself, and the apps you connected can read them without your tap. Locked areas (identity, health, money, beliefs) work the same either way.</p>'
        + '<div class="row"><button type="button" data-action="strict-filing" data-strict-filing="off">Turn off</button></div>'
      : '<p><b>Strict filing is off.</b> Shrugbit files everyday lines it is sure about by itself, and connected apps can read them without your tap.</p>'
        + '<p class="hint">Turning it on makes every such line wait for your tap again.</p>'
        + '<div class="row"><button type="button" class="primary" data-action="strict-filing" data-strict-filing="on">Turn on</button></div>');
}
// Automatic filing (sentinel/automatic-filing.ts): the measured configuration on one switch, off unless the person turns it on.
// Turning it on asks first with what it does and sends the confirmation the server requires (Touch ID where that is on; the models it was
// measured with must be on this computer, or it stays off and the reason is shown here). Turning it off asks nothing: it is stricter.
let autoMsg = '';
const AUTO_CONFIRM = 'Turn on automatic filing? Shrugbit files the lines it is sure about without asking you, and the apps you connected can then read those lines without your tap; everything else still waits for your tap. This also turns strict filing on. You can turn this off at any time, but turning it off cannot take back what an app has already read. Measured on simulated people, see Results.';
function drawAutomaticFiling() {
  const af = view.automaticFiling || { state: 'off', on: false, differs: [] };
  const results = 'Measured on simulated people, not on your notes: see Results (docs/RESULTS.md).';
  const offNote = 'Turning it off makes every everyday line wait for your tap again and leaves strict filing on. It cannot take back what an app has already read.';
  const offBtn = '<button type="button" data-action="automatic-filing" data-automatic-filing="off">Turn off</button>';
  $('automatic-filing-card').innerHTML = '<h2>Automatic filing</h2>'
    + (af.state === 'on'
      ? '<p><b>Automatic filing is on.</b> Shrugbit files the lines it is sure about without asking you, and the apps you connected can read them without your tap; everything else still waits for your tap. Locked areas (identity, health, money, beliefs) keep every check they had.</p>'
        + '<p class="hint">' + results + ' ' + offNote + '</p><div class="row">' + offBtn + '</div>'
      : af.state === 'other'
      ? '<p><b>Automatic filing is on, but not with the settings that were measured:</b> ' + esc((af.differs || []).join('; ')) + '.</p>'
        + '<p class="hint">Return to the measured settings puts each of these back as it was measured. ' + offNote + '</p>'
        + '<div class="row"><button type="button" class="primary" data-action="automatic-filing" data-automatic-filing="measured">Return to the measured settings</button>' + offBtn + '</div>'
      : '<p><b>Automatic filing is off.</b> Every everyday line waits for your tap.</p>'
        + '<p class="hint">Turned on, Shrugbit files the lines it is sure about without asking you, and the apps you connected can read them without your tap; everything else still waits for your tap. Turning it on also turns strict filing on. It needs the local models it was measured with on this computer. ' + results + '</p>'
        + '<div class="row"><button type="button" data-action="automatic-filing" data-automatic-filing="on">Turn on</button></div>')
    + (autoMsg ? '<p class="hint" id="automatic-filing-msg" role="status">' + esc(autoMsg) + '</p>' : '');
}
handlers['automatic-filing'] = async (el) => {
  const what = el.dataset.automaticFiling;
  const on = what === 'on';
  if (on && !(await askFirst(AUTO_CONFIRM, 'Turn on'))) return;
  autoMsg = '';
  try { view = await api('/api/tags/automatic-filing', what === 'measured' ? { measured: true } : on ? { on: true, confirm: 'turn on automatic filing' } : { on: false }); }
  catch (e) { autoMsg = e.message; drawAutomaticFiling(); toast(e.message, true); return; }
  toast(what === 'measured' ? 'Automatic filing is back on the measured settings. This change is in your Ledger.' : on ? 'Automatic filing is on. This change is in your Ledger.' : 'Automatic filing is off. Every everyday line waits for your tap. Strict filing stays on. This change is in your Ledger.');
  drawStrictFiling(); drawAutomaticFiling();
};
handlers['strict-filing'] = async (el) => {
  const on = el.dataset.strictFiling === 'on';
  if (!on && !(await askFirst('Turn off strict filing? Shrugbit will then file everyday lines it is sure about by itself, and connected apps can read them without your tap.', 'Turn off'))) return;
  view = await api('/api/tags/strict-filing', on ? { on: true } : { on: false, confirm: 'turn off' });
  toast(on ? 'Strict filing is on. Everyday lines wait for your tap.' : 'Strict filing is off. This change is in your Ledger.');
  drawStrictFiling(); drawAutomaticFiling();
};
function drawSecond() {
  document.querySelectorAll('input[name=second]').forEach(i => { i.checked = i.value === (view.secondOpinion === false ? 'off' : 'on'); });
}
document.getElementById('second').addEventListener('change', async (e) => {
  if (e.target.name !== 'second') return;
  view = await api('/api/tags/second-opinion', { on: e.target.value === 'on' });
  toast('Saved.');
  await load();
});
document.getElementById('make').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  const r = await api('/api/tags/suggest', { name: f.name.value, description: f.description.value });
  const box = $('suggest');
  const list = r.suggestions.map((s, i) => '<label class="check sugg"><input type="checkbox" value="' + i + '"> <span><span class="muted">' + esc(s.title) + ':</span> ' + esc(s.text) + '</span></label>').join('');
  box.innerHTML = '<p>Tick the ones that belong in <b>' + esc(f.name.value) + '</b>. Add your own examples too, one per line.</p>'
    + (list || '<p class="hint">No matching notes found yet' + (r.fallback ? ' (' + esc(r.fallback) + ')' : '') + '.</p>')
    + '<textarea id="own" rows="3" placeholder="More examples, one per line (optional)" aria-label="More examples"></textarea>'
    + '<div class="row"><button class="primary" type="button" data-action="save-tag">Save tag</button></div>';
  box._sugg = r.suggestions;
});
handlers['save-tag'] = async () => {
  const f = $('make');
  const box = $('suggest');
  const picked = [...box.querySelectorAll('input[type=checkbox]:checked')].map(i => box._sugg[Number(i.value)]).map(s => ({ fileId: s.fileId, key: s.key }));
  const own = ($('own').value || '').split('\\n').map(x => x.trim()).filter(Boolean);
  if (!picked.length && !own.length) { toast('Tick at least one note or type one example.', true); return; }
  const r = await api('/api/tags/create', { name: f.name.value, description: f.description.value, confirmed: picked, examples: own });
  toast('Made "' + r.tag.name + '". Shrugbit is sorting your notes again.');
  box.innerHTML = ''; f.reset();
  await load();
};
${GRID_JS}
load().catch(err => toast(err.message, true));
`;
  const style = `<style>
.review-note { padding: 0.4rem 0 0.2rem; border-bottom: 1px solid var(--border); }
.review-item { display: grid; gap: 0.4rem; padding: var(--s-4) 0; border-top: 1px solid var(--border); }
.review-item .row { gap: 0.4rem; flex-wrap: wrap; }
.matrix td, .matrix th { text-align: center; white-space: nowrap; }
.matrix td:first-child, .matrix th:first-child { text-align: left; }
.sugg { display: flex; align-items: flex-start; gap: 0.5rem; margin: 0.3rem 0; }
.stack-form { display: grid; gap: 0.4rem; }
.suggest-row { display: flex; flex-wrap: wrap; align-items: center; gap: 0.4rem 0.6rem; }
.suggest-row .hint { margin: 0; flex-basis: 100%; }
.review-tick { font-weight: 500; }
.review-else > summary { display: inline-flex; align-items: center; min-height: 36px; padding: 0.3rem 0.7rem; border: 1px solid var(--border); border-radius: var(--r-sm, 6px); cursor: pointer; list-style: none; }
.review-else > summary::-webkit-details-marker { display: none; }
.review-else[open] > summary { border-color: var(--accent); }
.review-else > .row { margin-top: 0.4rem; }
.review-footer { position: sticky; bottom: 0; display: flex; flex-wrap: wrap; align-items: center; gap: 0.4rem 0.8rem; padding: 0.6rem 0; background: color-mix(in srgb, var(--bg) 94%, transparent); border-top: 1px solid var(--border); z-index: 2; }
.review-footer .hint { margin: 0; }
/* At phone width the parts bar sits at the bottom: the footer stays above it. */
@media (max-width: 900px) { html:not(.adv) .review-footer { bottom: calc(var(--pnav-h, 64px) + env(safe-area-inset-bottom)); } }
button.picked { border-color: var(--accent); box-shadow: inset 0 0 0 1px var(--accent); }
${GRID_CSS}
</style>`;
  return page({ title: 'Review', tab: 'tags', nonce, body: style + body, script });
}
