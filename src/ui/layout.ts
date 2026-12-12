import { FOLDS, foldPage } from './fold.js';
import { onServer } from './where.js';
import { LIGHT, DARK, cssVars, typeVars, shapeVars } from './tokens.js';
import { DOCS, LEARN } from './docs-list.js';
import { ROSETTE_CSS } from './rosette.js';
import { REGAL_ROOT, REGAL_CSS, laurel } from './regal.js';
import { PALETTE_BUTTON, PALETTE_CSS, paletteScript, type PalettePage } from './palette.js';

/**
 * A moment in a page. The server writes it in UTC, so a page reads the same in every time zone (the determinism check
 * needs that), and the page's script shows it in the viewer's own time; on a server far away that is the only right
 * one. 
 */
export function when(iso: string, secs = true): string {
  return `<time datetime="${esc(iso)}"${secs ? ' data-secs="1"' : ''}>${esc(iso.slice(0, secs ? 19 : 16).replace('T', ' '))} UTC</time>`;
}

/**
 * A day in a page (an expiry, a "since"): written from the exact moment, shown by the page as the viewer's own date. A bare
 * UTC date is the wrong day for part of every evening west of Greenwich and every morning east of it.
 */
export function day(iso: string): string {
  return `<time datetime="${esc(iso)}" data-day="1">${esc(iso.slice(0, 10))}</time>`;
}

/** What a page says when Shrugbit itself does not answer (the browser's own words were "Failed to fetch"). */
export const NO_ANSWER = 'Shrugbit did not answer. Is it still running?';

/** The line under the name in the sidebar. A vault on a rented server says so instead (the server swaps it). */
export const BRAND_LINE = 'Your private vault, on this Mac';

/**
 * The stamp style of an area's level (private, check first, open). A level is not a verdict: it is never red and carries no verdict
 * glyph (red octagon are for PASS, ATTENTION and FAIL kinds of words only).
 */
export function levelClass(posture: string): string {
  return posture === 'locked' ? 'share-private' : posture === 'careful' ? 'share-public' : 'pill-plain';
}

/** The text shrug, Shrugbit's lighthearted mark at a refusal the person is shown (display only: never in what an app receives). */
export const SHRUG_HTML = '<span class="shrug" role="img" aria-label="shrug">¯\\_(ツ)_/¯</span>';
/** The label the proof pages (Verify, Market, Wishlist) carry: the proofs and the private shopping are a preview. One text, one place (tests/preview-label.test.ts). */
export const PREVIEW_NOTE = '<p class="preview-note" role="note"><b>Preview.</b> The proofs and the private shopping are an early version: the issuers and merchants here are simulated, and nobody outside has reviewed the cryptography.</p>';

export function esc(s: unknown): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}


export type Tab = 'start' | 'me' | 'ask' | 'share' | 'market' | 'vault' | 'ledger' | 'verify' | 'import' | 'demo' | 'tags' | 'wishlist' | 'chest' | 'profile' | 'guard' | 'check' | 'phone' | 'docs';

/*
 * The theme control: the System, Light and Dark control in the header of every page sets data-theme on the root, and either
 * choice wins over the computer's own setting, both ways (an attribute rule outranks the bare:root inside the media query). With no
 * choice (System) the media query decides, as before. Same token objects, so the same contrast tests hold (design-tokens.test.ts).
 * Kept here, outside the shipped style, so no page carries a word about where Shrugbit runs (a hosted install is not a Mac).
 */
/** What each theme sets besides its colours: three depths (a sheet, a sheet under the pointer, a menu), a well's sunk edge, the page's grain and the browser's own controls. */
const LIGHT_EXTRA = `--edge-hi: inset 0 1px 0 rgba(255,255,255,0.75); --e1: 0 1px 2px rgba(23,20,46,0.06), 0 6px 16px -8px rgba(23,20,46,0.16); --e3: 0 4px 10px rgba(12,10,31,0.10), 0 28px 64px -16px rgba(12,10,31,0.42); --sunk: inset 0 2px 8px rgba(4,3,14,0.6), inset 0 0 0 1px rgba(226,194,124,0.26); --shadow: var(--e1); --lift: var(--e3); --grain: var(--grain-vellum); color-scheme: light;`;
const DARK_EXTRA = `--edge-hi: inset 0 1px 0 rgba(255,255,255,0.06); --e1: 0 1px 2px rgba(0,0,0,0.4), 0 8px 20px -10px rgba(0,0,0,0.6); --e3: 0 28px 64px -16px rgba(0,0,0,0.8); --sunk: inset 0 2px 10px rgba(0,0,0,0.8), inset 0 0 0 1px rgba(226,194,124,0.22); --shadow: var(--e1); --lift: var(--e3); --grain: var(--grain-velvet); color-scheme: dark;`;

