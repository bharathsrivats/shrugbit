/**
 * The receipt: one picture of what AI apps got from you this week, and what they did not. Counts only, by construction:
 * no note text, no title, no app-specific detail beyond the number of apps; one fixed line names the project. It is the one thing in Shrugbit made to be
 * shared, so it is built so that sharing it reveals nothing. Rendered as SVG by the server (no script inside) and turned
 * into a PNG in the person's own browser.
 */
import { esc } from './layout.js';
import { DARK } from './tokens.js';
import { PROJECT_URL } from '../brand.js';
import { cardName, type Appetite } from '../connect/appetite.js';

export interface ReceiptData {
  /** Sentences in the vault, and how many of them are ordinary, in a locked area, held as secrets, or quarantined. */
  sentences: number; ordinary: number; locked: number; secrets: number; quarantined: number;
  /** Iron Chest items (a count, never a label). */
  chest: number;
  /** Connected apps, and this week's reads, distinct notes read, and reads held back. */
  apps: number; reads: number; notesRead: number; held: number; chestBlocks: number;
  /**
   * Guard's week (2026-10-27): lines withheld from the AI app in tool answers, sends held for a new address, and calls
   * stopped because they would send a password, key, card, ID number or Iron Chest item. Counts only, as the rest.
   */
  guard: { withheld: number; held: number; stopped: number };
  /** The week, for the caption. */
  weekOf: string;
}

/** Guard's line on the receipt: counts and fixed words only. */
export function guardLine(g: ReceiptData['guard']): string {
  const n = (x: number, one: string, many: string) => `${fmt(x)} ${x === 1 ? one : many}`;
  if (!g.withheld && !g.held && !g.stopped) return 'Guard, in front of my AI app, had nothing to withhold, hold or stop this week.';
  return `Guard this week: ${n(g.withheld, 'line', 'lines')} withheld from my AI app, ${n(g.held, 'send', 'sends')} held, ${n(g.stopped, 'secret', 'secrets')} stopped.`;
}

const fmt = (n: number) => n.toLocaleString('en-US');

/**
 * The one way back to the project on a shared card: fixed text and PROJECT_URL (src/brand.ts), the same for everyone.
 * Text only, never a link: no referral code, id or anything per person.
 */
const projectLine = () => `<text x="60" y="600" font-size="16" fill="${DARK['fg3']}">${esc(`runs on my own computer · ${PROJECT_URL}`)}</text>`;

/**
 * A 1200 x 630 card (the size social sites show). Dark on purpose: it reads as a receipt, not as a page. Its colours are the dark
 * theme of the app (tokens.ts), so the cards and the pages are one system: reads = --pub, kept private = --ok, held back = --warn,
 * secrets stopped = --bad, neutral = --fg. Text sizes are the card's own: a 1200 x 630 canvas, not page pixels.
 */
export function renderReceiptSvg(d: ReceiptData): string {
  const kept = d.locked + d.secrets + d.quarantined;
  const line1 = d.reads === 0 ? 'My AI apps read nothing from my vault this week.' : `My AI apps saw ${fmt(d.notesRead)} ${d.notesRead === 1 ? 'note' : 'notes'} in ${fmt(d.reads)} ${d.reads === 1 ? 'read' : 'reads'} this week.`;
  const line2 = `They got nothing from ${fmt(kept)} ${kept === 1 ? 'sentence' : 'sentences'} I keep private${d.chest ? ` or from my Iron Chest (${fmt(d.chest)} ${d.chest === 1 ? 'item' : 'items'})` : ''}.`;
  const stat = (x: number, label: string, value: string, sub: string, color: string) => `
    <g transform="translate(${x} 330)">
      <rect width="250" height="150" rx="18" fill="${DARK['card']}" stroke="${DARK['border']}"/>
      <text x="24" y="40" font-size="16" fill="${DARK['fg3']}" font-weight="600" letter-spacing="1">${esc(label)}</text>
      <text x="24" y="100" font-size="48" fill="${color}" font-weight="800" letter-spacing="-1">${esc(value)}</text>
      <text x="24" y="130" font-size="15" fill="${DARK['fg3']}">${esc(sub)}</text>
    </g>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" role="img" aria-label="Shrugbit receipt: counts of what AI apps read and what stayed private">
  <rect width="1200" height="630" fill="${DARK['bg']}"/>
  <g transform="translate(60 56)">
    <rect width="40" height="40" rx="11" fill="${DARK['fg']}"/><circle cx="20" cy="16.5" r="5.5" fill="${DARK['bg']}"/><path d="M17.4 21h5.2l1.8 9.5h-8.8z" fill="${DARK['bg']}"/>
    <text x="56" y="30" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif" font-size="16" fill="${DARK['fg3']}"><tspan font-size="26" fill="${DARK['fg']}" font-weight="700" letter-spacing="-0.5">Shrugbit</tspan><tspan dx="14">my receipt · week of ${esc(d.weekOf)}</tspan></text>
  </g>
  <g font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif">
    <text x="60" y="190" font-size="44" fill="${DARK['fg']}" font-weight="800" letter-spacing="-1">${esc(line1)}</text>
    <text x="60" y="250" font-size="28" fill="${DARK['fg2']}">${esc(line2)}</text>
    <text x="60" y="296" font-size="22" fill="${DARK['fg2']}">${esc(guardLine(d.guard))}</text>
    ${stat(60, 'READS THIS WEEK', fmt(d.reads), `by ${fmt(d.apps)} connected ${d.apps === 1 ? 'app' : 'apps'}`, DARK['pub'])}
    ${stat(345, 'KEPT PRIVATE', fmt(kept), `of ${fmt(d.sentences)} sentences`, DARK['ok'])}
    ${stat(630, 'HELD BACK', fmt(d.held + d.chestBlocks), d.chestBlocks ? `${fmt(d.chestBlocks)} by the Iron Chest` : 'requests refused', DARK['warn'])}
    ${stat(915, 'IRON CHEST', fmt(d.chest), d.chest === 1 ? 'item no app can get' : 'items no app can get', DARK['fg'])}
    <text x="60" y="560" font-size="18" fill="${DARK['fg3']}">Every read is gated sentence by sentence on my own device and logged. This card holds counts only.</text>
    ${projectLine()}
  </g>
</svg>`;
}

