/**
 * The front door. The moment people understand Shrugbit is seeing what their AI history holds, so the first screen offers
 * exactly that: bring your export, or try a simulated one in one click, and get a card of what it found (counts only).
 * The five-click tour is one link away. Nothing on this page saves anything; saving happens on the Import page, after
 * the person has seen the report.
 */
import { actionRow, decisionsDamagedCard, esc, page, when } from './layout.js';
import { RECEIPT_JS } from './receipt.js';
import { EMBED_PULL, NOTES_PULL, type Check } from '../doctor.js';

import { SEAL_CSS, SEAL_JS, SEAL_SLOT } from './seal.js';
import { LIVE_STRIP_JS, liveStrip } from './live-strip.js';
import { here } from './where.js';
/** The last "Check Shrugbit yourself" run on this computer (counts only), as the server keeps it. */
export interface LastCheck { at: string; counts: { PASS: number; ATTENTION: number; FAIL: number } }

/**
 * What the Start page knows about the sorter: the doctor's model lines from one look at the model server,
 * 'unknown' when that look did not answer in time, or undefined when the server did not look (a page rendered without it).
 */
export type SorterState = Check[] | 'unknown' | undefined;

/** Whether sorting can run: the model server answers and the small sorting model (or a language model) is installed. */
export function sorterReady(s: SorterState): boolean {
  if (!s || s === 'unknown') return false;
  const by = (name: RegExp) => s.find(c => name.test(c.name));
  return !!by(/Ollama/)?.ok && (!!by(/Embedding/)?.ok || !!by(/Language/)?.ok);
}

/** The doctor's "Run: <command> (note)" line as a command and its note, for the page to show as such. */
function command(fix: string | undefined): { cmd: string; note: string } | null {
  const m = fix && /^Run: (\S.*?)\s{2,}\((.*)\)$/.exec(fix);
  return m ? { cmd: m[1], note: m[2] } : null;
}

/**
 * The sorter, said plainly on Start: one card when sorting cannot run (Ollama not running, or no model
 * installed), with the doctor's lines in plain words and the exact command or link; nothing when it is ready, and nothing
 * when the page was rendered without a look. 
 */
function sorterCard(s: SorterState): string {
  if (s === undefined || sorterReady(s)) return '';
  const lines: string[] = [];
  if (s === 'unknown') {
    lines.push('<li><b>Local AI (Ollama):</b> did not answer in time. If it is not installed, get it from <a href="https://ollama.com" rel="noopener">ollama.com</a> and open it; if it is open, it may be loading a model: try this page again in a moment.</li>');
  } else {
    const ollama = s.find(c => /Ollama/.test(c.name));
    const embed = s.find(c => /Embedding/.test(c.name));
    const notes = s.find(c => /Language/.test(c.name));
    if (ollama && !ollama.ok) lines.push(`<li><b>Local AI (Ollama):</b> not running (${esc(ollama.detail.replace(/^.*?: /, ''))}). Install it from <a href="https://ollama.com" rel="noopener">ollama.com</a> and open it. Shrugbit works without it (notes, Iron Chest, sharing), but sorting, search by meaning and answers need it.</li>`);
    if (ollama?.ok && embed && !embed.ok) {
      const c = command(embed.fix) ?? { cmd: EMBED_PULL, note: 'about 340 MB' };
      lines.push(`<li><b>The sorting model:</b> none installed. In Terminal: <code>${esc(c.cmd)}</code> (${esc(c.note)}).${notes?.ok ? ' Until it is there, your language model sorts alone, which is slower.' : ''}</li>`);
    }
    if (ollama?.ok && notes && !notes.ok) {
      const c = command(notes.fix) ?? { cmd: NOTES_PULL, note: 'about 4 GB' };
      lines.push(`<li><b>A language model</b> is needed only for answers and drafts, not for sorting: <code>${esc(c.cmd)}</code> (${esc(c.note)}).</li>`);
    }
  }
  return `
<div class="card" id="sorter-card" data-sorter="${s === 'unknown' ? 'unknown' : 'missing'}">
  <h2>One step left: the local model</h2>
  <p>It runs only on ${here()}. Until it is in, lines still waiting to be sorted are shared with no app.</p>
  <ul class="plain-list">${lines.join('')}</ul>
  <p class="hint adv" style="margin:0">Shrugbit looks again every few minutes on its own; nothing to restart.</p>
</div>`;
}