const CSS = `
:root {
  /* Ink on paper: a ledger kept at a gate. The colours are data in tokens.ts (LIGHT and DARK), shared with the share cards and the
     contrast tests. Neutrals lean slightly toward the ink; one accent (pen ink) for actions and links only; colour otherwise means
     something: green = fine, nothing to do; amber = needs you or is waiting on you; red = stopped, refused
     or failed; slate = for your information (something went out with your grant, or check first). */
  ${cssVars(LIGHT)}
  ${shapeVars()}
  /* The older names, kept so every page's own styles follow the same scale. */
  --radius: var(--r-lg); --radius-sm: var(--r-md);
  /* One spacing scale for the simple view: 4, 8, 12, 16, 24, 36 px at the default text size. */
  --s-1: 0.25rem; --s-2: 0.5rem; --s-3: 0.75rem; --s-4: 1rem; --s-5: 1.5rem; --s-6: 2.25rem; --s-7: 3rem; --s-8: 4rem; --pnav-h: 64px;
  --dur-1: 120ms; --dur-2: 180ms; --dur-3: 240ms; --ease: cubic-bezier(0.2,0,0,1);
  --font: -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif; --display: var(--font);
  ${typeVars()}
  ${LIGHT_EXTRA}
}
@media (prefers-color-scheme: dark) {
  :root {
    ${cssVars(DARK)}
    ${DARK_EXTRA}
  }
}
/* The person's own theme choice wins over the computer's setting, both ways; System leaves the media query in charge. */
:root[data-theme="light"] { ${cssVars(LIGHT)} ${LIGHT_EXTRA} }
:root[data-theme="dark"] { ${cssVars(DARK)} ${DARK_EXTRA} }
/* Keyboard users see where they are; mouse users see no ring. */
:focus-visible, .focus-back { outline: 2px solid var(--ring); outline-offset: 2px; border-radius: var(--r-sm); }
::selection { background: var(--accent-soft); }
* { margin: 0; padding: 0; box-sizing: border-box; }
[hidden] { display: none !important; }
body { font-family: -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', system-ui, sans-serif; background: var(--bg); color: var(--fg); line-height: var(--lh-16); font-size: var(--t-16); -webkit-font-smoothing: antialiased; text-rendering: optimizeLegibility; }
a { color: var(--accent-ink); text-underline-offset: 2px; }

/* The shell: a sidebar of pages on the left, the page on the right; on a phone the sidebar becomes a bar on top. */
.shell { display: grid; grid-template-columns: 236px minmax(0, 1fr); min-height: 100vh; }
.side { position: sticky; top: 0; height: 100vh; overflow-y: auto; display: flex; flex-direction: column; gap: 1rem; padding: 1.2rem 0.9rem 1rem; border-right: 1px solid var(--border); background: var(--side); }
.brand { font-weight: 700; letter-spacing: -0.02em; font-size: var(--t-20); line-height: var(--lh-20); display: inline-flex; align-items: center; gap: 0.6rem; color: var(--fg); text-decoration: none; padding: 0.2rem 0.55rem; }
.brand svg { width: 28px; height: 28px; flex: none; color: var(--accent); }
.brand small { display: block; font-weight: 500; font-size: var(--t-12); line-height: var(--lh-12); color: var(--fg3); letter-spacing: 0.02em; margin-top: -0.1rem; }
.tabs { display: flex; flex-direction: column; gap: 2px; }
.nav-group { font-size: var(--t-12); line-height: var(--lh-12); font-weight: 700; text-transform: uppercase; letter-spacing: 0.08em; color: var(--fg3); padding: 0.9rem 0.7rem 0.35rem; }
.tab { display: flex; align-items: center; gap: 0.65rem; padding: 0.5rem 0.7rem; border-radius: var(--r-md); text-decoration: none; color: var(--fg2); font-size: var(--t-14); line-height: var(--lh-14); font-weight: 500; transition: background 0.12s, color 0.12s; }
.tab svg { width: 18px; height: 18px; flex: none; opacity: 0.85; }
.tab:hover { background: var(--card2); color: var(--fg); }
.tab.active { background: var(--card2); color: var(--fg); font-weight: 600; box-shadow: inset 2px 0 0 var(--accent); }
.tab.active svg { opacity: 1; }
/* Everyday people see the few pages they need; the rest sit behind "Advanced" (only what is visible: every page still works by its address). */
.tab.adv, .nav-group.adv { display: none; }
html.adv .tab.adv, .tab.adv.active { display: flex; }
html.adv .nav-group.adv { display: block; }
.side-foot { margin-top: auto; font-size: var(--t-12); line-height: var(--lh-12); color: var(--fg3); padding: 0 0.6rem; }
.side-foot .side-lock { display: block; margin: 0 0 0.6rem -0.3rem; font-size: var(--t-12); line-height: var(--lh-12); color: var(--fg2); text-align: left; }
.side-foot .side-lock:hover { color: var(--bad); }
.main { min-width: 0; }
.container { max-width: 920px; margin: 0 auto; padding: 2rem 2.2rem 4rem; }
/* The simple view (2026-11-20): one calm column, more air, fewer boxes. Turning "Advanced features" on draws everything else. */
html:not(.adv) .container { max-width: 720px; padding: var(--s-6) var(--s-5) 5rem; }
/* A block marked adv is drawn only with "Advanced features" on, unless the page's "More" menu or a link to it opened it (show);
   a block marked basic is drawn only in the simple view. The words are in the page either way: only the drawing changes. */
html:not(.adv) .adv:not(.show):not(:target) { display: none !important; }
/* The import report's second card is not drawn while everything in it is folded away (an empty box, 2026-11-30). */
html:not(.adv) #full-card:not(:has(> :not(.adv), > .adv.show, > .adv:target)) { display: none; }
html.adv .basic { display: none !important; }
/* The simple view's navigation: the product's parts, one word each, with a mark that says whether anything there waits for you. */
.pnav { display: flex; flex-direction: column; gap: 2px; }
.pnav-item { display: flex; align-items: center; gap: 0.7rem; min-height: var(--control-md); padding: 0.55rem 0.75rem; border-radius: var(--r-md); text-decoration: none; color: var(--fg2); font-size: var(--t-16); line-height: var(--lh-16); font-weight: 500; transition: background 0.12s, color 0.12s; }
.pnav-item svg { width: 20px; height: 20px; flex: none; }
.pnav-item > .pnav-word { flex: 1 1 auto; min-width: 0; }
.pnav-item:hover, .pnav-item.within { color: var(--fg); }
.pnav-item:hover { background: var(--card2); }
.pnav-item.active { background: var(--card); color: var(--fg); font-weight: 600; box-shadow: var(--shadow), inset 0 0 0 1px var(--border); }
.pnav-item.active svg, .pnav-item.within svg { color: var(--accent); }
/* The mark beside a part. Shape and colour together, never colour alone: a full dot = nothing waits for you; a triangle = something
   there waits for you; a ring = nothing there yet, or it could not be read. */
.pdot { width: 9px; height: 9px; flex: none; border-radius: 50%; background: var(--ok); }
.pdot-wait { width: 11px; height: 11px; border-radius: 0; background: var(--warn); clip-path: polygon(50% 4%, 100% 94%, 0 94%); }
.pdot-none { background: none; box-shadow: inset 0 0 0 1.5px var(--field-border); }
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
/* Lock, one press from any page, at any width. With "Advanced features" on, a computer shows the longer button in the sidebar's foot instead. */
.side-end { margin-top: auto; }
.lock-btn { display: flex; align-items: center; gap: 0.7rem; width: 100%; min-height: var(--control-md); padding: 0.55rem 0.75rem; border: none; border-radius: var(--r-md); background: none; color: var(--fg2); font-size: var(--t-16); line-height: var(--lh-16); font-weight: 500; text-align: left; }
.lock-btn svg { width: 20px; height: 20px; flex: none; }
/* A row of the sidebar reads from the left, like the parts above it (every other button centres its label). */
.lock-btn { justify-content: flex-start; }
.lock-btn:hover { background: var(--card2); color: var(--fg); }
/* The theme control (2026-11-22): System, Light or Dark, three small marks in one quiet pill above Lock; on a phone, in the top bar. Real radio
   buttons, so Tab reaches the group, the arrow keys move within it, and a screen reader hears "Theme, System, selected". */
.theme-pick { display: inline-flex; align-self: flex-start; gap: 2px; margin: auto 0 0 0.6rem; padding: 2px; min-width: 0; border: 1px solid var(--border); border-radius: var(--r-pill); background: var(--card); flex: none; }
.theme-pick > label { position: relative; display: block; width: 30px; height: 30px; cursor: pointer; }
.theme-pick input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; }
.theme-pick .tp-face { display: grid; place-items: center; width: 100%; height: 100%; border-radius: var(--r-pill); color: var(--fg3); transition: background 0.12s, color 0.12s; pointer-events: none; }
.theme-pick svg { width: 16px; height: 16px; }
.theme-pick > label:hover .tp-face { color: var(--fg); }
.theme-pick input:checked + .tp-face { background: var(--card2); color: var(--fg); box-shadow: inset 0 0 0 1px var(--border); }
.theme-pick input:focus-visible + .tp-face { outline: 2px solid var(--ring); outline-offset: 1px; }
.theme-pick + .side-end { margin-top: var(--s-2); }
html.adv .side-end { margin-top: 0; }
html.adv .side-foot { margin-top: var(--s-3); }
@media (min-width: 901px) { html.adv .side-end { display: none; } }
/* The sidebar's colour and edge run the full height of a long page, not only the first screen the sticky sidebar covers. */
@media (min-width: 901px) { .shell { position: relative; } .shell::before { content: ''; position: absolute; top: 0; bottom: 0; left: 0; width: 236px; background: var(--side); border-right: 1px solid var(--border); z-index: -1; pointer-events: none; } }
@media (max-width: 900px) {
  .shell { display: block; }
  /* A Tab stop is scrolled clear of the fixed bottom bar and the sticky header (walk 2026-12-11: focus was hidden under the bar). */
  html { scroll-padding-bottom: 6rem; scroll-padding-top: 4.5rem; }
  .side { position: sticky; top: 0; z-index: 20; height: auto; flex-direction: row; align-items: center; gap: 0.4rem; padding: 0.55rem 0.6rem; border-right: none; border-bottom: 1px solid var(--border); overflow: visible; }
  .brand { font-size: var(--t-16); line-height: var(--lh-16); padding: 0.2rem 0.3rem; }
  .brand small, .nav-group, .side-foot { display: none !important; }
  /* A blurred bar would become the box a fixed child is placed in: the parts bar would sit at the top, over the header. */
  .side { backdrop-filter: none; -webkit-backdrop-filter: none; background: var(--side); }
  html:not(.adv) .side { justify-content: space-between; }
  .side-end { margin: 0 0 0 auto; flex: none; }
  .lock-btn { width: auto; min-height: var(--control-md); padding: 0.4rem 0.6rem; font-size: var(--t-14); line-height: var(--lh-14); gap: 0.4rem; }
  .lock-btn svg { width: 18px; height: 18px; }
  .theme-pick { margin: 0; align-self: center; }
  .theme-pick > label { width: 32px; height: 32px; }
  .theme-pick + .side-end { margin: 0; }
  .pnav { position: fixed; left: 0; right: 0; bottom: 0; z-index: 30; flex-direction: row; gap: 0; padding: 0.3rem 0.25rem calc(0.3rem + env(safe-area-inset-bottom)); background: var(--side); border-top: 1px solid var(--border); }
  .pnav-item { flex: 1 1 0; min-width: 0; min-height: 52px; flex-direction: column; justify-content: center; gap: 0.15rem; padding: 0.35rem 0.1rem; border-radius: var(--r-md); position: relative; font-size: var(--t-12); line-height: var(--lh-12); }
  .pnav-item > .pnav-word { flex: none; }
  .pnav-item.active { box-shadow: none; background: var(--card2); }
  .pnav-item .pdot { position: absolute; top: 7px; left: calc(50% + 9px); }
  html:not(.adv) .container { padding: var(--s-5) var(--s-4) 7rem; }
  .brand svg { width: 24px; height: 24px; }
  .tabs { flex-direction: row; overflow-x: auto; gap: 2px; scrollbar-width: none; -webkit-mask-image: linear-gradient(90deg, #000 88%, transparent); mask-image: linear-gradient(90deg, #000 88%, transparent); }
  .tabs::-webkit-scrollbar { display: none; }
  /* Advanced on a phone: the page names get their own row; squeezed beside the controls they were 60 px wide (walk 2026-12-11). */
  /* The header's row fits 375 px with every control at its full size (it ran 1 px past the screen and 11 px past its padding). */
  .side > .theme-pick { margin-left: 0; }
  .side .theme-pick > label { width: 30px; }
  html.adv { scroll-padding-top: 7rem; }
  html.adv .side { flex-wrap: wrap; }
  html.adv .side > .tabs { order: 9; flex: 1 0 100%; min-width: 0; }
  .tab { white-space: nowrap; padding: 0.42rem 0.6rem; font-size: var(--t-14); line-height: var(--lh-14); }
  .tab.active { box-shadow: none; }
  .container { padding: 1.1rem 0.85rem 3rem; }
}

/* What left this device: one true line on every page, from the access log. */
.status { display: flex; align-items: center; gap: 0.55rem; font-size: var(--t-13); line-height: var(--lh-13); color: var(--fg2); margin: 0 0 var(--s-6); padding: 0 0 var(--s-3); border-radius: 0; background: none; border: 0; border-bottom: 1px solid var(--border); flex-wrap: wrap; width: 100%; font-variant-numeric: tabular-nums; max-width: 100%; }
.status .dot { width: 0.55rem; height: 0.55rem; margin: 0; border: none; flex: none; background: var(--ok); box-shadow: none; }
/* The line starts from no width beside its dot and fills the row, so a long one wraps inside itself, a short one stays
   compact, and on a phone the links move to the next row instead of pushing the page wider (2026-10-11). */
.status > span:not(.dot) { flex: 1 1 0; min-width: 8rem; }
.status > a { flex: none; }
.status .dot.busy { background: var(--pub); }
.status .dot.held { background: var(--warn); }
.status a { color: inherit; }
.status a.waiting { color: var(--accent); font-weight: 600; text-decoration: none; padding: 0.1rem 0.55rem; border-radius: var(--r-pill); background: color-mix(in srgb, var(--accent) 14%, transparent); }
/* Which workspace this window is: a coloured bar above the status line. */
.ws { display: flex; align-items: center; gap: 0.45rem; font-size: var(--t-13); line-height: var(--lh-13); margin: 0 0 0.6rem; padding: 0.45rem 0.8rem; border-radius: var(--radius-sm); border-left: 4px solid var(--ws); background: var(--card2); width: fit-content; }
.ws-dot { width: 0.6rem; height: 0.6rem; border-radius: 50%; background: var(--ws); flex: none; }
/* The practice vault says so on every page, with the way back to the person's own vault. */
.practice-bar { font-size: var(--t-14); line-height: var(--lh-14); margin: 0 0 0.6rem; padding: 0.55rem 0.85rem; border-radius: var(--radius-sm); border-left: 4px solid var(--accent); background: var(--card2); }
.practice-bar a { margin-left: 0.35rem; font-weight: 600; }
.preview-note { font-size: var(--t-14); line-height: var(--lh-14); margin: 0 0 0.8rem; padding: 0.55rem 0.85rem; border-radius: var(--radius-sm); border-left: 4px solid var(--field-border); background: var(--card2); }
.ws-list { list-style: none; display: grid; gap: 0.35rem; margin: 0.4rem 0 0.6rem; }
.ws-list li { display: flex; align-items: center; gap: 0.5rem; font-size: var(--t-14); line-height: var(--lh-14); }

h1 { font-family: var(--display); font-size: var(--t-28); font-weight: 600; letter-spacing: -0.022em; line-height: var(--lh-28); text-wrap: balance; }
h2 { font-size: var(--t-20); line-height: var(--lh-20); font-weight: 600; margin-bottom: var(--s-3); letter-spacing: -0.01em; text-wrap: balance; }
h3 { font-size: var(--t-14); line-height: var(--lh-14); font-weight: 600; text-transform: none; letter-spacing: 0; color: var(--fg2); margin: 1.1rem 0 0.45rem; }
.lead { color: var(--fg2); font-size: var(--t-16); line-height: var(--lh-16); margin: 0.45rem 0 1.4rem; max-width: 46rem; }
html:not(.adv) .lead { margin: var(--s-2) 0 var(--s-5); max-width: 34rem; }
.hint { color: var(--fg3); font-size: var(--t-13); line-height: var(--lh-13); margin: 0.2rem 0 0.6rem; }
.card { background: var(--card); border: 1px solid var(--border); border-radius: var(--radius); padding: 1.25rem 1.4rem; margin-bottom: 1rem; box-shadow: none; }
html.adv .card { box-shadow: var(--shadow); }
html:not(.adv) .card { padding: var(--s-5); margin-bottom: var(--s-4); }
.row { display: flex; gap: 0.55rem; flex-wrap: wrap; align-items: center; }
.row > .grow { flex: 1 1 220px; min-width: 0; }
input:not([type]), input[type=text], input[type=number], input[type=password], select, textarea {
  font: inherit; font-size: var(--t-14); line-height: var(--lh-14); min-height: var(--control-md); padding: 0.55rem 0.75rem; border: 1px solid var(--field-border); border-radius: var(--radius-sm); background: var(--card); color: var(--fg); max-width: 100%; transition: border-color 0.12s, box-shadow 0.12s;
}
/* Fields are the card's own colour with a 3:1 edge, so they read as ready to type in, and the hint inside them is fg3: 4.5:1 or more on
   the field in both themes (UX audit 2026-11-21, defect 10; the browser's own grey was 4.03:1 light and 3.47:1 dark). */
::placeholder { color: var(--fg3); opacity: 1; }
input:focus, select:focus, textarea:focus { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }
/* Keyboard focus on every control, checkboxes, radios and file pickers included: a ring of 5:1 or more. */
input:focus-visible, select:focus-visible, textarea:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
.skip { position: absolute; left: -9999px; top: 0; z-index: 100; }
.skip:focus { left: 1rem; top: 1rem; background: var(--card); color: var(--fg); padding: 0.5rem 0.9rem; border-radius: var(--radius-sm); box-shadow: var(--shadow); }
textarea { width: 100%; min-height: 90px; resize: vertical; }
input[type=number] { width: 6.5rem; }
/* Every target at least 24 px high (WCAG 2.2): the browser's own file and date fields are 21 px. */
input[type=file], input[type=date] { min-height: 32px; }
label.check { display: inline-flex; align-items: center; gap: 0.35rem; font-size: var(--t-14); line-height: var(--lh-14); color: var(--fg2); margin-right: 0.7rem; }
input[type=checkbox], input[type=radio] { accent-color: var(--accent); }
/* One button height (--control-md, 44 px) and one radius on every page; the label sits in the middle whatever the padding. */
.btn, button { font: inherit; font-size: var(--t-14); line-height: var(--lh-14); font-weight: 600; min-height: var(--control-md); padding: 0.6rem 1.1rem; border-radius: var(--radius-sm); border: 1px solid var(--border); background: var(--card); color: var(--fg); cursor: pointer; text-decoration: none; display: inline-flex; align-items: center; justify-content: center; gap: 0.45rem; text-align: center; transition: background 0.12s, transform 0.06s, box-shadow 0.12s; }
.btn:hover, button:hover { background: var(--card2); }
.btn:active, button:active { transform: translateY(1px); }
.btn-primary, button.primary { background: var(--accent); color: var(--accent-fg); border-color: var(--accent); }
.btn-primary:hover, button.primary:hover { background: color-mix(in srgb, var(--accent) 86%, var(--bg)); filter: none; }
button.danger { background: var(--danger); color: #fff; border-color: transparent; }
button.danger:hover { filter: brightness(1.08); }
button.danger:disabled { opacity: 0.55; cursor: not-allowed; }
button:disabled { opacity: 0.45; cursor: not-allowed; }
button.link { border: none; background: none; padding: 0.3rem 0.4rem; min-height: var(--control-sm); color: var(--fg3); font-weight: 500; box-shadow: none; }
button.link:hover { color: var(--bad); background: none; }
/* A verdict or a level, as a stamp: squared, always with its word. */
.pill { display: inline-block; font-size: var(--t-12); line-height: var(--lh-12); font-weight: 600; padding: 2px 7px; border-radius: var(--r-sm); text-transform: none; letter-spacing: 0; vertical-align: middle; white-space: nowrap; }
/* A stamp in a row keeps its width: at phone width it was squeezed onto two lines (UI final pass 2026-11-27). */
.row > .pill { flex: none; }
.share-public { color: var(--pub); background: var(--pub-bg); }
.share-personal { color: var(--per); background: var(--per-bg); }
.share-private { color: var(--pri); background: var(--pri-bg); }
/* A glyph before every verdict word, so colour is never the only signal: tick = fine, stayed, on, yes; triangle = needs you or is
   waiting on you; octagon = stopped, refused or failed. Drawn here in the text colour (no image, no request), decorative: the word
   beside it is the label. Levels (share-*) and plain stamps carry none. */
.pill-ok::before, .pill-warn::before, .pill-bad::before, .chip-ok::before, .chip-no::before { content: ''; display: inline-block; width: 0.8em; height: 0.8em; margin-right: 0.35em; vertical-align: -0.08em; background: currentColor; }
.pill-ok::before, .chip-ok::before { clip-path: polygon(0 55%, 13% 42%, 38% 66%, 87% 12%, 100% 25%, 38% 93%); }
.pill-warn::before { clip-path: polygon(50% 4%, 100% 94%, 0 94%); }
.pill-bad::before, .chip-no::before { clip-path: polygon(30% 0, 70% 0, 100% 30%, 100% 70%, 70% 100%, 30% 100%, 0 70%, 0 30%); }
/* A legend is a key to the sentence colours, not a verdict, and the sentences carry no glyph: nothing inside it gets one. */
.legend .pill::before { content: none; }
.pill-ok { color: var(--ok); background: var(--ok-bg); }
.pill-bad { color: var(--bad); background: var(--bad-bg); }
.pill-warn { color: var(--warn); background: var(--warn-bg); }
.pill-plain { color: var(--fg2); background: var(--card2); }
.notice { background: var(--warn-bg); color: var(--warn); border-radius: var(--radius-sm); padding: 0.65rem 0.9rem; font-size: var(--t-14); line-height: var(--lh-14); margin: 0.5rem 0; }
.notice a { color: inherit; text-decoration: underline; font-weight: 600; }
/* Forms: a label above each field, fields side by side when there is room. */
.stack-form { display: grid; gap: 0.7rem; }
.field { display: grid; gap: 0.25rem; font-size: var(--t-13); line-height: var(--lh-13); font-weight: 600; color: var(--fg2); flex: 1 1 150px; min-width: 0; }
.field > span em { display: block; font-style: normal; font-weight: 400; color: var(--fg3); margin-top: 0.15rem; }
.field > span em::first-letter { text-transform: uppercase; }
.field input, .field select, .field textarea { width: 100%; font-weight: 400; }
.field-row { display: flex; gap: 0.7rem; flex-wrap: wrap; }
/* What leaves and what stays: the promise, shown as the person types. */
.leaves { border: 1px dashed var(--border); border-radius: var(--r-md); padding: 0.6rem 0.8rem; font-size: var(--t-14); line-height: var(--lh-14); display: grid; gap: 0.35rem; }
.leaves .lbl { display: inline-block; font-size: var(--t-12); line-height: var(--lh-12); font-weight: 600; text-transform: none; letter-spacing: 0; padding: 1px 7px; border-radius: var(--r-pill); margin-right: 0.35rem; }
.leaves-out .lbl { background: var(--pub-bg); color: var(--pub); }
.leaves-in .lbl { background: var(--ok-bg); color: var(--ok); }
/* Chips: small facts about a thing. */
.chips { display: flex; flex-wrap: wrap; gap: 0.3rem; margin: 0.35rem 0; }
.chip { font-size: var(--t-12); line-height: var(--lh-12); padding: 2px 8px; border-radius: var(--r-pill); background: var(--card2); color: var(--fg2); border: 1px solid var(--border); overflow-wrap: anywhere; }
.chip-ok { background: var(--ok-bg); color: var(--ok); border-color: transparent; }
.chip-ask { background: var(--card2); color: var(--fg2); }
.chip-no { background: var(--bad-bg); color: var(--bad); border-color: transparent; }
.chip-btn { cursor: pointer; font: inherit; font-size: var(--t-13); line-height: var(--lh-13); min-height: var(--control-sm); }
.chip-btn:hover, .chip-btn:focus-visible { border-color: var(--fg2); color: var(--fg); }
/* Items in a list: a wish, an offer. */
.wish, .offer { border-top: 1px solid var(--border); padding: 0.7rem 0; }
.wish:first-child, .offer:first-child { border-top: none; padding-top: 0.2rem; }
.wish-top, .offer-top { overflow-wrap: anywhere; }
.offer-meta { font-size: var(--t-14); line-height: var(--lh-14); color: var(--fg2); margin: 0.15rem 0; }
/* An on/off switch around a checkbox. */
label.switch { display: inline-flex; align-items: center; gap: 0.5rem; font-size: var(--t-14); line-height: var(--lh-14); color: var(--fg2); cursor: pointer; }
label.switch input { position: absolute; opacity: 0; width: 1px; height: 1px; }
label.switch > span:not(.sw-text) { width: 40px; height: 24px; border-radius: var(--r-pill); background: var(--field-border); position: relative; flex: none; transition: background 0.15s; }
label.switch > span:not(.sw-text)::after { content: ''; position: absolute; top: 3px; left: 3px; width: 18px; height: 18px; border-radius: 50%; background: var(--card); box-shadow: 0 1px 2px rgba(0,0,0,0.25); transition: transform 0.15s; }
label.switch input:checked + span { background: var(--ok); }
label.switch input:checked + span::after { transform: translateX(16px); }
label.switch input:focus-visible + span { outline: 2px solid var(--accent); outline-offset: 2px; }
label.switch > .sw-text { min-width: 0; }
/* Numbers at a glance. */
.stats { display: flex; gap: 0.6rem; flex-wrap: wrap; margin: 0.2rem 0 0.4rem; }
.stats > div { flex: 1 1 120px; background: var(--card2); border-radius: var(--r-md); padding: 0.55rem 0.7rem; font-size: var(--t-12); line-height: var(--lh-12); color: var(--fg2); }
.stats > div > span { display: block; font-size: var(--t-20); line-height: var(--lh-20); font-weight: 600; color: var(--fg); letter-spacing: -0.01em; font-variant-numeric: tabular-nums; }
/* Explanations folded away: simple on top, everything one click down. */
/* A closed line never stands for a block that is not shown at all. */
p.fold-line { margin: 0 0 var(--s-2); }
details.fold:has(> summary + [hidden]), html:not(.adv) details.fold:has(> summary + .adv:not(.show)) { display: none; }
details.explain summary, details.ruled-out summary { cursor: pointer; font-size: var(--t-14); line-height: var(--lh-14); min-height: 24px; padding-block: 2px; }
details.explain[open] summary { margin-bottom: 0.5rem; }
details.explain ul { padding-left: 1.2rem; font-size: var(--t-14); line-height: var(--lh-14); color: var(--fg2); display: grid; gap: 0.3rem; }
.card > ul { padding-left: 1.2rem; }
details.ruled-out { margin-top: 0.6rem; color: var(--fg2); font-size: var(--t-14); line-height: var(--lh-14); }
.ok { color: var(--ok); } .warn { color: var(--warn); } .bad { color: var(--bad); } .muted { color: var(--fg3); }
.shrug { white-space: nowrap; font-family: system-ui, "Hiragino Sans", sans-serif; font-style: normal; }
table { width: 100%; border-collapse: collapse; font-size: var(--t-14); line-height: var(--lh-14); font-variant-numeric: tabular-nums; }
th, td { text-align: left; padding: 0.45rem 0.5rem; border-bottom: 1px solid var(--border); vertical-align: top; }
th { font-size: var(--t-12); line-height: var(--lh-12); font-weight: 600; text-transform: none; letter-spacing: 0; color: var(--fg3); }
.table-wrap { overflow-x: auto; }
code, pre { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: var(--t-13); line-height: var(--lh-13); }
code { overflow-wrap: anywhere; }
.v-title, .v-body, .o-head { overflow-wrap: anywhere; }
pre.box { background: var(--card2); border: 1px solid var(--border); border-radius: var(--r-sm); padding: 0.75rem; white-space: pre-wrap; word-break: break-word; max-height: 420px; overflow: auto; }
code.token { display: block; background: var(--card2); padding: 0.5rem; border-radius: var(--r-sm); word-break: break-all; }
.toast { position: fixed; left: 50%; bottom: 1rem; transform: translateX(-50%); background: var(--fg); color: var(--bg); box-shadow: 0 6px 20px rgba(0,0,0,0.22); padding: 0.55rem 1rem; border-radius: var(--r-sm); font-size: var(--t-14); line-height: var(--lh-14); opacity: 0; transition: opacity 0.2s; pointer-events: none; max-width: calc(100% - 2rem); z-index: 10; }
.toast.show { opacity: 1; }
.toast.error { background: var(--danger); color: #fff; }
/* Toasts stack at the foot of the page, newest nearest the bottom; on a phone above the parts bar, never over the page's main action
   at the top. An action toast ("Moved to the Trash. Undo") takes the pointer; the plain one never does. */
.toasts { position: fixed; left: 50%; bottom: 1rem; transform: translateX(-50%); z-index: 45; display: flex; flex-direction: column; align-items: center; gap: 0.5rem; width: max-content; max-width: calc(100% - 2rem); pointer-events: none; }
.toasts .toast { position: static; transform: none; max-width: 100%; }
.toasts > .toast:not(.show) { display: none; }
.toast-stack { display: flex; flex-direction: column; align-items: center; gap: 0.5rem; max-width: 100%; }
.toast-undo { display: flex; align-items: center; gap: 0.8rem; padding: 0.35rem 0.4rem 0.35rem 1rem; pointer-events: auto; }
.toast-undo .toast-btn { flex: none; background: transparent; color: inherit; border: 1px solid color-mix(in srgb, var(--bg) 45%, transparent); padding: 0.35rem 0.85rem; min-height: 36px; font-size: var(--t-14); line-height: var(--lh-14); }
.toast-undo .toast-btn:hover { background: color-mix(in srgb, var(--bg) 16%, transparent); }
.toast-undo .toast-btn:focus-visible { outline: 2px solid var(--bg); outline-offset: 2px; }
@media (max-width: 900px) { .toasts { bottom: calc(4.75rem + env(safe-area-inset-bottom)); } html.adv .toasts { bottom: 1rem; } }
.sen { padding: 1px 2px; border-radius: var(--r-sm); cursor: pointer; line-height: 1.9; box-decoration-break: clone; -webkit-box-decoration-break: clone; }
.sen.open { background: var(--ok-bg); box-shadow: inset 0 -2px 0 var(--ok); }
.sen.careful { background: var(--pub-bg); box-shadow: inset 0 -2px 0 var(--pub); }
.sen.locked { background: var(--bad-bg); box-shadow: inset 0 -3px 0 var(--bad); color: var(--bad); font-weight: 600; }
.sen.pending { outline: 1px dashed var(--fg3); background: transparent; }
.sen.quarantined { background: var(--warn-bg); text-decoration: line-through wavy var(--warn); }
.sen.dropped { opacity: 0.45; text-decoration: line-through; background: transparent; }
.sen.secret { background: var(--fg); color: var(--bg); }
.sen.sel { box-shadow: 0 0 0 2px var(--accent); }
.note-text { white-space: pre-wrap; font-size: var(--t-16); line-height: var(--lh-16); }
.legend .pill { margin: 0 0.3rem 0.3rem 0; }
.stack { display: flex; height: 14px; border-radius: var(--r-sm); overflow: hidden; background: var(--card2); margin: 0.3rem 0 0.2rem; }
.stack > span { display: block; height: 100%; }
.dot { display: inline-block; width: 0.7rem; height: 0.7rem; border-radius: 50%; margin-right: 0.35rem; vertical-align: -0.05rem; border: 1px solid var(--border); }
.dropzone { border: 1px dashed var(--border); border-radius: var(--r-sm); padding: 0.9rem; text-align: center; color: var(--fg3); font-size: var(--t-14); line-height: var(--lh-14); margin: 0.6rem 0; }
.dropzone.over { background: var(--card2); color: var(--fg); }
.st-shareable { background: var(--ok); } .st-pending { background: var(--fg3); } .st-quarantined { background: var(--warn); } .st-dropped { background: var(--border); } .st-secret { background: var(--fg); }
.matrix td, .matrix th { text-align: center; } .matrix td:first-child, .matrix th:first-child { text-align: left; }
.yes { color: var(--ok); font-weight: 700; } .no { color: var(--fg3); }
footer { margin-top: 2rem; padding-top: 0.8rem; border-top: 1px solid var(--border); font-size: var(--t-12); line-height: var(--lh-12); color: var(--fg3); }
html:not(.adv) footer { margin-top: var(--s-6); }
/* The hints beside the passphrase fields are for the advanced view; a wrong or missing one is answered in words when it is sent. */
html:not(.adv) #enc-form .field > span em { display: none; }
/* The foot of every page: the one switch between the simple view and everything, and the way to the vault's own settings. */
.foot-row { display: flex; align-items: center; justify-content: space-between; gap: var(--s-4); flex-wrap: wrap; min-height: var(--control-md); }
.foot-row a { color: var(--fg2); font-size: var(--t-14); line-height: var(--lh-14); padding: 0.6rem 0; }
.foot-note { margin-top: var(--s-2); }
label.switch.adv-switch { min-height: var(--control-md); }
/* One "More" menu a page: the simple view's secondary actions. Each opens a part of the page that is already there, folded away. */
details.more { position: relative; display: inline-block; }
details.more > summary { list-style: none; cursor: pointer; display: inline-flex; align-items: center; gap: 0.45rem; min-height: var(--control-md); padding: 0.6rem 1.1rem; border-radius: var(--radius-sm); border: 1px solid var(--border); background: var(--card); color: var(--fg); font-size: var(--t-14); line-height: var(--lh-14); font-weight: 600; user-select: none; -webkit-user-select: none; }
details.more > summary::-webkit-details-marker { display: none; }
details.more > summary::after { content: ''; width: 0.42em; height: 0.42em; margin-top: -0.2em; border-right: 2px solid currentColor; border-bottom: 2px solid currentColor; transform: rotate(45deg); }
details.more > summary:hover, details.more[open] > summary { background: var(--card2); }
.more-list { position: absolute; z-index: 25; top: calc(100% + 6px); left: 0; width: max-content; min-width: 13rem; max-width: min(22rem, calc(100vw - 2rem)); display: grid; gap: 2px; padding: 0.35rem; border-radius: var(--radius); border: 1px solid var(--border); background: var(--card); box-shadow: var(--lift); max-height: min(70vh, 28rem); overflow-y: auto; overscroll-behavior: contain; }
.more-list > a, .more-list > button { display: block; width: 100%; min-height: var(--control-md); padding: 0.65rem 0.8rem; border: none; border-radius: var(--radius-sm); background: none; box-shadow: none; color: var(--fg); font-size: var(--t-14); line-height: var(--lh-14); font-weight: 500; text-align: left; text-decoration: none; }
.more-list > a:hover, .more-list > button:hover { background: var(--card2); }
.more-list > a:active, .more-list > button:active { transform: none; }
/* The row under a page's heading in the simple view: the one main action, then More. */
.actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-3); margin: 0 0 var(--s-5); }
.actions > .btn, .actions > button { min-height: var(--control-lg); padding: 0.6rem 1.3rem; font-size: var(--t-16); line-height: var(--lh-16); }
/* The menu opens toward the page, from the right edge of its button, so it never runs past the window (UX audit 2026-11-21, defect 6). */
@media (min-width: 901px) { .actions .more-list { left: auto; right: 0; } }
.actions details.more > summary { min-height: var(--control-lg); padding: 0.6rem 1.2rem; font-size: var(--t-16); line-height: var(--lh-16); }
/* A small action drawn as a picture (the bin beside a note): a full finger wide, named for a screen reader by its label. */
.icon-btn { display: inline-grid; place-items: center; width: var(--control-md); height: var(--control-md); min-height: 0; padding: 0; border: none; border-radius: var(--radius-sm); background: none; box-shadow: none; color: var(--fg3); }
.icon-btn svg { width: 18px; height: 18px; }
.icon-btn:hover { background: var(--card2); color: var(--bad); }
/* Nothing here yet: what to do next, in a few words. */
.empty { margin: var(--s-4) 0; padding: var(--s-6) var(--s-5); border: 0; background: var(--card2); border-radius: var(--r-lg); text-align: center; color: var(--fg2); font-size: var(--t-14); line-height: var(--lh-14); }
dialog.ask-first { margin: auto; max-width: min(28rem, calc(100vw - 2rem)); padding: var(--s-5); border: 1px solid var(--border); border-radius: var(--radius); background: var(--card); color: var(--fg); box-shadow: var(--lift); }
dialog.ask-first::backdrop { background: rgba(10, 14, 20, 0.38); }
dialog.ask-first p { margin: 0 0 var(--s-4); font-size: var(--t-16); line-height: var(--lh-16); }
.empty b { display: block; margin-bottom: var(--s-1); color: var(--fg); font-size: var(--t-16); line-height: var(--lh-16); font-weight: 600; }
/* One line of the person's own data in the simple view: what it is on the left, its one stamp or action on the right. */
.line { display: flex; align-items: center; justify-content: space-between; gap: var(--s-3); padding: var(--s-3) 0; border-top: 1px solid var(--border); min-height: 52px; }
.line:first-child { border-top: none; }
.line > .line-main { min-width: 0; overflow-wrap: anywhere; }
.line > .line-end { flex: none; display: inline-flex; align-items: center; gap: var(--s-2); }
/* A long pill ("the merchant had seen this proof from you before") wraps on a phone instead of running past the screen; short pills never reach the edge. */
@media (max-width: 520px) { .pill { white-space: normal; max-width: 100%; } }
@media (max-width: 520px) { .container { padding: 1rem 0.75rem 2.5rem; } .card { padding: 0.85rem; } h1 { font-size: var(--t-20); line-height: var(--lh-20); } }
/* On a phone every button is a full finger wide and high (44 px), the simple view keeps its heading large, and "More" opens as a sheet above the parts bar. */
@media (max-width: 900px) {
  .btn, button, details.more > summary { padding-block: 0.6rem; }
  button.link, .chip-btn { padding-block: 0.3rem; }
  html:not(.adv) h1 { font-size: var(--t-28); line-height: var(--lh-28); }
  html:not(.adv) .card { padding: var(--s-4); }
  .more-list { position: fixed; z-index: 40; top: auto; left: var(--s-4); right: var(--s-4); bottom: calc(5rem + env(safe-area-inset-bottom)); width: auto; max-width: none; }
  .actions > .btn, .actions > button, .actions > details.more, .actions > details.more > summary { flex: 1 1 auto; justify-content: center; text-align: center; }
}
/* Spacing utilities and the page head (2026-11-27 design direction): pages use these instead of inline margins. */
.mt-2 { margin-top: var(--s-2); } .mt-3 { margin-top: var(--s-3); } .mt-4 { margin-top: var(--s-4); } .m-0 { margin: 0; }
.page-head { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--s-4); margin-bottom: var(--s-5); }
.page-head > * { min-width: 0; }
.status > a:first-of-type { margin-left: auto; }
.side-link { text-decoration: none; }
.side-link[aria-current=page] { color: var(--fg); background: var(--card2); }
@media (max-width: 900px) { .side-link span { display: none; } .side-link { min-height: 40px; width: 40px; padding: 0; justify-content: center; } }

/* ---- Bold pass (2026-11-27): one sans family, calmer surfaces, real hierarchy, crafted controls. Only the drawing changes. ---- */
body { font-feature-settings: "cv11", "ss01"; }
h1, h2 { color: var(--fg); }
.lead, html:not(.adv) .lead { color: var(--fg2); }
/* The status strip: the practice note, the workspace and what left this device, one slim rounded row at the top of the page. */
.topstrip { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s-2) var(--s-4); margin: 0 0 var(--s-6); padding: var(--s-2) var(--s-2) var(--s-2) var(--s-4); border: 1px solid var(--border); border-radius: var(--r-lg); background: var(--card); box-shadow: var(--shadow); font-size: var(--t-13); line-height: var(--lh-13); color: var(--fg2); }
.topstrip > * { margin: 0 !important; }
.topstrip .practice-bar { flex: 1 1 18rem; display: flex; align-items: baseline; flex-wrap: wrap; gap: 0 var(--s-2); padding: 0; border: 0; border-radius: 0; background: none; font-size: var(--t-13); line-height: var(--lh-13); }
.topstrip .practice-bar b { flex: none; display: inline-flex; align-items: center; padding: 1px 8px; border-radius: var(--r-pill); background: var(--accent-soft); color: var(--accent-ink); font-size: var(--t-12); line-height: var(--lh-12); font-weight: 600; }
.topstrip .practice-bar a { margin-left: 0; color: var(--accent-ink); }
.topstrip .ws { padding: 2px 10px; border-left: 0; border-radius: var(--r-pill); box-shadow: inset 0 0 0 1px var(--border); }
.topstrip .status { flex: 1 1 16rem; width: auto; padding: 0; border: 0; gap: var(--s-2); }
.topstrip .practice-bar + .status, .topstrip .ws + .status { padding-left: var(--s-4); border-left: 1px solid var(--border); }
.topstrip .status > a { display: inline-flex; align-items: center; min-height: 32px; padding: 0 var(--s-3); border-radius: var(--r-pill); background: var(--card2); color: var(--fg); font-weight: 600; text-decoration: none; transition: background var(--dur-1) var(--ease); }
.topstrip .status > a:hover { background: var(--accent-soft); color: var(--accent-ink); }
.topstrip .status .dot { width: 8px; height: 8px; box-shadow: 0 0 0 3px color-mix(in srgb, var(--ok) 18%, transparent); }
@media (max-width: 640px) { .topstrip { padding: var(--s-3); } .topstrip .practice-bar + .status, .topstrip .ws + .status { padding: var(--s-2) 0 0; border-left: 0; border-top: 1px solid var(--border); flex-basis: 100%; } }
@media (min-width: 901px) { .topstrip { position: sticky; top: var(--s-3); z-index: 15; } }
/* Sidebar: quieter rail, the brand a touch larger, rows with a soft hover. */
.side { gap: var(--s-3); }
.brand { font-weight: 700; letter-spacing: -0.025em; }
.pnav-item, .lock-btn { transition: background var(--dur-1) var(--ease), color var(--dur-1) var(--ease); }
.pnav-item.active { box-shadow: var(--shadow), inset 0 0 0 1px var(--border); }
.pnav-item.active .pnav-word { color: var(--fg); }
/* Page head and cards: one title, one lead, then sections with clear titles. */
.page-head { align-items: flex-end; }
.page-head .actions { margin: 0; flex: none; }
@media (max-width: 640px) { .page-head { flex-direction: column; align-items: stretch; } .page-head .actions { width: 100%; } }
.card { border-radius: var(--r-lg); transition: border-color var(--dur-2) var(--ease), box-shadow var(--dur-2) var(--ease); }
.card:focus-within { border-color: color-mix(in srgb, var(--ring) 45%, var(--border)); }
.card > h2:first-child, .card > h2:first-of-type { font-size: var(--t-16); line-height: var(--lh-16); font-weight: 600; letter-spacing: -0.01em; margin-bottom: var(--s-3); }
.card > :is(h2, h3) + .hint:first-of-type { margin-top: calc(-1 * var(--s-2)); }
.card > .stack + .hint { margin-top: var(--s-1); }
/* Buttons: one height, a quiet border, a pressed state; primary is ink, danger stays red and distinct. */
.btn, button { border-radius: var(--r-md); border-color: var(--border); transition: background var(--dur-1) var(--ease), border-color var(--dur-1) var(--ease), color var(--dur-1) var(--ease), transform var(--dur-1) var(--ease); }
.btn:hover, button:hover { border-color: var(--field-border); }
:where(.btn:not([class*=primary]), button:not(.primary):not(.danger)) { box-shadow: var(--shadow); }
.btn-primary:hover, button.primary:hover { border-color: var(--accent); }
button.danger { box-shadow: none; }
button.link, .icon-btn, .more-list > a, .more-list > button, .lock-btn, .toast-btn, .chip-btn { box-shadow: none; }
button:focus-visible, .btn:focus-visible, details.more > summary:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
details.more > summary { border-radius: var(--r-md); box-shadow: var(--shadow); transition: background var(--dur-1) var(--ease), border-color var(--dur-1) var(--ease); }
details.more > summary:hover { border-color: var(--field-border); }
details.more[open] > summary::after { transform: rotate(225deg); margin-top: 0.2em; }
details.more[open] > .more-list { animation: lift-in var(--dur-2) var(--ease); }
@keyframes lift-in { from { transform: translateY(6px); } to { transform: none; } }
.more-list { border-radius: var(--r-lg); padding: var(--s-1); }
.more-list > a, .more-list > button { border-radius: var(--r-md); }
/* Fields: the field colour, a 3:1 edge, a soft hover; selects keep the system's own arrow so they stay native everywhere. */
input:not([type]), input[type=text], input[type=number], input[type=password], select, textarea { border-radius: var(--r-md); }
input:not([type]):hover, input[type=text]:hover, input[type=number]:hover, input[type=password]:hover, select:hover, textarea:hover { border-color: var(--fg3); }
select { cursor: pointer; padding-right: 0.5rem; }
input:focus, select:focus, textarea:focus { border-color: var(--ring); }
/* Checkboxes and radios, drawn here over the real control (Tab, Space and a screen reader work as before). The switch and the theme
   picker hide theirs and are drawn their own way. */
input[type=checkbox]:not([role=switch]), input[type=radio] { -webkit-appearance: none; appearance: none; flex: none; display: inline-grid; place-content: center; width: 24px; height: 24px; margin: 0; vertical-align: -0.2em; border: 1.5px solid var(--field-border); border-radius: var(--r-sm); background: var(--card); cursor: pointer; transition: background var(--dur-1) var(--ease), border-color var(--dur-1) var(--ease); }
input[type=radio] { border-radius: 50%; }
input[type=checkbox]:not([role=switch])::before { content: ''; width: 13px; height: 13px; background: var(--accent-fg); clip-path: polygon(14% 52%, 0 66%, 38% 100%, 100% 22%, 86% 8%, 38% 72%); transform: scale(0); transition: transform var(--dur-1) var(--ease); }
input[type=radio]::before { content: ''; width: 8px; height: 8px; border-radius: 50%; background: var(--accent-fg); transform: scale(0); transition: transform var(--dur-1) var(--ease); }
input[type=checkbox]:not([role=switch]):checked, input[type=radio]:checked { background: var(--accent); border-color: var(--accent); }
input[type=checkbox]:not([role=switch]):checked::before, input[type=radio]:checked::before { transform: scale(1); }
input[type=checkbox]:not([role=switch]):hover, input[type=radio]:hover { border-color: var(--fg2); }
input[type=checkbox]:disabled, input[type=radio]:disabled { opacity: 0.5; cursor: not-allowed; }
.theme-pick input, label.switch input { -webkit-appearance: auto; appearance: auto; }
label.check { gap: var(--s-2); min-height: 32px; }
/* The switch: accent when on would say "go"; green keeps its meaning (on, fine). Smoother knob, a real ring for the keyboard. */
label.switch > span:not(.sw-text) { width: 42px; height: 26px; transition: background var(--dur-2) var(--ease); }
label.switch > span:not(.sw-text)::after { width: 20px; height: 20px; transition: transform var(--dur-2) var(--ease); }
label.switch input:focus-visible + span { outline: 2px solid var(--ring); outline-offset: 2px; }
/* Chips and stamps. */
.chip { padding: 3px 10px; }
.chip-btn { transition: background var(--dur-1) var(--ease), border-color var(--dur-1) var(--ease), color var(--dur-1) var(--ease); background: var(--card); }
.chip-btn:hover { background: var(--card2); border-color: var(--field-border); }
.pill { border-radius: var(--r-pill); padding: 2px 9px; }
/* Empty states: a calm tile with a mark, the line in bold and the next step under it. */
.empty { display: grid; justify-items: center; gap: var(--s-1); padding: var(--s-6) var(--s-5); border: 1px dashed var(--border); background: color-mix(in srgb, var(--card2) 60%, transparent); }
.empty b { margin: 0; }
/* Tables read as lists: lighter rules, a hover on rows. */
th, td { border-bottom-color: color-mix(in srgb, var(--border) 80%, transparent); }
tbody tr { transition: background var(--dur-1) var(--ease); }
tbody tr:hover { background: color-mix(in srgb, var(--card2) 55%, transparent); }
/* At a glance (Apps): each connected app, what it can and cannot see. Built from the page's own data. */
.glance { display: grid; gap: var(--s-3); grid-template-columns: repeat(auto-fill, minmax(min(100%, 19rem), 1fr)); margin: 0 0 var(--s-5); }
.glance-app { display: grid; gap: var(--s-2); padding: var(--s-4); border: 1px solid var(--border); border-radius: var(--r-lg); background: var(--card); box-shadow: var(--shadow); transition: border-color var(--dur-1) var(--ease), transform var(--dur-1) var(--ease); }
.glance-top { display: flex; align-items: center; gap: var(--s-3); }
.glance-name { flex: 1 1 auto; min-width: 0; font-weight: 600; overflow-wrap: anywhere; }
.glance-row { display: grid; grid-template-columns: 18px minmax(0, 1fr); gap: var(--s-2); font-size: var(--t-14); line-height: var(--lh-14); color: var(--fg2); }
.glance-row svg { width: 16px; height: 16px; margin-top: 2px; }
.glance-row.can svg { color: var(--ok); }
.glance-row.cannot svg { color: var(--fg3); }
.glance-row b { color: var(--fg); font-weight: 600; }
.glance-foot { font-size: var(--t-13); line-height: var(--lh-13); color: var(--fg3); }
@media (max-width: 900px) { .side-end { display: flex; align-items: center; gap: 2px; } }
/* A narrow phone: the mark alone stands for the name (still read out), so Lock keeps its word and its full width. */
@media (max-width: 420px) { .side .brand > span { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; } .side .brand { padding: 0.2rem; } }

/* ---- Lux pass (2026-11-27): one system font, ivory paper and midnight ink with antique gold, layered surfaces, drawn controls,
   quiet motion. Only the drawing changes: every word, control and rule of the pages is as before. ---- */
body { font-family: var(--font); letter-spacing: -0.003em; }
::selection { background: var(--gold-soft); color: var(--fg); }
html { scrollbar-color: var(--field-border) transparent; scrollbar-width: thin; }
h1 { font-family: var(--font); font-weight: 700; letter-spacing: -0.032em; }
h2 { letter-spacing: -0.018em; }
a { text-decoration-thickness: 1px; text-decoration-color: color-mix(in srgb, currentColor 45%, transparent); transition: color var(--dur-1) var(--ease), text-decoration-color var(--dur-1) var(--ease); }
a:hover { text-decoration-color: currentColor; }
/* The rail: a deeper sheet of the same paper. The mark is gold, the name is ink. */
.side { background: var(--side); gap: var(--s-3); padding: 1.25rem 0.85rem 1rem; }
.brand { letter-spacing: -0.03em; padding: 0.2rem 0.6rem 0.5rem; }
.brand svg { color: var(--gold); width: 30px; height: 30px; }
.brand small { letter-spacing: 0.01em; }
.pnav { gap: 3px; }
.pnav-item, .tab, .lock-btn { position: relative; }
.pnav-item { font-size: var(--t-14); line-height: var(--lh-14); font-weight: 500; min-height: 2.6rem; padding: 0.5rem 0.75rem; }
.pnav-item svg, .lock-btn svg { width: 18px; height: 18px; color: var(--fg3); transition: color var(--dur-1) var(--ease); }
.pnav-item:hover svg, .lock-btn:hover svg { color: var(--fg); }
.pnav-item:hover, .lock-btn:hover, .tab:hover { background: color-mix(in srgb, var(--card) 62%, transparent); }
.pnav-item.active { background: var(--card); box-shadow: var(--shadow), inset 0 0 0 1px var(--border); }
.tab.active { background: var(--card); box-shadow: var(--shadow), inset 0 0 0 1px var(--border); }
/* Where you are: a gold bar at the edge of the current page, in both views. */
.pnav-item.active::before, .tab.active::before, .side-link[aria-current=page]::before { content: ''; position: absolute; left: -0.85rem; top: 20%; bottom: 20%; width: 3px; border-radius: var(--r-sm); background: var(--gold); }
.pnav-item.active svg, .pnav-item.within svg, .tab.active svg, .side-link[aria-current=page] svg { color: var(--gold); }
.nav-group { color: var(--fg3); letter-spacing: 0.1em; font-weight: 600; padding-top: 1rem; }
.lock-btn { font-size: var(--t-14); line-height: var(--lh-14); min-height: var(--control-md); padding: 0.5rem 0.75rem; }
.side-link[aria-current=page] { background: var(--card); box-shadow: var(--shadow), inset 0 0 0 1px var(--border); color: var(--fg); font-weight: 600; }
.side-end { display: grid; gap: 3px; padding-top: var(--s-3); border-top: 1px solid var(--border); }
.theme-pick { margin-left: 0.55rem; background: color-mix(in srgb, var(--card) 70%, transparent); }
.theme-pick input:checked + .tp-face { background: var(--card); color: var(--gold); box-shadow: var(--shadow), inset 0 0 0 1px var(--border); }
.side-foot .side-docs { display: inline-flex; align-items: center; min-height: 24px; margin: 0 0 0.6rem; color: var(--accent-ink); font-weight: 600; text-decoration: none; }
/* The page: more air above the title, and the part of the product the page belongs to, said once in small gold capitals. */
.container { padding-top: var(--s-5); }
html:not(.adv) .container { max-width: 760px; }
.crest { display: flex; align-items: center; gap: var(--s-2); margin: 0 0 var(--s-2); color: var(--gold); font-size: var(--t-12); line-height: var(--lh-12); font-weight: 700; letter-spacing: 0.14em; text-transform: uppercase; }
.crest svg { width: 15px; height: 15px; flex: none; }
.crest::after { content: ''; flex: 0 1 3rem; height: 1px; background: color-mix(in srgb, var(--gold) 45%, transparent); }
.lead, html:not(.adv) .lead { font-size: var(--t-16); line-height: var(--lh-16); color: var(--fg2); }
.page-head { margin-bottom: var(--s-5); }
/* The status strip: glass over the page. */
.topstrip { border-radius: var(--r-lg); box-shadow: var(--shadow); padding: var(--s-2) var(--s-2) var(--s-2) var(--s-4); margin-bottom: var(--s-5); }
.topstrip .practice-bar b { background: var(--gold-soft); color: var(--gold); letter-spacing: 0.02em; }
.topstrip .status > a { background: var(--card2); border: 1px solid var(--border); }
.topstrip .status > a.waiting { background: var(--warn-bg); color: var(--warn); border-color: transparent; }
/* Surfaces: a hairline, a soft shadow, and a title that reads as a section. */
.card { padding: var(--s-5); border-radius: var(--r-lg); box-shadow: var(--shadow); }
html:not(.adv) .card { padding: var(--s-5); margin-bottom: var(--s-4); }
.card > h2:first-child, .card > h2:first-of-type { font-size: var(--t-16); line-height: var(--lh-16); letter-spacing: -0.012em; }
.card h3 { color: var(--fg); margin-top: var(--s-5); }
.hint { color: var(--fg3); }
.notice { border-radius: var(--r-md); border: 1px solid color-mix(in srgb, var(--warn) 22%, transparent); padding: var(--s-3) var(--s-4); }
.preview-note { margin: var(--s-4) 0; border: 1px solid var(--border); border-left: 3px solid var(--gold); border-radius: var(--r-md); background: var(--card); padding: var(--s-3) var(--s-4); color: var(--fg2); box-shadow: var(--shadow); }
.preview-note b { color: var(--gold); letter-spacing: 0.02em; }
/* Buttons. Primary is the one accent: ink in light, gold in dark. Danger stays red and never looks like it. */
.btn, button { letter-spacing: 0.002em; }
.btn-primary:hover, button.primary:hover { background: color-mix(in srgb, var(--accent) 88%, var(--card)); border-color: transparent; }
.btn-primary:active, button.primary:active { background: color-mix(in srgb, var(--accent) 94%, var(--fg)); }
button.danger { background: var(--danger); color: #fff; border: 1px solid var(--danger); }
button.danger:hover { filter: none; background: color-mix(in srgb, var(--danger) 88%, var(--fg)); border-color: transparent; }
button.link { color: var(--fg2); text-decoration: underline; text-decoration-color: color-mix(in srgb, currentColor 35%, transparent); text-underline-offset: 3px; border-radius: var(--r-sm); }
.side-foot .side-lock, .live-strip button.link { text-decoration: none; }
/* Fields, drawn the same everywhere. The select's arrow is drawn here (no picture, no request). */
input:not([type]), input[type=text], input[type=number], input[type=password], select, textarea { background: var(--card); box-shadow: inset 0 1px 2px rgba(20,24,36,0.04); }
input:focus, select:focus, textarea:focus { border-color: var(--ring); box-shadow: 0 0 0 3px color-mix(in srgb, var(--ring) 22%, transparent); outline: none; }
select { -webkit-appearance: none; appearance: none; cursor: pointer; padding-right: 2.1rem; background-color: var(--card); background-image: conic-gradient(from -45deg at 50% 100%, currentColor 90deg, transparent 0); background-repeat: no-repeat; background-size: 9px 5px; background-position: right 0.85rem center; text-overflow: ellipsis; }
select:hover { border-color: var(--fg3); }
.field { gap: var(--s-2); color: var(--fg); }
.field > span { font-size: var(--t-13); line-height: var(--lh-13); }
input[type=file] { font: inherit; font-size: var(--t-14); line-height: var(--lh-14); color: var(--fg2); }
input[type=file]::file-selector-button { font: inherit; font-size: var(--t-14); line-height: var(--lh-14); font-weight: 600; margin-right: var(--s-3); min-height: 2.25rem; padding: 0.4rem 0.9rem; border: 1px solid var(--border); border-radius: var(--r-md); background: var(--card); color: var(--fg); cursor: pointer; transition: background var(--dur-1) var(--ease), border-color var(--dur-1) var(--ease); }
input[type=file]::file-selector-button:hover { background: var(--card2); border-color: var(--field-border); }
input[type=range] { accent-color: var(--accent); }
select { min-width: 6.75rem; }
/* The quick-add row on a narrow phone: the text field takes the first line whole; the level and Add share the second. */
@media (max-width: 520px) { #quick-add input[name=text] { flex: 1 1 100%; } #quick-add select { flex: 1 1 8rem; } #quick-add button { flex: 0 0 auto; } }
/* A folded explanation: a drawn chevron that turns, instead of the browser's triangle. */
details.explain > summary, details.ruled-out > summary { list-style: none; display: flex; align-items: center; gap: var(--s-2); color: var(--fg2); font-weight: 500; border-radius: var(--r-sm); }
details.explain > summary::-webkit-details-marker, details.ruled-out > summary::-webkit-details-marker { display: none; }
details.explain > summary::before, details.ruled-out > summary::before { content: ''; flex: none; width: 0.4em; height: 0.4em; margin: 0 0.25em 0 0.15em; border-right: 2px solid var(--gold); border-bottom: 2px solid var(--gold); transform: rotate(-45deg); transition: transform var(--dur-1) var(--ease); }
details.explain[open] > summary::before, details.ruled-out[open] > summary::before { transform: rotate(45deg); }
details.explain > summary:hover, details.ruled-out > summary:hover { color: var(--fg); }
/* Stamps, chips, numbers. */
.pill { font-weight: 600; letter-spacing: 0.005em; }
.chip-btn { box-shadow: var(--shadow); }
.stats > div { background: var(--card2); border: 1px solid var(--border); border-radius: var(--r-md); padding: var(--s-3) var(--s-4); }
.stats > div > span { font-weight: 700; letter-spacing: -0.02em; }
th { color: var(--fg3); font-weight: 600; padding-bottom: var(--s-2); }
td { padding-block: 0.6rem; }
code { background: var(--card2); border-radius: var(--r-sm); padding: 1px 5px; }
pre code, code.token, pre.box code { padding: 0; background: none; }
code.token { padding: var(--s-3); border: 1px solid var(--border); border-radius: var(--r-md); }
pre.box { border-radius: var(--r-md); padding: var(--s-4); }
.dropzone { border: 1.5px dashed color-mix(in srgb, var(--gold) 55%, var(--border)); border-radius: var(--r-lg); padding: var(--s-5); background: color-mix(in srgb, var(--gold-soft) 40%, transparent); color: var(--fg2); transition: background var(--dur-1) var(--ease), border-color var(--dur-1) var(--ease); }
.dropzone.over { background: var(--gold-soft); border-color: var(--gold); }
.leaves { border-style: solid; background: color-mix(in srgb, var(--card2) 55%, transparent); padding: var(--s-3) var(--s-4); }
/* Nothing here yet: a calm plate with the keyhole mark in gold, the line in ink, the next step under it. */
.empty { border: 1px solid var(--border); border-radius: var(--r-lg); background: color-mix(in srgb, var(--card) 70%, var(--card2)); padding: var(--s-6) var(--s-5); gap: var(--s-1); color: var(--fg2); }
/* Menus, dialogs, toasts: the highest surfaces. */
.more-list { box-shadow: var(--lift); border-color: var(--border); }
.more-list > a:hover, .more-list > button:hover { background: var(--card2); }
dialog.ask-first { border-radius: var(--r-lg); padding: var(--s-5) var(--s-5) var(--s-4); box-shadow: var(--lift); }
dialog.ask-first[open] { animation: lift-in var(--dur-3) var(--ease); }
dialog.ask-first::backdrop, dialog::backdrop { background: rgba(8, 10, 18, 0.5); -webkit-backdrop-filter: blur(3px); backdrop-filter: blur(3px); }
.toast { border-radius: var(--r-md); padding: 0.65rem 1.1rem; box-shadow: var(--lift); font-weight: 500; }
/* The foot: the view switch on the left, the page's "Learn more" on the right. */
footer { margin-top: var(--s-7); padding-top: var(--s-4); }
.foot-row .learn-more { display: inline-flex; align-items: center; gap: var(--s-2); min-height: var(--control-md); padding: 0 var(--s-3); border: 1px solid var(--border); border-radius: var(--r-pill); background: var(--card); color: var(--fg); font-weight: 600; text-decoration: none; box-shadow: var(--shadow); transition: border-color var(--dur-1) var(--ease), background var(--dur-1) var(--ease); }
.foot-row .learn-more svg { width: 16px; height: 16px; color: var(--gold); flex: none; }
.foot-row .learn-more span { color: var(--fg3); font-weight: 500; }
html:not(.adv) .foot-row .learn-more span { display: none; }
.foot-row .learn-more:hover { border-color: var(--gold); background: var(--gold-soft); }
/* Quiet motion: a press sinks, a linked tile rises one pixel. Nothing that is read appears by animation. */
/* The strip reads as two calm lines: the practice note, then what left this device with its links at the right. */
.topstrip { display: grid; gap: 0; padding: 0; overflow: hidden; }
.topstrip .practice-bar { padding: var(--s-2) var(--s-4); background: color-mix(in srgb, var(--gold-soft) 45%, transparent); border-bottom: 1px solid var(--border); }
.topstrip .ws { margin: var(--s-2) var(--s-4) 0 !important; justify-self: start; }
.topstrip .status, .topstrip .practice-bar + .status, .topstrip .ws + .status { padding: var(--s-2) var(--s-2) var(--s-2) var(--s-4); border: 0; flex-wrap: wrap; align-items: center; }
.topstrip .status > span:not(.dot) { min-width: 0; flex: 1 1 calc(100% - 1.5rem); }
.topstrip .status > a:first-of-type { margin-left: calc(8px + var(--s-2)); }
.topstrip .status > a { white-space: nowrap; }
@media (max-width: 640px) { .topstrip .status, .topstrip .practice-bar + .status, .topstrip .ws + .status { flex-wrap: wrap; padding: var(--s-2) var(--s-3); } .topstrip .practice-bar { padding: var(--s-2) var(--s-3); } .topstrip .status > span:not(.dot) { flex-basis: calc(100% - 1.5rem); } .topstrip .status > a:first-of-type { margin-left: 0; } }
/* An app's tile: what it can read as short stamps, the scope under them, and what it is not allowed one press away. */
.glance-app { align-content: start; gap: var(--s-3); }
.glance-row.can { grid-template-columns: 18px minmax(0, 1fr); }
.glance-kinds { display: flex; flex-wrap: wrap; gap: 4px; font-size: 0; }
.glance-kinds b { font-size: var(--t-12); line-height: var(--lh-12); font-weight: 600; padding: 2px 8px; border-radius: var(--r-pill); background: var(--ok-bg); color: var(--ok); }
.glance-scope { display: block; margin-top: var(--s-1); font-size: var(--t-13); line-height: var(--lh-13); color: var(--fg3); }
.glance-never > summary { list-style: none; display: inline-flex; align-items: center; gap: var(--s-2); min-height: 28px; cursor: pointer; color: var(--fg2); font-size: var(--t-13); line-height: var(--lh-13); font-weight: 500; border-radius: var(--r-sm); }
.glance-never > summary::-webkit-details-marker { display: none; }
.glance-never > summary svg { width: 16px; height: 16px; color: var(--fg3); }
.glance-never > summary::after { content: ''; width: 0.4em; height: 0.4em; border-right: 2px solid var(--gold); border-bottom: 2px solid var(--gold); transform: rotate(45deg); margin: -0.2em 0 0 0.1em; transition: transform var(--dur-1) var(--ease); }
.glance-never[open] > summary::after { transform: rotate(225deg); margin-top: 0.2em; }
.glance-never .glance-row.cannot { display: block; margin-top: var(--s-1); padding-left: calc(16px + var(--s-2)); font-size: var(--t-13); line-height: var(--lh-13); color: var(--fg3); }
.glance-foot { padding-top: var(--s-2); border-top: 1px solid var(--border); }
/* A phone: the rail is a top bar; the parts bar at the foot marks the current part with gold at its top edge. */
@media (max-width: 900px) {
  .side { padding: 0.5rem 0.6rem; gap: 0.3rem; }
  .brand { padding: 0.2rem 0.3rem; }
  .brand svg { width: 26px; height: 26px; }
  .side-end { display: flex; gap: 2px; padding-top: 0; border-top: 0; }
  .lock-btn { min-height: var(--control-md); padding: 0.4rem 0.6rem; }
  .side-link { width: 40px; padding: 0; }
  .side-link[aria-current=page]::before { display: none; }
  .pnav { padding: 0.25rem 0.3rem calc(0.3rem + env(safe-area-inset-bottom)); gap: 0; }
  .pnav-item { font-size: var(--t-12); line-height: var(--lh-12); min-height: 52px; padding: 0.35rem 0.1rem; }
  .pnav-item svg { width: 20px; height: 20px; }
  .pnav-item.active { background: none; box-shadow: none; }
  .pnav-item.active::before { left: 28%; right: 28%; top: -0.25rem; bottom: auto; width: auto; height: 3px; border-radius: var(--r-sm); }
  .tab.active::before { display: none; }
  .crest { margin-bottom: var(--s-1); }
  footer { margin-top: var(--s-6); }
  .foot-row .learn-more { flex: 1 1 100%; justify-content: center; }
}
/* Royal pass: looks only, inside the design system's own rules: colours from the tokens, sizes from the
   scale, corners from the radii, no glow and no gradient fill. Gold leaf is var(--gold); depth comes from hairlines and borders. */
:root { --hair: color-mix(in srgb, var(--gold) 35%, var(--border)); }
/* The brand lockup: a larger mark, the wordmark in the system serif, a fine gold rule, room above. */
.brand > span { font-family: var(--serif); font-weight: 600; letter-spacing: 0.01em; font-size: var(--t-20); line-height: var(--lh-20); }
.brand small { font-family: var(--font); font-size: var(--t-12); line-height: var(--lh-12); font-weight: 500; letter-spacing: 0.12em; text-transform: uppercase; color: var(--fg3); margin-top: 0.2rem; }
.brand svg { color: var(--gold); border-radius: var(--r-md); transition: transform var(--dur-3) var(--ease); }
a.brand:hover svg { transform: rotate(-6deg); }
@media (min-width: 901px) {
  .side { padding-top: 1.6rem; }
  .side .brand { position: relative; gap: 0.8rem; padding: 0.3rem 0.6rem 1.1rem; margin-bottom: 0.4rem; }
  .side .brand svg { width: 44px; height: 44px; }
  .side .brand > span { font-size: var(--t-28); line-height: var(--lh-28); }
  .side .brand::after { content: ''; position: absolute; left: 0.6rem; right: 0.6rem; bottom: 0; height: 0; border-top: 1px solid var(--hair); }
  .side .brand::before { content: ''; position: absolute; left: 0.6rem; bottom: -2px; width: 5px; height: 5px; background: var(--gold); transform: rotate(45deg); }
}
.bare .brand > span { font-size: var(--t-28); line-height: var(--lh-28); }
/* Each page's main heading as a hero: display serif, the accent word in gold italic, a small diamond-and-rule ornament under it. */
h1 { font-family: var(--serif); font-weight: 600; letter-spacing: -0.012em; }
.main h1 { font-size: var(--t-40); line-height: var(--lh-40); }
.main h1 em, .main .hero h1 em { font-style: italic; font-weight: 500; color: var(--gold); }
.sheet h2 { font-family: var(--serif); font-weight: 600; }
/* Pills and status dots. */
.pill { letter-spacing: 0.02em; }
.dot { outline: 3px solid color-mix(in srgb, currentColor 16%, transparent); }
/* Primary buttons: a firmer edge, a lift on hover, a press. */
.btn-primary, button.primary { border-bottom: 2px solid color-mix(in srgb, var(--accent) 70%, var(--fg)); letter-spacing: 0.01em; transition: transform var(--dur-1) var(--ease), background-color var(--dur-1) var(--ease), border-color var(--dur-1) var(--ease); }
.btn-primary:hover, button.primary:hover { transform: translateY(-1px); border-bottom-color: var(--gold); }
.btn-primary:active, button.primary:active { transform: translateY(1px); border-bottom-width: 1px; }
/* Navigation: the gold active bar, a soft gold wash, smooth transitions. */
.pnav-item, .tab, .side-link { transition: background-color var(--dur-2) var(--ease), color var(--dur-2) var(--ease); }
.pnav-item.active, .tab.active { background-color: color-mix(in srgb, var(--gold-soft) 70%, var(--card)); }
/* Tables and fields. */
th { text-transform: uppercase; letter-spacing: 0.1em; color: var(--fg3); border-bottom: 1px solid var(--hair); }
tbody tr:hover { background-color: color-mix(in srgb, var(--gold-soft) 45%, transparent); }
input:focus, select:focus, textarea:focus { border-color: var(--gold); box-shadow: 0 0 0 3px color-mix(in srgb, var(--gold) 26%, transparent); }
/* The phone bar at the foot. */
@media (max-width: 900px) {
  .side { border-right: 0; border-bottom: 1px solid var(--hair); }
  .side .brand svg { width: 32px; height: 32px; }
  .main h1 { font-size: var(--t-28); line-height: var(--lh-28); }
  .pnav { border-top: 1px solid var(--hair); }
  .pnav-item.active { background: none; color: var(--fg); }
}
/* The lock screen as a showpiece: the keyhole mark drawn above a centred card. */
.container:has(#unlock) { max-width: 560px; margin-inline: auto; text-align: center; }
.container:has(#unlock) > h1::before { content: ''; display: block; width: 72px; height: 72px; margin: 1.5rem auto 1.1rem; border-radius: var(--r-lg); background-color: var(--gold); clip-path: path('M18 0H54A18 18 0 0 1 72 18V54A18 18 0 0 1 54 72H18A18 18 0 0 1 0 54V18A18 18 0 0 1 18 0ZM36 21A9 9 0 0 0 31.5 37.8L28 54H44L40.5 37.8A9 9 0 0 0 36 21Z'); }
.container:has(#unlock) > h1::after { margin-inline: auto; }
.container:has(#unlock) .card { text-align: left; padding: var(--s-5); box-shadow: var(--lift); }
/* A quiet arrival: the page settles in; it is never hidden, and not at all with reduced motion. */
@media (prefers-reduced-motion: no-preference) { .main .container { animation: sb-settle 260ms var(--ease) both; } @keyframes sb-settle { from { transform: translateY(3px); } to { transform: none; } } }
${PALETTE_CSS}
${ROSETTE_CSS}
${REGAL_ROOT}${REGAL_CSS}
@media (prefers-reduced-motion: reduce) { *, *::before, *::after { transition: none !important; animation: none !important; } }
`;

