/**
 * The seal of the day (2026-11-12): an engraved rosette drawn from three counts and nothing else, the signature of the Start page and
 * a card a person can share. Security printing is the subject's own world (ledgers, certificates, a gate): the outer band is drawn
 * from today's reads by the person's apps, the middle band from things that wait for the person or were held, the inner band from
 * secrets stopped at the gate. A quiet day is a calm, nearly empty seal.
 *
 * Counts only, by construction: the functions here take three numbers and a date label. They cannot be given a word, a name, an
 * app's name or an id, so the picture can never carry one, and two people with the same counts have the same seal (tests/seal.test.ts).
 * Pure functions: no clock, no random, no network.
 */
import { DARK } from './tokens.js';
import { PROJECT_URL } from '../brand.js';

export interface SealCounts { reads: number; held: number; stopped: number }

/** What the three bands draw, as drawn ring shapes: lobe counts grow with the count, capped so a busy day stays legible. */
export const SEAL_CAPS = { reads: 60, held: 8, stopped: 8 } as const;
const CX = 200;
const CY = 200;

const clamp = (n: number, max: number) => (Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), max) : 0);
const f = (x: number) => x.toFixed(1);

/** One engraved band: `m` overlapping closed curves, each a rose of `n` lobes with a slow modulation, so the lines weave. */
function band(radius: number, amp: number, n: number, m: number): string[] {
  const out: string[] = [];
  for (let j = 0; j < m; j++) {
    const ph = (j * 2 * Math.PI) / m;
    let d = '';
    for (let k = 0; k <= 360; k++) {
      const t = (k * Math.PI) / 180;
      const r = radius + amp * Math.sin(n * t + ph) * Math.cos((n > 6 ? 3 : 2) * t + ph / 2);
      d += `${k ? 'L' : 'M'}${f(CX + r * Math.cos(t))} ${f(CY + r * Math.sin(t))}`;
    }
    out.push(`${d}Z`);
  }
  return out;
}

export interface SealPaint { read: string; held: string; stop: string; ring: string; plate: string; ink: string }
/** The rosette itself, 400 by 400 units, for any paint (page colours as CSS variables, or fixed colours for a picture). */
export function sealRosette(c: SealCounts, p: SealPaint): string {
  const reads = clamp(c.reads, SEAL_CAPS.reads);
  const held = clamp(c.held, SEAL_CAPS.held);
  const stopped = clamp(c.stopped, SEAL_CAPS.stopped);
  const line = (d: string, color: string, w: number, o: number) => `<path d="${d}" fill="none" stroke="${color}" stroke-width="${w}" stroke-linecap="round" opacity="${o}"/>`;
  const ring = (r: number) => `<circle cx="${CX}" cy="${CY}" r="${r}" fill="none" stroke="${p.ring}" stroke-width="0.6" opacity="0.6"/>`;
  const parts: string[] = [];
  if (reads) parts.push(...band(140, 16, 6 + reads, 10).map(d => line(d, p.read, 0.55, 0.85)));
  else parts.push(ring(140));
  parts.push(ring(118));
  if (held) parts.push(...band(96, 11, 4 + held * 2, 8).map(d => line(d, p.held, 0.6, 0.9)));
  else parts.push(ring(96));
  parts.push(ring(78));
  if (stopped) parts.push(...band(60, 9, 3 + stopped * 2, 7).map(d => line(d, p.stop, 0.6, 0.95)));
  else parts.push(ring(60));
  // The mark at the centre: a keyhole in a rounded square, the brand's own shape.
  parts.push(
    `<circle cx="${CX}" cy="${CY}" r="38" fill="${p.plate}" stroke="${p.read}" stroke-width="0.8"/>`,
    `<rect x="189" y="184" width="22" height="22" rx="6" fill="none" stroke="${p.ink}" stroke-width="1.2"/>`,
    `<circle cx="${CX}" cy="193" r="3.2" fill="${p.ink}"/>`,
    `<path d="M198.4 195.6h3.2l1.1 6h-5.4z" fill="${p.ink}"/>`,
  );
  return parts.join('');
}

