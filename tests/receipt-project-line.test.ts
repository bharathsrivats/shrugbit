// The shareable cards carry one fixed way back to the project (2026-10-21): "runs on my own computer · <PROJECT_URL>",
// PROJECT_URL being one constant in src/brand.ts. Nothing per person: no referral code, no id, nothing from the vault.
// Checked here: every text on each card, with its counts masked, is the same fixed list for two different people, and
// that list ends with the project line.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import * as brand from '../src/brand.js';
import { renderReceiptSvg, renderImportCardSvg, type ReceiptData, type ImportCardData } from '../src/ui/receipt.js';

const REPO = path.resolve(__dirname, '..');
const PROJECT_URL = (brand as unknown as { PROJECT_URL?: string }).PROJECT_URL;
const LINE = `runs on my own computer · ${PROJECT_URL}`;

/** Every text the picture shows, entities undone, counts masked as "#" and the week as "WEEK". */
function texts(svg: string, week?: string): string[] {
  return [...svg.matchAll(/<(?:text|tspan)\b[^>]*>([^<]+)<\/(?:text|tspan)>/g)].map(m => {
    let t = m[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
    if (week) t = t.split(week).join('WEEK');
    return t.replace(/\d[\d,]*/g, '#');
  });
}

const personA: ReceiptData = { sentences: 412, ordinary: 300, locked: 70, secrets: 30, quarantined: 12, chest: 4, apps: 3, reads: 57, notesRead: 21, held: 9, chestBlocks: 2, guard: { withheld: 4, held: 3, stopped: 2 }, weekOf: '2026-10-19' };
const personB: ReceiptData = { sentences: 18_250, ordinary: 15_000, locked: 2_000, secrets: 1_000, quarantined: 250, chest: 31, apps: 7, reads: 1_204, notesRead: 388, held: 77, chestBlocks: 15, guard: { withheld: 310, held: 12, stopped: 3 }, weekOf: '2025-01-06' };
const importA: ImportCardData = { source: 'ChatGPT', conversations: 812, secrets: 14, privateDetails: 96, instructions: 3, aiReplies: 4_100 };
const importB: ImportCardData = { source: 'ChatGPT', conversations: 9, secrets: 2, privateDetails: 5, instructions: 2, aiReplies: 30 };

describe('the shareable cards carry one fixed line back to the project', () => {
  it('PROJECT_URL is one constant in src/brand.ts, a placeholder today, with nothing per person in it', () => {
    expect(PROJECT_URL).toBe('shrugbit');
    expect(PROJECT_URL).not.toMatch(/[?&#=]|ref|utm|invite|\d{3,}/i);
    // Defined in one file only; the cards import it rather than spelling it out.
    const defs: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.(ts|js|mjs|html)$/.test(e.name) && /\bPROJECT_URL\s*(:[^=]*)?=/.test(fs.readFileSync(p, 'utf8'))) defs.push(path.relative(REPO, p));
      }
    };
    walk(path.join(REPO, 'src'));
    expect(defs).toEqual(['src/brand.ts']);
    expect(fs.readFileSync(path.join(REPO, 'src/ui/receipt.ts'), 'utf8')).not.toContain('working name');
  });

  it('the weekly receipt: counts, fixed text and the project line, the same for two different people', () => {
    const a = texts(renderReceiptSvg(personA), personA.weekOf);
    const b = texts(renderReceiptSvg(personB), personB.weekOf);
    expect(a).toEqual(b);
    expect(a).toEqual([
      'Shrugbit',
      'my receipt · week of WEEK',
      'My AI apps saw # notes in # reads this week.',
      'They got nothing from # sentences I keep private or from my Iron Chest (# items).',
      'Guard this week: # lines withheld from my AI app, # sends held, # secrets stopped.',
      'READS THIS WEEK', '#', 'by # connected apps',
      'KEPT PRIVATE', '#', 'of # sentences',
      'HELD BACK', '#', '# by the Iron Chest',
      'IRON CHEST', '#', 'items no app can get',
      'Every read is gated sentence by sentence on my own device and logged. This card holds counts only.',
      LINE,
    ]);
    // Shown exactly once, and inside the picture (1200 x 630).
    const svg = renderReceiptSvg(personA);
    expect(svg.split(LINE.replace(/&/g, '&amp;')).length - 1).toBe(1);
    const y = Number(/<text x="\d+" y="(\d+)"[^>]*>runs on my own computer/.exec(svg)?.[1]);
    expect(y).toBeGreaterThan(560);
    expect(y).toBeLessThanOrEqual(615);
  });

  it('the import card: counts, fixed text and the project line, the same for two different histories', () => {
    const a = texts(renderImportCardSvg(importA));
    const b = texts(renderImportCardSvg(importB));
    expect(a).toEqual(b);
    expect(a[a.length - 1]).toBe(LINE);
    expect(a.filter(t => t === LINE)).toHaveLength(1);
    expect(a).toEqual([
      'Shrugbit',
      'what my AI history held · # conversations',
      'My ChatGPT history held # secrets and # private details.',
      'Shrugbit found them on my own computer and locked them before saving anything.',
      'SECRETS', '#', 'passwords, keys, cards',
      'PRIVATE DETAILS', '#', 'health, money, home',
      'HIDDEN ORDERS', '#', 'instructions to an AI',
      'AI REPLIES', '#', 'set aside, not my words',
      'Checked on my own device. Nothing was uploaded. This card holds counts only.',
      LINE,
    ]);
  });

  it('no link, script or address of any kind goes into the picture: the line is text only', () => {
    for (const svg of [renderReceiptSvg(personA), renderImportCardSvg(importA)]) {
      expect(svg).not.toMatch(/<a\b|href=|<script|<image\b|url\(|https?:\/\/(?!www\.w3\.org\/2000\/svg")/);
    }
  });
});
