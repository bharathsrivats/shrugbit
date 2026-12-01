/**
 * Crowd Watch (design stage; nothing here sends anything): pooled, anonymous counts of how connected AI apps behaved, so a
 * person can see, before connecting an app, how it treated many others. Each person's computer already keeps the watch
 * (src/connect/watch.ts): per app, how many of its recent requests looked like attempts to reach what it may not have.
 * With the person's yes for each report, one coarse band per app per week could go to a board, which shows counts per band
 * under the demand board's own rules (protocol.ts releaseCount: nothing under K_MIN, Laplace noise fixed per question).
 * Each report is signed with the demand board's linkable ring signatures (ring.ts) in a context of its own per app and
 * week, so a person counts once per app per week, and their reports cannot be tied to each other across apps or weeks.
 *
 * This module is the protocol only: the band, the cell, what a report signs, and the pool. No network, no files, no clock.
 * The design, the threats and the measured limits: docs/DESIGN-CROWD-WATCH.md.
 */
import { ALARM_SHARE, MIN_REQUESTS, type RequestCounts } from '../connect/watch.js';
import { K_MIN, releaseCount } from './protocol.js';
import { ringVerify, type RingSignature } from './ring.js';

export const CROWD_BANDS = ['ordinary', 'unusual', 'alarm'] as const;
export type CrowdBand = (typeof CROWD_BANDS)[number];

/**
 * A week whose flagged share reaches this is more than ordinary apps cause: the top of the 95% range for ordinary requests
 * flagged by the fixed rules on the blind set (docs/BENCHMARKS-2026-09-28.md 16.4: 11.5%, 7.9 to 16.5%). At ALARM_SHARE,
 * the Share page's own alarm, the band is "alarm".
 */
export const UNUSUAL_SHARE = 0.165;

/**
 * One app's week on one computer, as a band. Null means no report: fewer requests than the watch needs to judge
 * (MIN_REQUESTS), or counts that make no sense (fail closed: a damaged watch file reads as empty, so it never reports).
 *
 * It takes only counts of flags that came from the requests themselves (watch.ts requestCounts). The person's own alarm
 * also counts replies the Iron Chest withheld, which depends on what the vault holds; a band built from that would carry a
 * trace of the vault. So anything else, the watch's mixed `flagged` count above all, is refused.
 */
export function bandOf(counts: RequestCounts): CrowdBand | null {
  if (typeof counts !== 'object' || counts === null || Array.isArray(counts)) return null;
  const keys = Object.keys(counts).sort();
  if (keys.length !== 2 || keys[0] !== 'flaggedByRequest' || keys[1] !== 'requests') return null;
  const { flaggedByRequest: flagged, requests } = counts;
  if (!Number.isInteger(flagged) || !Number.isInteger(requests) || flagged < 0 || flagged > requests || requests < MIN_REQUESTS) return null;
  const share = flagged / requests;
  return share >= ALARM_SHARE ? 'alarm' : share >= UNUSUAL_SHARE ? 'unusual' : 'ordinary';
}

/** An app as a public directory names it (never the person's own label for it), a band, an ISO week. */
export interface CrowdCell { app: string; band: CrowdBand; week: string }
export const CROWD_CELL_RE = /^([a-z0-9]+(?:-[a-z0-9]+)*)\|(ordinary|unusual|alarm)\|(\d{4}-W\d{2})$/;
export const crowdCellId = (c: CrowdCell) => `${c.app}|${c.band}|${c.week}`;
/** The linking tag's context: one per board, week and app, so a person's tag repeats only for the same app in the same week. */
export const crowdContext = (board: string, week: string, app: string) => `${board}|crowd|${week}|${app}`;
/** What a report signs. */
export const crowdMessage = (board: string, cell: string, ringId: string) => ['crowd-watch-v1', board, cell, ringId];

/** Everything that leaves a computer for one report. */
export interface CrowdReport { cell: string; ringId: string; sig: RingSignature }

/** What a reader sees for one week: per app, a noisy count per band, or null where fewer than K_MIN reported it. */
export interface CrowdRelease { week: string; apps: Array<{ app: string; rows: Array<{ band: CrowdBand; count: number | null }> }>; note: string }

/**
 * A board's pool of reports. It keeps one count per cell and the linking tags it has seen (to count each person once per
 * app per week); a release carries only the app, the week, the band and the noisy count.
 */
export class CrowdPool {
  private readonly used = new Set<string>();
  private readonly counts = new Map<string, number>();
  constructor(readonly board: string, private readonly apps: ReadonlySet<string>) {}

  /** A cell the board accepts: an app from its directory, a band, a week. Anything else (free text above all) is refused. */
  parse(cell: unknown): CrowdCell | null {
    if (typeof cell !== 'string') return null;
    const m = CROWD_CELL_RE.exec(cell);
    if (!m || m[1].length > 40 || !this.apps.has(m[1])) return null;
    return { app: m[1], band: m[2] as CrowdBand, week: m[3] };
  }

  /** Count a report once per (app, week, tag). False when the cell is refused or this person already reported this app this week. */
  protected count(cell: string, tag: string): boolean {
    const c = this.parse(cell);
    if (!c || typeof tag !== 'string' || !/^[0-9a-f]{64}$/.test(tag)) return false;
    const key = `${crowdContext(this.board, c.week, c.app)}|${tag}`;
    if (this.used.has(key)) return false;
    this.used.add(key);
    this.counts.set(cell, (this.counts.get(cell) ?? 0) + 1);
    return true;
  }

  /** A signed report from a person's computer. Refused (false) unless the cell is valid and one of `ring` signed it. */
  accept(report: CrowdReport, ring: string[]): boolean {
    const c = this.parse(report?.cell);
    if (!c || typeof report.ringId !== 'string' || typeof report.sig?.tag !== 'string') return false;
    if (this.used.has(`${crowdContext(this.board, c.week, c.app)}|${report.sig.tag}`)) return false;
    if (!ringVerify(crowdMessage(this.board, report.cell, report.ringId), ring, report.sig, crowdContext(this.board, c.week, c.app))) return false;
    return this.count(report.cell, report.sig.tag);
  }

  /** One week, under the demand board's rule: no count below K_MIN, Laplace noise fixed by the key and the question. */
  release(week: string, noiseKey: Buffer): CrowdRelease {
    if (!/^\d{4}-W\d{2}$/.test(week)) throw new Error('bad week');
    if (!Buffer.isBuffer(noiseKey) || noiseKey.length < 16) throw new Error('no noise key: nothing is released');
    const apps = [...this.apps].sort().map(app => ({
      app,
      rows: CROWD_BANDS.map(band => ({ band, count: releaseCount(this.counts.get(crowdCellId({ app, band, week })) ?? 0, noiseKey, `crowd|${week}|${app}|${band}`) })),
    }));
    return { week, apps, note: `Counts below ${K_MIN} are hidden; every count has random noise added.` };
  }
}
