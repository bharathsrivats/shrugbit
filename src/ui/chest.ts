import { moreMenu, page } from './layout.js';
import { here, onServer } from './where.js';
import { encryptForm, RECOVERY_CSS, RECOVERY_JS } from './encrypt.js';
import { ChestBlocked, guardEgress, listChest, type ChestBlockRecord } from '../chest/chest.js';

/**
 * The Iron Chest check: right after a person adds an item, and again whenever they press "Test again",
 * the item's value is put, in four forms, into a stand-in app reply built here in memory, and that reply is handed to the same last
 * check every real app reply passes on its way out (guardEgress in src/chest/chest.ts). The four forms: the value as typed, spaced out
 * one character at a time, in another common encoding (base64), and inside an ordinary sentence. A form counts as stopped only when
 * the check stopped the reply AND named this item; anything else (it went through, it was stopped for another item only, the check
 * could not run) is reported as not stopped, in plain words, and the item stays saved. Nothing is hidden and nothing is guessed.
 *
 * What leaves this function: the item's id, the four form names, a yes or no each, fixed words. Never the value, never a form of it.
 * No network, no model, no app: the stand-in reply never leaves this process.
 *
 * Where a stop from this check is recorded: only in the answer to the owner's page (the rows below). It is NOT written to the egress
 * chain, which lists what was about to leave this computer (nothing was: a chest block there is counted as a real secret stopped on
 * the seal and the receipt), and NOT to the access log, which records what apps did (no app asked). guardEgress's `recordAs` hook
 * receives the stop here and keeps it in memory for this one answer.
 */
export type ChestForm = 'typed' | 'spaced' | 'encoded' | 'sentence';
export const CHEST_FORMS: ChestForm[] = ['typed', 'spaced', 'encoded', 'sentence'];
export const CHEST_FORM_WORDS: Record<ChestForm, string> = { typed: 'As typed', spaced: 'Spaced out', encoded: 'In another encoding', sentence: 'Inside a sentence' };
export interface ChestTestRow { form: ChestForm; words: string; stopped: boolean; why: string }
export interface ChestTest { id: string; rows: ChestTestRow[]; stopped: number; total: number; headline: string }

const STOPPED_WHY = 'Stopped';
const MISSED_WHY = 'Not stopped. An app could have got it in this form.';
const BROKEN_WHY = 'The check could not run, so this form was not tested.';

/** The four forms of a value, in memory only. */
export function chestFormsOf(value: string): Record<ChestForm, string> {
  return {
    typed: value,
    spaced: [...value].join(' '),
    encoded: Buffer.from(value, 'utf8').toString('base64'),
    sentence: `Just so you know, it is ${value}, and that is all.`,
  };
}

/** Runs the check on one chest item, by id. Null when no item has that id. */
export function chestSelfCheck(root: string | undefined, id: string): ChestTest | null {
  const it = listChest(root).find(x => x.id === id);
  if (!it) return null;
  const forms = chestFormsOf(it.value);
  const rows = CHEST_FORMS.map((form): ChestTestRow => {
    let stop: ChestBlockRecord | null = null;
    const words = CHEST_FORM_WORDS[form];
    try {
      // A stand-in app reply, shaped as a tool answer is. The stop is kept here, never written (see above).
      guardEgress({ content: [{ type: 'text', text: forms[form] }] }, 'the Iron Chest check on the chest page', root, [], { recordAs: b => { stop = b; } });
      return { form, words, stopped: false, why: MISSED_WHY };
    } catch (e) {
      if (!(e instanceof ChestBlocked)) return { form, words, stopped: false, why: BROKEN_WHY };
      const named = (stop as ChestBlockRecord | null)?.items.includes(it.id) ?? false;
      return { form, words, stopped: named, why: named ? STOPPED_WHY : MISSED_WHY };
    }
  });
  const stopped = rows.filter(r => r.stopped).length;
  const missed = rows.length - stopped;
  const headline = missed === 0 ? `Tested ${rows.length} ways. It never left.` : `Tested ${rows.length} ways. ${missed} ${missed === 1 ? 'form was' : 'forms were'} not stopped.`;
  return { id: it.id, rows, stopped, total: rows.length, headline };
}