/** How old a check may be before the Start page offers to run it again. Nothing runs by itself. */
export const CHECK_STALE_DAYS = 7;

/**
 * The Start page's line about "Check Shrugbit yourself": the result and date of the last run, and a button to run
 * the seven checks when there was none or it is more than seven days old. Only the person's click runs them.
 */
function lastCheckCard(last: LastCheck | null | undefined, now: number): string {
  const counts = (c: LastCheck['counts']) => `${c.PASS} PASS, ${c.ATTENTION} ATTENTION, ${c.FAIL} FAIL`;
  const run = (label: string) => `<button type="button" class="primary" data-action="run-checks-start" id="run-checks">${label}</button>`;
  let line: string;
  let actions: string;
  if (!last) {
    line = 'Shrugbit has not been checked on this computer yet. Seven checks run here when you click: nothing leaves this computer and nothing in your vault changes.';
    actions = run('Run the checks now');
  } else {
    const days = Math.max(0, Math.floor((now - Date.parse(last.at)) / 86_400_000));
    const ago = days === 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
    const stale = days > CHECK_STALE_DAYS;
    line = `Last checked ${ago} (${when(last.at, false)}): ${counts(last.counts)}.${stale ? ' That was more than a week ago: run the checks again to see Shrugbit as it is today.' : ''}`;
    actions = stale ? `${run('Run the checks again')}<a class="btn" href="/check">See the checks</a>` : '<a class="btn" href="/check">See the checks</a>';
  }
  return `
<div class="adv"><div class="card" id="last-check" data-stale="${!last || (Date.parse(last.at) < now - CHECK_STALE_DAYS * 86_400_000) ? '1' : '0'}">
  <h2>Check Shrugbit yourself</h2>
  <p id="check-line">${line}</p>
  <div class="row" id="check-actions">${actions}</div>
</div></div>`;
}

// The page sent is one for both views, drawn in the Advanced order. In the simple view the day's seal follows the way in and the
// live strip follows the apps, so those two are moved there: what is seen and what Tab reaches stay in one order.
const ORDER_JS = `
(function () {
  try {
    var top = document.querySelector('.start-top'), live = document.getElementById('live-strip'), apps = document.getElementById('home-apps');
    var seal = top && top.querySelector(':scope > .today'), strip = live, after = apps;
    var arrange = function () {
      var simple = !document.documentElement.classList.contains('adv');
      if (seal) { if (simple) top.appendChild(seal); else top.insertBefore(seal, top.firstChild); }
      if (strip && after) { if (simple) after.after(strip); else top.before(strip); }
    };
    arrange();
    document.addEventListener('change', function (e) { var b = e && e.target; if (b && b.hasAttribute && b.hasAttribute('data-adv-switch')) arrange(); });
  } catch (e) { /* the page keeps the order it was sent in */ }
})();`;