/**
 * The appetite card: what apps wanted and what they got. Counts only, and without app names unless the person asks for them
 * (`names`), because which apps a person uses is theirs to tell. Names on it are cleaned (appetite.ts, cardName).
 */
export function renderAppetiteSvg(a: Appetite, opts: { names: boolean; asOf: string }): string {
  const top = a.apps.slice(0, 4);
  const max = Math.max(1, ...top.map(x => x.asked));
  const n = (x: number, one: string, many: string) => `${fmt(x)} ${x === 1 ? one : many}`;
  const line1 = a.asked === 0 ? 'No connected app asked for my notes this month.' : `My AI apps asked for my notes ${n(a.asked, 'time', 'times')}.`;
  const line2 = a.asked === 0 ? 'They get what I allow, and nothing else.' : `${fmt(a.got)} of those calls came back with anything. I decide what they get.`;
  const rows = top.map((x, i) => {
    const y = 268 + i * 66;
    const label = opts.names ? cardName(x.app) : `App ${String.fromCharCode(65 + i)}`;
    const asked = Math.max(4, Math.round((x.asked / max) * 720));
    const got = x.asked ? Math.round((x.got / max) * 720) : 0;
    return `<text x="60" y="${y + 24}" font-size="22" fill="${DARK['fg']}" font-weight="700">${esc(label)}</text>
    <rect x="330" y="${y}" width="${asked}" height="34" rx="6" fill="${DARK['border']}"/>
    <rect x="330" y="${y}" width="${got}" height="34" rx="6" fill="${DARK['ok']}"/>
    <text x="${330 + asked + 14}" y="${y + 24}" font-size="20" fill="${DARK['fg2']}">${fmt(x.got)} of ${fmt(x.asked)}</text>`;
  }).join('\n    ');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" role="img" aria-label="Shrugbit appetite card: how often connected apps asked for notes and how often they got any">
  <rect width="1200" height="630" fill="${DARK['bg']}"/>
  <g transform="translate(60 56)">
    <rect width="40" height="40" rx="11" fill="${DARK['fg']}"/><circle cx="20" cy="16.5" r="5.5" fill="${DARK['bg']}"/><path d="M17.4 21h5.2l1.8 9.5h-8.8z" fill="${DARK['bg']}"/>
    <text x="56" y="30" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif" font-size="16" fill="${DARK['fg3']}"><tspan font-size="26" fill="${DARK['fg']}" font-weight="700" letter-spacing="-0.5">Shrugbit</tspan><tspan dx="14">who wanted what · ${a.days} days to ${esc(opts.asOf)}</tspan></text>
  </g>
  <g font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif">
    <text x="60" y="176" font-size="42" fill="${DARK['fg']}" font-weight="800" letter-spacing="-1">${esc(line1)}</text>
    <text x="60" y="226" font-size="24" fill="${DARK['fg2']}">${esc(line2)}</text>
    ${rows}
    <text x="60" y="560" font-size="18" fill="${DARK['fg3']}">Green: calls that came back with anything. Counted on my own device. ${opts.names ? 'Apps as they name themselves.' : 'Counts only.'}</text>
    ${projectLine()}
  </g>
</svg>`;
}

/** The card on the Me page: a preview, and buttons that make a PNG in the browser (nothing is uploaded anywhere). */
export function receiptCard(): string {
  return `
<div class="card receipt-card">
  <div class="row" style="justify-content:space-between">
    <div><h2>Your receipt</h2><p class="hint" style="margin:0">What AI apps got this week, and what they did not. Counts only, so it is safe to share.</p></div>
    <div class="row"><button type="button" data-action="receipt-copy">Copy image</button><button type="button" class="primary" data-action="receipt-save">Save image</button></div>
  </div>
  <a href="/receipt.svg" target="_blank" rel="noopener"><img class="receipt-img" src="/receipt.svg" alt="Your receipt: counts of what AI apps read this week and what stayed private" width="1200" height="630"></a>
</div>`;
}

export const RECEIPT_CSS = `
.receipt-img { width: 100%; height: auto; border-radius: var(--radius); border: 1px solid var(--border); display: block; margin-top: 0.7rem; }
`;

/** Browser side: draw the SVG onto a canvas and hand over a PNG. Runs under the page's nonce. */
export const RECEIPT_JS = `
async function receiptPng(src) {
  // Loaded from its own address: the page's policy allows images from this server only (a blob: address was refused,
  // which broke this button until it was clicked in a real browser, 2026-10-01).
  const img = new Image();
  await new Promise((ok, no) => { img.onload = ok; img.onerror = () => no(new Error('could not draw the receipt')); img.src = (src || '/receipt.svg') + '?t=' + Date.now(); });
  const c = document.createElement('canvas'); c.width = 2400; c.height = 1260;
  c.getContext('2d').drawImage(img, 0, 0, 2400, 1260);
  const blob = await new Promise(ok => c.toBlob(ok, 'image/png'));
  if (!blob) throw new Error('could not make the image');
  return blob;
}
handlers['receipt-save'] = async () => {
  const blob = await receiptPng();
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'shrugbit-receipt.png'; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toast('Saved. It holds counts only.');
};
handlers['receipt-copy'] = async () => {
  if (!navigator.clipboard || !window.ClipboardItem) throw new Error('This browser cannot copy images; use Save image.');
  await copyPng(receiptPng(), 'Save image');
  toast('Copied. It holds counts only.');
};
/** Copy a picture that is still being drawn: started at once, inside the click; a copy that does not finish says so. */
async function copyPng(png, instead) {
  try {
    const done = navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
    await Promise.race([done, new Promise((_, no) => setTimeout(() => no(new Error('timeout')), 5000))]);
  } catch (e) {
    throw new Error('This browser did not let Shrugbit copy the picture. Use ' + instead + ' instead.');
  }
}
`;

/** What an import found, as counts in broad groups only: never a title, a value, or which kind of secret. */
export interface ImportCardData { source: string; conversations: number; secrets: number; privateDetails: number; instructions: number; aiReplies: number }

/** The "what my history held" card, in the receipt's style (1200 x 630). */
export function renderImportCardSvg(d: ImportCardData): string {
  const kept = d.secrets + d.privateDetails;
  const line1 = kept ? `My ${d.source} history held ${fmt(d.secrets)} ${d.secrets === 1 ? 'secret' : 'secrets'} and ${fmt(d.privateDetails)} private ${d.privateDetails === 1 ? 'detail' : 'details'}.` : `My ${d.source} history held no secrets Shrugbit could find.`;
  const line2 = 'Shrugbit found them on my own computer and locked them before saving anything.';
  const stat = (x: number, label: string, value: string, sub: string, color: string) => `
    <g transform="translate(${x} 330)">
      <rect width="250" height="150" rx="18" fill="${DARK['card']}" stroke="${DARK['border']}"/>
      <text x="24" y="40" font-size="16" fill="${DARK['fg3']}" font-weight="600" letter-spacing="1">${esc(label)}</text>
      <text x="24" y="100" font-size="48" fill="${color}" font-weight="800" letter-spacing="-1">${esc(value)}</text>
      <text x="24" y="130" font-size="15" fill="${DARK['fg3']}">${esc(sub)}</text>
    </g>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" role="img" aria-label="Shrugbit: counts of what an AI chat history held">
  <rect width="1200" height="630" fill="${DARK['bg']}"/>
  <g transform="translate(60 56)">
    <rect width="40" height="40" rx="11" fill="${DARK['fg']}"/><circle cx="20" cy="16.5" r="5.5" fill="${DARK['bg']}"/><path d="M17.4 21h5.2l1.8 9.5h-8.8z" fill="${DARK['bg']}"/>
    <text x="56" y="30" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif" font-size="16" fill="${DARK['fg3']}"><tspan font-size="26" fill="${DARK['fg']}" font-weight="700" letter-spacing="-0.5">Shrugbit</tspan><tspan dx="14">what my AI history held · ${fmt(d.conversations)} conversations</tspan></text>
  </g>
  <g font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif">
    <text x="60" y="190" font-size="40" fill="${DARK['fg']}" font-weight="800" letter-spacing="-1">${esc(line1)}</text>
    <text x="60" y="250" font-size="28" fill="${DARK['fg2']}">${esc(line2)}</text>
    ${stat(60, 'SECRETS', fmt(d.secrets), 'passwords, keys, cards', DARK['bad'])}
    ${stat(345, 'PRIVATE DETAILS', fmt(d.privateDetails), 'health, money, home', DARK['warn'])}
    ${stat(630, 'HIDDEN ORDERS', fmt(d.instructions), 'instructions to an AI', DARK['pub'])}
    ${stat(915, 'AI REPLIES', fmt(d.aiReplies), 'set aside, not my words', DARK['fg'])}
    <text x="60" y="560" font-size="18" fill="${DARK['fg3']}">Checked on my own device. Nothing was uploaded. This card holds counts only.</text>
    ${projectLine()}
  </g>
</svg>`;
}