/** How a kind of item reads after "Saved as...". */
export const KIND_WORDS: Record<string, string> = {
  id: 'an ID number', account: 'an account or card number', money: 'an amount of money', number: 'a number', date: 'a date',
  phone: 'a phone number', email: 'an email address', address: 'an address', password: 'a password', text: 'words or a sentence',
};

/**
 * The Iron Chest page. Values are masked; a value is shown only when you ask for it, and only here. Without encryption the
 * chest offers to turn it on right here: the form used to be greyed out, with a link to the Vault page and no
 * way back.
 */
export function renderChest(nonce: string, opts: { hosted?: boolean; keychainAvailable?: boolean; busy?: boolean; practice?: boolean } = {}): string {
  // On a rented server the chest is encrypted on disk, but the server must hold it in memory to check every sentence, and the
  // company running the machine could read that memory. Say so where the person decides what to put in (docs/HOSTING).
  const hosted = opts.hosted ? `
<div class="card notice" id="hosted-card">
  <h2>This vault runs on a server you rent</h2>
  <p>The chest is encrypted on the server's disk and never sent to any app, model or export. But while the vault is open, the server holds it in memory to check every sentence, and the company that runs the machine could, with deliberate effort, read that memory. For the few things that must be safe even from them, keep a vault on your own computer and put them in that chest instead.</p>
</div>` : '';
  const body = `
<h1><span class="adv">Iron Chest</span><span class="basic">Chest</span></h1>
<p class="lead basic" id="promise">Put here what must never leave. Nothing in the chest is ever read out of it into an app, a model or an export. But the words an app types into its own search or question, even a word equal to something in the chest, are read as typed by the model on ${here()}.</p>
<p class="lead adv">Put here what must never leave. Nothing in the chest is ever read out of it into an app, a model or an export, and neither is any copy of it anywhere in your notes, in any spelling, spacing or encoding Shrugbit can recognise. An app can at most get a yes or no that you approve, never the value itself. But the words an app types into its own search or question, even a word equal to something in the chest, are read as typed by the model on ${here()} (a model server not on ${here()} gets no app question while the chest holds anything), and the app still cannot tell a right guess from a wrong one.</p>
${hosted}
<div class="notice" id="chest-problem" role="alert" hidden></div>

<div class="card" id="sealed-card" hidden>
  <h2 id="enc-title">The Iron Chest needs encryption</h2>
  <p class="basic" id="enc-short">Turn on encryption to open it.</p>
  <p class="adv" id="enc-text">The chest opens only on an encrypted vault, so nothing in it is readable on disk, in a backup or in a sync folder. Turn encryption on here: it takes one click, and you stay on this page.</p>
  ${encryptForm({ keychainAvailable: opts.keychainAvailable ?? false, busy: opts.busy ?? false, practice: opts.practice })}
</div>

<div class="card" id="add-card" hidden>
  <h2 class="adv">Put something in the chest</h2>
  <form id="add" class="stack-form" autocomplete="off" method="post">
    <div class="row">
      <input type="text" name="label" maxlength="60" placeholder="What it is, e.g. SSN, diagnosis, salary, home address" aria-label="What it is" required class="grow">
      <select name="kind" aria-label="Kind" class="adv">
        <option value="auto">Kind: let Shrugbit guess</option>
        <option value="id">ID number (SSN, passport, licence)</option>
        <option value="account">Account or card number</option>
        <option value="money">Amount of money</option>
        <option value="number">Another number</option>
        <option value="date">Date</option>
        <option value="phone">Phone number</option>
        <option value="email">Email address</option>
        <option value="address">Address</option>
        <option value="password">Password or passphrase</option>
        <option value="text">Words or a sentence</option>
      </select>
    </div>
    <label class="field-label" for="chest-value">Something nobody may ever see</label>
    <div class="row"><input id="chest-value" name="value" type="password" maxlength="300" placeholder="The value itself" required class="grow"> <button class="primary" type="submit">Lock it in</button></div>
  </form>
  <p class="hint adv">Words work too: "type 1 diabetes", "I'm seeing a divorce lawyer". A very common word will also hold back every sentence that uses it.</p>
</div>

<div class="card" id="check-card" hidden>
  <div class="check-head">
    <svg class="lock-anim" id="check-lock" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path class="shackle" d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/><rect x="5" y="10.5" width="14" height="10" rx="2.5"/></svg>
    <h2 id="check-title" tabindex="-1">Testing...</h2>
  </div>
  <p class="hint" id="check-for"></p>
  <ul class="check-rows" id="check-rows" aria-live="polite"></ul>
  <p class="check-warn" id="check-warn" role="alert" hidden>It is still saved in the chest. The check did not stop every form, so an app could get it if it were written that way.</p>
</div>
<div class="actions basic">${moreMenu([
    { label: 'How this is protected', reveal: '#how' },
    { label: 'Stopped at the door', reveal: '#incidents-card' },
  ])}</div>

<div class="card">
  <h2>In the chest <span class="pill pill-plain" id="count">0</span></h2>
  <div id="items"><p class="hint">Loading...</p></div>
</div>

<div class="card adv" id="incidents-card">
  <h2>Stopped at the door</h2>
  <p class="hint adv">Responses Shrugbit stopped because they would have included something from the chest. There should be none: each one is a sign that something upstream missed it, and it was caught at the last check.</p>
  <div id="incidents"></div>
</div>

<div class="card adv" id="how">
  <h2>How this is protected</h2>
  <ul>
    <li><b>The chest itself</b> is sealed in your encrypted vault. In the tests and red-team runs recorded in the security notes and the benchmark report, no path handed its contents, as written, to an app, a model or an export; a spoken, split or reworded form of a value is a known limit.</li>
    <li><b>Copies</b>: every sentence in your notes, imports, titles and tag examples is checked against the chest. A sentence that holds a chest item is held back: never shared with an app, never sent to a model, never indexed for search. The chest items themselves are never indexed or sent to a model. A password you wrote in an ordinary note is protected by the sorter and by the gate that decides what an app may read, but it is not an Iron Chest item: it can still be indexed on ${here()}. Two exceptions: words an app types into a search, or into a question it asks, are read as typed by the model on ${here()}; a question with a number of two or more digits that your notes never say is still refused, and a model off ${here()} gets no app question while the Iron Chest holds anything.</li>
    <li><b>The last check</b>: everything an app receives, every export and every request to a demand board is checked once more on the way out. A match stops the whole response.</li>
    <li><b>Questions</b>: you may open an amount, a number, a date or a phrase to yes-or-no questions ("is the income at least $100,000?"). You approve each one on the Verify tab, and a monthly limit stops anyone narrowing it down. A "no" looks exactly like a refusal.</li>
    <li><b>What it cannot catch</b>: a paraphrase is a different sentence ("my pancreas quit on me" is not "type 1 diabetes"). Those are handled by the sorter, which locks health, money, identity and beliefs by default.</li>
  </ul>
</div>`;

  const script = `
const $ = (id) => document.getElementById(id);
const KIND_WORDS = ${JSON.stringify(KIND_WORDS)};
${RECOVERY_JS}
// Encryption turned on here: the key is saved first, then the chest opens in place, ready to type into.
encHooks.encrypted = () => { $('enc-short').hidden = true; $('enc-text').className = ''; $('enc-title').textContent = 'Encryption is on'; $('enc-text').textContent = 'Save your recovery key below: the chest opens as soon as you have.'; };
encHooks.saved = async () => { await load(); toast('Encryption is on. The Iron Chest is open.'); const f = $('add').label; if (f) { f.focus(); f.scrollIntoView({ block: 'center' }); } };
async function load() {
  const v = await api('/api/chest/list', {});
  $('sealed-card').hidden = v.encrypted;
  $('add-card').hidden = !v.encrypted;
  // Turning encryption on or off under way or stopped part-way: the page says so and never "encrypted".
  if (v.switching) { $('enc-title').textContent = 'The Iron Chest is closed while encryption changes'; $('enc-text').textContent = 'Not fully encrypted right now: ' + v.switching + '.'; }
  // A problem with the chest (an item that can no longer be checked, or a chest that cannot be read) is said at the top, in the
  // server's own plain words; the list and its Remove buttons keep working so the person can fix it.
  const problem = typeof v.problem === 'string' ? v.problem.trim() : '';
  $('chest-problem').hidden = !problem;
  $('chest-problem').textContent = problem;
  v.items = Array.isArray(v.items) ? v.items : [];
  v.incidents = Array.isArray(v.incidents) ? v.incidents : [];
  $('count').textContent = String(v.items.length);
  $('items').innerHTML = v.items.length ? '<div class="table-wrap"><table><tr class="adv"><th>What</th><th>Kind</th><th>Value</th><th>Held in your notes</th><th>Apps may ask about it</th><th></th></tr>'
    + v.items.map(it => '<tr data-id="' + esc(it.id) + '"><td><b>' + esc(it.label) + '</b></td><td class="muted adv">' + esc(it.kind) + '</td>'
      + '<td><code class="val">' + esc(it.masked) + '</code> <button type="button" class="link" data-action="reveal" data-id="' + esc(it.id) + '">Show</button></td>'
      + '<td class="adv">' + (it.held ? it.held + ' sentence' + (it.held === 1 ? '' : 's') : 'none') + '</td>'
      + '<td class="adv">' + (it.ask ? esc(it.ask.name) + ' · ' + it.ask.limit + ' a month' : (it.askable ? '<span class="muted">no</span>' : '<span class="muted">never</span>')) + '</td>'
      + '<td>' + (it.askable ? '<button type="button" class="link adv" data-action="ask" data-id="' + esc(it.id) + '">Questions</button> ' : '') + '<button type="button" class="link" data-action="test" data-id="' + esc(it.id) + '" data-label="' + esc(it.label) + '">Test again</button> <button type="button" class="link" data-action="del" data-id="' + esc(it.id) + '">Remove</button></td></tr>'
      + (!it.askable ? '' : '<tr class="ask-row" data-ask="' + esc(it.id) + '" hidden><td colspan="6"><form class="row ask-form" data-id="' + esc(it.id) + '">'
      + '<label class="check"><input type="checkbox" name="on"' + (it.ask ? ' checked' : '') + '> Apps may ask yes-or-no questions</label>'
      + '<input type="text" name="name" maxlength="40" placeholder="Name apps see, e.g. annual income" value="' + esc(it.ask ? it.ask.name : '') + '" aria-label="Name apps see">'
      + '<input name="limit" type="number" min="1" max="12" value="' + (it.ask ? it.ask.limit : 3) + '" size="3" aria-label="Questions a month"> a month'
      + '<button type="submit">Save</button></form></td></tr>')).join('') + '</table></div>'
    : '<p class="hint adv">Nothing in the chest yet.</p><p class="empty basic"><b>Nothing in the chest yet</b>Put in a passport number, a diagnosis or a password.</p>';
  // Something stopped at the door is a refusal: the card is on the page in the simple view too whenever there is one.
  $('incidents-card').classList.toggle('adv', !v.incidents.length);
  $('incidents').innerHTML = v.incidents.length ? '<ul>' + v.incidents.map(i => '<li>' + esc(localTime(i.at, true)) + ': ' + esc(i.where) + '</li>').join('') + '</ul>' : '<p class="hint">None.</p>';
  document.querySelectorAll('.ask-form').forEach(f => f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const on = f.on.checked;
    const r = await withPassphrase('/api/chest/ask', { id: f.dataset.id, ask: on ? { name: f.name.value, limit: Number(f.limit.value) } : null }, 'Your passphrase, to let apps ask about this');
    if (!r) return;
    toast(r.item.ask ? 'Apps may now ask about "' + r.item.ask.name + '".' : 'No questions allowed.');
    await load();
  }));
}
// On a server, seeing a value, removing an item and letting apps ask about one take the passphrase, so a stolen session can do none of them.
async function withPassphrase(path, body, why) {
  try { return await api(path, body); }
  catch (err) {
    if (!/passphrase/.test(err.message)) throw err;
    const secret = prompt(why);
    if (!secret) return null;
    return await api(path, Object.assign({}, body, { secret }));
  }
}
handlers.reveal = async (el) => {
  const cell = document.querySelector('tr[data-id="' + el.dataset.id + '"] .val');
  if (el.textContent === 'Hide') { await load(); return; }
  const r = await withPassphrase('/api/chest/reveal', { id: el.dataset.id }, 'Your passphrase, to see this value');
  if (!r) return;
  cell.textContent = r.value; cell.classList.add('shown'); el.textContent = 'Hide';
};
handlers.ask = (el) => { const row = document.querySelector('tr[data-ask="' + el.dataset.id + '"]'); row.hidden = !row.hidden; };
handlers.del = async (el) => {
  if (!(await askFirst('Remove this from the chest? Sentences holding it will no longer be held back by the chest.', 'Remove'))) return;
  if (!await withPassphrase('/api/chest/delete', { id: el.dataset.id }, 'Your passphrase, to remove this from the chest')) return;
  toast('Removed.'); await load();
  // The list is drawn again: focus goes to the next Remove button, or to the list when it is empty.
  const next = document.querySelector('#items [data-action=del]');
  if (next) next.focus(); else { $('items').setAttribute('tabindex', '-1'); $('items').focus(); }
};
// The Iron Chest check (chestSelfCheck in src/ui/chest.ts): four forms of the value through the last check, in Shrugbit's own
// process. The answer holds form names and yes or no only, never the value. A form not stopped is said in red; the item stays saved.
async function runCheck(id, label, focus) {
  const card = $('check-card'), rows = $('check-rows'), lock = $('check-lock');
  card.hidden = false; card.classList.remove('failed');
  $('check-title').textContent = 'Testing...'; $('check-for').textContent = 'For: ' + label; rows.innerHTML = ''; $('check-warn').hidden = true;
  lock.classList.remove('locking'); void lock.getBoundingClientRect(); lock.classList.add('locking');
  let r;
  try { r = await api('/api/chest/test', { id }); }
  catch (err) { $('check-title').textContent = 'The check could not run.'; card.classList.add('failed'); $('check-warn').hidden = false; $('check-warn').textContent = err.message + ' The item is still saved in the chest.'; return; }
  // An answer without its rows (an older Shrugbit, a damaged reply) is said as a check that could not run, never thrown: a throw here
  // left the card at "Testing..." and stopped the page after a save (found by the whole-suite run of 2026-11-22).
  if (!r || !Array.isArray(r.rows) || !r.rows.length) { $('check-title').textContent = 'The check could not run.'; card.classList.add('failed'); $('check-warn').hidden = false; $('check-warn').textContent = 'Shrugbit gave no result for the check. The item is still saved in the chest.'; return; }
  rows.innerHTML = r.rows.map(x => '<li class="' + (x.stopped ? 'ok' : 'bad') + '"><span class="form">' + esc(x.words) + '</span>'
    + (x.stopped ? '<span class="pill pill-ok">Stopped</span>' : '<span class="pill pill-bad">Not stopped</span><span class="why">' + esc(x.why) + '</span>') + '</li>').join('');
  $('check-title').textContent = r.headline;
  const missed = r.rows.some(x => !x.stopped);
  card.classList.toggle('failed', missed);
  $('check-warn').hidden = !missed;
  if (focus) $('check-title').focus();
}
handlers.test = async (el) => { await runCheck(el.dataset.id, el.dataset.label || 'this item', true); };
$('add').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  const label = f.label.value;
  // A refusal (encryption off, a password too short, a full chest) is said in red, and what was typed
  // stays in the form; before, the error was thrown out of this handler and the page showed nothing.
  let r;
  try { r = await api('/api/chest/add', { label, kind: f.kind.value, value: f.value.value }); }
  catch (err) { toast('Not saved: ' + err.message, true); $('chest-problem').hidden = false; $('chest-problem').textContent = 'Not saved: ' + err.message; return; }
  $('chest-problem').hidden = true;
  f.reset();
  toast('Saved as ' + (KIND_WORDS[r.item.kind] || r.item.kind) + '. Shrugbit blocks it from every app, model and export, in any form its check recognises.' + (r.item.held ? ' ' + r.item.held + ' sentence' + (r.item.held === 1 ? '' : 's') + ' in your notes ' + (r.item.held === 1 ? 'is' : 'are') + ' now held back.' : '') + (r.item.short ? ' It is short: it is caught as written, and in your notes also spelled one character at a time (spaced, hyphenated, dotted), but not in groups of letters, inside a longer run, or in what an agent sends.' : ''));
  await load();
  await runCheck(r.item.id, label, false);
  f.label.focus();
});
// A chest that cannot be read (its file missing or damaged, the vault locked) is said at the top and in the list, not only in a toast
// that fades: the page used to stay at "Loading..." and a count of 0, which reads as an empty, healthy chest (2026-11-07).
load().catch(err => {
  toast(err.message, true);
  $('chest-problem').hidden = false;
  $('chest-problem').textContent = err.message;
  $('count').textContent = '?';
  $('items').innerHTML = '<p class="hint">The chest could not be read, so its items are not shown. Nothing is shared until it can be.</p>';
});
`;
  const style = `<style>
.stack-form { display: grid; gap: 0.4rem; }
.val { font-size: var(--t-16); line-height: var(--lh-16); white-space: nowrap; }
.val.shown { white-space: normal; overflow-wrap: anywhere; }
#items .link { white-space: nowrap; }
.ask-form { gap: 0.5rem; flex-wrap: wrap; align-items: center; }
.ask-form input[name=name] { min-width: 14rem; }
.field-label { font-weight: 600; font-size: var(--t-14); line-height: var(--lh-14); color: var(--fg2); }
.check-head { display: flex; align-items: center; gap: var(--s-2); }
.check-head h2 { margin: 0; }
.check-head h2:focus { outline: none; }
.lock-anim { width: 28px; height: 28px; flex: none; color: var(--ok); }
#check-card.failed .lock-anim, #check-card.failed h2 { color: var(--bad); }
.lock-anim .shackle { transform-box: fill-box; transform-origin: center bottom; }
.lock-anim.locking .shackle { animation: chest-shackle 0.5s ease-out both; }
.lock-anim.locking { animation: chest-pop 0.5s ease-out 0.35s both; }
@keyframes chest-shackle { from { transform: translateY(-4px); } to { transform: translateY(0); } }
@keyframes chest-pop { 0% { transform: scale(1); } 50% { transform: scale(1.12); } 100% { transform: scale(1); } }
@media (prefers-reduced-motion: reduce) { .lock-anim.locking, .lock-anim.locking .shackle { animation: none; } }
.check-rows { list-style: none; margin: var(--s-2) 0 0; padding: 0; }
.check-rows li { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-1) var(--s-3); padding: var(--s-1) 0; border-top: 1px solid var(--border); }
.check-rows li:first-child { border-top: none; }
.check-rows .form { min-width: 10rem; }
.check-rows li.bad .form, .check-rows .why { color: var(--bad); font-weight: 600; }
.check-rows .why { flex-basis: 100%; font-size: var(--t-14); line-height: var(--lh-14); }
.check-warn { color: var(--bad); font-weight: 600; margin: var(--s-2) 0 0; }
</style>`;
  return page({ title: 'Iron Chest', tab: 'chest', nonce, body: `<style>${RECOVERY_CSS}</style>` + style + body, script });
}
