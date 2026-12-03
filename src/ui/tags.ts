import { esc, moreMenu, page } from './layout.js';
import { HELPER_LABEL, HELPER_NOTE } from '../connect/helper.js';
import { GRID_CSS, GRID_JS } from './grid.js';

/** The Tags page. Everything is drawn in the browser from /api/tags/list and /api/review/list. */
export function renderTags(nonce: string): string {
  const body = `
<div class="page-head"><div>
<h1><span class="adv">Tags</span><span class="basic">Review</span></h1>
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
  <p class="hint">An app gets a sentence only if it is allowed every tag on it. Nothing else leaves this computer. Connect a new app on the <a href="/share">Share</a> tab.</p>
</div>

<div class="card" id="review-card">
  <h2><span class="adv">2. </span>Needs your OK <span class="pill pill-plain" id="review-count">0</span></h2>
  <p class="hint basic">Lines marked <b>private on a close call</b> stay private unless you pick an everyday tag.</p>
  <p class="hint adv">Shrugbit is not sure which of your tags these carry, so no app whitelisted by tag sees them yet. One tap answers it, and teaches Shrugbit for next time. Lines marked <b>private on a close call</b> were put in a private area by a narrow margin: they stay private unless you pick an everyday tag. Where Shrugbit has a clear guess among your everyday tags, it is shown as a suggestion: Approve files the line under it, the same as tapping that tag. Nothing is suggested for a private area.</p>
  <div id="area-check"></div>
  <div id="confirmed"></div>
  <div id="grid" data-grid></div>
  <div id="phones"></div>
  <div id="review"></div>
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
  <p class="hint"><b>Apps ticked by tag</b> (above). Measured on a fresh set of simulated notes, with Strict and the caretaker on: 0.7% wrong deliveries; with each app holding one tag, 11.2% of sentences ask for your tap, and with two tags 21.7% (with three, 31.4%); 8.3% reach an app without a tap. The targets and limits: docs/RESULTS.md. Every answer you give teaches Shrugbit. These are test notes written by a model, not yours: expect it to be less sure at first.</p>
  <p class="hint"><b>Apps ticked by area</b> (the Share tab): in Strict, 97% of what flowed went to the right area and 1 sensitive sentence in 110 slipped into an ordinary area; about half of ordinary sentences waited for a tap.</p>
</div>

<div class="card adv" id="second-card">
  <h2>Second opinion</h2>
  <div class="row" id="second" role="radiogroup" aria-label="Second opinion">
    <label class="check"><input type="radio" name="second" value="on"> On (recommended): a sentence reaches an app without a tap only when both sorting models agree on its tag</label>
    <label class="check"><input type="radio" name="second" value="off"> Off for everyday areas: the first sorting model alone decides</label>
  </div>
  <p class="hint"><b>Locked areas always keep the second opinion, whatever you choose here:</b> identity, health, money and beliefs. A sentence that the second model puts in a locked area keeps it too. <b>Off loosens only the everyday areas</b> (family, work, shopping, style, interests, learning and other) and never the four locked areas. Off only changes which everyday sentences go out without a tap; Shrugbit still records the second model's opinion, so turning it back On takes effect at once.</p>
  <p class="hint"><b>What it costs and what it buys.</b> These are figures for test set v9, 1,234 sentences that carry a tag, scored with Strict. The On figures are from the set's first run. The Off and one-model figures are a replay on the stored scores of a test set that had already been used, not a separate test: development figures, not a claim. The notes were written by a model, not you.</p>
  <p class="hint">On: 0.5% (6 sentences) reached an app that lacks one of their tags, 21.2% of one-tag sentences reached their own tag's app without a tap, 79.5% of all sentences waited for your tap, and 6 of 574 sentences that carry none of the test person's tags reached an app.</p>
  <p class="hint">Off: 0.6% (8 sentences; 95% range 0.3 to 1.3%) reached a wrong app, 25.8% of one-tag sentences went out without a tap, 74.2% waited, and 7 of 574 sentences that carry none of the test person's tags reached an app. On one of the set's three parts (v9c) Off had 3 of 402 wrong against 1 of 402 with On.</p>
  <p class="hint">With one sorting model for every area, which is not offered: 1.5% (95% range 0.9 to 2.3%) reached a wrong app, 39.8% of one-tag sentences went out without a tap, 62.3% waited, and 29 of 574 sentences that carry none of the test person's tags reached an app.</p>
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
  <p class="hint">Measured on one made-up person's test notes that had been used before (development data, not a result on your notes): of 437 sentences that waited, a 14B model checked against the sorter was offered for 252, right on 235 and wrong on 17; an 8B model for 291, right on 238 and wrong on 53. The rest kept waiting.</p>
</div>`;

  const script = `
let view = null;
const $ = (id) => document.getElementById(id);
async function load() {
  view = await api('/api/tags/list', {});
  drawApps(); drawTags(); drawStrictness(); drawSecond(); drawPairNotice();
  const r = await api('/api/review/list', {});
  drawPhones(r.phones || []);
  wantedTotal = r.askedTotal || r.wantedTotal || 0;
  unreadable = !!r.fallback;
  lastBatches = r.batches || [];
  drawHelper(r.helper);
  unsorted = r.unsorted || null;
  drawReview(r.items);
  await drawAreaCheck();
  await drawConfirmed();
  await drawGrid('grid', { where: 'below' });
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
  const r = await api('/api/tags/app', { id: el.dataset.id, tags });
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
function batchCard(b) {
  const looked = b.lines.filter(l => l.wanted).length;
  const notes = new Set(b.lines.map(l => l.fileId)).size;
  return '<div class="review-note review-batch" data-batch="' + esc(b.id) + '"><div class="row"><b>' + esc(b.apps.join(', ')) + ' looked for ' + (looked === b.lines.length ? 'these ' + looked + ' lines' : looked + ' of these ' + b.lines.length + ' lines') + '</b></div>'
    + '<p class="hint">From ' + notes + ' note' + (notes === 1 ? '' : 's') + '. The app\\'s searches chose these lines, so read each one. Shrugbit\\'s guess for each of them is ' + esc(b.choice.name) + ', and none shows a sign of a private area. One answer covers every ticked line: untick any that is something else and it is asked on its own, or <button type="button" class="link" data-action="split-batch" data-batch="' + esc(b.id) + '">answer them one by one</button>.</p>'
    + '<div class="batch">' + b.lines.map((l, i) => '<label class="check"><input type="checkbox" data-batch-line="' + esc(b.id) + '" value="' + i + '" checked> ' + esc(l.text) + ' <span class="hint">(' + esc(l.title) + (l.wanted ? '; looked for' : '') + ')</span></label>').join('') + '</div>'
    + '<div class="row">' + b.choices.map(c => '<button type="button" data-action="decide-batch" data-batch="' + esc(b.id) + '" data-tags="' + esc(c.tag) + '">' + esc(c.name) + '</button>').join('')
    + '<button type="button" data-action="decide-batch" data-batch="' + esc(b.id) + '" data-tags="misc" title="Apps that read Everything else will see them">Everything else (everyday)</button>'
    + '<button type="button" class="link" data-action="decide-batch" data-batch="' + esc(b.id) + '" data-hold="1">Keep these private</button></div></div>';
}
handlers['decide-batch'] = async (el) => {
  const b = liveBatches().find(x => x.id === el.dataset.batch);
  if (!b) return;
  const ticked = new Set([...document.querySelectorAll('input[data-batch-line="' + b.id + '"]')].filter(i => i.checked).map(i => Number(i.value)));
  const lines = b.lines.filter((l, i) => ticked.has(i));
  for (const [i, l] of b.lines.entries()) if (!ticked.has(i)) pulledOut.add(l.fileId + ' ' + l.key);
  if (!lines.length) { await load(); return; }
  const body = { lines: lines.map(l => ({ fileId: l.fileId, key: l.key })) };
  if (el.dataset.hold) body.hold = true; else body.tags = el.dataset.tags.split(',');
  try { await api('/api/review/decide-batch', body); } catch (err) { toast(err.message, true); }
  await load();
};
handlers['split-batch'] = (el) => { splitBatches.add(el.dataset.batch); drawReview(lastItems); };
// Ask on demand: only lines an app looked for, or whose note an app read and got back without them because Shrugbit was unsure,
// are asked; the rest wait quietly, held as they are, and come forward here the day an app needs one. "Show everything that is
// waiting" is always there. When Shrugbit cannot read which lines apps were refused (\`unreadable\`), everything is listed.
let showQuiet = false;
// Lines the local model has not sorted yet (walk 2026-11-27, D1): a different queue from "needs your OK". Never "nothing waiting"
// while any wait: the count, that no app reads them meanwhile, and what to do if no model can sort them, from the server's one line.
let unsorted = null;
const unsortedLine = () => (unsorted && (unsorted.count === null || unsorted.count > 0) && unsorted.line ? '<p class="hint unsorted-line" id="unsorted-line" role="status">' + esc(unsorted.line) + '</p>' : '');
let wantedTotal = 0;
let unreadable = false;
const isAsked = (it) => !!(it.wanted || it.refused);
function drawReview(items) {
  lastItems = items;
  const box = $('review');
  if (!items.length) {
    $('review-count').textContent = '0';
    box.innerHTML = unsortedLine() || '<p class="hint">Nothing waiting. Everything is either sorted or locked.</p>';
    return;
  }
  const wanted = items.filter(isAsked);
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
  const suggested = (it) => it.suggest && it.kind !== 'locked' ? it.suggest : null;
  // Every control names its line for a screen reader (UI final pass 2026-11-27, item 4): aria-describedby points at the line's text.
  const about = (it) => ' aria-describedby="' + esc(lineId(it)) + '"';
  const tagButton = (it, c) => '<button type="button" data-action="decide"' + attrs(it) + about(it) + ' data-tags="' + esc(c.tag) + '"' + (c.sensitive ? ' title="Stays private: only apps you allow this area read it"' : suggested(it) && suggested(it).tag === c.tag ? ' class="picked" title="Suggested"' : '') + '>' + esc(c.name) + (c.sensitive ? ' (private)' : '') + '</button>';
  const suggestRow = (it) => { const s = suggested(it); return s ? '<div class="suggest-row"><span>Suggested: <b>' + esc(s.name) + '</b></span><button type="button" class="primary" data-action="decide"' + attrs(it) + ' data-tags="' + esc(s.tag) + '" aria-describedby="' + esc(lineId(it)) + ' why-' + esc(it.key) + '">Approve ' + esc(s.name) + '</button><span class="hint" id="why-' + esc(it.key) + '">' + (s.helper ? '<span class="pill pill-plain" data-from-helper>Helper</span> ' : '') + esc(s.reason) + '</span></div>' : ''; };
  const keep = (it, first) => '<button type="button" class="' + (first ? 'primary' : 'link') + '" data-action="decide"' + attrs(it) + about(it) + ' data-hold="1">Keep private</button>';
  // A tick for a single line with a clear everyday suggestion only: never for a close call into a private area, never for a group of
  // lines, and never ticked by the page. "Approve N ticked" files only what the person ticked, each under its own suggestion.
  // Never for a suggestion marked noBulk (a locked-area or sensitive tag, or a line that shows a sign of one): it is approved on its own card only.
  const tick = (it) => { const s = suggested(it); return s && !it.lines && !s.noBulk ? '<label class="check review-tick"><input type="checkbox" data-review-tick data-file="' + esc(it.fileId) + '" data-key="' + esc(it.key) + '" data-tag="' + esc(s.tag) + '" data-name="' + esc(s.name) + '"' + about(it) + '> Tick to file as ' + esc(s.name) + '</label>' : ''; };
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
    + (it.kind === 'locked' ? keep(it, true) : '')
    + '<details class="review-else"><summary' + about(it) + '>Something else</summary><div class="row">'
    + it.choices.map(c => tagButton(it, c)).join('')
    // Filing as "Everything else" shares it with apps that read that tag, so the button says so ("None of my tags" did not).
    + '<button type="button" data-action="decide"' + attrs(it) + about(it) + ' data-tags="misc" title="Apps that read Everything else will see it">Everything else (everyday)</button></div>'
    + '<details class="adv"><summary class="hint">It is about more than one thing</summary><div class="row" data-many="' + esc(it.key) + '">'
    + view.tags.map(t => '<label class="check"><input type="checkbox" value="' + esc(t.id) + '"' + (it.choices[0] && it.choices[0].tag === t.id ? ' checked' : '') + '> ' + esc(t.name) + '</label>').join('')
    + '<button type="button" data-action="decide-many"' + attrs(it) + '>Save these tags</button></div></details></details>'
    + (it.kind === 'locked' ? '' : keep(it, false)) + '</div></div>';
  // Grouped by note: the title once, and for a note with lines on a close call, one tap to keep the whole note private.
  const shown = items.slice(0, 12);
  const groups = [];
  for (const it of shown) { const g = groups[groups.length - 1]; if (g && g.fileId === it.fileId && g.wanted === isAsked(it)) g.items.push(it); else groups.push({ fileId: it.fileId, title: it.title, items: [it], wanted: isAsked(it) }); }
  // Apps' wants first, then a line saying the rest can wait: each stays held as it is until answered, however long that takes.
  const anyWanted = groups.some(g => g.wanted);
  const head = anyWanted ? '<p class="hint adv"><b>Asked first: what your apps looked for.</b> While these lines waited for you, an app searched for words they hold, or read their note and got it back without them. Your answer decides where each goes, and Keep private is always there.</p>' : '';
  // With the record unreadable Shrugbit does not know what apps asked for, so it does not say "no app has asked".
  const restHint = unreadable ? '' : '<p class="hint adv">' + (anyWanted ? 'No app has asked for the rest yet.' : 'No app has asked for any of these yet.') + ' Answer them whenever you like, or never: until you do, each stays held as it is now.</p>';
  let restShown = false;
  box.innerHTML = batchHtml + head + groups.map(g => (!g.wanted && !restShown ? (restShown = true, restHint) : '') + '<div class="review-note"><div class="row"><b>' + esc(g.title) + '</b>'
    + (g.items.some(it => it.kind === 'locked') ? ' <button type="button" class="link" data-action="keep-note-private" data-file="' + esc(g.fileId) + '" title="No app reads any of this note; you can change it on the Me page">Keep this whole note private</button>' : '')
    + '</div>' + g.items.map(item).join('') + '</div>').join('')
    + (items.length > 12 ? '<p class="hint">' + (items.length - 12) + ' more after these.</p>' : '')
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
  } catch (err) { toast(err.message, true); }
  await load();
};
handlers['show-quiet'] = () => { showQuiet = true; drawReview(lastItems); };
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
      + '<tr class="teach-row" data-teach="' + esc(t.id) + '" hidden><td colspan="4"><textarea rows="3" placeholder="Sentences that belong here, one per line" aria-label="Sentences for ' + esc(t.name) + '"></textarea> <button type="button" class="primary" data-action="teach-save" data-id="' + esc(t.id) + '">Add</button></td></tr>').join('') + '</table></div>'
    + '<p class="hint">Teach a tag with a few sentences of your own (six is plenty): it learns what you mean by "' + esc(view.tags[0].name) + '" or "Medical" far better than from its name alone.</p>';
}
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
  $('helper-rule-tags').innerHTML = h.on ? r.tags.map(t => '<div class="row"><span><b>' + esc(t.name) + '</b>: ' + (t.on ? 'on until ' + esc(String(t.until).slice(0, 10)) + ', at most ' + (t.bound * 100) + ' wrong in 100' + (t.threshold ? '' : ' (approving nothing yet: your own answers to its cards have not shown that yet; ' + r.answered.cards + ' counted, ' + r.answered.wrong + ' not as suggested)') : t.paused ? 'paused (you took back several of its approvals)' : 'off') + '</span>'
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
    if (on && !(typeof confirm === 'function' && confirm($('helper-rule-note').textContent + ' Turn it on for this tag?'))) return;
    await api('/api/helper/rule', { tag: b.dataset.ruleTag, on });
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
  return page({ title: 'Tags', tab: 'tags', nonce, body: style + body, script });
}
