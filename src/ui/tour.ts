import { TOUR_DEFAULTS, TOUR_APP } from '../tour.js';
import { esc, page, PRACTICE_HANDLER } from './layout.js';

export interface TourView {
  furnitureBudget: number;
  deskPrice: number;
  deskMin: number;
  /** A practice vault: the only kind of vault the tour writes into. */
  practice: boolean;
  /** Notes an earlier tour left in this vault. */
  tourNotes: number;
}

export function renderTour(v: TourView, nonce: string): string {
  if (!v.practice) return renderTourOffer(v, nonce);
  const step = (n: number, title: string, intro: string, inner: string) => `
  <li class="step" data-step="${n}" data-state="${n === 1 ? 'active' : 'locked'}">
    <div class="num" aria-hidden="true">${n}</div>
    <div class="content">
      <h2>${title}</h2>
      <p class="intro">${intro}</p>
      ${inner}
      <div class="out" id="o${n}" hidden></div>
    </div>
  </li>`;

  const body = `
<style>
.hero { margin: 0.5rem 0 1.25rem; }
.hero h1 { font-size: var(--t-28); line-height: var(--lh-28); }
.hero p { font-size: var(--t-16); line-height: var(--lh-16); color: var(--fg2); max-width: 38rem; margin-top: 0.4rem; }
.steps { list-style: none; }
.step { display: flex; gap: 0.9rem; padding: 1.1rem 1rem; border: 1px solid var(--border); border-radius: 12px; background: var(--card); margin-bottom: 0.8rem; transition: opacity 0.2s; }
.step[data-state="locked"] { opacity: 0.45; }
.step[data-state="active"] { border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent); }
.num { flex: 0 0 2rem; height: 2rem; border-radius: 999px; background: var(--card2); color: var(--fg2); display: flex; align-items: center; justify-content: center; font-weight: 700; }
.step[data-state="active"] .num { background: var(--accent); color: var(--bg); }
.step[data-state="done"] .num { background: var(--ok); color: var(--bg); font-size: 0; }
.step[data-state="done"] .num::after { content: "\\2713"; font-size: var(--t-16); line-height: var(--lh-16); }
.content { flex: 1; min-width: 0; }
.content h2 { font-size: var(--t-16); line-height: var(--lh-16); margin-bottom: 0.2rem; }
.intro { color: var(--fg2); font-size: var(--t-14); line-height: var(--lh-14); margin-bottom: 0.7rem; }
input.big { font-size: var(--t-16); line-height: var(--lh-16); padding: 0.6rem 0.75rem; }
button.big { font-size: var(--t-16); line-height: var(--lh-16); padding: 0.5rem 1.1rem; }
.out { margin-top: 0.8rem; font-size: var(--t-14); line-height: var(--lh-14); }
.good { color: var(--ok); font-weight: 700; }
.out ul { margin: 0.3rem 0 0.5rem 1.2rem; }
.two { display: grid; grid-template-columns: 1fr 1fr; gap: 0.8rem; margin: 0.5rem 0; }
@media (max-width: 560px) { .two { grid-template-columns: 1fr; } .step { padding: 0.9rem 0.8rem; gap: 0.6rem; } }
.label { font-size: var(--t-12); line-height: var(--lh-12); text-transform: uppercase; letter-spacing: 0.05em; color: var(--fg3); font-weight: 700; }
details { margin-top: 0.5rem; }
details summary { cursor: pointer; color: var(--fg2); font-size: var(--t-14); line-height: var(--lh-14); }
.totals { display: flex; gap: 1.5rem; flex-wrap: wrap; margin: 0.6rem 0 0.9rem; }
.totals div { font-size: var(--t-13); line-height: var(--lh-13); color: var(--fg3); }
.totals b { display: block; font-size: var(--t-20); line-height: var(--lh-20); color: var(--fg); }
.topbar { display: flex; justify-content: space-between; align-items: center; gap: 0.5rem; flex-wrap: wrap; }
</style>
<div class="hero">
  <div class="topbar"><h1>Try Shrugbit in five clicks</h1><button type="button" data-action="reset">Start over</button></div>
  <p>Shrugbit keeps notes about you on this Mac. You decide which AI apps may read them, and a shop that needs to know something about you gets a proof, never the number. The app and the shop in this tour are pretend. Everything else is the real software, running on this Mac.</p>
  <p class="notice">Already use ChatGPT, Claude or Gemini? <a href="/import">Import your history</a> and see what it contains, sorted on this Mac. Nothing is saved until you say so.</p>
</div>
<ol class="steps">
${step(1, 'Tell Shrugbit something about you',
    'Think of it as a note you would hand to every AI you use. Change the words if you like.',
    `<div class="row"><input id="t1" class="grow big" type="text" maxlength="300" value="${esc(TOUR_DEFAULTS.fact)}" aria-label="Something about you"><button class="primary big" data-action="s1">Save it</button></div>`)}
${step(2, 'Add something private',
    'Private notes help the AI on this Mac, and are held back from every app. In the checks run so far, none reached an app, whatever it asked.',
    `<div class="row"><input id="t2" class="grow big" type="text" maxlength="300" value="${esc(TOUR_DEFAULTS.private)}" aria-label="Something private" disabled><button class="primary big" data-action="s2" disabled>Save as private</button></div>`)}
${step(3, 'See exactly what an AI app would get',
    'Shrugbit combines your notes into one tidy file. In this tour, this file is all the pretend app reads.',
    '<button class="primary big" data-action="s3" disabled>Show me</button>')}
${step(4, 'Let a pretend AI app read it, then cut it off',
    `"${esc(TOUR_APP)}" connects the way a real app does, with its own key, and reads only the file from step 3. Every read is logged.`,
    '<div class="row"><button class="primary big" data-action="s4" disabled>Connect the app</button><button class="big" data-action="s4b" disabled>Cut it off</button></div>')}
${step(5, 'Prove your budget to a shop without telling it the number',
    `A furniture shop sells a $${v.deskPrice} oak desk and shows its best offer to buyers who can show a budget of at least $${v.deskMin}. Your private furniture budget is $${v.furnitureBudget}. Shrugbit proves "at least $${v.deskMin}" with math, and never reveals the number. If you wanted the desk, you would buy it on the shop's own site.`,
    '<button class="primary big" data-action="s5" disabled>Prove it</button>')}
