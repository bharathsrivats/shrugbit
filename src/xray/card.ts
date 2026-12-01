/**
 * The shareable summary card: counts only. It is built from numbers and the fixed words in this file, never from the
 * export, so nothing a person wrote can end up in a picture they post. The page draws it on a canvas, on the device.
 */
import { CATEGORIES, CATEGORY_INFO, type CategoryId, type XrayResult } from './analyze.js';

/** Every word the card can show. A test checks each drawn string uses only these words and digits. */
export const CARD_TEXT = {
  brand: 'Shrugbit X-ray',
  titles: {
    chatgpt: 'What my ChatGPT history holds',
    claude: 'What my Claude history holds',
    gemini: 'What my Gemini history holds',
    other: 'What my AI history holds',
  },
  docs: { one: 'conversation', many: 'conversations' },
  sentences: { one: 'sentence I wrote', many: 'sentences I wrote' },
  footer: 'Counted offline in my own browser. Nothing was uploaded. This card holds counts only.',
} as const;

export type CardTitle = keyof typeof CARD_TEXT.titles;

/** The card's content: which title, and numbers. No strings from the export can be held here. */
export interface CardModel {
  title: CardTitle;
  docs: number;
  sentences: number;
  rows: Array<{ id: CategoryId; n: number }>;
}

const whole = (n: unknown): number => (typeof n === 'number' && Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0);

export function cardFor(r: XrayResult): CardModel {
  const title: CardTitle = r.format === 'chatgpt' || r.format === 'claude' || r.format === 'gemini' ? r.format : 'other';
  return {
    title,
    docs: whole(r.docs),
    sentences: whole(r.sentences),
    rows: CATEGORIES.map(id => ({ id, n: whole(r.counts[id]) })),
  };
}

export function fmt(n: number): string {
  return whole(n).toLocaleString('en-US');
}

/** The card as lines of text, exactly as drawn: for "copy counts" and for tests. */
export function cardLines(c: CardModel): string[] {
  return [
    CARD_TEXT.brand,
    CARD_TEXT.titles[c.title],
    `${fmt(c.docs)} ${c.docs === 1 ? CARD_TEXT.docs.one : CARD_TEXT.docs.many}, ${fmt(c.sentences)} ${c.sentences === 1 ? CARD_TEXT.sentences.one : CARD_TEXT.sentences.many}`,
    ...c.rows.map(r => `${CATEGORY_INFO[r.id].label}: ${fmt(r.n)}`),
    CARD_TEXT.footer,
  ];
}

/** The few canvas calls the card needs, so a test can record them. */
export interface CardCanvas {
  fillStyle: string | CanvasGradient | CanvasPattern;
  font: string;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  fillRect(x: number, y: number, w: number, h: number): void;
  fillText(text: string, x: number, y: number, maxWidth?: number): void;
}

export const CARD_SIZE = { width: 1200, height: 675 };

const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';
const INK = '#15201b';
const INK2 = '#4a5852';
const INK3 = '#5f6b66';
const PAPER = '#f8faf8';
const RULE = '#d3dbd6';
const LOCKED = '#9a3b2c';
const WARN = '#8a5a0b';

/** Draw the card. Every string passed to fillText comes from cardLines' parts: fixed words and numbers. */
export function drawCard(g: CardCanvas, c: CardModel): void {
  const { width: W, height: H } = CARD_SIZE;
  const lines = cardLines(c);
  g.fillStyle = PAPER;
  g.fillRect(0, 0, W, H);
  g.fillStyle = INK;
  g.fillRect(0, 0, W, 10);
  g.textBaseline = 'alphabetic';
  g.textAlign = 'left';

  g.fillStyle = INK3;
  g.font = `500 22px ${MONO}`;
  g.fillText(lines[0], 64, 70);
  g.fillStyle = INK;
  g.font = `800 54px ${FONT}`;
  g.fillText(lines[1], 64, 140, W - 128);
  g.fillStyle = INK2;
  g.font = `400 26px ${FONT}`;
  g.fillText(lines[2], 64, 186, W - 128);

  const max = Math.max(1, ...c.rows.map(r => r.n));
  const top = 236;
  const rowH = 58;
  c.rows.forEach((r, i) => {
    const y = top + i * rowH;
    g.fillStyle = RULE;
    g.fillRect(64, y + rowH - 8, W - 128, 1);
    g.fillStyle = r.id === 'instructions' ? WARN : LOCKED;
    g.fillRect(64, y + 8, 8, 28);
    g.fillStyle = INK;
    g.font = `600 26px ${FONT}`;
    g.textAlign = 'left';
    g.fillText(CATEGORY_INFO[r.id].label, 88, y + 32, 560);
    // A bar for the size of each count: no words, no scale that could carry anything else.
    const barW = Math.round((r.n / max) * 300);
    g.fillStyle = r.id === 'instructions' ? WARN : LOCKED;
    if (r.n > 0) g.fillRect(680, y + 14, Math.max(4, barW), 18);
    g.fillStyle = INK;
    g.font = `700 30px ${MONO}`;
    g.textAlign = 'right';
    g.fillText(fmt(r.n), W - 64, y + 34);
  });
  g.textAlign = 'left';
  g.fillStyle = INK3;
  g.font = `400 20px ${FONT}`;
  g.fillText(lines[lines.length - 1], 64, H - 40, W - 128);
}

/** The same counts as one line of text, for copying. */
export function cardText(c: CardModel): string {
  return cardLines(c).join('\n');
}
