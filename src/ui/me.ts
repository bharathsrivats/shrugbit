import { KINDS, KIND_LABEL, type ContextFile } from '../context/doc.js';
import { here, onServer } from './where.js';
import { SILOS, SILO_INFO } from '../context/silo.js';
import { DAMAGED_NOTE } from '../context/vault.js';
import type { Proposal } from '../connect/inbox.js';
import os from 'node:os';
import { emptyState, esc, moreMenu, page, levelClass } from './layout.js';
import { RECEIPT_CSS, RECEIPT_JS, receiptCard } from './receipt.js';

function shareSelect(f: ContextFile): string {
  const opt = (v: string, label: string) => `<option value="${v}"${f.shareExplicit && f.share === v ? ' selected' : ''}>${label}</option>`;
  return `<select data-action="set-share" data-id="${esc(f.id)}" aria-label="Sharing level for ${esc(f.title)}">
    ${f.shareExplicit ? '' : '<option value="" selected>Choose sharing...</option>'}
    ${opt('personal', 'Personal')}${opt('public', 'Public')}${opt('private', 'Private')}
  </select>`;
}

/** Sentence counts for one note, from the sentinel. */
export interface SentenceCounts { total: number; locked: number; pending: number; unsure?: number; held?: number; quarantined: number; dropped: number; secret: number; chest?: number; masked?: { title: string; body: string }; /** The note's link code (ref.ts), never its id. */ ref: string }

export interface Insight {
  summary: string;
  topics: string[];
  sensitive: boolean;
  reason: string;
}

function kindSelect(f: ContextFile): string {
  return `<select data-action="set-kind" data-id="${esc(f.id)}" aria-label="Section for ${esc(f.title)}">
    ${KINDS.map(k => `<option value="${k}"${f.kind === k ? ' selected' : ''}>${esc(KIND_LABEL[k])}</option>`).join('')}
  </select>`;
}

function siloSelect(f: ContextFile): string {
  const mine = f.siloBy === 'user' ? f.silo : null;
  return `<select data-action="set-silo" data-id="${esc(f.id)}" aria-label="Area of life for ${esc(f.title)}">
    <option value=""${mine ? '' : ' selected'}>${mine ? 'Auto (undo my choice)' : 'Auto'}</option>
    ${SILOS.map(k => `<option value="${k}"${mine === k ? ' selected' : ''}>${esc(SILO_INFO[k].label)}</option>`).join('')}
  </select>`;
}

function siloBadges(f: ContextFile): string {
  const info = SILO_INFO[f.effectiveSilo];
  const cls = levelClass(info.posture);
  const why = f.siloBy === 'user' ? 'chosen by you'
    : f.detected && f.effectiveSilo === f.detected ? `locked automatically: ${f.detectedReason}`
    : f.siloReason ? f.siloReason : f.silo ? 'sorted by your local AI' : 'not sorted yet';
  return `<span class="pill ${cls}" title="${esc(info.blurb)} (${esc(why)})">${esc(info.label)}</span>`
    + (f.secret ? ' <span class="pill pill-bad" title="Looks like a password, key or card number. It is never shared through any connection.">secret: never shared</span>' : '');
}

function sentenceLine(f: ContextFile, c?: SentenceCounts): string {
  if (!c) return '';
  const parts = [
    c.locked ? `${c.locked} locked` : '', c.unsure ? `${c.unsure} waiting for your OK` : '', c.held ? `${c.held} kept private by you` : '',
    c.pending ? `${c.pending} waiting to be sorted` : '', c.quarantined ? `${c.quarantined} blocked (an instruction to an AI)` : '',
    c.dropped ? `${c.dropped} left out` : '', c.secret ? `${c.secret} secret` : '',
  ].filter(Boolean);
  return `<div class="hint adv">${c.total} sentence${c.total === 1 ? '' : 's'}${parts.length ? `: ${parts.join(', ')}` : ''} · <a href="/note/${encodeURIComponent(c.ref)}">Open note: sentences and who has read it</a></div>`;
}