/** The rules as a page carries them: the comments above stay in the source (about 11,000 characters a page; tests/guard-page.test.ts budgets the page). */
const SHIPPED_CSS = CSS.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]+/gm, '').replace(/\n{2,}/g, '\n');

/**
 * "Advanced features": one switch in the foot of every page of the app (and on the Settings page), off unless the person turns it on.
 * The server draws the page with the choice it has stored (the class on the page's root), so there is nothing to wait for; a
 * press changes the page at once and asks Shrugbit to remember it with the vault's other settings. It changes only what is
 * drawn: the same page, with the same words, is sent either way. A choice an earlier version kept in this browser alone is
 * carried over once, then forgotten there.
 */
export const NAV_JS = `
(function () {
  var root = document.documentElement;
  var on = root.classList.contains('adv');
  function boxes() { try { return document.querySelectorAll('input[data-adv-switch]'); } catch (e) { return []; } }
  function draw(v) { root.classList.toggle('adv', v); try { var fs = document.querySelectorAll('details.fold'); for (var j = 0; j < fs.length; j++) fs[j].open = v; } catch (e) { /* a closed line stays closed */ } var bs = boxes(); for (var i = 0; i < bs.length; i++) { bs[i].checked = v; bs[i].setAttribute('aria-checked', v ? 'true' : 'false'); } }
  function keep(v) {
    try {
      return fetch('/api/display/advanced', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on: v }) })
        .then(function (r) { if (!r || !r.ok) throw new Error('not kept'); });
    } catch (e) { return Promise.reject(e); }
  }
  function choose(v) {
    on = !!v; draw(on);
    return keep(on).catch(function () { try { toast('Shown this way for now. Shrugbit could not remember the choice, so the next page starts in the simple view.', 'note'); } catch (e) { /* the page still changed */ } });
  }
  draw(on);
  try {
    var was = localStorage.getItem('shrugbit-advanced');
    if (was !== null) { localStorage.removeItem('shrugbit-advanced'); if (was === '1' && !on && boxes().length) choose(true); }
  } catch (e) { /* no earlier choice to carry over */ }
  document.addEventListener('change', function (e) {
    var b = e && e.target;
    if (!b || typeof b.hasAttribute !== 'function' || !b.hasAttribute('data-adv-switch')) return;
    choose(!!b.checked);
  });
})();`;

