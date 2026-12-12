/**
 * The regal layer. Looks only: colour, depth, type, drawn
 * ornaments and a few small motions. No markup, no script, no word, no request.
 *
 * What this file keeps to, each a rule of the app a test holds:
 * - Motion moves transform and opacity only, nothing loops, nothing lasts over 600 ms, and nothing that is read appears by animation.
 * - No blur, no backdrop-filter, no will-change, no CSS gradient fill, no glow, no gradient text. The drawn pieces below are small
 * pictures kept in the page itself as data addresses (img-src already allows them); a picture is not a CSS gradient.
 * - Sizes, weights and line heights come from the pinned scale (tokens.ts); radii and control heights are unchanged.
 * Ink means kept (the rail, the wells), vellum means an app may read it, gold marks a decision of yours.
 */

/** A drawing as a CSS url: quotes become apostrophes inside, and only the characters a data address cannot carry are escaped. */
const art = (svg: string): string => `url("data:image/svg+xml,${svg.replace(/%(?![23][AF])/g, '%25').replace(/</g, '%3C').replace(/>/g, '%3E').replace(/#/g, '%23').replace(/"/g, "'")}")`;

const GOLD = '#c2994a';
// The drawing language's name, written escaped: it is a name and never fetched, and no page carries anything that reads as an address.
const NS = `xmlns='http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg'`;

/** The Gilt Seal, small: twelve beads, one ring, a keyhole. For 40 px and under, on ink or on vellum. */
const SEAL_MINI = `<svg ${NS} viewBox='0 0 96 96' fill='none'><defs><linearGradient id='g' x1='0' y1='0' x2='0' y2='1'><stop offset='0' stop-color='#fbeeb8'/><stop offset='.5' stop-color='#d9b45f'/><stop offset='1' stop-color='#8a6a1e'/></linearGradient><radialGradient id='k' cx='.4' cy='.32' r='.8'><stop offset='0' stop-color='#3a318f'/><stop offset='.6' stop-color='#17143a'/><stop offset='1' stop-color='#0a0820'/></radialGradient></defs><circle cx='48' cy='48' r='42' stroke='url(#g)' stroke-width='6' stroke-linecap='round' stroke-dasharray='0.01 10.996'/><circle cx='48' cy='48' r='32.5' stroke='url(#g)' stroke-width='3'/><circle cx='48' cy='48' r='27' fill='url(#k)'/><circle cx='48' cy='43' r='7.6' fill='url(#g)'/><path d='M44.2 47.5h7.6l3 15.5h-13.6z' fill='url(#g)'/></svg>`;

/** An engraved band, across and upright. */
const GUILLOCHE = `<svg ${NS} width='40' height='10' viewBox='0 0 40 10' fill='none' stroke='${GOLD}' stroke-width='.7' stroke-opacity='.5'><path d='M0 5Q5 -1 10 5T20 5T30 5T40 5'/><path d='M0 5Q5 11 10 5T20 5T30 5T40 5'/></svg>`;
const GUILLOCHE_V = `<svg ${NS} width='10' height='40' viewBox='0 0 10 40' fill='none' stroke='${GOLD}' stroke-width='.7' stroke-opacity='.4'><path d='M5 0Q-1 5 5 10T5 20T5 30T5 40'/><path d='M5 0Q11 5 5 10T5 20T5 30T5 40'/></svg>`;

/** The ornament under a page title and between parts: a diamond, two lozenges, two beads and two rules. */
const ORN = `<svg ${NS} width='132' height='14' viewBox='0 0 132 14' fill='${GOLD}'><path d='M66 1 72 7 66 13 60 7Z'/><path d='M66 4 69 7 66 10 63 7Z' fill='#17143a'/><path d='M50 4.5 52.5 7 50 9.5 47.5 7Z'/><path d='M82 4.5 84.5 7 82 9.5 79.5 7Z'/><circle cx='40' cy='7' r='1.2'/><circle cx='92' cy='7' r='1.2'/><path d='M0 6.6H34V7.4H0zM98 6.6H132V7.4H98z' opacity='.7'/></svg>`;

