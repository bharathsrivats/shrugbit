/**
 * The live strip at the top of Start: each time a connected app asks Shrugbit for something,
 * the strip shows it within about half a second: the app's name, what it asked for, and how it ended (allowed, or refused
 * with a red lock).
 *
 * It shows nothing the Apps page does not already show the person: the same access-log lines, told in the same words
 * (access-words.ts), with note titles named only as /me names them. No note text, no values, no search words (the log never
 * keeps them). The page asks its own Shrugbit, through the same owner-only POST route rules as every other call on the
 * page (the browser key or a signed-in session, the page's own Origin, refused while locked). Nothing is kept by the page.
 *
 * Simple view: one quiet line (the newest), which opens to the last five. Advanced view: the last five. With no app
 * activity yet, one short sentence.
 */
import type { AccessEntry } from '../connect/ledger.js';
import { accessWords, type TitleLookup } from './access-words.js';
import { isRehearsal } from '../connect/owner-rehearsal.js';

/** How many lines the strip holds. */
export const LIVE_STRIP_SIZE = 5;
/** How often the page asks for news, in milliseconds. A quiet answer ("nothing new") costs one file look on the server. */
export const LIVE_STRIP_POLL_MS = 500;

/** `ok`: allowed and done. `waiting`: an ask recorded, waiting for the person (never shown as allowed). `refused`: refused. */
export interface LiveEvent { at: string; app: string; sentence: string; result: string; ok: boolean; waiting: boolean; refused: boolean }

/** Lines written by connected apps (not your own downloads, not Guard), newest first. */
export function appEntries(entries: AccessEntry[], max = LIVE_STRIP_SIZE): AccessEntry[] {
  // Not the owner's rehearsal of a connection (owner-rehearsal.ts): that is the owner looking, not an app.
  return entries.filter(e => e.surface !== 'export' && e.surface !== 'guard' && !isRehearsal(e) && e.grantId !== null).slice(0, max);
}

/** The strip's lines, in the Apps page's words. Pure: the caller hands in the log lines and the /me titles. */
export function liveEvents(entries: AccessEntry[], title: TitleLookup): LiveEvent[] {
  return appEntries(entries).map(e => {
    const w = accessWords(e, title);
    const v = (e.vendor ?? '').trim();
    return { at: e.ts, app: v && v !== 'you' ? v.slice(0, 80) : 'An app', sentence: w.sentence, result: w.result, ok: e.outcome === 'ok' && !w.waiting, waiting: !!w.waiting, refused: e.outcome === 'denied' };
  });
}

const CSS = `
.live-strip { margin: 0 0 var(--s-4); padding: var(--s-2) var(--s-3); border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--card); font-size: var(--t-14); line-height: var(--lh-14); }
.live-strip[hidden] { display: none; }
.live-strip .ls-head { display: flex; align-items: center; gap: var(--s-2); color: var(--fg3); font-size: var(--t-12); line-height: var(--lh-12); font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; }
.live-strip .ls-head .ls-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--ok); flex: none; }
.live-strip .ls-toggle { margin-left: auto; text-transform: none; letter-spacing: 0; font-weight: 500; }
.live-strip ul { list-style: none; margin: var(--s-1) 0 0; padding: 0; }
.live-strip li { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: var(--s-1) var(--s-3); align-items: start; padding: var(--s-1) 0; border-top: 1px solid var(--border); }
.live-strip li:first-child { border-top: none; }
.live-strip .ls-what { overflow-wrap: anywhere; color: var(--fg2); }
.live-strip .ls-when { color: var(--fg3); font-size: var(--t-12); white-space: nowrap; }
.live-strip .ls-out { display: inline-flex; align-items: center; gap: 0.3em; font-weight: 600; white-space: nowrap; }
.live-strip .ls-out.ok { color: var(--ok); }
.live-strip .ls-out.bad { color: var(--bad); }
.live-strip .ls-out svg { width: 1em; height: 1em; }
.live-strip .ls-empty { color: var(--fg3); margin: var(--s-1) 0 0; }
.live-strip li.ls-new { animation: ls-in 0.6s ease-out; }
@keyframes ls-in { from { background: var(--card2); opacity: 0.4; } to { background: transparent; opacity: 1; } }
@media (prefers-reduced-motion: reduce) { .live-strip li.ls-new { animation: none; } }
html:not(.adv) .live-strip:not(.open) li:nth-child(n+2) { display: none; }
html:not(.adv) .live-strip .ls-name { display: none; }
html.adv .live-strip .ls-toggle { display: none; }
@media (max-width: 640px) { .live-strip li { grid-template-columns: 1fr; } }
`;