/*
 * The line a decision keeps across its reload (keepSaying and reloadSaying, in SHARED_JS below). A decision's page reloads at once and
 * still says what happened ("Keep blocked" showed its line for 0.6 s before the reload took it away).
 * Fixed words built by the page's script, with at most an app's name, a count of apps or a number of minutes filled in: nothing from a
 * note and no message from a server. Lock (SIDE_LOCK_JS, and the Apps page's Lock everything) keeps fixed words about the standby
 * server, never its error text. Kept in this tab's sessionStorage for 15 seconds, read once and removed; a browser may keep
 * sessionStorage on disk to restore a session. This note sits here, outside the shipped script, so pages that must not name a standby
 * server (the locked page on the internet side, tests/told-wording.test.ts) carry no such word.
 */
// The notes on the shared page script live here, outside the string, so they are not sent in every page (the Guard
// page's size budget, tests/guard-page.test.ts). The script itself is unchanged.
// kind true = an error: announced at once (alert), red, and it stays three times as long, long enough to read twice.
// kind 'note' = guidance, not a fault (the browser refused the clipboard; here is what to press): the normal look and a polite
// announcement, but as long on screen as an error, because the person has to read it and then act.
// The browser says only "Failed to fetch" when Shrugbit is not there to answer (stopped, or the Mac asleep).
// (silent-drop class): a route that kept less than it was sent says so in `notice`; it is always shown, beside the page's
// own success toast, and carried across the reload most pages make after a change.
// Undo (Q8, src/ui/toast.ts): after a change with a true way back, "Moved to the Trash. Undo" for six seconds, held while the pointer
// or the keyboard is on it, Cmd-Z or Ctrl-Z outside a text field. Most pages reload after a change, so the toast is carried across
// one reload in this tab: only its few words and a one-time ticket, never a note's words, title or id. A change with no way back
// gets the same toast without Undo.
const SHARED_JS = `
/** After closing the vault: where closing ends the process, wait for it to come back, then show the locked page. */
async function afterClose(r) {
  if (r && r.restarting) {
    await new Promise(s => setTimeout(s, 1200));
    for (let i = 0; i < 40; i++) { try { if ((await fetch('/healthz')).ok) break; } catch (e) { /* still starting */ } await new Promise(s => setTimeout(s, 500)); }
  }
  location.reload();
}
const toastEl = document.getElementById('toast');
function toast(msg, kind) {
  const isError = kind === true;
  toastEl.setAttribute('role', isError ? 'alert' : 'status');
  toastEl.textContent = msg;
  toastEl.className = 'toast show' + (isError ? ' error' : '');
  clearTimeout(toastEl._t);
  toastEl._t = setTimeout(() => { toastEl.className = 'toast'; }, kind ? 9600 : 3200);
}
const NO_ANSWER = ${JSON.stringify(NO_ANSWER)};
async function api(path, body, extra) {
  let r;
  try { r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Shrugbit-Undo': '1', ...(extra || {}) }, body: JSON.stringify(body || {}) }); }
  catch (e) { throw new Error(NO_ANSWER); }
  let j = {};
  try { j = await r.json(); } catch (e) { j = { error: 'unexpected response' }; }
  if (!r.ok) throw new Error(j.error || ('request failed: ' + r.status));
  if (j && j.undo) { try { offerUndo(j.undo, true); } catch (e) { /* the change is made; only its toast is missing */ } }
  if (j && typeof j.notice === 'string' && j.notice) { try { showNotice(j.notice, true); } catch (e) { toast(j.notice, true); } }
  return j;
}
const NOTICE_KEY = 'shrugbit-notice';
function showNotice(msg, fresh) {
  const text = String(msg).slice(0, 600);
  if (fresh) { try { sessionStorage.setItem(NOTICE_KEY, JSON.stringify({ at: Date.now(), msg: text })); } catch (e) { /* shown here only */ } }
  const stack = document.getElementById('toast-stack');
  if (!stack) { toast(text, true); return null; }
  const t = document.createElement('div');
  t.className = 'toast show toast-undo toast-notice';
  t.setAttribute('role', 'alert');
  const words = document.createElement('span');
  words.textContent = text;
  t.appendChild(words);
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'toast-btn'; b.textContent = 'OK';
  b.addEventListener('click', () => { clearTimeout(t._t); if (t.parentNode) t.parentNode.removeChild(t); try { sessionStorage.removeItem(NOTICE_KEY); } catch (e) { /* gone */ } });
  t.appendChild(b);
  stack.appendChild(t);
  t._t = setTimeout(() => { if (t.parentNode) t.parentNode.removeChild(t); }, 20000);
  return t;
}
try {
  const n = JSON.parse(sessionStorage.getItem(NOTICE_KEY) || 'null');
  sessionStorage.removeItem(NOTICE_KEY);
  if (n && typeof n.msg === 'string' && Date.now() - n.at < 15000) showNotice(n.msg, false);
} catch (e) { /* nothing carried over */ }
const UNDO_KEY = 'shrugbit-undo';
const UNDO_MS = 6000;
const toastStack = document.getElementById('toast-stack');
function forgetUndo(token) { try { const p = JSON.parse(sessionStorage.getItem(UNDO_KEY) || 'null'); if (!p || !token || p.token === token) sessionStorage.removeItem(UNDO_KEY); } catch (e) { /* nothing kept */ } }
function dropToast(t) { if (!t) return; clearTimeout(t._t); if (t.parentNode) t.parentNode.removeChild(t); forgetUndo(t._token); }
function offerUndo(u, fresh) {
  if (!u || typeof u.done !== 'string' || !toastStack) return null;
  const token = typeof u.token === 'string' && /^[a-f0-9]{32}$/.test(u.token) ? u.token : '';
  if (fresh) { try { if (token) sessionStorage.setItem(UNDO_KEY, JSON.stringify({ at: Date.now(), done: u.done.slice(0, 200), token })); else sessionStorage.removeItem(UNDO_KEY); } catch (e) { /* shown here only */ } }
  const t = document.createElement('div');
  t.className = 'toast show toast-undo';
  const words = document.createElement('span');
  words.textContent = u.done;
  t.appendChild(words);
  if (token) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'toast-btn'; b.textContent = 'Undo';
    b.setAttribute('aria-keyshortcuts', 'Meta+Z Control+Z');
    b.addEventListener('click', () => runUndo(t));
    t.appendChild(b);
    t._token = token;
  }
  while (toastStack.children.length >= 3) dropToast(toastStack.firstElementChild);
  toastStack.appendChild(t);
  let left = UNDO_MS, since = Date.now(), held = false;
  const go = () => { if (!held) return; held = false; since = Date.now(); clearTimeout(t._t); t._t = setTimeout(() => dropToast(t), left); };
  const hold = () => { if (held) return; held = true; clearTimeout(t._t); left = Math.max(2000, left - (Date.now() - since)); };
  t.addEventListener('mouseenter', hold); t.addEventListener('focusin', hold);
  t.addEventListener('mouseleave', go); t.addEventListener('focusout', go);
  t._t = setTimeout(() => dropToast(t), left);
  return t;
}
async function runUndo(t) {
  if (!t || !t._token || t._busy) return;
  t._busy = true;
  const token = t._token;
  forgetUndo(token);
  const b = t.querySelector('button');
  if (b) b.disabled = true;
  try {
    const r = await api('/api/undo', { token });
    clearTimeout(t._t);
    t._token = '';
    t.firstChild.textContent = r.done || 'Undone.';
    if (b) b.remove();
    setTimeout(() => location.reload(), 700);
  } catch (err) { dropToast(t); toast(err.message, true); }
}
document.addEventListener('keydown', (e) => {
  if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || (e.key !== 'z' && e.key !== 'Z')) return;
  const el = e.target;
  if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName || ''))) return;
  const all = toastStack ? [...toastStack.children].filter(x => x._token && !x._busy) : [];
  if (!all.length) return;
  e.preventDefault();
  runUndo(all[all.length - 1]);
});
try {
  const p = JSON.parse(sessionStorage.getItem(UNDO_KEY) || 'null');
  if (p && p.token && Date.now() - p.at < 15000) offerUndo(p, false); else if (p) sessionStorage.removeItem(UNDO_KEY);
} catch (e) { /* nothing carried over */ }
// A decision's line kept across its reload: fixed words only, read once (see the note above SHARED_JS in layout.ts).
const FLASH_KEY = 'shrugbit-flash';
/** Is the simple view on? */
function simpleView() { try { return !document.documentElement.classList.contains('adv'); } catch (e) { return true; } }
function keepSaying(msg) { try { sessionStorage.setItem(FLASH_KEY, JSON.stringify({ at: Date.now(), msg: String(msg).slice(0, 200) })); } catch (e) { /* shown here only */ } }
function reloadSaying(msg) { keepSaying(msg); location.reload(); }
/**
 * One question in the page before an action that cannot simply be undone (UX audit 2026-11-21, defect 13; UX final 2026-11-23): the
 * question, and two buttons named for what they do, Cancel first in focus. Escape is Cancel and focus goes back to the button that asked.
 * Drawn by this script (no second script, no new policy); where a dialog cannot be shown it asks with the browser's own question.
 */
function askFirst(question, verb) {
  let d = null;
  try { d = document.createElement('dialog'); } catch (e) { d = null; }
  if (!d || typeof d.showModal !== 'function') return Promise.resolve(confirm(question));
  return new Promise((res) => {
    const back = document.activeElement;
    d.className = 'ask-first';
    d.setAttribute('aria-labelledby', 'ask-first-q');
    const q = document.createElement('p'); q.id = 'ask-first-q'; q.textContent = question;
    const row = document.createElement('div'); row.className = 'row';
    const no = document.createElement('button'); no.type = 'button'; no.textContent = 'Cancel';
    const yes = document.createElement('button'); yes.type = 'button'; yes.className = 'primary'; yes.textContent = verb || 'Yes';
    row.appendChild(yes); row.appendChild(no); d.appendChild(q); d.appendChild(row);
    let done = false;
    const end = (v) => { if (done) return; done = true; try { d.close(); } catch (e) { /* closed */ } d.remove(); if (back && typeof back.focus === 'function') back.focus(); res(v); };
    yes.addEventListener('click', () => end(true));
    no.addEventListener('click', () => end(false));
    d.addEventListener('cancel', (e) => { e.preventDefault(); end(false); });
    d.addEventListener('close', () => end(false));
    document.body.appendChild(d);
    d.showModal();
    no.focus();
  });
}
try {
  const f = JSON.parse(sessionStorage.getItem(FLASH_KEY) || 'null');
  sessionStorage.removeItem(FLASH_KEY);
  if (f && typeof f.msg === 'string' && typeof f.at === 'number' && Date.now() - f.at < 15000) toast(f.msg);
} catch (e) { /* nothing carried over */ }
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
// A field left empty or wrong is answered in the page's own words, in place of the browser's bubble: once, on the first one.
document.addEventListener('invalid', (e) => { const t = e.target; e.preventDefault(); if (t.form && t !== t.form.querySelector(':invalid')) return; t.focus(); toast(t.validity.valueMissing ? 'Fill this in first.' : t.validationMessage); }, true);
function localDay(iso) { const d = new Date(iso); if (isNaN(d)) return String(iso); return ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()] + ' ' + d.getDate() + (d.getFullYear() === new Date().getFullYear() ? '' : ', ' + d.getFullYear()); }
function localTime(iso, secs) { const d = new Date(iso); if (isNaN(d)) return String(iso); const p = (n) => String(n).padStart(2, '0'); const day = localDay(iso); return (d.toDateString() === new Date().toDateString() ? 'Today' : day + ',') + ' ' + (d.getHours() % 12 || 12) + ':' + p(d.getMinutes()) + (secs ? ':' + p(d.getSeconds()) : '') + (d.getHours() < 12 ? ' AM' : ' PM'); }
document.querySelectorAll('time[datetime]').forEach(t => { t.title = t.getAttribute('datetime'); t.textContent = t.dataset.day === '1' ? localDay(t.getAttribute('datetime')) : localTime(t.getAttribute('datetime'), t.dataset.secs === '1'); });
// After an action that reloads the page, keyboard focus comes back to what was acted on (the same button, or the one now in
// its place in the list), else to the card it was in; it used to start again at the top of the sidebar (2026-10-27). Only
// the page's own names for things are kept, for half a minute, in this tab: never a note's words, title or id.
const FOCUS_KEY = 'shrugbit-focus';
const plainId = (s) => (/^[a-z][a-z0-9-]{0,40}$/.test(s || '') ? s : '');
function rememberFocus(el, form, kb) {
  try {
    const cards = [...document.querySelectorAll('.card')];
    const card = el ? el.closest('.card') : null;
    const action = el && el.dataset ? (el.dataset.action || '') : '';
    const rec = { path: location.pathname, at: Date.now(), id: el ? plainId(el.id) : '', action: plainId(action),
      n: action ? [...document.querySelectorAll('[data-action]')].filter(x => x.dataset.action === action).indexOf(el) : -1,
      form: form ? plainId(form.id) : '', card: card ? (plainId(card.id) ? '#' + card.id : cards.indexOf(card)) : -1, kb: !!kb };
    sessionStorage.setItem(FOCUS_KEY, JSON.stringify(rec));
  } catch (e) { /* storage refused: the page still works, focus starts at the top */ }
}
function restoreFocus() {
  let rec = null;
  try { rec = JSON.parse(sessionStorage.getItem(FOCUS_KEY) || 'null'); sessionStorage.removeItem(FOCUS_KEY); } catch (e) { return null; }
  if (!rec || rec.path !== location.pathname || !(Date.now() - rec.at < 30000)) return null;
  const nav = window.performance && performance.getEntriesByType ? performance.getEntriesByType('navigation')[0] : null;
  if (nav && nav.type !== 'reload') return null;
  const usable = (x) => x && !x.disabled && !x.hidden && x.getClientRects().length > 0;
  let el = null;
  if (rec.form) { const f = document.getElementById(rec.form); if (f) el = [...f.querySelectorAll('input[type=text], textarea')].find(usable) || null; }
  if (!el && rec.id) { const x = document.getElementById(rec.id); if (usable(x)) el = x; }
  if (!el && rec.action) {
    const list = [...document.querySelectorAll('[data-action]')].filter(x => x.dataset.action === rec.action && usable(x));
    if (list.length) el = list[Math.max(0, Math.min(rec.n, list.length - 1))];
  }
  if (!el && rec.card !== -1) {
    const card = typeof rec.card === 'string' ? document.querySelector(rec.card) : document.querySelectorAll('.card')[rec.card];
    if (card) { if (!card.hasAttribute('tabindex')) card.setAttribute('tabindex', '-1'); el = card; }
  }
  if (!el) return null;
  el.focus({ preventScroll: true });
  // A key press brought the reload: the ring shows where focus came back to (a browser draws none for focus a script gives).
  if (rec.kb) { el.classList.add('focus-back'); el.addEventListener('blur', () => el.classList.remove('focus-back'), { once: true }); }
  const r = el.getBoundingClientRect();
  if (r.top < 0 || r.bottom > innerHeight) el.scrollIntoView({ block: 'center' });
  return el;
}
const handlers = {};
document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-action]');
  if (!el || el.tagName === 'SELECT') return;
  const h = handlers[el.dataset.action];
  if (!h) return;
  e.preventDefault();
  // A click made by a key (Enter or Space on a button) has no mouse position: detail is 0.
  rememberFocus(el, null, e.detail === 0);
  try { await h(el, e); } catch (err) { toast(err.message, true); }
});
// Anything clickable that is not a real button or link (a sentence on a note's page) also answers Enter and Space.
document.addEventListener('keydown', async (e) => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const el = e.target.closest('[data-action]');
  if (!el || el !== e.target || /^(BUTTON|A|INPUT|SELECT|TEXTAREA|SUMMARY)$/.test(el.tagName)) return;
  const h = handlers[el.dataset.action];
  if (!h) return;
  e.preventDefault();
  rememberFocus(el, null, true);
  try { await h(el, e); } catch (err) { toast(err.message, true); }
});
document.addEventListener('change', async (e) => {
  const el = e.target.closest('select[data-action]');
  if (!el) return;
  rememberFocus(el, null);
  const h = handlers[el.dataset.action];
  if (h) { try { await h(el, e); } catch (err) { toast(err.message, true); } }
});
// The simple view folds the less used parts of a page away. A "More" item (data-reveal) opens the part it names, which is already
// in the page; a link to a place inside a folded part (/share#asks from the status line) opens that part on arrival.
function showPart(el) {
  let x = el;
  while (x && typeof x.closest === 'function') { x = x.closest('.adv'); if (!x) break; x.classList.add('show'); x = x.parentElement; }
  if (el && el.tagName === 'DETAILS') el.open = true;
  for (let d = el; d && typeof d.closest === 'function'; d = d.parentElement) { d = d.closest('details.fold'); if (!d) break; d.open = true; }
}
function closeMore(but) { const open = document.querySelectorAll('details.more[open]'); for (const d of open) { if (d !== but) d.open = false; } }
document.addEventListener('click', (e) => {
  const t = e.target;
  if (!t || typeof t.closest !== 'function') return;
  const r = t.closest('[data-reveal]');
  if (r) {
    // Every part the item names opens (a form's optional fields are several); the first one takes the focus.
    let all = [];
    try { all = [...document.querySelectorAll(r.getAttribute('data-reveal'))]; } catch (err) { all = []; }
    for (const x of all) { showPart(x); x.classList.add('show'); }
    const el = all[0];
    if (el) {
      if (typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'center' });
      const first = typeof el.querySelector === 'function' ? el.querySelector('input:not([type=hidden]):not([hidden]), textarea, select, button, a[href], summary') : null;
      if (first && typeof first.focus === 'function') first.focus({ preventScroll: true });
      else if (typeof el.focus === 'function') { if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1'); el.focus({ preventScroll: true }); }
    }
  }
  // A press on an item closes the menu; so does a press anywhere outside it. A press on its own "More" is the browser's to handle.
  const inside = t.closest('details.more');
  closeMore(inside && !t.closest('.more-list') ? inside : null);
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  const open = document.querySelector('details.more[open]');
  if (!open) return;
  open.open = false;
  const sum = open.querySelector('summary');
  if (sum && typeof sum.focus === 'function') sum.focus();
});
const showHash = () => { try { if (location.hash && location.hash.length > 1) { const at = document.getElementById(decodeURIComponent(location.hash.slice(1))); if (at) { showPart(at); at.scrollIntoView(); } } } catch (e) { /* no such place on this page */ } };
showHash();
if (typeof addEventListener === 'function') addEventListener('hashchange', showHash);
// A form that reloads the page when sent (Add one thing on Me): focus comes back to its first text field.
document.addEventListener('submit', (e) => { rememberFocus(e.submitter || null, e.target, true); }, true);
`;