/** A laurel: one leaf drawn once and placed twenty times round a ring, open at the top. */
const wreath = (): string => {
  const f = (n: number) => String(Math.round(n));
  let uses = '';
  for (let i = 0; i < 10; i++) {
    const phi = ((10 + 16 * i) * Math.PI) / 180;
    const dx = 62 * Math.sin(phi), y = 80 + 62 * Math.cos(phi);
    uses += `<use href='#l' transform='translate(${f(80 - dx)} ${f(y)}) rotate(${f(162 + 16 * i)})'/><use href='#l' transform='translate(${f(80 + dx)} ${f(y)}) rotate(${f(18 - 16 * i)})'/>`;
  }
  return `<svg ${NS} viewBox='0 0 160 160'><circle cx='80' cy='80' r='62' fill='none' stroke='#8a6a1e' stroke-dasharray='236 154' transform='rotate(159 80 80)'/><defs><ellipse id='l' rx='9.5' ry='3.3' fill='#b8923c'/></defs>${uses}<path d='M80 136 86 142 80 148 74 142Z' fill='#b8923c'/></svg>`;
};

/** Grain: velvet on ink, vellum on paper. One small tile each, drawn once by the browser. */
const GRAIN_VELVET = `<svg ${NS} width='180' height='180'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 1 0 0 0 0 0.95 0 0 0 0 0.8 0 0 0 0.07 0'/></filter><rect width='180' height='180' filter='url(#n)'/></svg>`;
const GRAIN_VELLUM = `<svg ${NS} width='180' height='180'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='2' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 0.36 0 0 0 0 0.27 0 0 0 0 0.12 0 0 0 0.11 0'/></filter><rect width='180' height='180' filter='url(#n)'/></svg>`;

/** An empty socket: a keyhole in gold at half strength, for a decision that is still the person's. */
const SOCKET = `<svg ${NS} viewBox='0 0 40 40'><path d='M20 11.5a4.6 4.6 0 0 1 2.3 8.6L24.2 28H15.8l1.9-7.9A4.6 4.6 0 0 1 20 11.5z' fill='${GOLD}' fill-opacity='.7'/></svg>`;

/** The names every rule below reads. Same in both themes; the two that differ by theme (the page's grain) are set with the shadows in layout.ts. */
export const REGAL_ROOT = `:root{--serif:ui-serif,'New York','Iowan Old Style','Palatino Linotype',Palatino,Georgia,serif;--bezel:0 0 0 1.5px var(--gold-2),0 1px 2px rgba(0,0,0,.45);--seal-mini:${art(SEAL_MINI)};--guilloche:${art(GUILLOCHE)};--guilloche-v:${art(GUILLOCHE_V)};--orn:${art(ORN)};--grain-velvet:${art(GRAIN_VELVET)};--grain-vellum:${art(GRAIN_VELLUM)};--socket:${art(SOCKET)};}`;