${step(6, 'That is Shrugbit',
    'You own the notes. You choose who reads them. A shop gets a proof, not your data, and you buy from it directly.',
    `<div class="totals" id="totals"></div>
     <div class="row"><a class="btn btn-primary" href="/me">See all your notes</a><a class="btn" href="/share"><span class="adv">Connections and exports</span><span class="basic">Apps</span></a><a class="btn" href="/market">Offers that fit you</a></div>`)}
</ol>`;

  const script = `
const notes = (n) => n + (n === 1 ? ' note' : ' notes');
function stepEl(n) { return document.querySelector('[data-step="' + n + '"]'); }
function unlock(n) {
  const el = stepEl(n);
  if (!el || el.dataset.state !== 'locked') return;
  el.dataset.state = 'active';
  el.querySelectorAll('button, input').forEach(b => { if (b.dataset.action !== 's4b') b.disabled = false; });
  setTimeout(() => el.scrollIntoView({ behavior: 'smooth', block: 'center' }), 150);
}
function finish(n) { stepEl(n).dataset.state = 'done'; unlock(n + 1); if (n + 1 === 6) loadTotals(); }
function show(n, html) { const o = document.getElementById('o' + n); o.innerHTML = html; o.hidden = false; }
async function busy(el, work) {
  const label = el.textContent;
  el.disabled = true; el.textContent = 'Working...';
  try { await work(); el.textContent = 'Done'; }
  catch (err) { el.disabled = false; el.textContent = label; throw err; }
}
async function loadTotals() {
  const t = await api('/api/tour/summary', {});
  document.getElementById('totals').innerHTML =
    '<div><b>' + t.notes + '</b>' + (t.notes === 1 ? 'note' : 'notes') + ' about you</div>' +
    '<div><b>' + t.privateNotes + '</b>kept on this Mac only</div>' +
    '<div><b>' + t.proofs + '</b>' + (t.proofs === 1 ? 'proof' : 'proofs') + ' given instead of your data</div>' +
    '<div><b>' + t.activeConnections + '</b>apps connected now</div>';
}
handlers.s1 = (el) => busy(el, async () => {
  const r = await api('/api/tour/add', { step: 'fact', text: document.getElementById('t1').value });
  show(1, '<span class="good">Saved.</span> It is a plain text file on this Mac, filed under ' + esc(r.section) + '. Nothing was sent anywhere.'
    + '<details><summary>See the file</summary><pre class="box">' + esc(r.content) + '</pre><p class="hint">' + esc(r.file) + '</p></details>');
  finish(1);
});
handlers.s2 = (el) => busy(el, async () => {
  const r = await api('/api/tour/add', { step: 'private', text: document.getElementById('t2').value });
  show(2, '<span class="good">Saved and locked to this Mac.</span> No app can read it, whatever it asks.'
    + '<details><summary>See the file</summary><pre class="box">' + esc(r.content) + '</pre></details>');
  finish(2);
});
handlers.s3 = (el) => busy(el, async () => {
  const r = await api('/api/tour/preview', {});
  show(3, '<span class="good">' + (r.privateAbsent ? 'Your private note is not in it.' : 'Warning: a private note appears in the file.') + '</span> '
    + 'This file holds ' + notes(r.notesIncluded) + '. Left out and kept on this Mac: ' + r.chosenPrivate + ' private' + (r.unreviewed ? ' and ' + r.unreviewed + ' upload' + (r.unreviewed === 1 ? '' : 's') + ' you have not reviewed yet' : '') + '.'
    + (r.waiting ? '<p class="hint">' + esc(r.waiting) + '</p>' : '')
    + '<pre class="box">' + esc(r.markdown) + '</pre>');
  finish(3);
});
handlers.s4 = (el) => busy(el, async () => {
  const r = await api('/api/tour/connect', {});
  show(4, '<span class="good">The app read ' + notes(r.notesRead) + '.</span> '
    + (r.privateLeaked ? '<span class="bad">A private note was included.</span>' : 'Your private note was not included.')
    + (r.waiting ? ' ' + esc(r.waiting) : '')
    + ' Now cut it off.'
    + '<details><summary>What the app received</summary><pre class="box">' + esc(r.received) + '\\n...</pre><p class="hint">' + r.bytes + ' bytes, fingerprint ' + esc(r.fingerprint) + '. Logged on the Apps page.</p></details>');
  document.querySelector('[data-action=s4b]').disabled = false;
});
handlers.s4b = (el) => busy(el, async () => {
  const r = await api('/api/tour/revoke', {});
  const o = document.getElementById('o4');
  o.innerHTML += '<p style="margin-top:0.6rem">' + (r.refused
    ? '<span class="good">Cut off.</span> The app tried again with the same key and was refused.'
    : '<span class="bad">The app was not refused (status ' + r.status + ').</span>') + '</p>';
  finish(4);
});
handlers.s5 = (el) => busy(el, async () => {
  const r = await api('/api/tour/prove', {});
  show(5, '<span class="good">' + (r.verified ? 'The shop checked the math and accepted it.' : 'The shop could not verify the proof.') + '</span>'
    + '<div class="two"><div><div class="label">The shop learned</div><ul>' + r.learned.map(x => '<li>' + esc(x) + '</li>').join('') + '</ul></div>'
    + '<div><div class="label">The shop did not learn</div><ul><li>your real budget ($' + r.yourBudget + ')</li>' + r.hidden.filter(x => !x.startsWith('your exact')).map(x => '<li>' + esc(x) + '</li>').join('') + '</ul></div></div>'
    + (r.firstMatch ? 'The shop had never seen you before: it now knows one anonymous buyer fits, and nothing else. ' : 'The shop had already seen this proof from you, so it learned nothing new. ')
    + 'If you wanted the desk, you would buy it on the shop\\'s own site; Shrugbit would take no part in that.'
    + '<details><summary>What happened under the hood</summary><p class="hint">A zero-knowledge proof of ' + r.proofBytes.toLocaleString() + ' bytes, built in ' + r.proveMs + ' ms on this Mac and checked by the shop in ' + r.verifyMs + ' ms. '
    + r.checks.map(c => (c.pass ? 'pass: ' : 'fail: ') + esc(c.name)).join('; ') + '.</p></details>');
  finish(5);
});
handlers.reset = async () => { await api('/api/tour/reset', {}); location.reload(); };
`;
  return page({ title: 'Five-click tour', tab: 'start', body, script, nonce });
}

/** In a person's own vault: the tour runs in the practice vault, never here. */
function renderTourOffer(v: TourView, nonce: string): string {
  const body = `