/** Runs after the page's own script, so what it drew is there to take the focus. */
const AFTER_JS = `
restoreFocus();`;

/** "Pause all apps and lock", in the sidebar of every page (the Apps page's "Lock everything", one click from anywhere). */
const SIDE_LOCK_JS = `
if (!handlers['side-lock']) handlers['side-lock'] = async () => {
  if (!(await askFirst('Pause every connected app now, and lock the vault if encryption is on? Nothing is deleted; you can resume the apps on the Apps page.', 'Pause and lock'))) return;
  const r = await api('/api/panic', {});
  const sbNotTold = !!(r.standby && !r.standby.told);
  const said = r.paused + ' app' + (r.paused === 1 ? '' : 's') + ' paused' + (r.lanes > 0 && simpleView() ? ' (' + (r.lanes === r.paused ? 'all' : r.lanes + ' of them') + ' shown only with Advanced features on)' : '') + (r.locked ? ', vault locked.' : '.') + (r.standby ? ' ' + r.standby.message : '');
  toast(said, sbNotTold);
  // Kept across the reload: fixed words only. The standby message can carry raw error text (a local path, the standby address), and a
  // browser may write sessionStorage to disk, so it is shown in the toast here and never kept.
  const kept = r.paused + ' app' + (r.paused === 1 ? '' : 's') + ' paused' + (r.lanes > 0 && simpleView() ? ' (' + (r.lanes === r.paused ? 'all' : r.lanes + ' of them') + ' shown only with Advanced features on)' : '') + (r.locked ? ', vault locked.' : '.') + (r.standby ? (r.standby.told ? ' Your standby server was told.' : ' Your standby server was not told; the Apps page says what to do.') : '');
  keepSaying(kept);
  setTimeout(() => afterClose(r), sbNotTold ? 8000 : 900);
};`;