export function renderWelcome(opts: { notes: number; lastCheck?: LastCheck | null; now?: number; sorter?: SorterState; decisionsDamaged?: string | null }, nonce: string): string {
  const body = `
${decisionsDamagedCard(opts.decisionsDamaged)}
${liveStrip()}
<style>
${SEAL_CSS}
.plain-list { padding-left: 1.2rem; display: grid; gap: 0.35rem; font-size: var(--t-14); line-height: var(--lh-14); color: var(--fg2); margin: 0.4rem 0 0.6rem; }
.plain-list code { font-size: 0.85em; }
.hero { display: grid; grid-template-columns: minmax(0, 1.15fr) minmax(0, 0.85fr); gap: 1.6rem; align-items: center; margin: 0.4rem 0 1.6rem; }
.hero h1 { font-size: var(--t-40); line-height: var(--lh-40); letter-spacing: -0.028em; }
.hero h1 em { font-style: normal; color: var(--accent-ink); }
.hero p { font-size: var(--t-16); line-height: var(--lh-16); color: var(--fg2); margin-top: 0.8rem; }
.art { position: relative; padding: 1rem; border-radius: var(--radius); border: 1px solid var(--border); background: var(--card2); }
.art .cap { font-size: var(--t-12); line-height: var(--lh-12); font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: var(--fg3); margin: 0 0 0.6rem 0.2rem; }
.art .row-f { display: flex; align-items: center; gap: 0.65rem; padding: 0.6rem 0.7rem; border-radius: var(--radius-sm); background: var(--card); border: 1px solid var(--border); margin-bottom: 0.45rem; font-size: var(--t-14); line-height: var(--lh-14); }
.art .row-f b { font-weight: 600; }
.art .row-f .pill { margin-left: auto; text-transform: none; letter-spacing: 0; font-size: var(--t-12); white-space: normal; text-align: center; max-width: 8.5rem; line-height: var(--lh-12); padding: 3px 8px; }
.art .ico { width: 30px; height: 30px; border-radius: 9px; display: grid; place-items: center; flex: none; }
.art .ico svg { width: 17px; height: 17px; }
.art .foot { font-size: var(--t-12); line-height: var(--lh-12); color: var(--fg3); margin: 0.6rem 0.2rem 0; }
.doors { display: grid; grid-template-columns: 1.25fr 1fr 1fr; gap: 0.9rem; margin-bottom: 1rem; }
.door { display: flex; flex-direction: column; gap: 0.5rem; }
.door .big { font-size: var(--t-16); line-height: var(--lh-16); padding: 0.5rem 1.1rem; align-self: flex-start; }
.door ol { padding-left: 1.2rem; color: var(--fg2); font-size: var(--t-14); line-height: var(--lh-14); display: grid; gap: 0.15rem; }
.parts { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 0.6rem; margin-top: 0.5rem; }
.part { display: flex; flex-direction: column; gap: 0.25rem; background: var(--card2); border-radius: var(--radius-sm); padding: 0.75rem 0.8rem; color: var(--fg2); font-size: var(--t-13); line-height: var(--lh-13); text-decoration: none; }
.part b { color: var(--fg); font-size: var(--t-16); line-height: var(--lh-16); }
.part:hover b, .part:focus-visible b { text-decoration: underline; }
.found { display: grid; grid-template-columns: repeat(4, 1fr); gap: 0.6rem; margin: 0.6rem 0; }
.found > div { background: var(--card2); border-radius: var(--radius-sm); padding: 0.6rem 0.7rem; font-size: var(--t-12); line-height: var(--lh-12); color: var(--fg2); }
.found b { display: block; font-size: var(--t-20); line-height: var(--lh-20); color: var(--fg); letter-spacing: -0.02em; }
.card-img { width: 100%; height: auto; border-radius: var(--radius); border: 1px solid var(--border); display: block; margin-top: 0.6rem; }
@media (max-width: 980px) { .hero { grid-template-columns: 1fr; } .art { display: none; } }
@media (max-width: 980px) { .doors { grid-template-columns: 1fr 1fr; } .doors .door:first-child { grid-column: 1 / -1; } }
@media (max-width: 980px) { .parts { grid-template-columns: 1fr 1fr; } }
@media (max-width: 640px) { .doors, .parts { grid-template-columns: 1fr; } .found { grid-template-columns: repeat(2, 1fr); } .hero h1 { font-size: var(--t-28); line-height: var(--lh-28); } }
.home-apps { margin: var(--s-6) 0 0; }
.home-head { display: flex; align-items: center; justify-content: space-between; gap: var(--s-3); flex-wrap: wrap; margin: 0 0 var(--s-3); }
.home-head h2 { margin: 0; }
.home-head .btn { min-height: var(--control-sm); padding: 0.2rem 0.9rem; }
.home-apps .glance { margin: 0; }
.home-line { margin: 0 0 var(--s-2); }
.home-more { margin: 0; }
.today { box-shadow: var(--shadow); border-radius: var(--r-lg); }
/* The simple view leads with the line and its one action; the day's seal is a compact, crisp mark beside its sentence; the feed of app reads comes after. */
html:not(.adv) .container:has(> .start-top) { display: flex; flex-direction: column; }
html:not(.adv) .container:has(> .start-top) > .live-strip { order: 2; margin-top: var(--s-4); }
html:not(.adv) .container:has(> .start-top) > .home-apps { order: 1; }
html:not(.adv) .container:has(> .start-top) > #result { order: 3; }
html:not(.adv) .container:has(> .start-top) > footer { order: 9; }
html:not(.adv) .start-top .today { grid-template-columns: 64px minmax(0, 1fr); gap: var(--s-4); padding: var(--s-3) var(--s-4); }
html:not(.adv) .start-top .seal-wrap { width: 64px; height: 64px; }
html:not(.adv) .start-top .seal-svg path { stroke-width: 2.2; opacity: 1; }
html:not(.adv) .start-top .seal-svg circle { stroke-width: 1.6; opacity: 1; }
/* The simple view: the one line, one sentence, one way in; the day's seal under it with its sentence only. */
html:not(.adv) .start-top { display: flex; flex-direction: column; }
html:not(.adv) .start-top .hero { order: 1; grid-template-columns: 1fr; margin: var(--s-4) 0 var(--s-5); }
html:not(.adv) .start-top .actions { order: 2; }
html:not(.adv) .start-top [data-sorter] { order: 1; }
html:not(.adv) .start-top .today { order: 3; margin-top: var(--s-4); }
/* A block drawn behind a closed line keeps its place in the order (fold.ts). */
html:not(.adv) .start-top > .fold:has([data-sorter]) { order: 1; }
html:not(.adv) .start-top > .fold:has([data-sorter]) { margin-bottom: var(--s-3); }
html:not(.adv) .start-top .today-h { margin: 0; font-size: var(--t-20); line-height: var(--lh-20); }
</style>
<div class="start-top">
${SEAL_SLOT}
<div class="hero">
  <div>
    <h1>Keep what AI apps know about you <em>on this computer.</em></h1>
    <p class="basic hero-sub">See what your AI history holds, then choose what each app may read.</p>
    <p class="adv">Scan your ChatGPT or Claude history, guard the tools Claude Desktop uses, and choose what each app may read.</p>
  </div>
  <div class="art adv" role="group" aria-label="An example of what an import finds">
    <p class="cap">Example: what an import finds</p>
    <div class="row-f"><span class="ico" style="background:var(--bad-bg);color:var(--bad)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/></svg></span><span><b>3 secrets</b><br><span class="muted">a password, an API key, a card</span></span><span class="pill pill-bad">Never shared</span></div>
    <div class="row-f"><span class="ico" style="background:var(--warn-bg);color:var(--warn)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/></svg></span><span><b>5 private details</b><br><span class="muted">health, money, where you live</span></span><span class="pill pill-plain">Private until you allow</span></div>
    <div class="row-f"><span class="ico" style="background:var(--pub-bg);color:var(--pub)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3 21 19H3z"/><path d="M12 10v4M12 16.8v.2"/></svg></span><span><b>1 hidden instruction</b><br><span class="muted">pasted text telling an AI what to do</span></span><span class="pill pill-plain">Blocked: tries to steer an AI</span></div>
    <div class="row-f"><span class="ico" style="background:var(--ok-bg);color:var(--ok)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5.5h16v10.5H10l-6 4z"/></svg></span><span><b>12 AI replies</b><br><span class="muted">not your words, set aside</span></span><span class="pill pill-ok">Left out: the AI's words, not yours</span></div>
    <p class="foot">Found on this computer, in a simulated history. Nothing was uploaded.</p>
  </div>
</div>
${sorterCard(opts.sorter)}
${actionRow('<a class="btn btn-primary" href="/import">Bring my AI history</a><a class="btn" href="/import#memory">Paste what ChatGPT remembers</a>', [
    ...(opts.notes ? [{ label: `Open my ${opts.notes} ${opts.notes === 1 ? 'note' : 'notes'}`, href: '/me' }] : []),
    { label: 'Try it with sample notes', action: 'sample' },
    { label: 'Take the five-click tour', href: '/tour' },
    { label: 'Check Shrugbit yourself', reveal: '#last-check' },
  ])}
</div>

<section class="home-apps basic" id="home-apps" aria-labelledby="home-apps-h" hidden>
  <div class="home-head"><h2 id="home-apps-h">Apps</h2><a class="btn" href="/share">Manage apps</a></div>
  <p class="home-line" id="home-line"></p>
  <details class="explain home-more"><summary>More</summary><div id="home-glance"></div></details>
</section>

<div class="doors adv">
  <div class="card door">
    <h2>Bring your history</h2>
    <ol>
      <li>ChatGPT: Settings, Data controls, Export data. Gemini: Google Takeout. Claude: Settings, Privacy, Export.</li>
      <li>You get an email with a download. Keep the file as it is (a .zip is fine).</li>
      <li>Open it here. You see the report before anything is saved.</li>
    </ol>
    <a class="btn btn-primary big" href="/import">Open my export</a>
  </div>
  <div class="card door" id="memory-door">
    <h2>Paste what ChatGPT remembers about you</h2>
    <ol>
      <li>In ChatGPT: Settings, Personalization, Memory, Manage. Copy the list.</li>
      <li>Paste it here. Real personal data in two minutes, with no export to wait for.</li>
    </ol>
    <a class="btn btn-primary big" href="/import#memory" id="paste-memory">Paste the list</a>
  </div>
  <div class="card door">
    <h2>No export at hand?</h2>
    <p class="hint" style="margin:0">Try a simulated ChatGPT history, with the kinds of things real ones hold. Nothing is saved.</p>
    <button type="button" class="big" data-action="sample">Try a sample history</button>
    <p class="hint" style="margin:0">Or <a href="/tour">take the five-click tour</a>${opts.notes ? `, or go to <a href="/me">your ${opts.notes} ${opts.notes === 1 ? 'note' : 'notes'}</a>` : ''}.</p>
  </div>
</div>
<div class="adv"><div class="card" id="parts">
  <h2>Everything Shrugbit does here</h2>
  <div class="parts">
    <a class="part" href="/guard"><b>Guard</b><span>Stands in front of the tools Claude Desktop and Cursor use: what your AI reads, and where it may send.</span></a>
    <a class="part" href="/chest"><b>Iron Chest</b><span>A passport number, a diagnosis, a password: stopped in every form Shrugbit knows, both ways.</span></a>
    <a class="part" href="/verify"><b>Prove it without showing it</b><span>A shop asks &ldquo;21 or older?&rdquo; and gets a yes it can check, never your birthday.</span></a>
    <a class="part" href="/wishlist"><b>Shop without being the product</b><span>Say what you want; offers come to you; sellers never learn who you are.</span></a>
  </div>
</div></div>
${lastCheckCard(opts.lastCheck, opts.now ?? Date.now())}

<div class="card" id="result" hidden>
  <h2 id="result-title">What it held</h2>
  <div class="found" id="found"></div>
  <p class="hint" id="result-detail"></p>
  <div class="row"><a class="btn btn-primary" href="/import#sample" id="show-found">Show what was found</a><a class="btn" href="/import">Import my own history</a><button type="button" data-action="card-save">Save the card</button><button type="button" data-action="card-copy">Copy the card</button></div>
  <img class="card-img" id="card-img" alt="A card with counts of what the history held" width="1200" height="630">
</div>`;

  const script = `
function cardPng() { return receiptPng('/import-card.svg'); }
handlers.sample = async (el) => {
  el.disabled = true; el.textContent = 'Reading it on this computer...';
  try {
    const r = await api('/api/import/sample', {});
    const f = document.getElementById('found');
    const cell = (n, one, many) => '<div><b>' + n + '</b>' + esc(n === 1 ? one : many) + '</div>';
    f.innerHTML = cell(r.secrets, 'secret held back', 'secrets held back') + cell(r.privateDetails, 'private detail, private until you allow', 'private details, private until you allow') + cell(r.instructions, 'hidden instruction blocked', 'hidden instructions blocked') + cell(r.aiReplies, 'AI reply set aside', 'AI replies set aside');
    document.getElementById('result-title').textContent = 'What this simulated history held';
    document.getElementById('result-detail').textContent = 'This was simulated data, so nothing was added to your vault. ' + r.conversations + ' conversations were read on this computer in ' + r.ms + ' ms. Your own history gets the same check, and you see the report before anything is kept.';
    document.getElementById('card-img').src = '/import-card.svg?t=' + Date.now();
    const box = document.getElementById('result'); box.hidden = false; box.scrollIntoView({ behavior: 'smooth', block: 'start' });
    document.getElementById('show-found').focus({ preventScroll: true });
  } finally { el.disabled = false; el.textContent = 'Try a sample history'; }
};
handlers['card-save'] = async () => {
  const blob = await cardPng();
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'shrugbit-what-my-history-held.png'; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toast('Saved. It holds counts only.');
};
handlers['run-checks-start'] = async (el) => {
  el.disabled = true; el.textContent = 'Checking on this computer...';
  try {
    const r = await api('/api/selftest', {});
    document.getElementById('check-line').textContent = 'Checked just now: ' + r.counts.PASS + ' PASS, ' + r.counts.ATTENTION + ' ATTENTION, ' + r.counts.FAIL + ' FAIL.';
    document.getElementById('check-actions').innerHTML = '<a class="btn" href="/check">See the checks</a>';
    document.getElementById('last-check').dataset.stale = '0';
  } catch (err) { el.disabled = false; el.textContent = 'Run the checks now'; throw err; }
};
// What each connected app can read now: the tiles the Apps page builds from its own list, read from that page (same owner-only
// page, nothing new asked of Shrugbit). Shown only when there is a tile or a lane connection to count; if the page cannot be read, this part stays undrawn.
(async () => {
  try {
    const box = document.getElementById('home-apps');
    const into = document.getElementById('home-glance');
    if (!box || !into) return;
    const r = await fetch('/share', { headers: { Accept: 'text/html' } });
    if (!r.ok) return;
    const doc = new DOMParser().parseFromString(await r.text(), 'text/html');
    const t = doc.getElementById('apps-glance');
    const g = t && t.content ? t.content.querySelector('.glance') : null;
    const lanes = t && t.content ? t.content.querySelector('.glance-lanes') : null;
    const tiles = g && g.children.length ? g : null;
    if (!tiles && !lanes) return;
    if (tiles) into.appendChild(document.importNode(tiles, true));
    if (lanes) into.appendChild(document.importNode(lanes, true));
    into.querySelectorAll('time[datetime]').forEach(x => { x.title = x.getAttribute('datetime'); x.textContent = x.dataset.day === '1' ? localDay(x.getAttribute('datetime')) : localTime(x.getAttribute('datetime'), x.dataset.secs === '1'); });
    box.hidden = false;
    // What each app can see is said in a visible line, not only inside the closed "More" (2026-12-13): the app and its reach.
    const line = document.getElementById('home-line');
    if (line && tiles) {
      const all = Array.from(tiles.querySelectorAll('.glance-app')).map(a => { const t = (a.querySelector('.glance-row.can') || a).textContent; const m = /(\\d+) of (\\d+) areas/.exec(t); const k = /(\\d+) of your tags/.exec(t); const name = a.querySelector('.glance-name').textContent; return name + (m ? ' sees ' + m[1] + ' of ' + m[2] + ' areas' : k ? ' sees ' + k[1] + ' tags' : /Answers only/.test(t) ? ' gets answers only' : ' sees nothing now'); });
      line.textContent = all.slice(0, 2).join('; ') + (all.length > 2 ? '; +' + (all.length - 2) + ' more' : '') + '.';
    } else if (line) line.textContent = 'Apps connect through lanes.';
  } catch (e) { /* the Apps page still shows them */ }
})();
handlers['card-copy'] = async () => {
  if (!navigator.clipboard || !window.ClipboardItem) throw new Error('This browser cannot copy images; use Save the card.');
  // The copy starts inside the click (Safari refuses one that starts after the picture is drawn), and always ends in a message.
  await copyPng(cardPng(), 'Save the card');
  toast('Copied. It holds counts only.');
};
`;
  return page({ title: 'Start here', tab: 'start', body, script: RECEIPT_JS + SEAL_JS + LIVE_STRIP_JS + script + ORDER_JS, nonce });
}

export { esc };