/**
 * Why some of a note shows as dots, in plain words, on the person's own list (a note held for a piece
 * of an Iron Chest value read only "Untitled note" and dots, with no reason). The lines stay dots: no page shows a secret line.
 */
export function hiddenNote(c: SentenceCounts, titleHidden: boolean): string {
  if (!c.secret) return '';
  const n = c.secret, s = n === 1 ? '' : 's', chest = c.chest ?? 0;
  const why = chest >= n
    ? `${n === 1 ? 'It holds' : 'They hold'} all or part of something you put in your Iron Chest`
    : chest > 0
      ? `${chest} hold${chest === 1 ? 's' : ''} all or part of something in your Iron Chest; the other${n - chest === 1 ? '' : 's'} look${n - chest === 1 ? 's' : ''} like a password or another secret`
      : `${n === 1 ? 'It looks' : 'They look'} like a password or another secret`;
  return `<div class="v-note">${n} sentence${s} shown as dots${titleHidden ? ', and the title with ' + (n === 1 ? 'it' : 'them') : ''}. ${why}, so no app, model or export ever gets ${n === 1 ? 'it' : 'them'}. Open the note to see which line${s}.</div>`;
}

/** The simple view's Remove: a small bin, named for a screen reader by the note it removes. One press, with "Put back" in its place. */
const TRASH_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 7h15"/><path d="M9.5 7V4.5h5V7"/><path d="M6.5 7l1 13h9l1-13"/><path d="M10 11v5.5M14 11v5.5"/></svg>';