// The page's own script: asks every LIVE_STRIP_POLL_MS while the tab is visible, sends back the version it holds, and draws
// only what came back, as text (never as markup). A refused or failed ask leaves the strip as it was and tries again later.
export const LIVE_STRIP_JS = `
(function () {
  var box = document.getElementById('live-strip'); if (!box) return;
  var list = box.querySelector('ul'); var empty = box.querySelector('.ls-empty'); var tog = box.querySelector('.ls-toggle');
  var held = ''; var seen = {}; var first = true; var busy = false;
  var LOCK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/></svg>';
  function t(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function ago(iso) { var s = Math.round((Date.now() - new Date(iso).getTime()) / 1000); if (!isFinite(s)) return ''; if (s < 10) return 'just now'; if (s < 60) return s + ' s ago'; if (s < 3600) return Math.floor(s / 60) + ' min ago'; var d = new Date(iso); var p = function (n) { return String(n).padStart(2, '0'); }; return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()); }
  function draw(events) {
    box.hidden = false;
    if (!events.length) { list.innerHTML = ''; empty.hidden = false; tog.hidden = true; return; }
    empty.hidden = true; tog.hidden = events.length < 2;
    list.innerHTML = events.map(function (e) {
      var key = e.at + '|' + e.app + '|' + e.sentence; var fresh = !first && !seen[key]; seen[key] = 1;
      var out = e.waiting ? '<span class="pill pill-warn">' + t(e.result) + '</span>' : e.ok ? '<span class="ls-out ok">' + t(e.result) + '</span>' : '<span class="ls-out bad">' + (e.refused ? LOCK : '') + t(e.result) + '</span>';
      return '<li' + (fresh ? ' class="ls-new"' : '') + ' data-outcome="' + (e.waiting ? 'waiting' : e.ok ? 'ok' : e.refused ? 'refused' : 'other') + '"><span class="ls-what">' + t(e.sentence) + '</span><span>' + out + ' <time class="ls-when" datetime="' + t(e.at) + '">' + t(ago(e.at)) + '</time></span></li>';
    }).join('');
    first = false;
  }
  tog.addEventListener('click', function () { var open = box.classList.toggle('open'); tog.textContent = open ? 'Show only the newest' : 'Show the last ${LIVE_STRIP_SIZE}'; tog.setAttribute('aria-expanded', open ? 'true' : 'false'); });
  async function tick() {
    if (busy || document.hidden) return; busy = true;
    try {
      var r = await fetch('/api/live/apps', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ v: held }) });
      if (r.ok) { var j = await r.json(); if (j && !j.same && Array.isArray(j.events)) { held = String(j.v || ''); draw(j.events); } }
    } catch (e) { /* Shrugbit did not answer: keep what is shown and ask again */ }
    finally { busy = false; }
  }
  tick(); setInterval(tick, ${LIVE_STRIP_POLL_MS});
  setInterval(function () { box.querySelectorAll('time.ls-when').forEach(function (el) { el.textContent = ago(el.getAttribute('datetime')); }); }, 15000);
})();
`;

/**
 * The strip as it is drawn on Start: hidden until the first answer, so a locked or failed ask shows nothing at all. Its script
 * is LIVE_STRIP_JS, which goes into the page's one script (every page has exactly one, under the page's nonce).
 */
export function liveStrip(): string {
  return `<style>${CSS}</style>
<section class="live-strip" id="live-strip" aria-label="What apps asked for, live" hidden>
  <div class="ls-head"><span class="ls-dot" aria-hidden="true"></span><span class="ls-name">Apps, live</span><button type="button" class="link ls-toggle" aria-expanded="false" hidden>Show the last ${LIVE_STRIP_SIZE}</button></div>
  <ul aria-live="polite"></ul>
  <p class="ls-empty" hidden>No app has asked yet.</p>
</section>`;
}