/** The sentence under the seal. True for any counts: reads happen only inside the person's grants. */
export function sealHeadline(c: SealCounts): string {
  const reads = clamp(c.reads, Infinity);
  const held = clamp(c.held, Infinity);
  const stopped = clamp(c.stopped, Infinity);
  if (stopped) return stopped === 1 ? 'One thing was stopped at the gate.' : `${stopped} things were stopped at the gate.`;
  // "Held" counts what was held back today (reads an app was refused, sends Guard held), decided or not: it is not what waits for the
  // person now (the status line says that, with links), so the sentence says held back (UX final audit 2026-11-23).
  if (held) return held === 1 ? 'One thing was held back today.' : `${held} things were held back today.`;
  if (reads) return reads === 1 ? 'One read, inside your grants.' : `${reads} reads, all inside your grants.`;
  return 'A quiet day.';
}

const plain = (n: number, one: string, many: string) => `${clamp(n, Infinity)} ${clamp(n, Infinity) === 1 ? one : many}`;
/** The picture's description for a screen reader: the counts, in words. */
export function sealDescription(c: SealCounts): string {
  return `Today: ${plain(c.reads, 'read', 'reads')} by your apps, ${plain(c.held, 'item', 'items')} held back, ${plain(c.stopped, 'secret', 'secrets')} stopped at the gate.`;
}

/** In the page: the colours are the page's own CSS variables, so it follows the theme. */
export function renderSealInline(c: SealCounts): string {
  const paint: SealPaint = { read: 'var(--pub)', held: 'var(--warn)', stop: 'var(--bad)', ring: 'var(--field-border)', plate: 'var(--card)', ink: 'var(--fg)' };
  return `<svg class="seal-svg" viewBox="0 0 400 400" role="img" aria-label="${sealDescription(c)}"><title>The seal of the day</title>${sealRosette(c, paint)}</svg>`;
}

const FONT = `font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif"`;
const MONO = `font-family="ui-monospace, SFMono-Regular, Menlo, monospace"`;
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The card to share: 1200 by 630, fixed colours, counts and a date only, one fixed line back to the project. */
export function renderSealCardSvg(c: SealCounts, day: string): string {
  const paint: SealPaint = { read: DARK.pub, held: DARK.warn, stop: DARK.bad, ring: DARK['field-border'], plate: DARK.bg, ink: DARK.fg };
  const row = (y: number, label: string, n: number, glyph: string) => `
    ${glyph}
    <text x="676" y="${y + 6}" ${FONT} font-size="26" fill="${DARK.fg2}">${esc(label)}</text>
    <text x="1130" y="${y + 6}" text-anchor="end" ${MONO} font-size="30" fill="${DARK.fg}" font-weight="600">${clamp(n, Infinity)}</text>`;
  const dot = (y: number) => `<circle cx="636" cy="${y}" r="9" fill="${DARK.pub}"/>`;
  const tri = (y: number) => `<path d="M636 ${y - 11}l11 19h-22z" fill="${DARK.warn}"/>`;
  const oct = (y: number) => `<path d="M628.5 ${y - 11}h15l7.5 7.5v15l-7.5 7.5h-15l-7.5-7.5v-15z" fill="${DARK.bad}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" role="img" aria-label="Shrugbit seal of the day. ${esc(sealDescription(c))}">
  <rect width="1200" height="630" fill="${DARK.bg}"/>
  <rect x="24" y="24" width="1152" height="582" rx="8" fill="none" stroke="${DARK['field-border']}" stroke-width="1" opacity="0.7"/>
  <rect x="34" y="34" width="1132" height="562" rx="5" fill="none" stroke="${DARK.border}" stroke-width="1"/>
  <g transform="translate(60 115) scale(1.0)">${sealRosette(c, paint)}</g>
  <text x="676" y="120" ${FONT} font-size="20" fill="${DARK.fg3}" letter-spacing="3">TODAY, ON THIS COMPUTER</text>
  <text x="676" y="190" ${FONT} font-size="48" fill="${DARK.fg}" font-weight="600" letter-spacing="-1">${esc(sealHeadline(c))}</text>
  <line x1="676" y1="236" x2="1130" y2="236" stroke="${DARK.border}" stroke-width="1"/>
  ${row(292, 'Reads by your apps', c.reads, dot(292))}
  ${row(352, 'Held back', c.held, tri(352))}
  ${row(412, 'Stopped at the gate', c.stopped, oct(412))}
  <line x1="676" y1="450" x2="1130" y2="450" stroke="${DARK.border}" stroke-width="1"/>
  <text x="676" y="490" ${FONT} font-size="20" fill="${DARK.fg3}">Drawn from counts only. No words, names or ids.</text>
  <text x="676" y="522" ${MONO} font-size="18" fill="${DARK.fg3}" letter-spacing="1.5">${esc(day)}</text>
  <text x="60" y="580" ${FONT} font-size="16" fill="${DARK.fg3}">${esc(`runs on my own computer · ${PROJECT_URL}`)}</text>
</svg>`;
}

