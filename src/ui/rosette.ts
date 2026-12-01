/**
 * The brand's engraved rings as faint background art (2026-11-30): the lock screen, every page's title corner and the Home seal card.
 * Drawn by the browser from two repeating gradients, cut into three bands: no picture, no address, no data, no clock. Never part of
 * the real seal, whose output seal.ts pins. Kept small: guard-page.test.ts budgets the page.
 */
export const ROSETTE_CSS = `
:root{--rose-o:.1}
@media(prefers-color-scheme:dark){:root{--rose-o:.14}}
:root[data-theme=light]{--rose-o:.1}:root[data-theme=dark]{--rose-o:.14}
.main{position:relative;overflow-x:clip}
.main::before,.today::before{content:'';position:absolute;border-radius:50%;background:repeating-radial-gradient(circle,transparent 0 6px,var(--gold) 6px 7px),repeating-conic-gradient(transparent 0 2.4deg,var(--gold) 2.4deg 3deg);-webkit-mask:radial-gradient(circle,transparent 0 17%,#000 17.5% 29%,transparent 29.5% 37%,#000 37.5% 50%,transparent 50.5% 58%,#000 58.5% 70%,transparent 70.5%);mask:radial-gradient(circle,transparent 0 17%,#000 17.5% 29%,transparent 29.5% 37%,#000 37.5% 50%,transparent 50.5% 58%,#000 58.5% 70%,transparent 70.5%);opacity:var(--rose-o);pointer-events:none;z-index:-1}
.main::before{top:-9rem;right:-12rem;width:34rem;height:34rem}
@media(max-width:700px){.main::before{display:none}}
.main:has(#unlock)::before{display:block;top:-8rem;right:auto;left:50%;width:38rem;height:38rem;margin-left:-19rem;opacity:calc(var(--rose-o)*3);animation:sb-turn 120s linear infinite}
@keyframes sb-turn{to{transform:rotate(360deg)}}
@media(prefers-reduced-motion:reduce){.main:has(#unlock)::before{animation:none}}
@media(max-width:700px){.main:has(#unlock)::before{width:32rem;height:32rem;margin-left:-16rem;top:-6rem}}
.today{position:relative;isolation:isolate;overflow:hidden}
.today::before{top:50%;right:-7rem;width:22rem;height:22rem;margin-top:-11rem}
html:not(.adv) .container .start-top .today{grid-template-columns:112px minmax(0,1fr);gap:var(--s-5);padding:var(--s-4) var(--s-5)}
html:not(.adv) .container .start-top .seal-wrap{width:112px;height:112px}
html:not(.adv) .container .start-top .seal-svg path{stroke-width:1.8}
html:not(.adv) .container .start-top .seal-svg circle{stroke-width:1.2}
@media(max-width:640px){html:not(.adv) .container .start-top .today{grid-template-columns:1fr;justify-items:center;text-align:center}}
@media(max-width:900px){.pnav{background:var(--bg);-webkit-backdrop-filter:none;backdrop-filter:none;border-top:1px solid var(--hair)}.side{width:100%;max-width:none;left:0;right:0;background:var(--bg)}}
@media(min-width:901px){.side .brand{padding-bottom:2.6rem}.side .brand small{position:absolute;left:.6rem;right:.6rem;bottom:.35rem;margin:0;font-size:var(--t-12);letter-spacing:.03em}}
.card,.today,.glance-app,.topstrip{box-shadow:0 1px 2px rgba(0,0,0,.12),0 6px 20px rgba(0,0,0,.06)}
.main h2::after{content:'';display:block;width:36px;margin-top:.4rem;border-top:1px solid var(--gold);opacity:.7}
.main .card h2::after{display:none}
button,.btn,summary{transition:background-color 120ms,border-color 120ms,color 120ms,transform 120ms,box-shadow 120ms}
button:not(:disabled):not(.primary):active,.btn:not(.btn-primary):active{transform:translateY(1px)}
`;