<h1>Five-click tour</h1>
<p class="lead">A five-step tour: you type a sentence or two, a pretend app reads what it is allowed to, you cut it off, and a shop gets a proof instead of your data. It runs in a practice vault with its own folder, so nothing from the tour joins your notes.</p>
<div class="card">
  <h2>Take the tour in the practice vault</h2>
  <p class="hint">It starts on this computer in a few seconds and opens in this window. Every page there says it is the practice vault and links back here.</p>
  <div class="row"><button class="primary" data-action="practice" data-path="/tour">Start the tour</button><a class="btn" href="/import">Or bring your own AI history</a></div>
</div>
${v.tourNotes ? `<div class="card">
  <h2>Notes from an earlier tour are in your vault</h2>
  <p class="hint">An earlier version ran the tour in the vault you use: ${v.tourNotes} note${v.tourNotes === 1 ? '' : 's'}, and the tour's pretend app. Remove them; the notes go to the Trash.</p>
  <div class="row"><button data-action="reset">Remove the tour's notes and app</button></div>
</div>` : ''}`;
  const script = `${PRACTICE_HANDLER}
handlers.reset = async () => { await api('/api/tour/reset', {}); location.reload(); };`;
  return page({ title: 'Five-click tour', tab: 'start', body, script, nonce });
}