/**
 * The theme. Three choices: System (follow this Mac), Light, Dark. The choice is a convenience of this browser only: one
 * first-party cookie, shrugbit_theme, holding exactly "light" or "dark" (no cookie = System). It holds nothing personal, and nothing
 * that is shared, checked, logged or refused reads it. The server reads it when it sends a page and marks the page's root with
 * data-theme (withTheme), so a dark choice is drawn dark from the first frame with no script in the head: one script per page, the
 * Content-Security-Policy unchanged. A value that is not exactly one of the two, or a cookie header that cannot be read, gives no mark:
 * the page follows this Mac's setting, as it did before the control existed.
 */
export const THEME_KEY = 'shrugbit-theme';
export const THEME_COOKIE = 'shrugbit_theme';

/** The theme the request's cookie header asks for, or null (System). Only the two exact words count; two cookies of the name count as none. */
export function themeFromCookie(header: unknown): 'light' | 'dark' | null {
  if (typeof header !== 'string' || header.length > 8192) return null;
  const values: string[] = [];
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i >= 0 && part.slice(0, i).trim() === THEME_COOKIE) values.push(part.slice(i + 1).trim());
  }
  if (values.length !== 1) return null;
  return values[0] === 'light' ? 'light' : values[0] === 'dark' ? 'dark' : null;
}

