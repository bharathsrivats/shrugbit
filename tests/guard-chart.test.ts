// Guard's control chart (2026-10-29): what Guard did each day against the person's own usual range, from the access log
// Guard already writes. Counts only.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { guardChart, guardKind, chartSentence, LEARN_DAYS } from '../src/guard/guard-chart.js';
import { appendAccess, type AccessEntry } from '../src/connect/ledger.js';
import { guardView, renderGuard } from '../src/ui/guard.js';

const NOW = Date.parse('2026-10-29T15:00:00');
const DAY = 86_400_000;
const e = (daysAgo: number, detail: string, extra: Partial<AccessEntry> = {}): AccessEntry => ({ ts: new Date(NOW - daysAgo * DAY).toISOString(), grantId: null, vendor: 'Guard: Mail', surface: 'guard', action: 'tools/call read', ids: [], bytes: 0, outcome: 'ok', detail, ...extra });
/** A day with n protections, alternating kinds. */
const day = (daysAgo: number, n: number) => Array.from({ length: n }, (_, i) => e(daysAgo, ['withheld 1 iron-chest', 'held: 1 new destination', 'would send an Iron Chest item'][i % 3]));
const history = (perDay: (daysAgo: number) => number, days = 27) => [e(days, 'started'), ...Array.from({ length: days }, (_, k) => day(days - k, perDay(days - k))).flat()];

describe('what counts', () => {
  it('lines withheld, sends held or asked about, calls stopped; not the locked vault, a too-large answer, or the person\'s yes', () => {
    expect(guardKind(e(0, 'withheld 2 iron-chest, 1 health'))).toBe('withheld');
    expect(guardKind(e(0, 'held: 2 new destinations'))).toBe('held');
    expect(guardKind(e(0, 'asked the person in the app about 1 new address'))).toBe('held');
    expect(guardKind(e(0, 'would send a password, key, card or ID number'))).toBe('stopped');
    expect(guardKind(e(0, 'joined with the answer before it, it would complete an Iron Chest item'))).toBe('stopped');
    for (const d of ['Shrugbit is locked', 'too large to check', 'the person allowed 1 new address in the app']) expect(guardKind(e(0, d))).toBeNull();
    expect(guardKind(e(0, 'withheld 1 iron-chest', { surface: 'mcp-http' }))).toBeNull();
  });
});

describe('the chart', () => {
  it('learns for 14 days before it judges a day', () => {
    const c = guardChart(history(() => 2, LEARN_DAYS - 2), NOW);
    expect(c.status).toBe('learning');
    expect(c.mean).toBeNull();
    expect(chartSentence(c)).toMatch(/learns what is usual for you over 14 days/);
  });
  it('a usual day is usual; a day far above the range is called out', () => {
    const usual = guardChart([...history(k => (k % 2 ? 2 : 3)), ...day(0, 3)], NOW);
    expect(usual.status).toBe('usual');
    expect(usual.mean).toBeCloseTo(2.5, 0);
    const spike = guardChart([...history(k => (k % 2 ? 2 : 3)), ...day(0, 15)], NOW);
    expect(spike.status).toBe('above');
    expect(chartSentence(spike)).toMatch(/more than usual/);
  });
  it('two of three days over two sigma is "rising"; eight days over the mean is "shifted"', () => {
    const base = (k: number) => (k > 3 ? 2 : 0);
    const rising = guardChart([...history(k => (k === 2 || k === 1 ? 7 : base(k) || 2)), ...day(0, 2)], NOW);
    expect(rising.status).toBe('rising');
    const shifted = guardChart([...history(k => (k <= 7 ? 5 : k % 4 === 0 ? 7 : 2)), ...day(0, 5)], NOW);
    expect(shifted.status).toBe('shifted');
  });
  it('a usually busy Guard that saw nothing today asks whether it is still in front of the AI app', () => {
    const c = guardChart(history(() => 20), NOW);
    expect(c.status).toBe('quiet');
    expect(chartSentence(c)).toMatch(/still in front of your AI app/);
  });
  it('keeps 28 days, puts each event on its local day, ignores other surfaces and the future', () => {
    const c = guardChart([...history(() => 1), e(0, 'withheld 1 health', { surface: 'export' }), e(-1, 'withheld 1 health')], NOW);
    expect(c.days.length).toBe(28);
    expect(c.days.at(-1)!.total).toBe(0);
    expect(c.days.reduce((s, d) => s + d.total, 0)).toBe(27);
  });
});

describe('on the Guard page', () => {
  it('shows the chart card with counts only: no address, tool or text', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-chart-'));
    try {
      for (const x of history(k => (k % 2 ? 1 : 2))) appendAccess({ ...x, detail: x.detail, ts: new Date(Date.now() - (NOW - Date.parse(x.ts))).toISOString() }, root);
      appendAccess({ grantId: null, vendor: 'Guard: Mail', surface: 'guard', action: 'tools/call send_email', ids: [], bytes: 0, outcome: 'denied', detail: 'held: 1 new destination' }, root);
      const html = renderGuard(guardView(root, {}, false), 'n');
      const card = /<div class="card" id="chart"[\s\S]*?<\/div>\n<\/div>|<div class="card" id="chart"[\s\S]*?<p class="hint">[\s\S]*?<\/p>/.exec(html)?.[0] ?? '';
      expect(card).toContain('Guard, day by day');
      expect(card).toMatch(/<svg viewBox/);
      expect(card).toMatch(/Last 7 days: \d+ answers? with lines withheld, \d+ sends? held for a new address, \d+ calls? stopped/);
      expect(card).not.toMatch(/send_email|Mail|@/);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
});
