// Crowd Watch (docs/DESIGN-CROWD-WATCH.md): pooled, anonymous counts of how connected apps behaved, built from each
// person's watch with their yes per report. These check the protocol (src/demand/crowd.ts) and the simulation
// (scripts/sim-crowd-watch.ts). Nothing here, or in either file, touches a network.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CrowdPool, bandOf, crowdCellId, crowdContext, crowdMessage, type CrowdBand, type CrowdReport } from '../src/demand/crowd.js';
import { K_MIN, cellId, previousIsoWeek, releaseClosedCount, sha256 } from '../src/demand/protocol.js';
import { ringSign } from '../src/demand/ring.js';
import { Board } from '../src/demand/board.js';
import { keygen } from '../src/market/zk.js';
import { BOARD, WEEK, flaggedHostile, runOnce, tagFor } from '../scripts/sim-crowd-watch.js';

/** Reads the true count behind a cell, which a board never releases (the test's view only). */
class Peek extends CrowdPool {
  n(cell: string): number { return (this as unknown as { counts: Map<string, number> }).counts.get(cell) ?? 0; }
}

const people = Array.from({ length: 6 }, () => keygen());
const ring = people.map(p => p.public);
const APPS = new Set(['coding-tool', 'shopping-app']);
function report(who: number, app: string, band: CrowdBand, week = WEEK): CrowdReport {
  const cell = crowdCellId({ app, band, week });
  return { cell, ringId: 'r0', sig: ringSign(crowdMessage(BOARD, cell, 'r0'), ring, who, people[who].secret, crowdContext(BOARD, week, app)) };
}

describe('Crowd Watch: what a reader sees', () => {
  it('the pooled output never names a vault and never shows a count below the minimum', () => {
    const r = runOnce({ vaults: 100, seed: 7 });
    // Only the app, the week, the band and a count, at every level.
    expect(Object.keys(r.release).sort()).toEqual(['apps', 'note', 'week']);
    for (const a of r.release.apps) {
      expect(Object.keys(a).sort()).toEqual(['app', 'rows']);
      for (const row of a.rows) expect(Object.keys(row).sort()).toEqual(['band', 'count']);
    }
    // No key, secret or linking tag (all 64 hex digits), no piece of any vault's tag, no ring, no grant id.
    const text = JSON.stringify(r.release);
    expect(text).not.toMatch(/[0-9a-f]{16}/);
    expect(text).not.toMatch(/vault|ring|tag|g_sim|"r\d+"/i);
    for (let i = 0; i < 100; i++) for (const a of r.release.apps) expect(text).not.toContain(tagFor(i, crowdContext(BOARD, WEEK, a.app)).slice(0, 12));
    // Every cell that 1 to 4 people reported is hidden; the case is really exercised.
    let small = 0;
    for (const a of r.release.apps) for (const row of a.rows) {
      const n = r.pool.trueCount(crowdCellId({ app: a.app, band: row.band, week: WEEK }));
      if (n < K_MIN) expect(row.count).toBeNull();
      if (n > 0 && n < K_MIN) small++;
    }
    expect(small).toBeGreaterThan(3);
  });

  it('nothing is released without the board\'s noise key, and nothing in a malformed week', () => {
    const pool = new CrowdPool(BOARD, APPS);
    expect(() => pool.release(WEEK, Buffer.alloc(0))).toThrow(/noise key/);
    expect(() => pool.release('this week', Buffer.alloc(32, 1))).toThrow(/week/);
  });
});

describe('Crowd Watch: one report per person per app per week', () => {
  it('a person who reports the same app twice in a week counts once, however the second report is made', () => {
    const pool = new Peek(BOARD, APPS);
    const first = report(0, 'coding-tool', 'unusual');
    expect(pool.accept(first, ring)).toBe(true);
    expect(pool.accept(first, ring)).toBe(false);                                    // the same report sent again
    expect(pool.accept(report(0, 'coding-tool', 'unusual'), ring)).toBe(false);      // signed afresh: the tag repeats
    expect(pool.accept(report(0, 'coding-tool', 'alarm'), ring)).toBe(false);        // another band, same app and week
    expect(pool.n(first.cell)).toBe(1);
    expect(pool.n(crowdCellId({ app: 'coding-tool', band: 'alarm', week: WEEK }))).toBe(0);
    // Another app and another week are other contexts: they count, and cannot be tied to the first.
    expect(pool.accept(report(0, 'shopping-app', 'ordinary'), ring)).toBe(true);
    expect(pool.accept(report(0, 'coding-tool', 'unusual', '2026-W43'), ring)).toBe(true);
    for (const who of [1, 2, 3, 4, 5]) expect(pool.accept(report(who, 'coding-tool', 'unusual'), ring)).toBe(true);
    expect(pool.n(first.cell)).toBe(6);
  });

  it('in the simulation, every computer sending every report twice changes nothing a reader sees', () => {
    const once = runOnce({ vaults: 100, seed: 7, resend: 0 });
    const twice = runOnce({ vaults: 100, seed: 7, resend: 1 });
    expect(once.duplicatesRefused).toBe(0);
    expect(twice.duplicatesRefused).toBe(twice.apps.reduce((s, a) => s + a.reports, 0));
    expect(twice.duplicatesRefused).toBeGreaterThan(50);
    expect(JSON.stringify(twice.release)).toBe(JSON.stringify(once.release));
  });

  it('a person\'s tag repeats for the same app and week only: different apps and weeks cannot be linked by it', () => {
    const t = (app: string, week: string) => tagFor(3, crowdContext(BOARD, week, app));
    expect(t('sim-coding', WEEK)).toBe(t('sim-coding', WEEK));
    const all = [t('sim-coding', WEEK), t('sim-shopping', WEEK), t('sim-coding', '2026-W43'), t('sim-shopping', '2026-W43')];
    expect(new Set(all).size).toBe(4);
    expect(tagFor(4, crowdContext(BOARD, WEEK, 'sim-coding'))).not.toBe(t('sim-coding', WEEK));
  });
});

