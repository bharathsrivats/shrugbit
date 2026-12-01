/**
 * The command palette (Q7, 2026-11-21): Cmd-K (Ctrl-K elsewhere) on every page, and a quiet Search button in the sidebar. It finds
 * pages, the person's own note titles and a few actions. The titles come from this Shrugbit to this page and stay in the page's
 * memory: never stored, never sent anywhere. A locked vault offers the pages and Unlock only, and asks for no titles.
 *
 * Every action goes through what the page already does: the sidebar's own lock handler (with its confirmation), or a link to the
 * page and the part of it that holds the form. The palette has no route of its own that changes anything.
 */
import type { ContextFile } from '../context/doc.js';

/** The titles the palette may search, with each note's own page. At most 2,000, each at most 120 characters. */
export function paletteNotes(files: Pick<ContextFile, 'id' | 'title'>[], ref: (id: string) => string): Array<{ t: string; href: string }> {
  return files.slice(0, 2000).map(f => ({ t: String(f.title ?? '').slice(0, 120) || 'Untitled note', href: `/note/${encodeURIComponent(ref(f.id))}` }));
}

export interface PalettePage { t: string; href: string; k?: string }

/**
 * Fuzzy match, as page script (one copy, so the test runs the code the page runs). score(q, text) is 0 for no match; higher is
 * better: whole words found as typed rank first, then letters in order, with a bonus for the start of a word and for letters in a row.
 */
export const FUZZY_JS = `
function palOne(q, s) {
  var i = s.indexOf(q);
  if (i >= 0) return 100 + (i === 0 ? 50 : /[\\s\\-\\/(]/.test(s.charAt(i - 1)) ? 30 : 0) - Math.min(i, 20) + q.length * 2;
  var from = 0, sc = 0, run = 0, prev = -2;
  for (var qi = 0; qi < q.length; qi++) {
    var at = s.indexOf(q.charAt(qi), from);
    if (at < 0) return 0;
    if (at === prev + 1) { run++; sc += 5 * run; } else { run = 0; sc += 1; }
    if (at === 0 || /[\\s\\-\\/(]/.test(s.charAt(at - 1))) sc += 8;
    prev = at; from = at + 1;
  }
  return sc;
}
function palScore(q, text) {
  q = String(q || '').toLowerCase().trim();
  var s = String(text || '').toLowerCase();
  if (!q) return 1;
  var words = q.split(/\\s+/), total = 0;
  for (var w = 0; w < words.length; w++) { var x = palOne(words[w], s); if (x <= 0) return 0; total += x; }
  return total;
}`;

const SEARCH_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6"/><path d="m15 15 5 5"/></svg>';

/** The sidebar's way in: quiet, one word, with the shortcut shown beside it (filled in by the page for this computer). */
export const PALETTE_BUTTON = `<button type="button" class="find-btn" data-palette aria-haspopup="dialog" aria-keyshortcuts="Meta+K Control+K" title="Search">${SEARCH_ICON}<span class="find-word">Search</span><kbd class="find-kbd" aria-hidden="true"></kbd></button>`;

export const PALETTE_CSS = `
/* The command palette (src/ui/palette.ts). */
.find-btn { order: -1; display: flex; align-items: center; gap: 0.6rem; width: 100%; min-height: var(--control-md); padding: 0.45rem 0.7rem; border: 1px solid var(--border); border-radius: var(--r-md); background: var(--card); color: var(--fg3); font-size: var(--t-14); line-height: var(--lh-14); font-weight: 500; text-align: left; box-shadow: none; }
.find-btn:hover { background: var(--card2); color: var(--fg2); }
.find-btn svg { width: 17px; height: 17px; flex: none; }
.find-btn .find-word { flex: 1 1 auto; }
.find-kbd { font: inherit; font-size: var(--t-12); line-height: var(--lh-12); color: var(--fg3); padding: 1px 6px; border: 1px solid var(--border); border-radius: var(--r-sm); background: var(--card2); }
.side > .brand { order: -2; }
dialog.pal { position: fixed; inset: 0; margin: 12vh auto auto; width: min(620px, calc(100vw - 2rem)); max-height: min(70vh, 560px); padding: 0; border: 1px solid var(--border); border-radius: var(--radius); background: var(--card); color: var(--fg); box-shadow: var(--lift); overflow: hidden; }
dialog.pal[open] { display: flex; flex-direction: column; animation: pal-in 0.12s ease-out; }
dialog.pal::backdrop { background: rgba(10, 14, 20, 0.38); }
@keyframes pal-in { from { opacity: 0; transform: translateY(-6px); } to { opacity: 1; transform: none; } }
dialog.pal input.pal-q, dialog.pal input.pal-q:focus { display: block; width: 100%; max-width: none; border: none; border-bottom: 1px solid var(--border); border-radius: 0; background: var(--card); box-shadow: none; padding: 1rem 1.1rem; font-size: var(--t-16); line-height: var(--lh-16); outline: none; }
dialog.pal input.pal-q:focus-visible { outline: none; }
.pal-list { list-style: none; overflow-y: auto; padding: 0.35rem; margin: 0; flex: 1 1 auto; }
.pal-opt { display: flex; align-items: center; gap: 0.75rem; min-height: 44px; padding: 0.55rem 0.75rem; border-radius: var(--radius-sm); cursor: pointer; font-size: var(--t-14); line-height: var(--lh-14); }
.pal-opt > .pal-t { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pal-opt > .pal-kind { flex: none; font-size: var(--t-12); line-height: var(--lh-12); color: var(--fg3); }
.pal-opt[aria-selected="true"] { background: var(--accent-soft); color: var(--fg); box-shadow: inset 2px 0 0 var(--accent); }
.pal-none { padding: 1rem 1.1rem; color: var(--fg2); font-size: var(--t-14); line-height: var(--lh-14); }
.pal-foot { margin: 0; padding: 0.5rem 1.1rem; border-top: 1px solid var(--border); color: var(--fg3); font-size: var(--t-12); line-height: var(--lh-12); }
@media (max-width: 900px) {
  .find-btn { order: 0; width: 40px; min-height: 40px; padding: 0; justify-content: center; border-color: transparent; background: none; margin-left: auto; }
  .find-btn .find-word, .find-btn .find-kbd { display: none; }
  .find-btn + .side-end { margin-left: 0.1rem; }
  .side > .brand { order: 0; }
  dialog.pal { margin-top: 0.75rem; max-height: calc(100vh - 7rem); }
  .pal-foot { display: none; }
}
`;