/** The page with its root marked for the chosen theme. The attribute is a constant per choice: nothing from the request is written. */
export function withTheme(html: string, theme: 'light' | 'dark' | null): string {
  const attr = theme === 'dark' ? ' data-theme="dark"' : theme === 'light' ? ' data-theme="light"' : '';
  if (!attr) return html;
  // Only the page's own opening tag, at the very start: nothing in a note's words can stand in for it (those are escaped anyway).
  return html.startsWith('<!DOCTYPE html>\n<html lang="en"') ? html.replace('<!DOCTYPE html>\n<html lang="en"', `<!DOCTYPE html>\n<html lang="en"${attr}`) : html;
}

/** Keeps the control in step with the root; a press changes the page at once and sets the cookie, so the next page is drawn the same. */
export const THEME_JS = `
(function () {
  try {
    var root = document.documentElement;
    var KEY = '${THEME_KEY}';
    var now = function () { var t = root.getAttribute('data-theme'); return t === 'light' || t === 'dark' ? t : 'system'; };
    var sync = function () { var rs = document.querySelectorAll('input[name="' + KEY + '"]'); var v = now(); for (var i = 0; i < rs.length; i++) rs[i].checked = rs[i].value === v; };
    sync();
    document.addEventListener('change', function (e) {
      var b = e && e.target;
      if (!b || b.name !== KEY) return;
      var v = b.value === 'light' || b.value === 'dark' ? b.value : 'system';
      if (v === 'system') root.removeAttribute('data-theme'); else root.setAttribute('data-theme', v);
      sync();
      try {
        var secure = typeof location !== 'undefined' && location.protocol === 'https:' ? '; Secure' : '';
        document.cookie = '${THEME_COOKIE}=' + (v === 'system' ? '' : v) + '; Path=/; SameSite=Strict; Max-Age=' + (v === 'system' ? '0' : '31536000') + secure;
      } catch (err) { /* shown this way on this page only */ }
    });
  } catch (e) { /* the page works without the control */ }
})();`;

const THEME_ICONS: Array<[string, string, string]> = [
  ['system', 'System', '<rect x="3" y="4.5" width="18" height="12" rx="2"/><path d="M9 20h6M12 16.5V20"/>'],
  ['light', 'Light', '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4"/>'],
  ['dark', 'Dark', '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>'],
];

/** The control itself: a group named Theme of three radio buttons, each named by a word for a screen reader and a tooltip for the pointer. */
export const THEME_PICK = `<fieldset class="theme-pick" data-theme-pick><legend class="sr">Theme</legend>${THEME_ICONS.map(([v, word, d]) =>
  `<label title="${word} theme"><input type="radio" name="${THEME_KEY}" value="${v}"${v === 'system' ? ' checked' : ''}><span class="tp-face"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg></span><span class="sr">${word}</span></label>`).join('')}</fieldset>`;

/** The mark: a keyhole in a rounded square. Inline, so it needs no request and works offline and in dark mode. */
export const MARK = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="1.5" y="1.5" width="21" height="21" rx="6.5" fill="currentColor"/><path d="M8 1.5h8a6.5 6.5 0 0 1 6.5 6.5v4.5C17 14.5 9 15 1.5 11V8A6.5 6.5 0 0 1 8 1.5z" fill="#fff" fill-opacity="0.18"/><rect x="3.1" y="3.1" width="17.8" height="17.8" rx="5.1" fill="none" stroke="#fff" stroke-opacity="0.4" stroke-width="0.6"/><circle cx="12" cy="9.9" r="2.85" fill="var(--bg)"/><path d="M10.75 12.1h2.5l0.95 5.2H9.8z" fill="var(--bg)"/><circle cx="18.2" cy="5.8" r="0.9" fill="#fff" fill-opacity="0.8"/></svg>';
const FAVICON = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect x="2" y="2" width="20" height="20" rx="6" fill="#111"/><circle cx="12" cy="10" r="3" fill="#fff"/><path d="M10.6 12.5h2.8l1 5H9.6z" fill="#fff"/></svg>');

/** Where the server puts the live status line (what left this device today); pages themselves know nothing about it. */
export const STATUS_SLOT = '<!--shrugbit:status-->';

/**
 * The button that opens the practice vault: asks this Shrugbit to start it, then goes there. Used by the pages that
 * offer the demo, the tour and the sample notes in a person's own vault, where those never write.
 */
export const PRACTICE_HANDLER = `handlers.practice = async (el) => {
  const label = el.textContent;
  el.disabled = true; el.textContent = 'Starting the practice vault...';
  try { const r = await api('/api/practice/open', { path: el.dataset.path || '/' }); location.href = r.url; }
  catch (err) { toast(err.message, true); el.disabled = false; el.textContent = label; }
};`;

