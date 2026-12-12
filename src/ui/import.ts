import { esc, moreMenu, page } from './layout.js';
import { SLIM_ZIP_JS } from './slim-zip.js';
import { GRID_CSS, GRID_JS } from './grid.js';

/**
 * The Import page. The report itself is drawn in the browser from /api/import/preview, which writes nothing. "Try a sample
 * history" runs the simulated history the Start page offers through the same report, says it was simulated data,
 * and offers the next steps; it cannot be saved (the sample comes with no token to save it by).
 */
const RESULT_CSS = `
.r-tiles { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin: 16px 0; }
.r-tile { background: var(--card2); border-radius: var(--radius-sm); padding: 16px 12px; text-align: center; }
.r-tile strong { display: block; font-size: var(--t-28); line-height: var(--lh-28); }
.r-tile span { display: block; color: var(--fg2); font-size: var(--t-14); margin-top: 4px; }
.r-examples { list-style: none; padding: 0; margin: 0 0 16px; }
.r-examples li { padding: 8px 0; border-top: 1px solid var(--border); overflow-wrap: anywhere; }
.r-line { margin-left: 6px; }
.c-area + .c-area { margin-top: 20px; }
@media (max-width: 520px) { .r-tiles { grid-template-columns: 1fr; gap: 8px; } .r-tile { padding: 12px; } }
`;
export function renderImport(opts: { notes: number; sorting: boolean; /** A Shrugbit on a server: its private save is kept there, not on a Mac. */ hosted?: boolean }, nonce: string): string {
  const body = `
<h1>Import</h1>
<p class="lead basic">Bring your AI history. You see what it holds before anything is saved.</p>
<p class="lead adv">Bring what other AI apps know about you. Shrugbit keeps only the words you wrote, sorts every sentence on this machine, and shows you what it found before anything is saved.</p>

<div class="card">
  <h2 class="adv">1. Choose what to bring</h2>
  <div class="row">
    <button class="primary" data-action="pick-file">Choose export files</button>
    <button class="adv" data-action="pick-folder">Choose a notes folder</button>
    ${moreMenu([
      { label: 'Choose a notes folder', action: 'pick-folder' },
      { label: 'Paste a memory list', reveal: '#paste-part' },
      { label: 'Try a sample history', action: 'sample' },
      { label: 'Where do I get my export?', reveal: '#where' },
    ])}
    <input id="file-in" type="file" accept=".zip,.json,.md,.markdown,.txt" multiple hidden>
    <input id="folder-in" type="file" webkitdirectory multiple hidden>
  </div>
  <div class="row adv" id="sample-row" style="margin-top:0.6rem"><span>No export at hand?</span><button type="button" data-action="sample" id="sample">Try a sample history</button><span class="hint" style="margin:0">a simulated ChatGPT history; nothing is saved</span></div>
  <div id="drop" class="dropzone">or drop a file here</div>
  <details id="where" class="adv">
    <summary>Where do I get my export?</summary>
    <table>
      <tr><th>From</th><th>How</th><th>What you pick here</th></tr>
      <tr><td>ChatGPT</td><td>Settings, Data controls, Export data. OpenAI emails a link; it expires after a day.</td><td>The .zip, as it arrives</td></tr>
      <tr><td>Claude</td><td>Settings, Privacy, Export data. Anthropic emails a link.</td><td>The .zip, as it arrives</td></tr>
      <tr><td>Gemini</td><td>Google Takeout, My Activity, filtered to Gemini Apps, format JSON.</td><td>The Takeout .zip</td></tr>
      <tr><td>Obsidian</td><td>Nothing to export.</td><td>Your vault folder</td></tr>
      <tr><td>OpenClaw</td><td>Nothing to export. The folder is hidden: press Cmd+Shift+. in the picker to see it.</td><td>~/.openclaw/workspace</td></tr>
      <tr><td>Hermes</td><td>Nothing to export. Hidden folder, same trick.</td><td>~/.hermes/memories</td></tr>
      <tr><td>Any AI's memory list</td><td>Copy the list from the app's memory settings.</td><td>Paste it below</td></tr>
    </table>
  </details>
  <form id="paste-form">
    <p class="notice" id="memory-help" role="status" hidden>In ChatGPT: Settings, Personalization, Memory, Manage, then copy the list. Paste it below and press Check this text: you see what it holds before anything is saved.</p>
    <div class="adv" id="paste-part">
    <textarea name="text" id="paste-text" rows="4" placeholder="Or paste a memory list, one fact per line" aria-label="Paste a memory list"></textarea>
    <div class="row"><button type="submit">Check this text</button></div>
    </div>
  </form>
  <p class="hint adv">Reading happens on this machine. The file is not uploaded anywhere; this page talks only to Shrugbit on your computer.</p>
</div>

<div id="report" aria-live="polite"></div>

<div class="card adv">
  <h2>What happens after you save</h2>
  <p>"Save all as private notes": no app can see any of it until you choose, note by note on the Notes page. "Save, and let apps I connect read the everyday parts": apps you connect read only sentences sorted into the areas you allow them; health, money, identity, beliefs, passwords and anything not sorted yet stay private. Sentences Shrugbit has not sorted yet are never shared, so a half-finished sort can only hold things back, never leak them.</p>
  <p class="hint" id="note-count">You have ${opts.notes} note${opts.notes === 1 ? '' : 's'} now.${opts.sorting ? ' Sorting is running.' : ''}</p>
</div>`;

  const script = `
// The private save's name says where it is kept: a Mac, or the person's server for a hosted Shrugbit.
const KEEP_HERE = ${JSON.stringify(opts.hosted ? 'Keep it on your server' : 'Keep it on this Mac')};
${SLIM_ZIP_JS}
const fileIn = document.getElementById('file-in');
const folderIn = document.getElementById('folder-in');
const out = document.getElementById('report');
let token = null;
handlers['pick-file'] = () => fileIn.click();
// The simulated history (the same one the Start page offers), through the same report. It cannot be saved: no token comes with it.
handlers.sample = async (el) => {
  el.disabled = true; el.textContent = 'Reading it on this computer...';
  try {
    const r = await api('/api/import/sample', {});
    token = null;
    draw(r.report, { sample: r });
    const first = document.getElementById('sample-next');
    if (first) { first.focus({ preventScroll: true }); }
    document.getElementById('report').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } finally { el.disabled = false; el.textContent = 'Try a sample history'; }
};
handlers.where = () => { const d = document.getElementById('where'); showPart(d); d.open = true; d.scrollIntoView({ block: 'center' }); d.querySelector('summary').focus(); };
handlers['pick-folder'] = () => folderIn.click();
const fmt = (n) => Number(n).toLocaleString('en-US');
const pct = (a, b) => b ? Math.round(100 * a / b) + '%' : '0%';

// One chosen file, read on this computer. addTo joins it to the report already on the page, so a ChatGPT export and a Claude
// export can be brought together (2026-11-18, D11). Throws with the reason when that one file cannot be read.
async function readOne(f, addTo) {
  // A big export (a ChatGPT one with images is often gigabytes): only its conversations and memories go to Shrugbit, read
  // here in the browser; the rest never leaves the file.
  if (/\\.zip$/i.test(f.name) && f.size > 200 * 1024 * 1024) {
    out.innerHTML = '<div class="card"><p>' + esc(f.name) + ' is ' + fmt(Math.round(f.size / 1048576)) + ' MB. Reading just your conversations from it, here in the browser. Images and other files stay out...</p></div>';
    const s = await slimZip(f);
    if (!s.kept.length) throw new Error('No conversations or memories found in that zip.');
    f = new File([s.blob], f.name.replace(/\\.zip$/i, '') + '-conversations.zip', { type: 'application/zip' });
  }
  const headers = { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(f.name) };
  if (addTo) headers['X-Import-Add-To'] = addTo;
  let r;
  try { r = await fetch('/api/import/preview', { method: 'POST', headers, body: f }); } catch (e) { throw new Error(NO_ANSWER); }
  let j = {};
  try { j = await r.json(); } catch (e) { j = { error: 'unexpected response' }; }
  if (!r.ok) throw new Error(j.error || 'That did not work.');
  return j;
}

// Every chosen file is read, one after the other. A file that cannot be read is named with its reason, and the others still count.
async function sendFiles(list) {
  const files = [...list];
  if (!files.length) return;
  const failed = [];
  let j = null;
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    out.innerHTML = '<div class="card"><p>Reading and sorting on this machine' + (files.length > 1 ? ': file ' + (i + 1) + ' of ' + files.length + ' (' + esc(f.name) + ')' : '') + '...</p></div>';
    try { j = await readOne(f, j ? j.token : null); } catch (e) { failed.push({ name: f.name, reason: e.message }); }
  }
  if (!j) {
    out.innerHTML = '<div class="card"><p class="bad">' + (failed.length === 1 ? esc(failed[0].reason) : 'None of the ' + failed.length + ' files could be read.') + '</p>'
      + (failed.length > 1 ? '<ul>' + failed.map(x => '<li><strong>' + esc(x.name) + '</strong>: ' + esc(x.reason) + '</li>').join('') + '</ul>' : '') + '</div>';
    return;
  }
  token = j.token;
  draw(j.report, { failed });
}

async function preview(req) {
  out.innerHTML = '<div class="card"><p>Reading and sorting on this machine...</p></div>';
  let r;
  try { r = await fetch('/api/import/preview', req); } catch (e) { out.innerHTML = '<div class="card"><p class="bad">' + esc(NO_ANSWER) + '</p></div>'; return; }
  let j = {};
  try { j = await r.json(); } catch (e) { j = { error: 'unexpected response' }; }
  if (!r.ok) { out.innerHTML = '<div class="card"><p class="bad">' + esc(j.error || 'That did not work.') + '</p></div>'; return; }
  token = j.token;
  draw(j.report);
}

async function sendFolder(list) {
  const keep = [...list].filter(f => /\\.(md|markdown|txt)$/i.test(f.name) || /^(conversations|MyActivity)\\.json$/i.test(f.name));
  const skipped = list.length - keep.length;
  let total = 0;
  const files = [];
  for (const f of keep) {
    total += f.size;
    if (total > 32 * 1024 * 1024) { toast('That folder has more than 32 MB of notes. Pick a smaller folder.', true); return; }
    const b = new Uint8Array(await f.arrayBuffer());
    let s = '';
    for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
    files.push({ name: f.webkitRelativePath || f.name, b64: btoa(s) });
  }
  if (!files.length) { toast('No notes found in that folder (looked for .md and .txt files).', true); return; }
  await preview({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ files, skippedByPicker: skipped }) });
}

fileIn.addEventListener('change', () => { const chosen = [...fileIn.files]; fileIn.value = ''; sendFiles(chosen).catch(e => toast(e.message, true)); });
folderIn.addEventListener('change', () => sendFolder(folderIn.files).catch(e => toast(e.message, true)));
const drop = document.getElementById('drop');
drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); sendFiles(e.dataTransfer.files).catch(err => toast(err.message, true)); });
document.getElementById('paste-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = e.target.text.value;
  // An empty box answers in words, never by doing nothing (2026-11-26).
  if (!text.trim()) { toast('Type or paste something first.', true); if (e.target.text && typeof e.target.text.focus === 'function') e.target.text.focus(); return; }
  preview({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) }).catch(err => toast(err.message, true));
});

const POSTURE = { locked: 'private', careful: 'check first', open: 'open' };
const STATE = [
  ['shareable', 'Sorted, shareable only if you allow', 'var(--ok)'],
  ['pending', 'Waiting to be sorted (held back until then)', 'var(--fg3)'],
  ['secret', 'Passwords and keys (never shared)', 'var(--bad)'],
  ['quarantined', 'Instructions aimed at an AI (blocked)', 'var(--warn)'],
  ['dropped', 'Boilerplate (left out)', 'var(--border)'],
];

// What the rules recognised as a password, a key or account details, said as it is (2026-11-18, D6). "None found" is claimed
// nowhere: when nothing matched, the report says only that nothing was recognised, and sends the person to read the locked lines.
const credCount = (r) => (r.credentials ? r.credentials.count : r.spansByState.secret);
function credentialsBlock(r) {
  // A report from before this field existed (or a simulated one) counts only the lines it called passwords or keys.
  const c = r.credentials || { count: r.spansByState.secret, findings: r.secrets };
  const n = c.count;
  if (!n) return '<p class="hint">Nothing that looks like a password or key was recognised. Look through the locked and waiting lines yourself.</p>';
  const head = n === 1 ? '1 line that looks like account details, a password or a key was locked.' : fmt(n) + ' lines that look like account details, passwords or keys were locked.';
  return '<h3>Passwords, keys and account details</h3><p>' + esc(head) + ' They are never shared with an app.' + (n > c.findings.length ? ' The first ' + c.findings.length + ' are listed.' : '') + '</p><ul>' + c.findings.map(x => '<li><strong>' + esc(x.doc) + '</strong>: ' + esc(x.reason) + '</li>').join('') + (n > c.findings.length ? '<li class="hint">and ' + fmt(n - c.findings.length) + ' more</li>' : '') + '</ul><p class="hint">Rules recognise common shapes only. Look through the locked and waiting lines yourself too.</p>';
}

function list(title, items, empty, total) {
  if (!items.length) return '<p class="hint">' + esc(empty) + '</p>';
  const more = total > items.length ? '<li class="hint">and ' + fmt(total - items.length) + ' more</li>' : '';
  return '<h3>' + esc(title) + '</h3><ul>' + items.map(x => '<li><strong>' + esc(x.doc) + '</strong>: ' + esc(x.reason) + '</li>').join('') + more + '</ul>';
}

// The first result screen (2026-11-21): three counts and three example lines, drawn from the report the person is already looking at
// and nothing else. No sentence text is in a report, so an example is a note's title (digit words masked, as the pages mask them) or the
// detector's reason; a secret's line shows only dots and the reason. Drawn in the simple view; the full report sits under "See everything".
const DOTS = '\\u2022\\u2022\\u2022\\u2022\\u2022\\u2022';
const maskWords = (t) => String(t || '').replace(/[^\\s"'()\\[\\]{}<>]*\\d[^\\s"'()\\[\\]{}<>]*/g, DOTS).replace(/\\s+/g, ' ').trim().slice(0, 60);
function resultCounts(r) {
  const area = (locked) => r.bySilo.filter(s => (s.posture === 'locked') === locked).reduce((a, s) => a + s.sentences, 0);
  const secrets = credCount(r);
  // A line that looks like account details is counted as a secret, once: it also sits in an area's count, so it comes out of there
  // (private areas first). Lines no rule placed yet are "waiting", never "private".
  let extra = Math.max(0, secrets - (r.spansByState.secret || 0));
  const lockedRaw = area(true);
  const priv = lockedRaw - Math.min(extra, lockedRaw);
  extra -= lockedRaw - priv;
  const everyday = Math.max(0, area(false) - extra);
  const waiting = r.unsorted ? r.unsorted.sentences : 0;
  return { everyday, priv, waiting, held: priv + waiting, secrets };
}
function resultExamples(r) {
  // A note that holds anything the rules locked is never named: its title could be the very thing that was locked.
  const secretDocs = new Set([].concat(r.secrets, (r.credentials && r.credentials.findings) || []).map(x => x.doc));
  const flagged = new Set([].concat(r.locked, r.injections).map(x => x.doc).concat([...secretDocs]));
  // The lists stop at 25 sentences, so a later note's finding is not in them: the report also names every flagged title (R1-I1). A report from
  // before that field existed, with any list cut short, names no example at all: an unflagged label is never guessed.
  for (const t of r.flaggedTitles || []) flagged.add(t);
  const cut = !r.flaggedTitles && (((r.credentials && r.credentials.count) || 0) > ((r.credentials && r.credentials.findings.length) || 0) || r.secrets.length >= 25 || r.locked.length >= 25 || r.injections.length >= 25);
  const title = cut ? undefined : (r.titles || []).find(t => !flagged.has(t));
  const lines = [];
  if (title && resultCounts(r).everyday > 0) lines.push(['everyday', 'pill-ok', maskWords(title)]);
  if (r.locked.length) lines.push(['private', 'share-private', (secretDocs.has(r.locked[0].doc) ? DOTS : maskWords(r.locked[0].doc) || DOTS) + ': ' + maskWords(r.locked[0].reason)]);
  const c = r.credentials && r.credentials.findings.length ? r.credentials.findings[0] : r.secrets[0];
  if (c) lines.push(['locked', 'pill-bad', DOTS + ' ' + maskWords(c.reason)]);
  return lines;
}
function resultScreen(r, sample) {
  const n = resultCounts(r);
  const tile = (v, label) => '<div class="r-tile"><strong>' + fmt(v) + '</strong><span>' + esc(label) + '</span></div>';
  const ex = resultExamples(r).map(([k, cls, t]) => '<li><span class="pill ' + cls + '">' + esc(k) + '</span> <span class="r-line">' + esc(t) + '</span></li>').join('');
  // Nothing to keep (an empty file, or no words of the person's own): choosing another file is the main button, never Keep (fix-small,
  // e2e 2d831ea IMP-import-empty: "Nothing was imported" sat under a 0/0/0 card whose main button was the Keep button).
  const empty = !sample && !r.docs;
  const go = sample
    ? '<button class="primary" data-action="pick-file">Import my own history</button>'
    : empty ? '<button class="primary" data-action="pick-file">Choose another file</button>'
    : '<button class="primary" data-action="keep">' + KEEP_HERE + '</button>';
  if (empty) return '<div class="card basic" id="result"><h2>Nothing to keep from this file</h2>'
    + '<p>No text written by you was found in it, so nothing was added to your vault.</p>'
    + '<div class="row">' + go + '<button data-action="see-all">See everything</button><button class="link" data-action="cancel">Discard</button></div></div>';
  return '<div class="card basic" id="result"><h2>Here is what your AI history holds</h2>'
    + '<div class="r-tiles">' + tile(n.everyday, 'everyday lines') + tile(n.held, 'kept back for now') + tile(n.secrets, 'secrets locked away') + '</div>'
    + (n.everyday === 0 ? '<p class="hint" id="r-zero">' + (sample ? 'This is a simulated preview, so nothing is sorted or saved. Import your own history to see sorting.' : 'Sorting runs after you press "' + KEEP_HERE + '". Then check held lines on Review. Nothing is shared yet.') + '</p>' : '')
    + '<p class="hint">Kept back: ' + fmt(n.priv) + ' in private areas, ' + fmt(n.waiting) + ' waiting to be sorted. Each line counts once.</p>'
    + (ex ? '<ul class="r-examples">' + ex + '</ul>' : '')
    + '<div class="row">' + go + '<button data-action="see-all">See everything</button>' + (sample ? '' : '<button class="link" data-action="cancel">Discard</button>') + '</div></div>';
}

function draw(r, opts) {
  lastReport = r;
  const sample = opts && opts.sample;
  const saved = r.tokens.imported;
  const sum = Object.values(r.byState).reduce((a, b) => a + b, 0);
  const bar = STATE.map(([k, label, c]) => r.byState[k] ? '<span style="flex:' + r.byState[k] + ';background:' + c + '" title="' + esc(label) + '"></span>' : '').join('');
  const legend = STATE.map(([k, label, c]) => '<div><span class="dot" style="background:' + c + '"></span>' + esc(label) + ': <strong>' + fmt(r.spansByState[k]) + '</strong> ' + (r.spansByState[k] === 1 ? 'sentence' : 'sentences') + '</div>').join('');
  const silos = r.bySilo.map(s => '<tr><td>' + esc(s.label) + '</td><td><span class="pill ' + (s.posture === 'locked' ? 'share-private' : s.posture === 'careful' ? 'share-public' : 'pill-plain') + '">' + esc(POSTURE[s.posture] || s.posture) + '</span></td><td>' + fmt(s.sentences) + '</td><td>' + fmt(s.tokens) + '</td></tr>').join('')
    + (r.unsorted.sentences ? '<tr><td>Not sorted yet</td><td><span class="pill pill-plain">held back</span></td><td>' + fmt(r.unsorted.sentences) + '</td><td>' + fmt(r.unsorted.tokens) + '</td></tr>' : '');
  const dropped = r.dropped.map(d => '<tr><td>' + esc(d.what) + '</td><td>' + fmt(d.tokens) + '</td><td class="muted">' + esc(d.reason) + '</td></tr>').join('');
  // Inside the chosen files: parts that are not your own words (images, account details). Named in the open when there are few.
  const skippedN = Math.max(r.skippedTotal || 0, r.skippedFiles.length);
  const skipped = r.skippedFiles.length ? '<details' + (r.skippedFiles.length <= 5 ? ' open' : '') + '><summary>' + fmt(skippedN) + (skippedN === 1 ? ' file inside your export was left out' : ' files inside your export were left out') + (skippedN > r.skippedFiles.length ? ' (the first ' + r.skippedFiles.length + ' are listed)' : '') + '</summary><ul>' + r.skippedFiles.map(s => '<li><code>' + esc(s.path) + '</code>: ' + esc(s.reason) + '</li>').join('') + '</ul></details>' : '';
  // Chosen files that could not be read at all, each by name and reason (2026-11-18, D11): never a bare count.
  const unread = (r.unread || []).concat((opts && opts.failed) || []);
  const unreadBox = unread.length ? '<div class="notice" role="alert"><b>' + (unread.length === 1 ? '1 file you chose could not be read' : unread.length + ' files you chose could not be read') + ':</b><ul>' + unread.map(u => '<li><strong>' + esc(u.name) + '</strong>: ' + esc(u.reason) + '</li>').join('') + '</ul>Nothing from ' + (unread.length === 1 ? 'it' : 'them') + ' will be saved.</div>' : '';
  // Notes already in the vault with the same source and text: skipped on saving unless the person ticks the box (2026-11-19).
  const dup = r.alreadyInVault || 0;
  const dupBox = dup && !sample ? '<div class="notice" role="status" id="already"><b>' + fmt(dup) + ' of these ' + fmt(r.docs) + (r.docs === 1 ? ' note is' : ' notes are') + ' already in your vault and will be skipped.</b> Importing the same files again adds only what is missing.<label class="check"><input type="checkbox" id="copies"> Import copies of them anyway</label></div>' : '';
  const filesLine = r.files > 1 ? '<p class="hint">' + fmt(r.files) + ' files were read together: ' + esc(r.label) + '.</p>' : '';
  const notes = r.notes.length ? '<div class="notice">' + r.notes.map(esc).join('<br>') + '</div>' : '';
  // What was left out, by name: "AI replies" said of a repeated line of your own was not true (2026-10-03).
  const leftOut = r.dropped.slice().sort((a, b) => b.tokens - a.tokens).slice(0, 3).map(d => d.what).join(', ');
  const summary = 'I ran my ' + r.label + ' through Shrugbit on my own computer. Of ' + fmt(r.tokens.considered) + ' words, ' + pct(r.tokens.dropped, r.tokens.considered) + ' was left out' + (leftOut ? ' (' + leftOut + ')' : '') + '. It recognised ' + credCount(r) + ' ' + (credCount(r) === 1 ? 'line that looks' : 'lines that look') + ' like passwords, keys or account details, and ' + r.spansByState.quarantined + ' hidden instruction(s) aimed at AI. Both are held back. None of it left my machine.';
  // After a sample: say it was simulated data and offer the next steps instead of saving (there is nothing to save).
  const sampleNote = sample ? '<div class="notice" role="status"><b>This was simulated data, so nothing was added to your vault.</b> ' + fmt(sample.conversations) + ' simulated conversations were read on this computer in ' + fmt(sample.ms) + ' ms. Your own history gets the same check, and you see this report before anything is saved.</div>' : '';
  const actions = !sample && !r.docs
    ? '<div class="row"><button class="primary" data-action="pick-file">Choose another file</button><button data-action="cancel">Discard</button></div>'
    : sample
    ? '<div class="row"><button class="primary" data-action="pick-file" id="sample-next">Import my own history</button><button data-action="where">Where do I get my export?</button><a class="btn" href="/">Back to Start</a></div>'
    : '<div class="row"><button class="primary" data-action="distill">Keep only the essentials (recommended)</button><button data-action="commit-share" title="Health, money, identity, beliefs, passwords and anything not sorted yet stay private">Save, and let apps I connect read the everyday parts</button><button data-action="commit"><span class="basic">' + KEEP_HERE + '</span><span class="adv">Save ' + (r.docs === 1 ? 'it' : 'all ' + fmt(r.docs)) + ' as private notes</span></button><button data-action="cancel">Discard</button><button class="adv" data-action="copy">Copy a summary to share</button></div>'
      + '<p class="hint">"Keep only the essentials" suggests a few short lines for your profile and for each AI app you use; you approve each one on the Profile page, and the rest is not saved. <span class="basic">"' + KEEP_HERE + '"</span><span class="adv">"Save ' + (r.docs === 1 ? 'it' : 'all ' + fmt(r.docs)) + ' as private notes"</span> keeps all of it as private notes: no app reads any of it until you choose.</p>'
      + '<p class="hint adv" id="summary">' + esc(summary) + '</p>';
  // The simple view draws the result screen; the full report is folded under "See everything" (advanced draws it directly).
  // Anything the report asks the person to decide (files not read, notes already in the vault) stays drawn in both views.
  // The step numbers belong to the Advanced view, where step 1 is drawn; the simple view never showed a "1." (UX walk 2026-11-26, F4).
  const fullA = '<h2><span class="adv">2. </span>What is in ' + (sample ? 'this simulated ' : 'your ') + esc(r.label) + '</h2>'
    + sampleNote
    + '<p class="lead"><strong>' + fmt(r.docs) + '</strong> ' + (r.docs === 1 ? 'note' : 'notes') + ' in your own words, about <strong>' + fmt(saved) + '</strong> words. Left out: about <strong>' + fmt(r.tokens.dropped) + '</strong> words that you did not write. Read in ' + fmt(r.ms) + ' ms.</p>'
    + filesLine;
  const fullB = '<div class="stack">' + bar + '</div><div class="legend">' + legend + '</div>'
    + '<p class="hint adv">Every word counted (numbers and punctuation count as words): ' + fmt(r.tokens.considered) + ' read = ' + fmt(saved) + ' kept + ' + fmt(r.tokens.dropped) + ' left out' + (r.tokens.considered === saved + r.tokens.dropped ? ' (adds up)' : ' (DOES NOT ADD UP, please report this)') + '. ' + fmt(r.sentences) + ' sentences.</p>'
    + credentialsBlock(r)
    + list('Hidden instructions aimed at an AI', r.injections, 'No line is listed here as an instruction aimed at an AI. A line that looks like one can still be held back for another reason, for example as a secret.', r.injectionsTotal)
    + list('Sensitive details (locked areas: identity, health, money, beliefs)', r.locked, 'No sensitive details found by the rules. The local AI may still find some when it sorts.', r.lockedTotal)
    + (silos ? '<div class="adv"><h3>By area of life</h3><div class="table-wrap"><table><tr><th>Area</th><th>Apps by default</th><th>Sentences</th><th>Words</th></tr>' + silos + '</table></div></div>' : '')
    + (dropped ? '<div class="adv"><h3>Left out, and why</h3><div class="table-wrap"><table><tr><th>What</th><th>Words</th><th>Why</th></tr>' + dropped + '</table></div></div>' : '')
    + skipped
    + '<div class="adv"><h3>Without Shrugbit</h3><p>An AI app you hand this export to reads all of it, about ' + fmt(r.tokens.considered) + ' words, including every password and every hidden instruction. With Shrugbit it reads nothing until you connect it, and then only the areas you pick.</p></div>';
  out.innerHTML = resultScreen(r, sample)
    + '<div class="card" id="full-card">'
    + '<div class="adv" id="full-a">' + fullA + '</div>'
    + unreadBox + dupBox + notes
    + '<div class="adv" id="full-b">' + fullB + '</div>'
    + '<div class="adv" id="full-c">' + actions + '</div>'
    + '</div>';
  handlers.copy = async () => { await navigator.clipboard.writeText(summary); toast('Summary copied. It has counts only, no text from your notes.'); };
}

let lastReport = null;
let afterSave = null;
async function commit(share) {
  if (!token) return;
  const r = lastReport;
  const copiesBox = document.getElementById('copies');
  // The token is spent the moment Save is pressed, so a second press cannot send a second request (2026-11-19, IE-3).
  const spent = token;
  token = null;
  let j;
  try { j = await api('/api/import/commit', { token: spent, share, copies: !!(copiesBox && copiesBox.checked) }); } catch (e) { token = spent; throw e; }
  document.getElementById('note-count').textContent = 'You have ' + fmt(j.total) + ' notes now.';
  // A clear "saved", with the counts (2026-11-18, D11): the person saw the page go back to the start and could not tell it had worked.
  const parts = [];
  if (r) {
    if (r.files > 1) parts.push('from ' + fmt(r.files) + ' files (' + r.label + ')');
    if (credCount(r)) parts.push(fmt(credCount(r)) + (credCount(r) === 1 ? ' line that looks like account details, a password or a key is locked' : ' lines that look like account details, passwords or keys are locked'));
    if (r.unsorted && r.unsorted.sentences) parts.push(fmt(r.unsorted.sentences) + (r.unsorted.sentences === 1 ? ' sentence is' : ' sentences are') + ' waiting to be sorted and stay private until then');
  }
  if (j.skipped) parts.push(fmt(j.skipped) + (j.skipped === 1 ? ' note was' : ' notes were') + ' already in your vault and skipped');
  const saved = (j.share === 'personal'
    ? 'Saved ' + fmt(j.added) + (j.added === 1 ? ' note' : ' notes') + '. Once sorted, an app you connect to every everyday area can read the everyday parts; an app you connect to only some areas waits until you confirm the lines the sorting model placed. Lines still waiting for your yes or no stay private until you answer. Health, money, identity, beliefs, passwords and anything not yet sorted stay private.'
    : 'Saved ' + fmt(j.added) + (j.added === 1 ? ' note' : ' notes') + ', all private.') + (parts.length ? ' ' + parts.join('; ') + '.' : '');
  out.innerHTML = '<div class="card" id="saved" role="status" tabindex="-1"><p class="ok">' + esc(saved) + '</p><p>' + esc(j.sorting) + '</p><div class="row"><a class="btn btn-primary" href="/me">See your notes</a><a class="btn" href="/share">Connect an app</a></div></div>'
    + (j.share === 'personal' ? '<div class="card" id="confirm-card" aria-live="polite"><p class="hint">Sorting...</p></div>' : '')
    + (j.share === 'personal' ? '<div class="card"><h2><span class="adv">3. </span>What Shrugbit suggests</h2><p class="hint">Sentences Shrugbit is not sure enough to file on its own, grouped by its suggestion. Each stays private until you approve it.</p><div id="grid" data-grid aria-live="polite"><p class="hint">Suggestions appear here as sorting finishes.</p></div><div class="row"><button type="button" data-action="grid-again">Check again</button></div></div>' : '');
  toast(saved);
  if (afterSave) { location.href = afterSave; return; }
  const box = document.getElementById('saved');
  if (box) { box.scrollIntoView({ block: 'start' }); box.focus({ preventScroll: true }); }
  if (j.share === 'personal') { pollGrid(); pollConfirm(); }
}
// "Did Shrugbit sort it right?" (D-FIRSTRUN-CONFIRM): once sorting has finished, each everyday area the local model filled, with a
// count and up to two of the person's own lines. One tap per area: "Looks right" files that area's lines as the person's own
// placement; "Let me check" opens the Review page on that area. Locked areas, secrets and lines the sorter is unsure of are never
// offered (the server decides that, not this page). There is no button for every area at once.
let confirmAreas = [];
async function pollConfirm() {
  for (let i = 0; i < 150; i++) {
    let r = null;
    try { r = await api('/api/import/sorted', {}); } catch (e) { r = null; }
    const box = document.getElementById('confirm-card');
    if (!box) return;
    if (r && r.ready) { drawConfirm(r.areas); return; }
    if (r && r.error) { box.innerHTML = '<p class="hint">' + esc(r.error) + '</p>'; return; }
    await new Promise(res => setTimeout(res, 3000));
  }
}
function drawConfirm(areas) {
  confirmAreas = areas;
  const box = document.getElementById('confirm-card');
  if (!box) return;
  if (!areas.length) { box.innerHTML = ''; box.hidden = true; return; }
  // One tap only for an open area, and it says it files every line counted (R4-FR-2); an area that needs care goes line by line (R4-FR-1).
  const lines = (n) => fmt(n) + (n === 1 ? ' line' : ' lines');
  box.innerHTML = '<h2>Did Shrugbit sort it right?</h2><p class="hint">Narrower apps read only what you confirm.</p>'
    + areas.map(a => '<div class="c-area" data-area="' + esc(a.area) + '"><p><b>' + esc(a.label) + '</b> <span class="hint">' + (a.oneTap ? 'All ' + lines(a.count) : lines(a.count) + ', one by one') + '</span></p>'
      + '<ul class="r-examples">' + a.examples.map(t => '<li class="mine">' + esc(t) + '</li>').join('') + '</ul>'
      + '<div class="row">' + (a.oneTap ? '<button class="primary" data-action="confirm-area" data-area="' + esc(a.area) + '">Looks right</button>' : '') + '<a class="btn" href="/tags?area=' + encodeURIComponent(a.area) + '">Let me check</a></div></div>').join('');
}
handlers['confirm-area'] = async (el) => {
  const a = confirmAreas.find(x => x.area === el.dataset.area);
  if (!a) return;
  el.disabled = true;
  try {
    const r = await api('/api/import/confirm-area', { area: a.area, sig: a.sig });
    const row = el.closest ? el.closest('.c-area') : null;
    if (row) row.innerHTML = '<p><b>' + esc(a.label) + '</b>: ' + fmt(r.filed) + (r.filed === 1 ? ' line filed. ' : ' lines filed. ') + '<a href="/tags">Undo</a></p>';
    toast(a.label + ': ' + fmt(r.filed) + (r.filed === 1 ? ' line filed.' : ' lines filed.'));
  } catch (e) { el.disabled = false; toast(e.message, true); }
};
// Sorting runs for a while after a save: the summary is drawn again every few seconds until it stops changing, but never while the
// person has a list open to read and tick (drawing it again would clear their ticks).
async function pollGrid() {
  let last = '', same = 0;
  for (let i = 0; i < 20 && same < 3; i++) {
    if (gridOpen) { await new Promise(r => setTimeout(r, 4000)); continue; }
    await drawGrid('grid', { empty: 'Nothing waits for you yet. Sorting may still be running: press Check again in a moment.' });
    const now = JSON.stringify(gridCols.map(c => [c.id, c.count]));
    same = now === last && now !== '[]' ? same + 1 : 0;
    last = now;
    await new Promise(r => setTimeout(r, 4000));
  }
}
handlers['grid-again'] = () => drawGrid('grid', { empty: 'Nothing waits for you yet.' });
handlers.commit = () => commit('private');
// KEEP_HERE ("Keep it on ..."): the same save as "Save all as private notes" (nothing shared with any app), then the Notes page.
handlers.keep = () => { afterSave = '/me'; return commit('private').finally(() => { afterSave = null; }); };
// "See everything": opens the full report under the result screen. Nothing is hidden for good; this only unfolds it.
handlers['see-all'] = () => { for (const id of ['full-a', 'full-b', 'full-c']) { const e = document.getElementById(id); if (e) showPart(e); } const c = document.getElementById('full-card'); if (c) c.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
handlers['commit-share'] = () => commit('personal');
handlers.distill = async () => {
  await api('/api/import/distill', { token });
  location.href = '/profile#suggestions';
};
handlers.cancel = async () => { await api('/api/import/cancel', {}); token = null; out.innerHTML = ''; toast('Discarded. Nothing was saved.'); };
${GRID_JS}
// After an import: /import#suggestions shows the waiting sentences by suggestion.
if (location.hash === '#suggestions') {
  out.innerHTML = '<div class="card"><h2>What Shrugbit suggests</h2><div id="grid" data-grid aria-live="polite"></div></div>';
  drawGrid('grid', { empty: 'Nothing waits for you. Everything is either sorted or kept private.' });
}
// From the Start page's "Show what was found": the same sample, shown in full here.
if (location.hash === '#sample') handlers.sample(document.getElementById('sample')).catch(err => toast(err.message, true));
// From the Start page's "Paste what ChatGPT remembers about you" (2026-10-27): the text box ready, with the two-line way to
// the list. The same text import as before; nothing new is saved by arriving here.
if (location.hash === '#memory') {
  const help = document.getElementById('memory-help');
  const box = document.getElementById('paste-text');
  if (help) help.hidden = false;
  showPart(document.getElementById('paste-part'));
  if (box) { box.placeholder = 'Paste the memory list here, one fact per line'; box.rows = 8; box.focus(); box.scrollIntoView({ block: 'center' }); }
}
`;
  return page({ title: 'Import', tab: 'import', nonce, body: `<style>${GRID_CSS}${RESULT_CSS}</style>` + body, script });
}