/** The palette's script: the pages it lists, whether the vault is locked (pages and Unlock only, no titles asked for). */
export function paletteScript(pages: PalettePage[], locked: boolean): string {
  return `
${FUZZY_JS}
(function () {
  var LOCKED = ${locked ? 'true' : 'false'};
  var PAGES = ${JSON.stringify(pages).replace(/</g, '\\u003c')};
  function lockNow() { var h = handlers['side-lock']; if (h) Promise.resolve(h(null)).catch(function (e) { toast(e.message, true); }); }
  function unlockNow() { var f = document.querySelector('input[type=password]'); if (f) f.focus(); else location.href = '/'; }
  function connectApp() { var b = document.getElementById('open-sheet'); if (location.pathname === '/share' && b && b.getClientRects().length) b.click(); else go('/share#connect-card'); }
  var ACTIONS = LOCKED ? [{ t: 'Unlock', k: 'open sign in passphrase', run: unlockNow }] : [
    { t: 'Pause all apps and lock', k: 'lock pause stop everything', run: lockNow },
    { t: 'Add to Iron Chest', k: 'secret chest', href: '/chest#add-card' },
    { t: 'Connect an app', k: 'apps connection key', run: connectApp },
    { t: 'Import', k: 'bring history export file', href: '/import' },
    { t: 'Open Review', k: 'needs your ok waiting lines', href: '/tags#review-card' },
    { t: 'Add a note', k: 'new write', href: '/me#add-card' }];
  var notes = null, asked = false, items = [], active = 0, back = null, dlg = null, q = null, list = null, none = null;
  var mac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || '');
  var kbds = document.querySelectorAll('.find-kbd');
  for (var i = 0; i < kbds.length; i++) kbds[i].textContent = mac ? '\\u2318K' : 'Ctrl K';
  function go(href) {
    var u = new URL(href, location.href);
    if (u.pathname === location.pathname && u.hash.length > 1) {
      var el = document.getElementById(u.hash.slice(1));
      if (el && !el.hidden) {
        showPart(el);
        if (typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'center' });
        var f = el.querySelector('input:not([type=hidden]), textarea, select, button');
        if (f && f.getClientRects().length) f.focus(); else { if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1'); el.focus(); }
        return;
      }
    }
    location.href = href;
  }
  function build() {
    dlg = document.createElement('dialog');
    dlg.className = 'pal'; dlg.id = 'pal'; dlg.setAttribute('aria-label', 'Search');
    dlg.innerHTML = '<input class="pal-q" id="pal-q" type="text" role="combobox" aria-expanded="true" aria-controls="pal-list" aria-autocomplete="list" aria-label="Search pages, notes and actions" placeholder="' + (LOCKED ? 'Search pages' : 'Search pages, notes and actions') + '" autocomplete="off" spellcheck="false">'
      + '<ul class="pal-list" id="pal-list" role="listbox" aria-label="Results"></ul><p class="pal-none" id="pal-none" role="status" hidden>Nothing found.</p>'
      + '<p class="pal-foot" aria-hidden="true">Arrows to move, Enter to open, Esc to close</p>';
    document.body.appendChild(dlg);
    q = dlg.querySelector('#pal-q'); list = dlg.querySelector('#pal-list'); none = dlg.querySelector('#pal-none');
    q.addEventListener('input', function () { active = 0; draw(); });
    q.addEventListener('keydown', key);
    dlg.addEventListener('cancel', function (e) { e.preventDefault(); close(true); });
    dlg.addEventListener('click', function (e) { if (e.target === dlg) close(true); });
    list.addEventListener('mousemove', function (e) { var o = e.target.closest('[role=option]'); if (o) { var n = +o.dataset.n; if (n !== active) { active = n; mark(); } } });
    list.addEventListener('mousedown', function (e) { e.preventDefault(); });
    list.addEventListener('click', function (e) { var o = e.target.closest('[role=option]'); if (o) choose(+o.dataset.n); });
  }
  function pick() {
    var text = q.value, out = [];
    function add(arr, kind, base) { for (var i = 0; i < arr.length; i++) { var x = arr[i], s = Math.max(palScore(text, x.t) * 2, palScore(text, x.k || '')); if (s > 0) out.push({ x: x, kind: kind, s: s + base }); } }
    add(ACTIONS, 'Action', 3); add(PAGES, 'Page', 2);
    if (text.trim() && notes) { var nn = []; for (var j = 0; j < notes.length; j++) { var s = palScore(text, notes[j].t); if (s > 0) nn.push({ x: notes[j], kind: 'Note', s: s * 2 }); } nn.sort(function (a, b) { return b.s - a.s; }); out = out.concat(nn.slice(0, 8)); }
    if (text.trim()) out.sort(function (a, b) { return b.s - a.s; });
    return out.slice(0, 40);
  }
  function draw() {
    items = pick();
    if (active >= items.length) active = Math.max(0, items.length - 1);
    list.innerHTML = items.map(function (it, n) { return '<li class="pal-opt" role="option" id="pal-o-' + n + '" data-n="' + n + '" aria-selected="false"><span class="pal-t">' + esc(it.x.t) + '</span><span class="pal-kind">' + it.kind + '</span></li>'; }).join('');
    none.hidden = items.length > 0;
    mark();
  }
  function mark() {
    var opts = list.querySelectorAll('[role=option]');
    for (var i = 0; i < opts.length; i++) opts[i].setAttribute('aria-selected', i === active ? 'true' : 'false');
    if (opts[active]) { q.setAttribute('aria-activedescendant', opts[active].id); if (typeof opts[active].scrollIntoView === 'function') opts[active].scrollIntoView({ block: 'nearest' }); }
    else q.removeAttribute('aria-activedescendant');
  }
  function key(e) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (!items.length) return; active = (active + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length; mark(); }
    else if (e.key === 'Home' && items.length) { e.preventDefault(); active = 0; mark(); }
    else if (e.key === 'End' && items.length) { e.preventDefault(); active = items.length - 1; mark(); }
    else if (e.key === 'Enter') { e.preventDefault(); if (items[active]) choose(active); }
    else if (e.key === 'Escape') { e.preventDefault(); close(true); }
    // The search field is the dialog's only stop: Tab stays in it (the options are chosen with the arrows).
    else if (e.key === 'Tab') { e.preventDefault(); }
  }
  function choose(n) {
    var it = items[n]; if (!it) return;
    close(false);
    if (it.x.run) it.x.run(); else go(it.x.href);
  }
  function loadNotes() {
    if (LOCKED || asked) return; asked = true;
    api('/api/palette/notes', {}).then(function (r) { notes = Array.isArray(r.notes) ? r.notes : []; if (dlg && dlg.open) draw(); }).catch(function () { notes = []; });
  }
  function open() {
    if (!dlg) build();
    if (dlg.open) return;
    back = document.activeElement;
    q.value = ''; active = 0;
    if (typeof dlg.showModal === 'function') dlg.showModal(); else dlg.setAttribute('open', '');
    draw(); q.focus(); loadNotes();
  }
  function close(restore) {
    if (!dlg || !dlg.open) return;
    if (typeof dlg.close === 'function') dlg.close(); else dlg.removeAttribute('open');
    if (restore && back && typeof back.focus === 'function' && document.contains(back)) back.focus();
  }
  document.addEventListener('keydown', function (e) {
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && (e.key === 'k' || e.key === 'K')) { e.preventDefault(); if (dlg && dlg.open) close(true); else open(); }
  });
  document.addEventListener('click', function (e) { var t = e.target, b = t && typeof t.closest === 'function' ? t.closest('[data-palette]') : null; if (b && typeof b.hasAttribute === 'function' && b.hasAttribute('data-palette')) { e.preventDefault(); open(); } });
  window.shrugbitPalette = { open: open, close: close };
})();`;
}