function item(raw: ContextFile, insight?: Insight, counts?: SentenceCounts): string {
  // Shown with its secret lines as dots, labels included (a password note's title is the password line).
  const f = counts?.masked ? { ...raw, title: counts.masked.title, body: counts.masked.body } : raw;
  const plain = f.body.replace(/^[ \t]{0,3}#{1,6}[ \t]{1,4}/gm, '');
  const preview = plain.length > 220 ? `${plain.slice(0, 217)}...` : plain;
  const stance = f.stance === 'avoid' ? '<span class="pill pill-plain">avoid</span>' : f.stance === 'more' ? '<span class="pill pill-plain adv">more</span>' : '';
  // In the simple view the sharing choice beside the note already says its level; a note nobody has reviewed keeps its stamp.
  const share = f.shareExplicit
    ? `<span class="pill share-${f.share} adv">${f.share}</span>`
    : '<span class="pill share-private">private, not reviewed</span>';
  return `<li class="v-item" data-kind="${esc(f.kind)}">
    <div class="v-head">${counts ? `<a class="v-title" href="/note/${encodeURIComponent(counts.ref)}">${esc(f.title)}</a>` : `<span class="v-title">${esc(f.title)}</span>`} ${share} ${siloBadges(f)} ${stance}</div>
    ${preview !== f.title ? `<div class="v-body">${esc(preview)}</div>` : ''}
    ${f.warnings.includes(DAMAGED_NOTE) ? '<div class="notice">One note could not be read: its file is damaged. No app gets anything from it. Open the file in a text editor and save it again as UTF-8, or remove it.</div>' : ''}
    ${sentenceLine(f, counts)}
    ${counts ? hiddenNote(counts, f.title !== raw.title) : ''}
    ${insight ? `<div class="v-note adv">Analyst note: ${esc(insight.summary)}${insight.topics.length ? ` <span class="muted">· ${insight.topics.map(esc).join(', ')}</span>` : ''}</div>` : ''}
    ${insight?.sensitive && f.share !== 'private' ? `<div class="notice">Your local analyst thinks this is sensitive${insight.reason ? ` (${esc(insight.reason)})` : ''}, and it is ${esc(f.share)}. <button type="button" data-action="make-private" data-id="${esc(f.id)}">Make private</button></div>` : ''}
    <div class="v-foot"><span class="muted adv">${esc(f.source)}${f.warnings.length ? ` · ${esc(f.warnings.join('; '))}` : ''}</span>
      <span class="v-actions"><label class="mini adv">Area ${siloSelect(f)}</label> <label class="mini adv">Kind ${kindSelect(f)}</label> <label class="mini"><span class="adv">Sharing</span> ${shareSelect(f)}</label> <button class="link adv" data-action="trash" data-id="${esc(f.id)}" aria-label="Remove ${esc(f.title.slice(0, 60))}">Remove</button><button type="button" class="icon-btn basic" data-action="trash" data-id="${esc(f.id)}" aria-label="Remove ${esc(f.title.slice(0, 60))}" title="Remove">${TRASH_ICON}</button></span></div>
  </li>`;
}

/**
 * Where the notes are, for the page: the home folder as "~", so the computer's user name is not printed (a screenshot of the
 * page would carry it); a temporary folder (the practice vault) as plain words. 
 */
export function placeForPage(p: string, home = os.homedir(), tmp = os.tmpdir()): string {
  const under = (dir: string) => !!dir && (p === dir || p.startsWith(dir.endsWith('/') ? dir : dir + '/'));
  // A temporary folder is named first: a person (or a test round) may keep it inside the home folder, and a practice vault there is
  // still a practice vault. Not when the temporary folder is the home folder itself or holds it (then nothing is temporary).
  const tmpIsHomeOrAbove = !!tmp && (home === tmp || home.startsWith(tmp.endsWith('/') ? tmp : tmp + '/'));
  if ((!tmpIsHomeOrAbove && under(tmp)) || p.startsWith('/private/var/folders/') || p.startsWith('/var/folders/')) return 'a temporary folder (this is a practice vault)';
  if (under(home)) return '~' + p.slice(home.replace(/\/$/, '').length);
  return p;
}

export function renderMe(files: ContextFile[], proposals: Proposal[], vaultPath: string, nonce: string, insights: Map<string, Insight> = new Map(), sorting: { running: boolean } = { running: false }, sentences: Map<string, SentenceCounts> = new Map(), encrypted = false, review: { waiting: number; locked: number } = { waiting: 0, locked: 0 }, indexReplaced: string | null = null): string {
  const unreviewed = files.filter(f => !f.shareExplicit).length;
  const groups = KINDS.map(k => {
    const list = files.filter(f => f.kind === k).sort((a, b) => b.priority - a.priority || a.title.localeCompare(b.title, 'en', { sensitivity: 'base' }));
    if (!list.length) return '';
    return `<h3 class="adv" data-count="${k}" data-label="${esc(KIND_LABEL[k])}" data-n="${list.length}">${KIND_LABEL[k]} (${list.length})</h3><ul class="vault">${list.map(f => item(f, insights.get(f.id), sentences.get(f.id))).join('')}</ul>`;
  }).join('');

  const siloCounts = SILOS.map(k => ({ k, n: files.filter(f => f.effectiveSilo === k).length })).filter(x => x.n > 0);
  const unsortedCount = [...sentences.values()].reduce((n, c) => n + c.pending, 0);
  const siloStrip = `<section class="card adv" id="areas">
    <h2>Areas of your life</h2>
    <p class="hint">Every sentence of your notes is sorted into the part of life it is about. The private areas (identity, health, money, beliefs) are left out of every new connection unless you turn them on. A sentence nobody has sorted yet is shared with no app. Your local AI sorts them, can only make things stricter, and you can overrule any sentence.</p>
    <div class="silo-pills">${siloCounts.length ? siloCounts.map(({ k, n }) => {
      const info = SILO_INFO[k];
      return `<span class="pill ${levelClass(info.posture)}" title="${esc(info.blurb)}">${esc(info.label)} ${n}</span>`;
    }).join('') : '<span class="muted">No notes yet.</span>'}</div>
    <div class="row mt-2"><button type="button" data-action="sort-silos"${files.length ? '' : ' disabled'}>${unsortedCount ? `Sort ${unsortedCount} unsorted sentence${unsortedCount === 1 ? '' : 's'} with my local AI` : 'Check my notes again'}</button><span id="sort-progress" class="muted" aria-live="polite"></span></div>
    <div class="bar" id="sort-bar" hidden><span></span></div>
    ${review.waiting ? `<p class="hint" id="review-nudge"><a href="/tags#review">${review.waiting} line${review.waiting === 1 ? '' : 's'} need${review.waiting === 1 ? 's' : ''} your OK</a>${review.locked ? `, ${review.locked} of them put in a private area on a close call: private until you say otherwise` : ''}.</p>` : ''}
  </section>`;

  const inbox = proposals.length ? `<section class="card">
    <h2>Suggested by connected apps (${proposals.length})</h2>
    <p class="hint adv">Apps can suggest memories. Nothing enters your vault until you keep it.</p>
    ${proposals.map(p => p.damaged ? `<div class="proposal">
      <div><b>A suggestion that cannot be read</b></div>
      <div class="v-body">This suggestion is damaged, or came from an app that is not in your list, so it cannot be added. Discard it.</div>
      <div class="row"><button class="link" data-action="reject" data-id="${esc(p.id)}">Discard</button></div>
    </div>` : `<div class="proposal">
      <div><b>${esc(p.vendor)}</b> suggests <span class="pill pill-plain">${esc(p.kind)}</span></div>
      <div class="muted">${((n: number) => `${n} line${n === 1 ? '' : 's'}`)(p.text.split('\n').length)}. Read to the end: the buttons come after it.</div>
      <div class="v-body v-full">${esc(p.text)}</div>
      <div class="row"><button data-action="approve" data-id="${esc(p.id)}" data-share="personal">Keep as personal</button>
      <button data-action="approve" data-id="${esc(p.id)}" data-share="private">Keep private</button>
      <button class="link" data-action="reject" data-id="${esc(p.id)}">Discard</button></div>
    </div>`).join('')}
  </section>` : '';

  const moreHtml = moreMenu([
    { label: 'Import my AI history', href: '/import' },
    { label: 'Paste a list', reveal: '#paste-card' },
    { label: 'Upload files', reveal: '#drop' },
    { label: 'Review what was sorted', href: '/tags#review' },
    { label: 'Sort my notes again', reveal: '#areas' },
    { label: 'Tidy up and Trash', reveal: '#tidy-card', attrs: 'id="more-tidy" hidden' },
    ...(files.length ? [{ label: 'This week in one picture', reveal: '#receipt-part' }] : []),
    { label: 'What apps are told about me', href: '/profile' },
  ]);

  const body = `
<div class="page-head"><div>
<h1>Notes</h1>
<p class="lead basic">Personal notes can be read by apps you connect. Private notes never leave this device, except in a sealed backup you send.</p>
</div><div class="actions basic">${moreHtml}</div></div>
${review.waiting ? `<p class="notice basic"><a href="/tags#review">${review.waiting} line${review.waiting === 1 ? '' : 's'} need${review.waiting === 1 ? 's' : ''} your OK</a></p>` : ''}
<p class="lead adv">What AI apps should know about you, in your words. Saved as ${encrypted ? 'encrypted' : 'plain'} files on ${here()}, in ${(p => (p.startsWith('~') || p.startsWith('/') ? `<code>${esc(p)}</code>` : esc(p)))(placeForPage(vaultPath))}.</p>
${files.length ? `<div class="adv" id="receipt-part">${receiptCard()}</div>` : ''}

<section class="card" id="add-card">
  <h2 class="adv">Add one thing</h2>
  <p class="hint adv">One short statement at a time works best, especially for small local models.</p>
  <form id="quick-add" class="row composer">
    <select name="kind" aria-label="Type" class="adv">
      <option value="about">About me</option>
      <option value="value">I value</option>
      <option value="more">Show me more</option>
      <option value="avoid">I avoid</option>
      <option value="skill">Skill or how-to</option>
      <option value="memory">Memory or lesson</option>
      <option value="note">Note</option>
    </select>
    <input class="grow" type="text" name="text" maxlength="2000" placeholder="e.g. I prefer short answers" aria-label="Statement" required>
    <select name="share" aria-label="Sharing level">
      <option value="personal" selected>Personal</option>
      <option value="public">Public</option>
      <option value="private">Private</option>
    </select>
    <button class="primary" type="submit">Add</button>
  </form>
  <p class="hint adv"><b>Personal</b>: shared only with apps you connect. <b>Public</b>: fine for anyone you connect. <b>Private</b>: never leaves this device, except in a sealed backup you send; used only by the local model.</p>
</section>


<section class="card adv" id="paste-card">
  <h2>Paste</h2>
  <form id="paste">
    <textarea name="text" placeholder="Paste ChatGPT memories, a bio, notes. One item per line works best." aria-label="Pasted text"></textarea>
    <div class="row mt-2">
      <label class="check"><input type="checkbox" name="split" checked> One item per line</label>
      <select name="share" aria-label="Sharing level for pasted items">
        <option value="personal" selected>Personal</option><option value="public">Public</option><option value="private">Private</option>
      </select>
      <button type="submit">Save paste</button>
    </div>
  </form>
</section>

<section class="card drop adv" id="drop">
  <h2>Upload .md files</h2>
  <p class="hint">Skills, notes, memory files, Obsidian or Notion exports. Uploads start <b>private</b> until you choose a sharing level, even if the file says otherwise.</p>
  <div class="row"><button type="button" data-action="pick">Choose files</button><span class="muted">or drop them on this box</span></div>
  <input id="file-input" type="file" multiple accept=".md,.markdown,.txt" hidden>
  <div id="upload-result" class="hint"></div>
</section>

${inbox}

${siloStrip}

<section class="card adv" id="tidy-card" hidden>
  <h2>Tidy up <span class="pill pill-plain" id="tidy-count">0</span></h2>
  <p class="hint">Notes that make your vault bigger without making it more useful to your apps: copies, one-offs that have passed, receipts and tickets, chain messages, and notes with nothing lasting in them. A smaller vault gives your apps sharper context. You decide each one; anything moved to the Trash can be put back below.</p>
  <div id="tidy"></div>
  <div id="trash-list"></div>
</section>

<section class="card" id="notes-card">
  <h2 class="adv">Your vault</h2>
  <p class="hint adv" id="note-count" data-n="${files.length}">${files.length} ${files.length === 1 ? 'note' : 'notes'}.</p>
  ${indexReplaced ? `<div class="notice" role="status" id="index-replaced"><b>Your search index was damaged, so Shrugbit started a new one.</b> Your notes were not touched. The damaged file is kept in your vault folder as <code>${esc(indexReplaced)}</code>, until you remove a note, which deletes it too. Open Ask and press Update to rebuild the index from your notes.</div>` : ''}
  ${unreviewed ? `<div class="notice">${unreviewed} upload${unreviewed === 1 ? '' : 's'} need${unreviewed === 1 ? 's' : ''} a sharing level. Until you choose, ${unreviewed === 1 ? 'it stays' : 'they stay'} private.</div>` : ''}
  ${groups || `<p class="muted adv">Nothing yet. Add a line above, paste your ChatGPT memories, or upload a file.</p><div class="basic">${emptyState('No notes yet', 'Type one above, or bring your AI history from More.')}</div>`}
</section>`;

  const css = `<style nonce="${nonce}">
.vault { list-style: none; }
.silo-pills .pill { margin: 0 var(--s-2) var(--s-2) 0; }
html:not(.adv) #add-card { background: none; border: 0; padding: 0; }
.composer { background: var(--card); border: 1px solid var(--field-border); border-radius: var(--r-lg); padding: var(--s-2); gap: var(--s-2); transition: border-color var(--dur-1), box-shadow var(--dur-1); }
.composer:focus-within { border-color: var(--ring); box-shadow: 0 0 0 3px var(--accent-soft); }
.composer input[name=text] { border: 0; background: none; box-shadow: none; outline: none; min-height: var(--control-lg); }
.composer select { border: 0; background: var(--card2); }
.v-item { padding: var(--s-4) 0; border-bottom: 1px solid var(--border); }
.v-item:last-child { border-bottom: none; }
.v-title { font-weight: 600; font-size: var(--t-16); line-height: var(--lh-16); }
a.v-title { color: var(--fg); text-decoration: underline; text-decoration-color: var(--border); text-underline-offset: 3px; }
a.v-title:hover { text-decoration-color: var(--accent); }
label.mini { font-size: var(--t-12); line-height: var(--lh-12); color: var(--fg3); display: inline-flex; align-items: center; gap: 0.25rem; }
.v-body { color: var(--fg2); font-size: var(--t-14); line-height: var(--lh-14); margin-top: 0.15rem; white-space: pre-wrap; word-break: break-word; }
.v-foot { display: flex; justify-content: space-between; align-items: center; gap: 0.5rem; flex-wrap: wrap; font-size: var(--t-12); line-height: var(--lh-12); margin-top: 0.3rem; }
.v-actions select { font-size: var(--t-12); line-height: var(--lh-12); padding: 0.2rem 0.3rem; }
@media (max-width: 600px) { .v-actions select, .v-actions button { min-height: 32px; } .v-actions { display: flex; flex-wrap: wrap; gap: 0.4rem; } }
.v-undo { display: flex; align-items: center; gap: 0.6rem; flex-wrap: wrap; }
.drop.over { outline: 2px dashed var(--accent); outline-offset: -6px; }
.proposal .v-full { max-height: none; overflow: visible; }
.proposal { border-top: 1px solid var(--border); padding: 0.6rem 0; }
.bar { height: 6px; background: var(--card2); border-radius: 3px; overflow: hidden; margin-top: 0.5rem; }
.bar > span { display: block; height: 100%; background: var(--accent); width: 0; transition: width 0.3s; }
.v-note { font-size: var(--t-13); line-height: var(--lh-13); color: var(--fg2); margin-top: 0.25rem; }
/* The simple view: one line to type into, then the notes, each with its sharing choice and a bin beside it. */
html:not(.adv) #quick-add input[name=text] { font-size: var(--t-16); line-height: var(--lh-16); padding: 0.7rem 0.9rem; }
html:not(.adv) #quick-add button { padding: 0.5rem 1.3rem; font-size: var(--t-16); line-height: var(--lh-16); }
html:not(.adv) .v-item { padding: var(--s-3) 0; }
html:not(.adv) .v-foot { justify-content: flex-end; margin-top: 0; }
html:not(.adv) .v-actions { display: inline-flex; align-items: center; gap: var(--s-2); }
html:not(.adv) .v-actions select { font-size: var(--t-14); line-height: var(--lh-14); padding: 0.45rem 0.6rem; min-height: 40px; }
@media (min-width: 601px) {
  html:not(.adv) .v-item { display: grid; grid-template-columns: minmax(0, 1fr) auto; column-gap: var(--s-4); align-items: start; }
  html:not(.adv) .v-item > * { grid-column: 1; }
  html:not(.adv) .v-item > .v-foot { grid-column: 2; grid-row: 1 / span 3; }
}
</style>`;

  const script = `
// One save per press: a second click (or Enter) while the first save is on its way is ignored, so a quick double click does
// not save the note twice (persona walk 2026-11-18, D8). The button comes back if the save fails.
function once(f, run) {
  if (f.dataset.busy === '1') return;
  f.dataset.busy = '1';
  const btn = f.querySelector('button[type=submit]');
  if (btn) btn.disabled = true;
  run().catch(err => { toast(err.message, true); f.dataset.busy = ''; if (btn) btn.disabled = false; });
}
document.getElementById('quick-add').addEventListener('submit', (e) => {
  e.preventDefault();
  const f = e.target;
  once(f, async () => {
    await api('/api/me/add', { kind: f.kind.value, text: f.text.value, share: f.share.value });
    location.reload();
  });
});
document.getElementById('paste').addEventListener('submit', (e) => {
  e.preventDefault();
  const f = e.target;
  once(f, async () => {
    const r = await api('/api/me/paste', { text: f.text.value, split: f.split.checked, share: f.share.value });
    toast('Saved ' + r.added + ' item' + (r.added === 1 ? '' : 's'));
    setTimeout(() => location.reload(), 600);
  });
});
const input = document.getElementById('file-input');
const drop = document.getElementById('drop');
handlers.pick = () => input.click();
async function upload(fileList) {
  const files = [];
  for (const file of fileList) {
    const buf = new Uint8Array(await file.arrayBuffer());
    let bin = '';
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
    files.push({ name: file.name, b64: btoa(bin) });
  }
  const r = await api('/api/me/upload', { files });
  const out = document.getElementById('upload-result');
  out.innerHTML = 'Added ' + r.added.length + '. ' + (r.rejected.length ? 'Not added: ' + r.rejected.map(x => esc(x.name) + ' (' + esc(x.reason) + ')').join(', ') : '');
  if (r.added.length) setTimeout(() => location.reload(), 1200);
}
input.addEventListener('change', () => upload(input.files).catch(err => toast(err.message, true)));
drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); upload(e.dataTransfer.files).catch(err => toast(err.message, true)); });
// The counts on this page come from the server: reload once, a moment after the last change, so changing several notes in
// a row is not a reload each (the walk-through on 2026-10-02 changed 25 notes and sat through 25 reloads).
let reloadTimer = null;
const reloadSoon = () => { clearTimeout(reloadTimer); reloadTimer = setTimeout(() => location.reload(), 2500); };
handlers['set-share'] = async (el) => {
  if (!el.value) return;
  await api('/api/me/share', { id: el.dataset.id, share: el.value });
  toast('Sharing set to ' + el.value);
  reloadSoon();
};
handlers['set-kind'] = async (el) => {
  await api('/api/me/kind', { id: el.dataset.id, kind: el.value });
  toast('Moved to ' + el.options[el.selectedIndex].text);
  reloadSoon();
};
// Remove is one tap, so its way back is right where the note was: the row becomes "Moved to the Trash" with Put back beside
// it (it had been at the foot of a long page; persona walk 2026-11-18, D13). The page is not reloaded, so the row stays.
handlers.trash = async (el) => {
  const r = await api('/api/me/trash', { id: el.dataset.id });
  const li = el.closest('li');
  if (!r || !r.name || !li) { location.reload(); return; }
  // The counts on the page follow the removal now (they stayed at the old number until a reload).
  const kind = li.dataset && li.dataset.kind;
  const group = kind ? document.querySelector('[data-count=' + kind + ']') : null;
  if (group && group.dataset && group.setAttribute) { const n = Math.max(0, Number(group.dataset.n) - 1); group.setAttribute('data-n', String(n)); group.textContent = group.dataset.label + ' (' + n + ')'; }
  const total = document.getElementById('note-count');
  if (total && total.dataset && total.setAttribute) { const n = Math.max(0, Number(total.dataset.n) - 1); total.setAttribute('data-n', String(n)); total.textContent = n + (n === 1 ? ' note.' : ' notes.'); }
  li.innerHTML = '<div class="v-undo"><span>Moved to the Trash.</span> <button type="button" data-action="untrash" data-name="' + esc(r.name) + '">Put back</button></div>';
  const back = li.querySelector('button');
  if (back) back.focus();
};
handlers['set-silo'] = async (el) => {
  const r = await api('/api/me/silo', { id: el.dataset.id, silo: el.value });
  toast(el.value ? 'Area set to ' + el.options[el.selectedIndex].text : 'Back to automatic');
  reloadSoon();
};
let sortLast = -1, sortSince = Date.now();
async function pollSort() {
  const s = await api('/api/silo/status', {});
  if (s.done !== sortLast) { sortLast = s.done; sortSince = Date.now(); }
  const p = document.getElementById('sort-progress');
  const bar = document.getElementById('sort-bar');
  if (s.running && s.stage === 'index') {
    p.textContent = 'All ' + s.total + ' sentences are sorted. Now updating the search index so your apps can find them; on a large vault this can take a few minutes.';
    bar.hidden = false; bar.firstElementChild.style.width = '100%';
    setTimeout(pollSort, 1500);
  } else if (s.running && s.stage === 'practice') {
    p.textContent = 'Learning your tags: writing practice notes for tag ' + Math.min(s.done + 1, s.total) + ' of ' + s.total + ' on this computer. This happens once for each tag, about half a minute each; nothing is filed meanwhile.';
    bar.hidden = false; bar.firstElementChild.style.width = (s.total ? Math.round(100 * s.done / s.total) : 0) + '%';
    setTimeout(pollSort, 1500);
  } else if (s.running) {
    p.textContent = 'Sorting ' + s.done + ' of ' + s.total + '...' + (Date.now() - sortSince > 15000 ? ' Waiting for the local AI: another app may be using it, or it is still loading.' : '');
    bar.hidden = false; bar.firstElementChild.style.width = (s.total ? Math.round(100 * s.done / s.total) : 0) + '%';
    setTimeout(pollSort, 800);
  } else if (s.error) { p.textContent = ''; bar.hidden = true; toast(s.error, true); }
  else if (s.finished) { location.reload(); }
}
handlers['sort-silos'] = async (el) => { el.disabled = true; await api('/api/silo/start', {}); pollSort(); };
${sorting.running ? 'pollSort();' : ''}
handlers['make-private'] = async (el) => { await api('/api/me/share', { id: el.dataset.id, share: 'private' }); toast('Made private'); setTimeout(() => location.reload(), 500); };
handlers.approve = async (el) => { await api('/api/inbox/approve', { id: el.dataset.id, share: el.dataset.share }); location.reload(); };
handlers.reject = async (el) => { await api('/api/inbox/reject', { id: el.dataset.id }); location.reload(); };
async function loadTidy() {
  const r = await api('/api/tidy/list', {});
  document.getElementById('tidy-card').hidden = !r.items.length && !r.trash.length;
  // The simple view's "More" offers Tidy up only when there is something to tidy or to put back.
  const moreTidy = document.getElementById('more-tidy');
  if (moreTidy) moreTidy.hidden = !r.items.length && !r.trash.length;
  document.getElementById('tidy-count').textContent = String(r.items.length);
  const groups = [['copy', 'Copies'], ['past one-off', 'One-offs that have passed'], ['receipt or ticket', 'Receipts and tickets'], ['chain or spam', 'Chain messages and spam'], ['nothing kept', 'Nothing lasting in them']];
  document.getElementById('tidy').innerHTML = groups.map(([k, label]) => {
    const its = r.items.filter(i => i.kind === k);
    if (!its.length) return '';
    return '<h3>' + label + ' (' + its.length + ')</h3><ul class="vault">' + its.slice(0, 50).map(i => '<li class="v-item"><div class="v-title">' + esc(i.title) + '</div><div class="hint">' + esc(i.why) + '</div>'
      + '<div class="row"><button type="button" data-action="tidy-trash" data-ids="' + esc(i.id) + '">Move to Trash</button> <button type="button" class="link" data-action="tidy-keep" data-keys="' + esc(i.key) + '">Keep</button></div></li>').join('') + '</ul>'
      + (its.length > 1 ? '<div class="row"><button type="button" data-action="tidy-trash" data-ids="' + esc(its.map(i => i.id).join(',')) + '">Move all ' + its.length + ' to Trash</button></div>' : '');
  }).join('');
  document.getElementById('trash-list').innerHTML = r.trash.length ? '<h3>In the Trash</h3><ul class="vault">' + r.trash.map(t => '<li class="v-item">' + esc(t.title) + ' <span class="muted">' + (t.moved ? 'moved ' + esc(new Date(t.moved).toLocaleString()) : '') + '</span> <button type="button" class="link" data-action="untrash" data-name="' + esc(t.name) + '">Put back</button></li>').join('') + '</ul>' : '';
}
handlers['tidy-trash'] = async (el) => { const r = await api('/api/tidy/trash', { ids: el.dataset.ids.split(',') }); toast(r.moved + ' moved to the Trash. You can put them back.'); setTimeout(() => location.reload(), 900); };
handlers['tidy-keep'] = async (el) => { await api('/api/tidy/keep', { keys: el.dataset.keys.split(',') }); toast('Kept. It will not be suggested again.'); await loadTidy(); };
handlers.untrash = async (el) => { await api('/api/trash/restore', { name: el.dataset.name }); toast('Put back.'); setTimeout(() => location.reload(), 900); };
loadTidy();
`;
  return page({ title: 'Notes', tab: 'me', body: `<style>${RECEIPT_CSS}</style>` + css + body, script: script + RECEIPT_JS, nonce });
}
