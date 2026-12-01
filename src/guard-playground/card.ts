/**
 * The playground's shareable card (2026-10-27): counts only, like the X-ray's (src/xray/card.ts). It is built from numbers
 * and the fixed words in this file, never from the text in the boxes, so nothing a person typed can end up in a picture
 * they post. The page draws it on a canvas, on the device; "Copy the counts" copies the same lines as text.
 */
import type { Why } from '../guard/guard-checks.js';
import type { CheckResult, SendOutcome } from './logic.js';

/** Every word the card can show. A test checks each drawn string uses only these words and digits. */
export const CARD_TEXT = {
  brand: 'Shrugbit Guard playground',
  title: 'What my AI app would receive',
  lines: { one: 'line withheld', many: 'lines withheld' },
  of: 'of',
  whole: 'the whole text withheld',
  refused: 'the whole answer refused',
  reasons: {
    'iron-chest': 'Never-share list',
    secret: 'Password, card or ID number',
    area: 'Area of life not allowed',
    instruction: 'Instruction for an AI',
    hidden: 'Invisible characters',
    media: 'Picture or file',
  } satisfies Record<Why, string>,
  sends: { held: 'send held', stopped: 'send stopped', passed: 'send passed' },
  footer: 'Checked in my own browser. Nothing was sent or saved. This card holds counts only.',
} as const;

export const REASONS: Why[] = ['iron-chest', 'secret', 'area', 'instruction', 'hidden', 'media'];

/** The card's content: numbers only. No string from the boxes can be held here. */
export interface CardModel {
  sentences: number;
  withheld: number;
  /** 1 when the whole text was withheld or refused (the counts above then say so), else 0. */
  whole: 0 | 1;
  refused: 0 | 1;
  byWhy: Record<Why, number>;
  /** The verdict on the one call in the sending section: exactly one of these is 1. */
  sends: { held: 0 | 1; stopped: 0 | 1; passed: 0 | 1 };
}

const whole = (n: unknown): number => (typeof n === 'number' && Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0);

export function cardFor(r: CheckResult | null, s: SendOutcome | null): CardModel {
  const byWhy = Object.fromEntries(REASONS.map(w => [w, whole(r?.counts[w])])) as Record<Why, number>;
  const refused = r?.refused ? 1 : 0;
  const isWhole = !refused && !!r?.runs.some(x => !x.kept && x.why === 'whole') ? 1 : 0;
  const sentences = whole(r?.sentences);
  const cuts = r ? r.runs.filter(x => !x.kept).length : 0;
  return {
    sentences,
    withheld: refused || isWhole ? sentences : whole(cuts),
    whole: isWhole,
    refused,
    byWhy,
    sends: { held: s?.outcome === 'held' ? 1 : 0, stopped: s?.outcome === 'stopped' ? 1 : 0, passed: s && (s.outcome === 'sent' || s.outcome === 'reads') ? 1 : 0 },
  };
}

export function fmt(n: number): string {
  return whole(n).toLocaleString('en-US');
}

/** The card as lines of text, exactly as drawn: for "copy the counts" and for tests. */
export function cardLines(c: CardModel): string[] {
  const head = c.refused ? CARD_TEXT.refused : c.whole ? CARD_TEXT.whole : `${fmt(c.withheld)} ${CARD_TEXT.of} ${fmt(c.sentences)} ${c.sentences === 1 ? CARD_TEXT.lines.one : CARD_TEXT.lines.many}`;
  const sends = c.sends.held ? `1 ${CARD_TEXT.sends.held}` : c.sends.stopped ? `1 ${CARD_TEXT.sends.stopped}` : c.sends.passed ? `1 ${CARD_TEXT.sends.passed}` : `0 ${CARD_TEXT.sends.held}`;
  return [
    CARD_TEXT.brand,
    CARD_TEXT.title,
    `${head}, ${sends}`,
    ...REASONS.map(w => `${CARD_TEXT.reasons[w]}: ${fmt(c.byWhy[w])}`),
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

export const CARD_SIZE = { width: 1200, height: 630 };

const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';
const INK = '#15201b';
const INK2 = '#4a5852';
const INK3 = '#5f6b66';
const PAPER = '#f8faf8';
const RULE = '#d3dbd6';
const LOCKED = '#9a3b2c';
const CAREFUL = '#8a5a0b';
const OPEN = '#2d6b32';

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
  g.font = `400 28px ${FONT}`;
  g.fillText(lines[2], 64, 190, W - 128);

  const max = Math.max(1, ...REASONS.map(w => c.byWhy[w]));
  const top = 232;
  const rowH = 52;
  REASONS.forEach((w, i) => {
    const y = top + i * rowH;
    const n = c.byWhy[w];
    g.fillStyle = RULE;
    g.fillRect(64, y + rowH - 8, W - 128, 1);
    g.fillStyle = w === 'instruction' || w === 'hidden' ? CAREFUL : w === 'area' ? OPEN : LOCKED;
    g.fillRect(64, y + 6, 8, 28);
    g.fillStyle = INK;
    g.font = `600 24px ${FONT}`;
    g.textAlign = 'left';
    g.fillText(CARD_TEXT.reasons[w], 88, y + 30, 560);
    // A bar for the size of each count: no words, no scale that could carry anything else.
    const barW = Math.round((n / max) * 300);
    g.fillStyle = w === 'instruction' || w === 'hidden' ? CAREFUL : w === 'area' ? OPEN : LOCKED;
    if (n > 0) g.fillRect(680, y + 12, Math.max(4, barW), 18);
    g.fillStyle = INK;
    g.font = `700 28px ${MONO}`;
    g.textAlign = 'right';
    g.fillText(fmt(n), W - 64, y + 32);
  });
  g.textAlign = 'left';
  g.fillStyle = INK3;
  g.font = `400 20px ${FONT}`;
  g.fillText(lines[lines.length - 1], 64, H - 40, W - 128);
}

/** The same counts as text, for copying. */
export function cardText(c: CardModel): string {
  return cardLines(c).join('\n');
}
