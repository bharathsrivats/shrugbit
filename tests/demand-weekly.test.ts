// A seller's demand report covers only the last finished week (2026-10-10). It covered the current
// week live: a seller buying the same report again and again saw its count change, with new noise, the moment a wish
// arrived, and could tie that moment to a visitor. Signals are taken for the current week only, so a finished week's report
// reads the same all week, and the board's page shows last week's total, not a live one.
import { describe, it, expect, afterAll, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { startBoard, Board } from '../src/demand/board.js';
import { cellId, isoWeek, previousIsoWeek, sha256 } from '../src/demand/protocol.js';

import { pinToMidWeek } from './helpers/mid-week.js';
// The clock stays inside one ISO week (tests/week-pin.test.ts): gate round 44 lost a cell to a week turning mid-test.
beforeEach(() => pinToMidWeek());
afterEach(() => { vi.useRealTimers(); });
// Each case gets its own board, so no case leans on what another left behind (the shuffled-order gate, 2026-10-10).
const servers: http.Server[] = [];
afterAll(() => { for (const s of servers) s.close(); });
async function fresh() {
  const port = await new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
  const started = startBoard({ port, dir: fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-board-weekly-')), simulatedBuyers: 0 });
  servers.push(started.server);
  await started.ready;
  const board: Board = started.board;
  const push = (week: string, n: number, band = 100) => {
    const cell = cellId({ cat: 'furniture', kind: 'sofa', region: 'oakland', band, week });
    for (let i = 0; i < n; i++) board.s.signals.push({ cell, claimHash: sha256(`${week} person ${i} ${Math.random()}`), tag: `t${week}${i}${Math.random()}`, context: 'c', ts: new Date().toISOString() });
  };
  const count = () => board.report('furniture', 'sofa', 'Oakland').rows.find(r => r.band === 100)!.count;
  return { port, board, push, count };
}

// 45 signals last week, not 30 (2026-11-15): the minimum (15) is decided on the noisy count now, and 30 were hidden about 1 week in 300.
describe('demand reports, once a week', () => {
  it('a report is last week\'s: this week\'s wishes are not in it', async () => {
    const v = await fresh();
    v.push(isoWeek(), 30);
    expect(v.count()).toBeNull();
    v.push(previousIsoWeek(), 45);
    expect(v.count()).not.toBeNull();
    expect(v.board.report('furniture', 'sofa', 'Oakland').week).toBe(previousIsoWeek());
  });
  it('a wish arriving now changes no report this week', async () => {
    const v = await fresh();
    v.push(previousIsoWeek(), 45);
    const before = v.count();
    expect(before).not.toBeNull();
    v.push(isoWeek(), 1);
    expect(v.count()).toBe(before);
    v.push(isoWeek(), 7);
    expect(v.count()).toBe(before);
  });
  it('the board\'s page shows last week\'s total and offers last week\'s report, free', async () => {
    const v = await fresh();
    v.push(previousIsoWeek(), 45);
    v.push(isoWeek(), 4);
    const page = await new Promise<string>((res, rej) => { http.get(`http://127.0.0.1:${v.port}/`, r => { let b = ''; r.on('data', d => { b += d; }); r.on('end', () => res(b)); }).on('error', rej); });
    expect(page).toContain('45 signals last week');
    expect(page).toContain("See last week's report");
    expect(page).not.toMatch(/pay \$|simulated money|cashback|coupon/i);
    expect(page).not.toContain('signals this week');
  });
});
