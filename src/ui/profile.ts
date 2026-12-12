import { moreMenu, page } from './layout.js';

/** The Profile page: the person's own words become the files every approved app reads, each approved one by one. */
export function renderProfile(nonce: string): string {
  const body = `
<h1>Profile</h1>
<p class="lead basic">Approved lines are what every connected app reads about you.</p>
<p class="lead adv">Say how you want AI apps to work with you, in your own words: who you are, what you like, your rules, the procedures you repeat. Your local AI turns it into four kinds of files. Nothing is shared until you approve each file, and anything from your Iron Chest, or any line that would loosen what is protected, is held back before the AI even reads it.</p>

<div class="card" id="close-card">
  <h2>What must never reach an app</h2>
  <p class="hint">Say it in your own words. Shrugbit enforces this itself: no app can read it, whatever else you allow, and Guard holds it back in what tools send your AI. Your profile below only asks apps to behave. This makes them.</p>
  <form id="close-form" class="stack-form">
    <textarea name="said" rows="2" maxlength="2000" placeholder="For example: never share anything medical, or anything about my kids." aria-label="What must never reach an app"></textarea>
    <div class="row"><button class="primary" type="submit">See what this closes</button> <span class="hint" id="close-status"></span></div>
  </form>
  <div id="close-preview" hidden></div>
  <div id="close-list"></div>
</div>

<div class="card">
  <h2>Write or paste</h2>
  <form id="compile" class="stack-form">
    <textarea name="text" rows="9" maxlength="6000" placeholder="For example: I'm a product manager in Lisbon. Keep answers short, conclusion first. Never book flights before 8am. When I say 'weekly review', pull my open tasks, group them by project, and end with three priorities." aria-label="About you"></textarea>
    <p class="notice">Write only what you want apps to know. Keep secrets out of this box: put them in the <a href="/chest">Iron Chest</a>. Shrugbit holds back what it recognises as private, but it can miss one, so <b>read every file before you approve it</b>.</p>
    <div class="row"><button class="primary" type="submit">Make my profile with local AI</button> <button type="button" data-action="fromNotes">Draft it from my notes</button> <span class="hint" id="status" aria-live="polite"></span></div>
    <p class="hint adv">Up to 6,000 characters (about 1,000 words) at a time.</p>
    <p class="hint adv">"Draft it from my notes" uses only ordinary sentences already sorted in your vault: never health, money, identity or beliefs, never a secret or anything in your Iron Chest, and not other people's names or opinions, meeting minutes, to-do and shopping lists, or passing plans.</p>
    <label class="check"><input type="checkbox" id="use-private"> Also use notes no app may read</label>
    <p class="hint adv">Those are notes you keep private, and imported notes with no sharing level yet. Every app you approve reads the profile (a lane does not), so they are left out unless you tick this.</p>
  </form>
</div>

<div class="card" id="suggestions">
  <h2>Keep only the essentials</h2>
  <p class="hint basic">Nothing is added until you tick a line and press Add.</p>
  <p class="hint adv">Your local AI reads your history (an import, or your notes) and suggests a few short lines for each box apps read: About you, Your preferences, Your rules, and the note for each AI app you use. One-off requests are left out; health, money, identity, beliefs, secrets and anything in your Iron Chest are never suggested. <b>Nothing goes into a box until you tick it and press Add.</b></p>
  <div class="row"><button type="button" data-action="distillNotes">Find suggestions in my notes</button> <label class="check"><input type="checkbox" id="distill-private"> Also use notes no app may read</label> <span class="hint" id="distill-status" aria-live="polite"></span></div>
  <div id="distill-boxes"></div>
</div>

<div class="card" id="draft-card" hidden>
  <h2>Draft: review each file</h2>
  <div id="flags"></div>
  <div id="held"></div>
  <div id="draft"></div>
</div>

<div class="card">
  <h2>Approved: every connected app reads these <span class="pill pill-plain" id="count">0</span></h2>
  <div id="approved"><p class="hint">Loading...</p></div>
</div>

<div class="actions basic">${moreMenu([
    { label: 'Names apps may call me', reveal: '#owner-card' },
    { label: 'How this stays yours', reveal: '#stays-yours' },
  ])}</div>

<div class="card adv" id="owner-card">
  <h2>What apps call you</h2>
  <p class="hint">Your notes say "I" and "my", not your name, so a question an app asks by your name finds nothing. Give the names apps may use for you, and those questions are read as being about you. They stay on this computer: no app is given them.</p>
  <form id="owner" class="row"><input class="grow" name="names" maxlength="130" placeholder="e.g. Sam, Sam Rivera" aria-label="Names apps may call you, separated by commas"> <button type="submit">Save</button></form>
</div>

<div class="card" id="app-notes">
  <h2>Notes for one app</h2>
  <p class="hint adv">Tell one app something the others do not need: "ChatGPT: answer in bullet points".</p>
  <div id="ai-notes"></div>
</div>

<div class="card adv" id="stays-yours">
  <h2>How this stays yours</h2>
  <ul>
    <li><b>Local AI only.</b> The text is turned into files by a model on this computer.</li>
    <li><b>Checked before and after.</b> Sentences holding an Iron Chest item, and lines like "apps may see my health notes", are held back before the model reads anything; every item it writes is checked again.</li>
    <li><b>Your approval, per file.</b> Apps read only files you approved, exactly as you saw them.</li>
    <li><b>Private things stay out.</b> A private topic is left out entirely, not turned into a rule that names it.</li>
  </ul>
</div>`;

  const script = `
const $ = (id) => document.getElementById(id);
let closeAll = [];
let closeSaid = '';
async function loadClosed() {
  const v = await api('/api/closed/list');
  closeAll = v.all;
  const rows = v.areas.map(a => '<div class="row" style="justify-content:space-between;margin:0.35rem 0"><span><b>' + esc(a.label) + '</b>' + (a.said ? ' <span class="hint">You said: ' + esc(a.said) + '</span>' : '') + '</span>'
    + (v.damaged ? '' : '<span class="row">' + (v.needsPassphrase ? '<input type="password" data-pass="' + esc(a.silo) + '" placeholder="Passphrase" aria-label="Passphrase to open ' + esc(a.label) + '" autocomplete="current-password">' : '') + '<button type="button" class="link" data-action="openArea" data-silo="' + esc(a.silo) + '">Open again</button></span>') + '</div>').join('');
  $('close-list').innerHTML = (v.damaged ? '<p class="notice">Your list of closed areas cannot be read, so every area is closed for every app until it is fixed.</p>' : '')
    + (v.areas.length ? '<h3>Closed now, for every app and for Guard</h3>' + rows : '');
  // Folded in the simple view: a visible line says what is closed, so it is read without opening anything (2026-12-13).
  const line = document.getElementById('close-line');
  if (line) { line.textContent = 'Never reaches an app: ' + (v.damaged ? 'everything' : v.areas.length ? v.areas.map(a => a.label).join(', ') : 'nothing you named') + '.'; line.hidden = false; }
}
function showClosing(p, said) {
  closeSaid = said;
  const ticked = new Set([...p.closes.map(c => c.silo), ...p.suggested.map(c => c.silo)]);
  const why = {};
  for (const c of p.closes) why[c.silo] = 'you said "' + c.because + '"';
  for (const c of p.suggested) why[c.silo] = 'a best guess from "' + c.from + '": untick it if wrong';
  const box = (a) => '<label class="check" style="display:flex;align-items:flex-start;gap:0.5rem;margin:0.3rem 0"><input type="checkbox" data-close-silo="' + esc(a.silo) + '"' + (ticked.has(a.silo) ? ' checked' : '') + '> <span><b>' + esc(a.label) + '</b> <span class="hint">' + esc(why[a.silo] || a.blurb) + (a.foundInText ? '' : ' Guard cannot find this one in what tools send: closed to apps only.') + '</span></span></label>';
  const notes = [];
  if (!ticked.size) notes.push(p.unclear.length ? 'I could not tell which area that is. Tick the ones you mean.' : 'This does not say anything must stay out, so nothing would close. To close an area, tick it.');
  if (p.exception) notes.push('You named an exception. A closed area closes for every app. To let one app read it, leave the area open and untick it for the others on the Apps page.');
  if (p.ignored.length) notes.push('Not acted on, because this only ever closes things: "' + p.ignored.join('", "') + '". To open an area for an app, use the Apps page.');
  $('close-preview').hidden = false;
  $('close-preview').innerHTML = (notes.length ? notes.map(n => '<p class="notice">' + esc(n) + '</p>').join('') : '')
    + '<h3>This closes, for every app and for Guard</h3>' + closeAll.filter(a => ticked.has(a.silo)).map(box).join('')
    + '<details' + (ticked.size ? '' : ' open') + '><summary>Other areas</summary>' + closeAll.filter(a => !ticked.has(a.silo)).map(box).join('') + '</details>'
    + '<p class="hint" id="close-effect">' + esc(effectWords(p.effect)) + '</p>'
    + '<div class="row"><button type="button" class="primary" data-action="closeAreas">Close these</button> <button type="button" class="link" data-action="closeCancel">Not now</button></div>';
}
const effectWords = (e) => e.lines ? e.lines + ' sentence' + (e.lines === 1 ? '' : 's') + ' that ' + e.apps.join(', ') + (e.apps.length === 1 ? ' can' : ' can') + ' read now would stop reaching ' + (e.apps.length === 1 ? 'it' : 'them') + '. What an app already read, it keeps.' : 'No app you connected reads anything in these areas right now.';
const tickedAreas = () => [...document.querySelectorAll('[data-close-silo]')].filter(b => b.checked).map(b => b.dataset.closeSilo);
document.addEventListener('change', async (e) => {
  if (!e.target.matches || !e.target.matches('[data-close-silo]')) return;
  try { const r = await api('/api/closed/effect', { silos: tickedAreas() }); if ($('close-effect')) $('close-effect').textContent = effectWords(r); } catch (err) { /* the count stays as it was */ }
});
$('close-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const said = e.target.said.value.trim();
  // An empty box answers in words, never by doing nothing (2026-11-26).
  if (!said) { $('close-status').textContent = 'Type or paste something first.'; if (e.target.said && typeof e.target.said.focus === 'function') e.target.said.focus(); return; }
  $('close-status').textContent = 'Reading it on this computer...';
  try { showClosing(await api('/api/closed/preview', { text: said }), said); $('close-status').textContent = ''; }
  catch (err) { $('close-status').textContent = 'Could not read that: ' + err.message; }
});
handlers.closeAreas = async () => {
  const silos = tickedAreas();
  if (!silos.length) { $('close-status').textContent = 'Tick at least one area.'; return; }
  await api('/api/closed/close', { silos, said: closeSaid });
  $('close-preview').hidden = true;
  $('close-preview').innerHTML = '';
  $('close-form').said.value = '';
  $('close-status').textContent = 'Closed. No app can read these now.';
  await loadClosed();
};
handlers.closeCancel = async () => { $('close-preview').hidden = true; $('close-preview').innerHTML = ''; };
handlers.openArea = async (el) => {
  const pass = document.querySelector('[data-pass="' + el.dataset.silo + '"]');
  const body = { silo: el.dataset.silo };
  if (pass) body.secret = pass.value;
  try { await api('/api/closed/open', body); $('close-status').textContent = 'Opened again. Apps read this area only where you ticked it.'; await loadClosed(); }
  catch (err) { $('close-status').textContent = err.message; }
};
loadClosed();
function suggestionBox(b) {
  const lines = b.lines.map(l => '<label class="check" style="display:flex;align-items:flex-start;gap:0.5rem;margin:0.35rem 0"><input type="checkbox" value="' + esc(l.id) + '"> <span><b style="font-weight: 500">' + esc(l.text) + '</b><br><span class="muted">from: ' + esc(l.from.join(' / ')) + '</span></span></label>').join('');
  const dropped = Object.keys(b.dropped || {}).filter(k => b.dropped[k]).map(k => b.dropped[k] + ' ' + k).join(', ');
  return '<div class="profile-file" data-box="' + esc(b.key) + '"><div class="row"><b>' + esc(b.label) + '</b> <span class="pill pill-plain">' + (b.audience === 'every app' ? 'every app reads this' : 'only this app') + '</span></div>'
    + lines
    + (dropped ? '<p class="hint">Left out by the checks: ' + esc(dropped) + '.</p>' : '')
    + '<div class="row"><button type="button" class="primary" data-action="distillAdd" data-box="' + esc(b.key) + '">Add ticked lines</button> <button type="button" class="link" data-action="distillDismiss" data-box="' + esc(b.key) + '" aria-label="' + esc('Dismiss the suggestions for ' + b.label) + '">Not now</button></div></div>';
}
// Why there is nothing to tick, said truthfully: never "nothing new" when the checks held lines back.
function emptyReason(p) {
  const priv = p.stats.privateLeft ? ' ' + p.stats.privateLeft.toLocaleString() + ' sentence(s) in notes no app may read were left out: tick "Also use notes no app may read" to use them.' : '';
  return emptyBecause(p) + priv;
}
function emptyBecause(p) {
  const reasons = Object.keys(p.heldBack || {}).filter(k => p.heldBack[k]).map(k => p.heldBack[k] + ' ' + k);
  const held = reasons.reduce((a, s) => a + parseInt(s, 10), 0);
  const written = p.stats.written ?? held;
  if (!p.stats.new) return 'Nothing new since the last run: every sentence here was already considered.';
  if (!p.stats.durable) return 'Nothing here looks like a lasting fact about you. One-off requests, passing situations and private sentences are left out.';
  // Lines were offered and the boxes are now empty: the person added or set aside each one.
  if (written > held) return 'You have added or set aside every suggestion from the last run.' + (held ? ' The checks held back ' + held + ' other line(s) (' + reasons.join(', ') + ').' : '');
  if (held) return 'The local AI drafted ' + held + ' line(s) from ' + p.stats.durable + ' lasting sentence(s), and the checks held all of them back (' + reasons.join(', ') + '). Nothing was added. You can write lines yourself in the boxes below.';
  return 'The local AI found ' + p.stats.durable + ' lasting sentence(s) but wrote no lines from them. Nothing was added.';
}
async function loadSuggestions() {
  const v = await api('/api/distill/list', {});
  const p = v.proposals;
  $('distill-boxes').innerHTML = p && p.boxes.length
    ? '<p class="hint adv">From ' + p.stats.new.toLocaleString() + ' new sentence(s), ' + p.stats.durable.toLocaleString() + ' look lasting; one-off requests, passing situations and private sentences were left out' + (p.stats.privateLeft ? ', and ' + p.stats.privateLeft.toLocaleString() + ' in notes no app may read' : '') + '. Read each line before adding it.</p>' + p.boxes.map(suggestionBox).join('')
    : (p ? '<p class="hint">' + esc(emptyReason(p)) + '</p>' : '');
}
async function watchDistill() {
  for (;;) {
    const s = await api('/api/distill/status', {});
    if (s.running) { $('distill-status').textContent = s.stage === 'sorting' ? 'Reading on this computer: ' + s.done + ' of ' + s.total + ' sentences...' : s.stage === 'writing' ? 'Writing short lines: box ' + s.done + ' of ' + s.total + '...' : 'Starting...'; await new Promise(r => setTimeout(r, 1000)); continue; }
    $('distill-status').textContent = s.error ? 'Could not finish: ' + s.error : s.finished ? 'Done. Review the suggestions below.' : '';
    await loadSuggestions();
    return;
  }
}
handlers.distillNotes = async (el) => { el.disabled = true; try { await api('/api/distill/notes', { includePrivate: $('distill-private').checked }); await watchDistill(); } finally { el.disabled = false; } };
/** A save runs the checks first, which can take a while on a busy computer: say so, and take no second click. */
async function busy(el, fn) {
  const label = el.textContent;
  el.disabled = true; el.textContent = 'Checking...';
  try { return await fn(); } finally { el.disabled = false; el.textContent = label; }
}
handlers.distillAdd = (el) => busy(el, async () => {
  const box = el.dataset.box;
  const ids = [...document.querySelectorAll('[data-box="' + CSS.escape(box) + '"] input[type=checkbox]:checked')].map(x => x.value);
  if (!ids.length) { toast('Tick the lines you want first.'); return; }
  const r = await api('/api/distill/apply', { box, ids });
  toast(r.added + (r.added === 1 ? ' line' : ' lines') + ' added.' + (r.warnings && r.warnings.length ? ' ' + r.warnings.join(' ') : ''));
  await loadSuggestions(); await load(); await loadNotes();
});
handlers.distillDismiss = async (el) => { await api('/api/distill/dismiss', { box: el.dataset.box }); await loadSuggestions(); };
function fileBlock(path, text, approved) {
  return '<div class="profile-file"><div class="row"><b>' + esc(path) + '</b> '
    + (approved ? '<button type="button" class="link" data-action="remove" data-path="' + esc(path) + '">Stop sharing</button>'
                : '<button type="button" data-action="approve" data-path="' + esc(path) + '" data-sha="' + esc(text.sha || '') + '">Approve</button>')
    + '</div><pre class="md">' + esc(text.text) + '</pre></div>';
}
async function load() {
  const v = await api('/api/profile/list', {});
  $('count').textContent = String(v.approved.length);
  $('approved').innerHTML = v.approved.length ? v.approved.map(f => fileBlock(f.path, { text: f.text }, true)).join('') : '<p class="hint">Nothing approved yet. Apps see no profile.</p>';
  const d = v.draft;
  $('draft-card').hidden = !d;
  if (!d) return;
  // Who will read these files comes first, where it cannot be missed; the rest is a list.
  const wide = d.flags.filter(f => f.startsWith('Drawn partly from'));
  const rest = d.flags.filter(f => !f.startsWith('Drawn partly from'));
  $('flags').innerHTML = wide.map(f => '<p class="notice">' + esc(f) + '</p>').join('') + (rest.length ? '<p><b>Notes for you</b> (not in any file):</p><ul>' + rest.map(f => '<li>' + esc(f) + '</li>').join('') + '</ul>' : '');
  // The lines the plain-statement check left out, each with its own button; the rest are named by reason only.
  const offered = d.held.filter(h => h.text);
  const named = d.held.filter(h => !h.text);
  $('held').innerHTML = (offered.length
    ? '<h3>Left out: not a plain statement about you</h3><p class="hint">These lines were not sent to the AI. You can bring one back: it goes into the draft below, after the same checks as every other line, and no app reads it until you approve that file.</p>'
      + offered.map(h => '<div class="row held-line" style="justify-content:space-between;margin:0.35rem 0"><span><b style="font-weight: 500">' + esc(h.text) + '</b><br><span class="muted">Left out because ' + esc(h.why) + '. It would be saved as: ' + esc(h.saveAs || h.text) + ' (in ' + esc(h.file || 'about.md') + ').</span> <span class="hint" data-why-for="' + h.index + '" role="status"></span></span>'
        + '<button type="button" data-action="include" data-index="' + h.index + '" data-sha="' + esc(h.sha || '') + '"' + (h.needsConfirm ? ' data-confirm="needed"' : '') + ' aria-label="' + esc('Include this line: ' + h.text) + '">Include it</button></div>').join('')
    : '')
    + (named.length ? '<p><b>Held back before the AI read them:</b></p><ul>' + named.map(h => '<li>' + esc(h.why) + '</li>').join('') + '</ul>' : '');
  const paths = Object.keys(d.files);
  // A draft file that apps already read word for word says so, instead of offering to approve it again.
  const same = (p) => v.approved.some(f => f.path === p && f.text === d.files[p]);
  $('draft').innerHTML = paths.length ? paths.map(p => (same(p)
    ? '<div class="profile-file"><div class="row"><b>' + esc(p) + '</b> <span class="pill pill-ok">Approved</span></div><pre class="md">' + esc(d.files[p]) + '</pre></div>'
    : fileBlock(p, { text: d.files[p], sha: d.sha[p] }, false))).join('') : '<p class="hint">The AI found nothing to put in a file.</p>';
}
$('compile').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  const btn = f.querySelector('button[type=submit]');
  const t0 = Date.now();
  // A local model can take a minute or two on a busy computer: say so, and show that it is still working.
  const tick = () => { $('status').textContent = 'Working on this computer... ' + Math.round((Date.now() - t0) / 1000) + ' s (the local AI can take a minute or two when the computer is busy)'; };
  tick();
  const timer = setInterval(tick, 1000);
  btn.disabled = true;
  try {
    const r = await api('/api/profile/compile', { text: f.text.value });
    $('status').textContent = 'Draft ready below' + (r.held ? ': ' + r.held + ' sentence(s) were held back before the AI read them.' : '.');
    await load();
    // A rule in the profile only asks. If these words say something must stay out, offer to enforce it.
    const seen = await api('/api/closed/preview', { text: f.text.value, fromProfile: true });
    if (seen.closes.length || seen.suggested.length) { showClosing(seen, f.text.value); $('close-card').scrollIntoView({ block: 'nearest' }); }
  } catch (err) {
    $('status').textContent = 'Could not make the profile: ' + err.message;
  } finally { clearInterval(timer); btn.disabled = false; }
});
handlers.fromNotes = async (el) => {
  const t0 = Date.now();
  const tick = () => { $('status').textContent = 'Reading your notes on this computer... ' + Math.round((Date.now() - t0) / 1000) + ' s'; };
  tick();
  const timer = setInterval(tick, 1000);
  el.disabled = true;
  try {
    const r = await api('/api/profile/from-notes', { includePrivate: $('use-private').checked });
    $('status').textContent = 'Draft ready below, from ' + r.from + ' sentence(s) of your notes.'
      + (r.privateLeft ? ' ' + r.privateLeft + ' more ' + (r.privateLeft === 1 ? 'is' : 'are') + ' in notes no app may read: tick "Also use notes no app may read" to use them.' : '');
    await load();
  } catch (err) { $('status').textContent = 'Could not draft the profile: ' + err.message; }
  finally { clearInterval(timer); el.disabled = false; }
};
function noteRow(x, kind) {
  const has = x.note && x.note.text;
  const who = kind === 'feed' ? 'Stays on this device' : (x.answersOnly ? 'This app only gets answers: it reads no notes' : (x.connected && x.connected.length ? 'Only ' + esc(x.connected.join(', ')) + ' reads this' : 'Read only by ' + esc(x.label) + ', once you connect it'));
  const reading = x.reading && (x.reading.show.length || x.reading.hide.length) ? '<div class="chips">' + x.reading.show.map(t => '<span class="chip chip-ok">show: ' + esc(t) + '</span>').join('') + x.reading.hide.map(t => '<span class="chip chip-no">hide: ' + esc(t) + '</span>').join('') + '</div>' : '';
  const ph = kind === 'feed' ? 'e.g. only climbing, woodworking and posts from friends; no politics, no diets' : 'e.g. answer in bullet points; I work nights, so no calls before 2 pm';
  return '<details class="app-note"' + (has ? ' open' : '') + '><summary><b>' + esc(x.label) + '</b> <span class="muted">' + (has ? '· note saved' : '· add a note') + '</span></summary>'
    + '<form class="stack-form" data-key="' + esc(x.key) + '"><textarea name="text" rows="3" maxlength="2000" placeholder="' + ph + '" aria-label="' + esc((kind === 'feed' ? 'Feed note for ' : 'Note for ') + x.label) + '">' + esc(has ? x.note.text : '') + '</textarea>'
    + reading + '<div class="row"><button type="submit" aria-label="' + esc('Save the note for ' + x.label) + '">Save</button> <span class="hint">' + who + '</span></div></form></details>';
}
async function loadNotes() {
  const v = await api('/api/appnotes/list', {});
  $('ai-notes').innerHTML = v.ai.map(x => noteRow(x, 'ai')).join('') + v.connected.map(x => noteRow(x, 'ai')).join('');
}
$('app-notes').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  const save = async () => {
    const r = await api('/api/appnotes/save', { key: f.dataset.key, text: f.text.value });
    toast(f.text.value.trim() ? 'Saved.' + (r.warnings.length ? ' ' + r.warnings.join(' ') : '') : 'Cleared.');
    await loadNotes();
  };
  const btn = f.querySelector('button[type=submit], button:not([type])');
  try { await (btn ? busy(btn, save) : save()); } catch (err) { toast(err.message, true); }
});
loadNotes().catch(err => toast(err.message, true));
watchDistill().catch(err => toast(err.message, true));
handlers.approve = (el) => busy(el, async () => { const r = await api('/api/profile/approve', { path: el.dataset.path, sha256: el.dataset.sha }); toast('Approved: apps read ' + el.dataset.path + ' from now on.' + (r && r.warnings && r.warnings.length ? ' ' + r.warnings.join(' ') : '')); await load(); });
handlers.include = (el) => {
  const why = document.querySelector('[data-why-for="' + el.dataset.index + '"]');
  if (why) why.textContent = '';
  // A line about a sensitive topic takes a second tap, after a plain warning.
  if (el.dataset.confirm === 'needed') {
    el.dataset.confirm = 'given';
    el.textContent = 'Yes, include it';
    if (why) why.textContent = 'Every app you approve will read this line, and it is about a sensitive topic or reads like an instruction. Tap again to include it.';
    return;
  }
  return busy(el, async () => {
    try {
      const r = await api('/api/profile/include', { index: Number(el.dataset.index), sha256: el.dataset.sha, confirm: el.dataset.confirm === 'given' });
      toast('Included in ' + r.file + '. No app reads it until you approve that file.' + (r.notes && r.notes.length ? ' ' + r.notes.join(' ') : '') + (r.warnings && r.warnings.length ? ' ' + r.warnings.join(' ') : ''));
      await load();
    } catch (err) { if (why) why.textContent = err.message; toast(err.message, true); }
  });
};
handlers.remove = async (el) => { await api('/api/profile/remove', { path: el.dataset.path }); toast('No app reads ' + el.dataset.path + ' any more.'); await load(); };
load().catch(err => toast(err.message, true));
api('/api/owner/get', {}).then(r => { document.querySelector('#owner [name=names]').value = r.names.join(', '); }).catch(() => {});
document.getElementById('owner').addEventListener('submit', async (e) => {
  e.preventDefault();
  try { const r = await api('/api/owner/set', { names: e.target.names.value }); toast(r.names.length ? 'Saved: questions that call you ' + r.names.join(' or ') + ' are read as being about you.' : 'Forgotten.'); }
  catch (err) { toast(err.message, true); }
});
`;
  const style = `<style>
.stack-form { display: grid; gap: 0.5rem; }
.stack-form textarea { width: 100%; font: inherit; }
.profile-file { border-top: 1px solid var(--line, #ddd); padding: 0.5rem 0; }
details.app-note { border-top: 1px solid var(--border); padding: 0.45rem 0; }
details.app-note summary { cursor: pointer; }
details.app-note form { margin-top: 0.45rem; }
pre.md { white-space: pre-wrap; font-size: var(--t-14); line-height: var(--lh-14); margin: 0.4rem 0 0; }
</style>`;
  return page({ title: 'Profile', tab: 'profile', nonce, body: style + body, script });
}