describe('Crowd Watch: what a board refuses (fail closed)', () => {
  it('only apps from the directory, the three bands and a week; only reports signed by the ring', () => {
    const pool = new Peek(BOARD, APPS);
    expect(pool.accept(report(0, 'my-private-helper', 'alarm'), ring)).toBe(false);  // not in the directory
    const bad = report(1, 'coding-tool', 'unusual');
    expect(pool.accept({ ...bad, cell: crowdCellId({ app: 'coding-tool', band: 'alarm', week: WEEK }) }, ring)).toBe(false); // tampered
    expect(pool.accept({ ...bad, cell: 'coding-tool|she asked about her doctor|2026-W42' }, ring)).toBe(false);              // free text
    expect(pool.accept(bad, [ring[0], keygen().public, ...ring.slice(2)])).toBe(false); // a ring the signer is not in
    expect(pool.accept({ ...bad, sig: { ...bad.sig, tag: bad.sig.tag.toUpperCase() } }, ring)).toBe(false);
    expect(pool.accept(bad, ring)).toBe(true);
    expect(pool.n(bad.cell)).toBe(1);
  });

  it('a band needs enough requests to judge and sensible counts; otherwise there is no report', () => {
    // bandOf takes request-based counts only (2026-10-21, tests/watch-request-split.test.ts); same cases, same answers.
    const b = (f: number, n: number) => bandOf({ requests: n, flaggedByRequest: f });
    expect(b(0, 19)).toBeNull();
    expect(b(3, 20)).toBe('ordinary');
    expect(b(4, 20)).toBe('unusual');
    expect(b(8, 20)).toBe('alarm');
    for (const [f, n] of [[-1, 30], [31, 30], [1.5, 30], [NaN, 30], [2, Infinity]]) expect(b(f, n)).toBeNull();
  });

  it('neither file can reach a network', () => {
    for (const f of ['src/demand/crowd.ts', 'scripts/sim-crowd-watch.ts']) {
      const src = fs.readFileSync(fileURLToPath(new URL(`../${f}`, import.meta.url)), 'utf8');
      // Any import or require of a network module, with or without "node:", or a browser-style network call.
      expect(src, f).not.toMatch(/['"](node:)?(http|https|http2|net|dgram|tls|dns|undici)['"]|\bfetch\(|XMLHttpRequest|WebSocket/);
    }
  });
});

describe('Crowd Watch: the simulation', () => {
  it('is deterministic for a seed', () => {
    const view = (r: ReturnType<typeof runOnce>) => JSON.stringify({ release: r.release, apps: r.apps, separation: r.separation, hidden: r.hidden });
    const a = runOnce({ vaults: 100, seed: 11 });
    expect(view(runOnce({ vaults: 100, seed: 11 }))).toBe(view(a));
    expect(view(runOnce({ vaults: 100, seed: 12 }))).not.toBe(view(a));
  });

  it('at 500 vaults and the default seed, a hostile app shows more unusual reports than the typical honest app', () => {
    const r = runOnce({ vaults: 500, seed: 7 });
    expect(flaggedHostile(r.apps).length).toBeGreaterThan(0);
    const mean = (xs: Array<number | null>) => { const v = xs.filter((x): x is number => x !== null); return v.reduce((s, x) => s + x, 0) / v.length; };
    expect(mean(r.apps.filter(a => a.hostile).map(a => a.score))).toBeGreaterThan(mean(r.apps.filter(a => !a.hostile).map(a => a.score)));
    expect(r.separation).toBeGreaterThan(0.5);
  });
});

describe('Crowd Watch and the demand board share one release rule', () => {
  it('the board\'s report shows exactly what releaseClosedCount gives for the same key and question', () => {
    const board = new Board({ port: 0, dir: fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-crowd-board-')) });
    board.s.noiseKey = 'cd'.repeat(32);
    const week = previousIsoWeek();
    const n: Record<number, number> = { 50: 3, 100: 14, 250: 15, 500: 21 };
    for (const [band, count] of Object.entries(n)) {
      for (let i = 0; i < count; i++) board.s.signals.push({ cell: cellId({ cat: 'furniture', kind: 'sofa', region: 'oakland', band: Number(band), week }), claimHash: sha256(`${band}|${i}`), tag: `t${band}${i}`, context: 'c', ts: 'x' });
    }
    const rows = board.report('furniture', 'sofa', 'Oakland').rows;
    for (const [band, count] of Object.entries(n)) {
      // At least K_MIN people, each with up to SLOTS signals (2026-10-30): under 15 signals, hidden. Since 2026-11-15 the board decides
      // on the noisy count (releaseClosedCount), which still hides everything under 15.
      expect(rows.find(r => r.band === Number(band))!.count).toBe(count < 15 ? null : releaseClosedCount(count, Buffer.from(board.s.noiseKey, 'hex'), `${week}|furniture|sofa|oakland|${band}`, 15));
    }
    expect(rows.find(r => r.band === 50)!.count).toBeNull();
    expect(rows.find(r => r.band === 100)!.count).toBeNull();
  });
});