/**
 * The block on the Start page: the seal, the sentence, the three counts. Static markup: no script. In the simple view (layout.ts) the
 * seal and its sentence are always drawn (the sentence says what waits or was stopped); the three counts, the line above and the line
 * below are drawn with "Advanced features" on. The sentence is a paragraph, not a heading: the block comes before the page's h1, and the h1
 * must be the first heading (fix-small, e2e 2d831ea cell E); the section is still named by it (aria-labelledby).
 */
export function sealBlock(c: SealCounts): string {
  const n = (x: number) => clamp(x, Infinity);
  return `<section class="today" aria-labelledby="today-h">
  <div class="seal-wrap">${renderSealInline(c)}</div>
  <div class="today-text">
    <p class="today-eyebrow adv">Today, on this computer</p>
    <p id="today-h" class="today-h">${sealHeadline(c)}</p>
    ${!c.stopped && n(c.held) ? '<p class="today-links">See what was held: <a href="/share#log-table">reads refused</a> · <a href="/guard">sends held</a></p>' : ''}
    <ul class="today-rows adv">
      <li><span class="mark mark-read" aria-hidden="true"></span><span>Reads by your apps</span><b>${n(c.reads)}</b></li>
      <li><span class="mark mark-held" aria-hidden="true"></span><span>Held back</span><b>${n(c.held)}</b></li>
      <li><span class="mark mark-stop" aria-hidden="true"></span><span>Stopped at the gate</span><b>${n(c.stopped)}</b></li>
    </ul>
    <p class="hint adv">Drawn from counts only: no words, names or ids. <button type="button" class="link" data-action="seal-save">Save the card</button></p>
  </div>
</section>`;
}

export const SEAL_SLOT = '<!--shrugbit:seal-->';

export const SEAL_CSS = `
.today { display: grid; grid-template-columns: 200px minmax(0, 1fr); gap: 1.5rem; align-items: center; background: var(--card); border: 1px solid var(--border); border-radius: var(--radius); padding: 1.1rem 1.4rem; margin: 0 0 1.2rem; }
.seal-wrap { width: 200px; height: 200px; }
.seal-svg { width: 100%; height: 100%; display: block; }
.today-eyebrow { font-size: var(--t-12); line-height: var(--lh-12); font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; color: var(--fg3); margin: 0 0 0.3rem; }
.today-h { font-size: var(--t-28); line-height: var(--lh-28); font-weight: 600; letter-spacing: -0.02em; margin: 0 0 0.7rem; text-wrap: balance; }
.today-rows { list-style: none; display: grid; gap: 0.35rem; margin: 0 0 0.6rem; padding: 0; max-width: 24rem; }
.today-rows li { display: grid; grid-template-columns: 1.2rem minmax(0, 1fr) auto; align-items: center; gap: 0.5rem; font-size: var(--t-14); line-height: var(--lh-14); color: var(--fg2); }
.today-rows b { font-weight: 600; color: var(--fg); font-variant-numeric: tabular-nums; }
.mark { display: block; width: 0.8rem; height: 0.8rem; justify-self: center; }
.mark-read { background: var(--pub); border-radius: 50%; }
.mark-held { background: var(--warn); clip-path: polygon(50% 0, 100% 100%, 0 100%); }
.mark-stop { background: var(--bad); clip-path: polygon(30% 0, 70% 0, 100% 30%, 100% 70%, 70% 100%, 30% 100%, 0 70%, 0 30%); }
@media (max-width: 640px) { .today { grid-template-columns: 1fr; justify-items: center; text-align: center; } .today-rows { justify-self: stretch; text-align: left; } }
`;

/** Browser side: the card as a picture, the way the weekly receipt is saved. Runs under the page's nonce, after RECEIPT_JS. */
export const SEAL_JS = `
handlers['seal-save'] = async () => {
  const blob = await receiptPng('/seal.svg');
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'shrugbit-seal.png'; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toast('Saved. It holds counts only.');
};
`;