/** One line icon per page, drawn for this app (24 x 24, stroked in the text colour). */
const ICONS: Record<Tab, string> = {
  start: '<path d="M3.5 11 12 4l8.5 7"/><path d="M6 9.8V20h12V9.8"/><path d="M10 20v-5h4v5"/>',
  me: '<circle cx="12" cy="8" r="3.8"/><path d="M4.5 20.5c1.4-3.8 4.2-5.6 7.5-5.6s6.1 1.8 7.5 5.6"/>',
  import: '<path d="M12 3.5v11"/><path d="m7.5 10.5 4.5 4.5 4.5-4.5"/><path d="M4 16.5v3.5h16v-3.5"/>',
  profile: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><circle cx="9" cy="11" r="2.2"/><path d="M5.8 16.2c.8-1.6 1.9-2.4 3.2-2.4s2.4.8 3.2 2.4"/><path d="M14.5 10h4M14.5 13.5h3"/>',
  chest: '<rect x="4.5" y="10" width="15" height="10.5" rx="2.5"/><path d="M8 10V7.5a4 4 0 0 1 8 0V10"/><path d="M12 14v2.5"/>',
  share: '<circle cx="6" cy="12" r="2.6"/><circle cx="18" cy="6" r="2.6"/><circle cx="18" cy="18" r="2.6"/><path d="m8.4 10.8 7.2-3.6M8.4 13.2l7.2 3.6"/>',
  vault: '<path d="M12 3 19.5 6v5.6c0 4.4-3.1 7.9-7.5 9.4-4.4-1.5-7.5-5-7.5-9.4V6z"/><path d="m9 12 2.2 2.2L15.5 10"/>',
  demo: '<circle cx="12" cy="12" r="9"/><path d="M10.2 8.6v6.8l5.6-3.4z"/>',
  guard: '<path d="M4 6.5h16M4 17.5h16"/><path d="M7 6.5v11M12 6.5v11M17 6.5v11"/><path d="M4 12h3M17 12h3"/>',
  tags: '<path d="M3.5 12.2V4.5a1 1 0 0 1 1-1h7.7l8.3 8.3-8.7 8.7z"/><circle cx="8" cy="8" r="1.5"/>',
  ask: '<path d="M4 5.5h16v10.5H10l-6 4z"/><path d="M8.5 10h7M8.5 12.8h4"/>',
  wishlist: '<path d="M5 8.5h14l-1.2 11.5H6.2z"/><path d="M9 8.5a3 3 0 0 1 6 0"/>',
  ledger: '<path d="M9 6.5h11M9 12h11M9 17.5h11"/><circle cx="4.8" cy="6.5" r="1.1"/><circle cx="4.8" cy="12" r="1.1"/><circle cx="4.8" cy="17.5" r="1.1"/>',
  verify: '<circle cx="12" cy="12" r="9"/><path d="m8 12.3 2.8 2.8L16.2 9.5"/>',
  market: '<path d="m4.2 9 1.6-5h12.4l1.6 5"/><path d="M4 9h16v1.6a2.9 2.9 0 0 1-5.3 1.6 2.9 2.9 0 0 1-5.4 0A2.9 2.9 0 0 1 4 10.6z"/><path d="M5.5 13.5V20h13v-6.5"/>',
  check: '<path d=\"M12 3 19.5 6v5.6c0 4.4-3.1 7.9-7.5 9.4-4.4-1.5-7.5-5-7.5-9.4V6z\"/><path d=\"M9 11.5h6M9 14.5h4\"/><circle cx=\"12\" cy=\"8.2\" r=\"0.9\"/>',
  phone: '<rect x="7" y="2.5" width="10" height="19" rx="2.4"/><path d="M10.5 18.5h3"/>',
  docs: '<path d="M4 5.5c2.7-1 5.3-1 8 .8v13.4c-2.7-1.8-5.3-1.8-8-.8z"/><path d="M20 5.5c-2.7-1-5.3-1-8 .8v13.4c2.7-1.8 5.3-1.8 8-.8z"/>',
};
const icon = (t: Tab) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[t] ?? ''}</svg>`;

/** The opening tag of every page. The server adds the person's stored choice to it (withAdvanced); a page drawn without the server is the simple view. */
export const HTML_OPEN = '<html lang="en">';
const HTML_OPEN_ADVANCED = '<html lang="en" class="adv">';

/**
 * The page as the person chose to see it: with "Advanced features" on, the root carries the class that draws every block marked adv.
 * Only the first opening tag is touched, so nothing in a note's own words can stand in for it (those are escaped anyway).
 */
export function withAdvanced(html: string, on: boolean): string {
  // The same page is sent either way, closed lines and all (fold.ts); the page's script opens them in the Advanced view.
  const tab = /<main class="main"[^>]*data-p="([a-z]+)"/.exec(html)?.[1];
  const folded = tab ? foldPage(html, FOLDS[tab] ?? []) : html;
  return on ? folded.replace(HTML_OPEN, HTML_OPEN_ADVANCED) : folded;
}

/**
 * One name per page: the same word in both navigations, the heading and the browser tab, whether
 * "Advanced features" is on or off (before, turning it on renamed the page the person stood on). The words are the
 * simple view's. The title keeps the form "Shrugbit Notes": the server puts a workspace's name in front of "<title>Shrugbit ".
 */
export const PAGE_NAMES: Partial<Record<Tab, string>> = { me: 'Notes', share: 'Apps', verify: 'Proofs', wishlist: 'Market', vault: 'Settings', tags: 'Review', chest: 'Chest', market: 'Proof market', profile: 'Profile', phone: 'Phone' };

/** The switch itself: a real checkbox, so it works from the keyboard and reads as a switch. One on every page's foot, one on the Settings page. */
export function advancedSwitch(): string {
  return '<label class="switch adv-switch"><input type="checkbox" role="switch" data-adv-switch aria-checked="false"><span></span><span class="sw-text">Advanced features</span></label>';
}

/** One secondary action of a page, for its "More" menu: opens a folded part of this page (reveal), goes to a page (href), or runs a page action. */
export interface MoreItem { label: string; reveal?: string; href?: string; action?: string; attrs?: string }

/**
 * The simple view's single "More" menu: every secondary action of a page in one place. It is drawn only in the simple view;
 * with "Advanced features" on, the parts it opens are on the page already.
 */
export function moreMenu(items: MoreItem[], label = 'More'): string {
  const list = items.filter(Boolean).map(i => i.href
    ? `<a href="${esc(i.href)}"${i.attrs ? ` ${i.attrs}` : ''}>${esc(i.label)}</a>`
    : `<button type="button"${i.reveal ? ` data-reveal="${esc(i.reveal)}"` : ''}${i.action ? ` data-action="${esc(i.action)}"` : ''}${i.attrs ? ` ${i.attrs}` : ''}>${esc(i.label)}</button>`).join('');
  return list ? `<details class="more basic"><summary>${esc(label)}</summary><div class="more-list">${list}</div></details>` : '';
}

/** The row under a page's heading in the simple view: the one main action (markup of a button or link), then "More". */
export function actionRow(primary: string, items: MoreItem[] = []): string {
  return `<div class="actions basic">${primary}${moreMenu(items)}</div>`;
}

/** Nothing here yet: one bold line, and what to do next in a few words. */
/** The contextual "Learn more" link of a page: the shipped document that explains it, read inside the app (src/ui/docs.ts). */
export function learnMore(tab: Tab | string): string {
  const d = DOCS.find(x => x.key === LEARN[tab]);
  return d ? `<a class="learn-more" href="/docs?d=${d.key}">${DOCS_ICON}Learn more<span>${esc(d.title)}</span></a>` : '';
}

export function emptyState(title: string, next = ''): string {
  return `<p class="empty"><b>${esc(title)}</b>${next ? esc(next) : ''}</p>`;
}

/**
 * The simple view's navigation: the five parts of Shrugbit (the vault of notes, Guard, the Iron Chest, proofs, the private market),
 * then Ask and Apps. One word each. `under` lists the pages that belong to a part, so the part stays marked while the person is on one.
 */
export type Part = 'notes' | 'guard' | 'chest' | 'proofs' | 'market' | 'ask' | 'apps';
export const PARTS: Array<{ part: Part; label: string; href: string; tab: Tab; under: Tab[]; dot: boolean }> = [
  { part: 'notes', label: 'Notes', href: '/me', tab: 'me', under: ['import', 'tags', 'profile'], dot: true },
  { part: 'guard', label: 'Guard', href: '/guard', tab: 'guard', under: [], dot: true },
  { part: 'chest', label: 'Chest', href: '/chest', tab: 'chest', under: [], dot: true },
  { part: 'proofs', label: 'Proofs', href: '/verify', tab: 'verify', under: [], dot: true },
  { part: 'market', label: 'Market', href: '/wishlist', tab: 'wishlist', under: ['market'], dot: true },
  { part: 'ask', label: 'Ask', href: '/ask', tab: 'ask', under: [], dot: false },
  { part: 'apps', label: 'Apps', href: '/share', tab: 'share', under: ['ledger', 'phone'], dot: true },
];

/** Where the server puts a part's mark; a page drawn without the server shows none (no claim is better than a guess). */
export const dotSlot = (part: Part): string => `<!--shrugbit:dot:${part}-->`;
export const DOT_SLOTS = /<!--shrugbit:dot:([a-z]+)-->/g;

/**
 * The mark beside a part: ok = nothing there waits for the person; wait = something there waits for them; none = nothing there
 * yet, or it could not be read. The words are for a screen reader and the pointer; the shape differs as well as the colour.
 */
export function partDot(state: 'ok' | 'wait' | 'none', words: string): string {
  return `<span class="pdot pdot-${state}" title="${esc(words)}"></span><span class="sr">, ${esc(words)}</span>`;
}

/** What the palette lists as pages: the simple view's words first (Notes, Chest, Apps), then every page by its name in the full list. */
function paletteList(tabs: Array<[Tab, string, string]>): PalettePage[] {
  const out: PalettePage[] = PARTS.map(p => ({ t: p.label, href: p.href, k: tabs.find(x => x[0] === p.tab)?.[1] ?? '' }));
  for (const [, label, href] of tabs) if (!out.some(o => o.t === label || o.href === href)) out.push({ t: label, href, k: '' });
  const AKA: Record<string, string> = { '/me': 'me', '/share': 'share', '/verify': 'verify', '/wishlist': 'wishlist', '/vault': 'vault encryption backup', '/tags': 'tags', '/chest': 'iron chest' };
  for (const o of out) o.k = `${o.k} ${AKA[o.href] ?? ''}`.trim();
  out.push({ t: 'Docs', href: '/docs', k: 'documents read me security spec white paper help' });
  return out;
}

/** The part of the product a page belongs to, said once above its title in small capitals with the page's own mark. Home and Docs carry none. */
const CREST: Partial<Record<Tab, string>> = { me: 'Everyday', import: 'Everyday', profile: 'Everyday', tags: 'Everyday', ask: 'Everyday', guard: 'Protect', chest: 'Protect', vault: 'Protect', share: 'Protect', ledger: 'Protect', phone: 'Protect', check: 'Protect', verify: 'Prove and shop', wishlist: 'Prove and shop', market: 'Prove and shop' };
function crest(tab: Tab): string {
  const word = CREST[tab];
  return word ? `<p class="crest">${icon(tab)}<span>${word}</span></p>\n` : '';
}

const NOTES_ICON = '<path d="M6.5 3.5h8l3.5 3.5v13.5h-11.5z"/><path d="M14.5 3.5V7H18"/><path d="M9.5 11.5h5M9.5 15h5"/>';
const GEAR_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8"/></svg>';
const DOCS_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${'<path d="M4 5.5c2.7-1 5.3-1 8 .8v13.4c-2.7-1.8-5.3-1.8-8-.8z"/><path d="M20 5.5c-2.7-1-5.3-1-8 .8v13.4c2.7-1.8 5.3-1.8 8-.8z"/>'}</svg>`;
const LOCK_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/></svg>';

/**
 * A page for the internet side of phone mode (phone/public-entry.ts): no navigation to the app's own pages (they are not
 * served there), no status line and no workspace name; the toast and the call helper only. It has no switch either, so it is always
 * drawn in full: nothing on a page a person decides on from their phone is folded away.
 */
function barePage(opts: { title: string; body: string; script?: string; nonce: string }): string {
  return `<!DOCTYPE html>
<html lang="en" class="adv">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="Shrugbit">
<title>Shrugbit ${esc(opts.title)}</title>
<link rel="icon" href="${FAVICON}">
<style>${SHIPPED_CSS}
.bare { max-width: 560px; margin: 0 auto; padding: 1.4rem 1rem 3rem; }
.bare .brand { padding: 0 0 1rem; }
.bare h1 { margin-bottom: 1rem; }
</style>
</head>
<body>
<main class="bare" id="main">
<div class="brand">${MARK}<span>Shrugbit<small>${onServer() ? 'Your private vault, on your server' : BRAND_LINE}</small></span></div>
${opts.body}
</main>
<div id="toast" class="toast" role="status" aria-live="polite"></div>
<script nonce="${opts.nonce}">${SHARED_JS}${opts.script ?? ''}${AFTER_JS}</script>
</body>
</html>`;
}

/** Static scripts are sent without their indentation (a page's size is bounded by tests). */
const unindent = (js: string): string => js.replace(/^[ \t]+/gm, '');

/** The shared script as sent: its whole-line comments stay here, as the style sheet's do (a page's size is bounded by tests). */
const SHIPPED_SHARED_JS = SHARED_JS.replace(/^[ \t]*\/\/.*\n/gm, '').replace(/^[ \t]+/gm, '');

export function page(opts: { title: string; tab: Tab; body: string; script?: string; nonce: string; footer?: string; bare?: boolean; /** False on the pages shown while Shrugbit is locked or signed out: nothing to pause there. */ sideLock?: boolean }): string {
  if (opts.bare) return barePage(opts);
  // The full list of pages, drawn with "Advanced features" on (ten of these showed always and seven sat behind an
  // "Advanced" button in the sidebar). Nothing is locked: every page still opens by its address in either view.
  // The sidebar follows the product's parts: protection and proofs-and-shopping are visible from the first day, not behind "Advanced".
  // Advanced features, configuration and settings sit under Advanced, so everyday use of the app stays simple.
  // Profile is everyday again (it holds "What must never reach an app"); the proof market demo is advanced.
  const GROUPS: Array<[string, Tab[]]> = [['Everyday', ['start', 'me', 'import', 'profile']], ['Protect', ['guard', 'chest', 'vault', 'share']], ['Prove and shop', ['verify', 'wishlist']]];
  const BASIC = new Set<Tab>(GROUPS.flatMap(([, ts]) => ts));
  const tabs: Array<[Tab, string, string]> = [['start', 'Start here', '/'], ['me', 'Notes', '/me'], ['import', 'Import', '/import'], ['profile', 'Profile', '/profile'], ['chest', 'Chest', '/chest'], ['share', 'Apps', '/share'], ['vault', 'Settings', '/vault'], ['demo', 'See it work', '/demo'], ['guard', 'Guard', '/guard'], ['tags', 'Review', '/tags'], ['ask', 'Ask', '/ask'], ['wishlist', 'Market', '/wishlist'], ['ledger', 'Ledger', '/ledger'], ['report' as Tab, 'Privacy report', '/report'], ['verify', 'Proofs', '/verify'], ['market', 'Proof market', '/market'], ['check', 'Check Shrugbit yourself', '/check'], ['phone', 'Phone', '/phone']];
  const link = ([t, label, href]: [Tab, string, string]) => `<a class="tab${BASIC.has(t) ? '' : ' adv'}${opts.tab === t ? ' active' : ''}" href="${href}"${opts.tab === t ? ' aria-current="page"' : ''}>${icon(t)}<span>${label}</span></a>`;
  const byTab = new Map(tabs.map(x => [x[0], x] as const));
  const nav = GROUPS.map(([name, ts]) => `<div class="nav-group">${name}</div>` + ts.map(t => link(byTab.get(t)!)).join('')).join('')
    + '<div class="nav-group adv">Advanced</div>' + tabs.filter(([t]) => !BASIC.has(t)).map(link).join('');
  // The simple view's navigation: the five parts, Ask and Apps, one word each, each part with its mark. A page that is none
  // of them marks the part it belongs to, if any. The full list of pages above is drawn with "Advanced features" on.
  const partIcon = (p: Part, t: Tab) => (p === 'notes' ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${NOTES_ICON}</svg>` : icon(t));
  const parts = PARTS.map(p => `<a class="pnav-item${opts.tab === p.tab ? ' active' : p.under.includes(opts.tab) ? ' within' : ''}" href="${p.href}"${opts.tab === p.tab ? ' aria-current="page"' : ''}>${partIcon(p.part, p.tab)}<span class="pnav-word">${p.label}</span>${p.dot ? dotSlot(p.part) : ''}</a>`).join('');
  // No lock and no switch on the pages shown while Shrugbit is locked or signed out: there is nothing to pause and nowhere to keep
  // the choice. Those pages mark nothing as advanced, so nothing on them is folded away.
  const signedIn = opts.sideLock !== false;
  return `<!DOCTYPE html>
${HTML_OPEN}
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="Shrugbit">
<title>Shrugbit ${esc(opts.title)}</title>
<link rel="icon" href="${FAVICON}">
<style>${laurel(opts.tab === 'start', opts.body + (opts.script ?? ''))}${SHIPPED_CSS}</style>
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<div class="shell">
<aside class="side">
  <a class="brand" href="/">${MARK}<span>Shrugbit<span class="adv"><small>${onServer() ? 'Your private vault, on your server' : BRAND_LINE}</small></span></span></a>
  ${PALETTE_BUTTON}
  <nav class="pnav basic" aria-label="Parts">${parts}</nav>
  <nav class="tabs adv" aria-label="Pages">${nav}</nav>
  ${THEME_PICK}
  ${signedIn ? `<div class="side-end"><a class="lock-btn side-link basic" href="/vault"${opts.tab === 'vault' ? ' aria-current="page"' : ''}>${GEAR_ICON}<span>Settings</span></a><a class="lock-btn side-link basic" href="/docs"${opts.tab === 'docs' ? ' aria-current="page"' : ''}>${DOCS_ICON}<span>Docs</span></a><button type="button" class="lock-btn" data-action="side-lock" title="Pause all apps and lock">${LOCK_ICON}<span>Lock</span></button></div>` : ''}
  <div class="side-foot adv">${signedIn ? '<button type="button" class="link side-lock" data-action="side-lock">Pause all apps and lock</button>' : ''}<a class="side-docs" href="/docs">Docs</a>Runs on this device. Nothing leaves unless you grant it, and every grant is logged.</div>
</aside>
<main class="main" id="main" tabindex="-1" data-p="${opts.tab}"><div class="container">
${STATUS_SLOT}
${signedIn ? crest(opts.tab) : ''}${opts.body}
<footer>${signedIn ? `<div class="foot-row">${advancedSwitch()}${learnMore(opts.tab)}</div>` : ''}<div class="foot-note${signedIn ? ' adv' : ''}">${opts.footer ?? `Shrugbit. Nothing leaves this machine unless you grant it, and every grant is logged.`}</div></footer>
</div></main>
</div>
<div class="toasts"><div id="toast-stack" class="toast-stack" aria-live="polite"></div><div id="toast" class="toast" role="status" aria-live="polite"></div></div>
<script nonce="${opts.nonce}">${unindent(NAV_JS + THEME_JS)}${SHIPPED_SHARED_JS}${opts.sideLock === false ? '' : unindent(SIDE_LOCK_JS)}${unindent(paletteScript(paletteList(tabs), !signedIn))}${opts.script ?? ''}${AFTER_JS}</script>
</body>
</html>`;
}

/**
 * The card shown on the home page, the Ledger and Check when the sorting decisions cannot be read: nothing is shared with any
 * app until they are restored, and the person should hear that where they look, not only in a log.
 */
export function decisionsDamagedCard(reason: string | null | undefined): string {
  if (!reason) return '';
  return `<div class="notice" role="alert"><b>Your sorting decisions cannot be read, so no app is reading your notes.</b> Reason: ${esc(reason)}. Nothing was lost from your notes. Restore the decisions from a backup, or ask for help; until then every sentence waits. <a href="/ledger">See the Ledger</a>.</div>`;
}