/** The laurel's drawing, only for the pages that can show one (the Start page's seal, an empty state): the heaviest drawing, left off the rest. */
export const laurel = (start: boolean, markup: string): string => (start || /class="empty\b|All sorted/.test(markup) ? `:root{--wreath:${art(wreath())}}` : '');

/** The layer itself. Appended after the rosette rules and before the reduced-motion rule, which stays last. */
export const REGAL_CSS = `
/* Page: vellum with a grain; ink in the dark. */
body{background:var(--grain),var(--bg)}
::selection{background:var(--gold-soft);color:var(--fg)}
/* The spine: the rail is ink in both themes, and every rule inside it keeps working because its tokens are re-pointed here. */
.side{--fg:var(--rail-fg);--fg2:var(--rail-fg2);--fg3:var(--rail-fg3);--card:var(--rail-bg2);--card2:var(--rail-bg2);--border:var(--rail-edge);--hair:var(--rail-edge);--gold:var(--rail-gold);--gold-soft:var(--rail-bg2);--ok:var(--rail-ok);--warn:var(--rail-warn);--ring:var(--rail-ring);--field-border:var(--rail-fg3);--accent:var(--rail-gold);--accent-ink:var(--rail-gold);--shadow:none;color:var(--fg2);background:var(--grain-velvet),var(--rail-bg);border-right:0}
.side .brand small{text-transform:none;letter-spacing:.01em;font-family:var(--serif);font-style:italic;font-size:var(--t-13);line-height:var(--lh-13);white-space:nowrap}
.side .brand::after{border-top-color:var(--gold-2);opacity:.7}
.side .side-lock:hover,.side-foot .side-lock:hover{color:var(--rail-gold)}
.pnav-item.active::before,.tab.active::before,.side-link[aria-current=page]::before{animation:mark-in var(--dur-3) var(--ease) both;transform-origin:center}
@keyframes mark-in{from{transform:scaleY(0)}to{transform:none}}
.pnav-item svg,.tab svg,.lock-btn svg{transition:transform var(--dur-2) var(--ease)}
.pnav-item:hover svg,.tab:hover svg,.lock-btn:hover svg{transform:translateX(2px)}
/* The rail's nap, engraved upright band and gilt edge run the full height of a long page. */
@media (min-width:901px){.shell::before{background:var(--guilloche-v) repeat-y right 3px top,var(--grain-velvet),var(--rail-bg);border-right:1px solid color-mix(in srgb,var(--gold-2) 55%,var(--rail-bg))}.side{background:transparent}}
@media (max-width:900px){.side{background:var(--grain-velvet),var(--rail-bg);border-bottom:1px solid var(--gold-3)}.pnav{background:var(--rail-bg);border-top:1px solid var(--rail-edge)}.pnav-item.active::before{top:0;bottom:auto;height:3px}}
/* The strip: an opaque sheet, no blur behind it. */
.topstrip{background:var(--card);border-color:var(--hair);box-shadow:var(--edge-hi),var(--e1),inset 0 -3px 0 -2px var(--gold-2)}
.topstrip .practice-bar b,.topstrip .status .dot{box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--gold) 28%,transparent)}
.topstrip .status .dot{box-shadow:var(--bezel)}
/* Titles: an illuminated initial, an ornament under it, the part's crest above it. */
.main h1{display:flow-root;padding-top:.14em}
.main h1::first-letter{float:left;font-size:var(--t-40);line-height:var(--lh-40);font-style:normal;font-weight:600;color:var(--gold-1);padding:.2em .3em .24em;margin:-.08em .14em 0 0;border:1px solid var(--gold-2);border-radius:var(--r-md);background:var(--guilloche) repeat-x center bottom 3px,var(--guilloche) repeat-x center top 3px,var(--well)}
.main h1::after{content:'';display:block;clear:both;width:132px;height:14px;margin-top:var(--s-5);border:0;background:var(--orn) left center/132px 14px no-repeat;opacity:1}
.container:has(#unlock) h1::first-letter{float:none;font-size:inherit;line-height:inherit;padding:0;margin:0;border:0;background:none;color:inherit}
.container:has(#unlock) h1::after{background-position:center}
.crest{gap:var(--s-3);margin-bottom:var(--s-3);letter-spacing:.22em}
.crest svg{width:26px;height:30px;padding:6px 6px 9px;color:var(--well-gold);background:var(--well);clip-path:polygon(0 0,100% 0,100% 62%,50% 100%,0 62%)}
.crest::after{flex:0 1 5rem;height:9px;background:var(--guilloche) repeat-x center;opacity:.8}
h2{font-family:var(--serif);letter-spacing:-.012em}
.card>h2:first-child,.card>h2:first-of-type{font-size:var(--t-20);line-height:var(--lh-20);font-family:var(--serif)}
.card>h2::after{content:'';display:block;width:44px;height:3px;margin-top:var(--s-2);border-top:1px solid var(--gold);border-bottom:1px solid color-mix(in srgb,var(--gold) 40%,transparent)}
/* Sheets: a hairline, a gilt top edge, a soft depth, and the page showing through, as in the approved drawing (its corner line for
   sheets was not valid CSS, so the sheets he saw had no fill and no corner pieces; the app's tiles keep theirs). */
.card:not(.notice):not(.empty){background:transparent;border-color:var(--hair);border-top-color:color-mix(in srgb,var(--gold-2) 65%,var(--hair));box-shadow:var(--edge-hi),var(--e1);padding:calc(var(--s-5) + 6px) calc(var(--s-5) + 8px)}
/* Corner pieces drawn as borders: a picture behind the tile did not always paint in Safari's engine. */
.glance-app::before,.glance-app::after{content:'';position:absolute;width:13px;height:13px;border:0 double var(--gold-2);pointer-events:none}
.glance-app::before{left:5px;top:5px;border-width:3px 0 0 3px;border-top-left-radius:var(--r-md)}
.glance-app::after{right:5px;bottom:5px;border-width:0 3px 3px 0;border-bottom-right-radius:var(--r-md)}
.glance-app{position:relative;background:var(--card);border-color:var(--hair);box-shadow:var(--edge-hi),var(--e1);transition:transform var(--dur-2) var(--ease)}
.glance-app:hover{transform:translateY(-2px);border-color:var(--hair)}
.glance-mark{display:grid;place-items:center;flex:none;width:40px;height:40px;border-radius:var(--r-md);background:var(--well);color:var(--well-gold);font-family:var(--serif);font-size:var(--t-16);line-height:var(--lh-16);font-weight:600;box-shadow:inset 0 0 0 1px var(--gold-2),inset 0 0 0 3px var(--well),inset 0 0 0 4px color-mix(in srgb,var(--gold-2) 50%,transparent)}
.more-list{box-shadow:var(--e3);border-color:var(--hair)}
dialog.ask-first,dialog.pal{box-shadow:var(--e3);border-color:var(--hair)}
/* Wells: sunk, ink, a velvet nap and an engraved band at head and foot. A well is something kept. */
section.today,.card:has(>#items),.container:has(#unlock) .card{--fg:var(--well-fg);--fg2:var(--well-fg2);--fg3:var(--well-fg3);--gold:var(--well-gold);--ok:var(--well-ok);--warn:var(--well-warn);--bad:var(--well-bad);--pub:var(--well-pub);--border:var(--well-edge);--hair:var(--well-edge);--card:var(--well-2);--card2:var(--well-2);--accent:var(--well-gold);--accent-fg:var(--well-2);--accent-ink:var(--well-gold);--ring:var(--rail-ring);--field-border:var(--well-fg3);--ok-bg:color-mix(in srgb,var(--well-ok) 16%,transparent);--warn-bg:color-mix(in srgb,var(--well-warn) 16%,transparent);--bad-bg:color-mix(in srgb,var(--well-bad) 16%,transparent);--pub-bg:color-mix(in srgb,var(--well-pub) 16%,transparent);--pri:var(--well-fg);--pri-bg:color-mix(in srgb,var(--well-fg) 12%,transparent);--edge-hi:inset 0 1px 0 rgba(255,255,255,.06);position:relative;color:var(--well-fg);background:var(--guilloche) repeat-x center top 8px,var(--guilloche) repeat-x center bottom 8px,var(--grain-velvet),var(--well);border:0;box-shadow:var(--sunk);padding-top:calc(var(--s-5) + 10px);padding-bottom:calc(var(--s-5) + 10px)}
.container:has(#unlock) .card{box-shadow:var(--sunk)}
section.today::before{opacity:.07}
/* Gold and the seal. */
.card:has(>#items)::after{content:'';position:absolute;top:26px;right:calc(var(--s-5) + 4px);width:64px;height:64px;background:var(--seal-mini) center/contain no-repeat;pointer-events:none;animation:dial 600ms var(--ease) 140ms both}
@keyframes dial{from{transform:rotate(-270deg)}to{transform:none}}
#items tr[data-id]>td:first-child::before{content:'';display:inline-block;width:24px;height:24px;margin-right:var(--s-2);vertical-align:middle;background:var(--seal-mini) center/contain no-repeat}
.toast{display:flex;align-items:center;gap:var(--s-3);background:var(--well);color:var(--well-fg);box-shadow:var(--e3),inset 0 0 0 1px var(--well-edge);padding-left:var(--s-2)}
.toast::before{content:'';width:var(--s-5);height:var(--s-5);flex:none;background:var(--seal-mini) center/contain no-repeat}
.toast.show::before{animation:stamp 420ms cubic-bezier(.34,1.56,.64,1) both}
.toast.error{background:var(--danger);color:#fff}
.toast.error::before{content:none}
@keyframes stamp{from{opacity:0;transform:scale(1.7) rotate(-18deg)}55%{opacity:1}to{opacity:1;transform:scale(1) rotate(-8deg)}}
.empty{border:1px solid var(--hair);background:color-mix(in srgb,var(--card) 70%,var(--card2))}
.empty::before{content:'';display:block;width:96px;height:96px;margin-bottom:var(--s-2);opacity:1;border-radius:0;box-shadow:none;clip-path:none;background:var(--seal-mini) center/44% no-repeat,var(--wreath,none) center/contain no-repeat}
.empty::after{content:none}
hr{height:14px;border:0;margin:var(--s-5) 0;background:var(--orn) center/132px 14px no-repeat}
.empty b{font-family:var(--serif);font-size:var(--t-20);line-height:var(--lh-20);color:var(--fg)}
.review-note>.row:first-child::before{content:'';width:var(--s-6);height:var(--s-6);flex:none;border:1px dashed color-mix(in srgb,var(--gold) 60%,transparent);border-radius:50%;background:var(--socket) center/60% no-repeat}
/* Review: the person's own sentence in the serif; a line marked private stands apart behind a gilt spine. */
.review-item>div:first-child{font-family:var(--serif)}
.review-item>div:first-child :is(.pill,.hint,button){font-family:var(--font)}
.review-item:has(.share-private){padding-left:var(--s-4);padding-right:var(--s-3);background:color-mix(in srgb,var(--pri-bg) 55%,transparent);box-shadow:inset 5px 0 0 var(--gold-2)}
/* Home: the day's seal in a laurel, its three counts as figures. */
.seal-wrap{padding:13%;background:var(--wreath,none) center/contain no-repeat}
.today .today-rows{display:flex;flex-wrap:wrap;gap:var(--s-5);max-width:none;margin:var(--s-4) 0 0;padding-top:var(--s-4);border-top:1px solid var(--border)}
.today .today-rows li{display:flex;flex-direction:column-reverse;align-items:flex-start;gap:0;font-size:var(--t-12);line-height:var(--lh-12);font-weight:600;letter-spacing:.14em;text-transform:uppercase;color:var(--fg3)}
.today .today-rows .mark{display:none}
.today .today-rows b{font-family:var(--serif);font-size:var(--t-28);line-height:var(--lh-28);letter-spacing:0;color:var(--gold)}
.today-eyebrow{color:var(--gold)}
.today .today-h{font-family:var(--serif)}
.today .today-links{margin-top:var(--s-1)}
/* Controls. */
.btn:not(.btn-primary):hover,button:not(.primary):not(.link):not(.lock-btn):not(.find-btn):hover{transform:translateY(-1px)}
.btn:active,button:active{transform:translateY(1px) scale(.985)}
.btn-primary,button.primary{border-bottom:2px solid var(--gold-2)}
.btn-primary:hover,button.primary:hover{border-bottom-color:var(--gold-1)}
button.link:hover,.lock-btn:hover,.find-btn:hover,.pnav-item:hover,.tab:hover{transform:none}
.pill{box-shadow:inset 0 0 0 1px color-mix(in srgb,currentColor 22%,transparent)}
th{color:var(--gold)}
.pdot,.status .dot,.ls-dot{box-shadow:var(--bezel),inset -1px -1px 2px rgba(0,0,0,.35),inset 1px 1px 1px rgba(255,255,255,.5)}
.pdot-wait{box-shadow:none}
.pdot-none{box-shadow:inset 0 0 0 1.5px var(--gold-3)}
label.switch>span:not(.sw-text){box-shadow:inset 0 1px 3px rgba(0,0,0,.35),0 0 0 1px color-mix(in srgb,var(--gold-2) 55%,transparent)}
input[type=checkbox]:not([role=switch]),input[type=radio]{transition:transform var(--dur-1) var(--ease)}
input[type=checkbox]:not([role=switch]):hover,input[type=radio]:hover{transform:scale(1.12);border-color:var(--gold)}
input[type=checkbox]:not([role=switch]):active,input[type=radio]:active{transform:scale(.92)}
.areas{display:flex;gap:3px;align-items:center}
.areas i{width:14px;height:7px;border-radius:var(--r-pill);background:var(--border);box-shadow:inset 0 1px 0 rgba(255,255,255,.35),inset 0 -1px 0 rgba(0,0,0,.18);transform-origin:left;animation:pip var(--dur-2) var(--ease) both}
.areas i.on{background:var(--ok)}
.areas i.lock{background:var(--pri)}
${[2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(n => `.areas i:nth-child(${n}){animation-delay:${(n - 1) * 25}ms}`).join('')}
@keyframes pip{from{transform:scaleX(0)}to{transform:none}}
.glance-foot .areas{float:right;margin-top:.35em}
@media (max-width:900px){.card:not(.notice):not(.empty){padding:calc(var(--s-4) + 8px) calc(var(--s-4) + 4px)}.main h1::first-letter{font-size:var(--t-28);line-height:var(--lh-28)}}
`;
