/**
 * The Privacy Report (ledger item Q6, 2026-11-21): one page, for the person, about the last seven days. Per connected app: how many
 * reads it made, how many sentences it was sent, how many of its requests were refused and why (in fixed plain words, grouped by
 * reason), the areas it asked for most, and a small bar row of reads and refusals per day. A headline line made only from counts.
 *
 * Counts and area names only, by construction: no sentence, no note title, no value, no search words, and no free text from the log
 * (a refusal's `detail` is read only to pick one of the fixed reasons below, never shown). An app's name is shown as the app named
 * itself, escaped, as the Apps page shows it.
 *
 * Where the numbers come from (read only, nothing is written):
 *   - the access log through accessSince (src/connect/access-since.ts), which leaves out the owner's own rehearsal lines, so the owner
 *     trying a connection never counts as the app reading; Guard and the person's own downloads are left out as appEntries does;
 *   - the egress chain's `egress` entries for the sentences each app was sent (a rehearsal writes none, a held read writes `read-held`);
 *   - the vault's current sorting, to name the area of each sentence sent (a sentence since removed is not counted in an area).
 * A count that cannot be read (the egress chain damaged, the vault unreadable) is said to be unknown, never shown as 0.
 */
import { esc, page, type Tab } from './layout.js';
import { accessSince } from '../connect/access-since.js';
import type { AccessEntry } from '../connect/ledger.js';
import { grantActive, loadGrants, stoppedHere } from '../connect/grants.js';
import { readChain } from '../sentinel/chain.js';
import { sentinelPaths } from '../sentinel/state.js';
import { analyzeVault } from '../sentinel/analyze.js';
import { SILO_INFO, isSilo, type Silo } from '../context/silo.js';

export const REPORT_DAYS = 7;
const READS = /^(search|fetch|get_context|ask|resources\/read|caretaker_list_unsorted)\b/;
const REFUSED: ReadonlySet<AccessEntry['outcome']> = new Set(['denied', 'not_found', 'rate_limited']);

/** The fixed reasons a refusal is told by. Nothing from the log's own words reaches the page. */
export const REASONS = {
  notShared: 'Not shared with this app',
  chest: 'An Iron Chest item',
  lockedArea: 'A locked area only you can open',
  tooOften: 'Asked too often',
  ended: 'The connection was paused or ended',
  vaultLocked: 'Your vault was locked',
  sameQuestion: 'The same question with many numbers',
  answersOnly: 'This app gets short answers only',
  lane: 'Asked in the wrong lane',
  badKey: 'A key that does not work',
  other: 'Another refusal',
} as const;
export type ReasonWords = (typeof REASONS)[keyof typeof REASONS];

/** One refused line, told by one fixed reason. */
export function refusalReason(e: Pick<AccessEntry, 'outcome' | 'action' | 'detail'>): ReasonWords {
  if (e.outcome === 'rate_limited') return REASONS.tooOften;
  if (e.outcome === 'not_found') return REASONS.notShared;
  const d = String(e.detail ?? '');
  if (e.action === 'auth') return REASONS.badKey;
  if (/Iron Chest/i.test(d)) return REASONS.chest;
  if (/^reached for a locked area/.test(d)) return REASONS.lockedArea;
  if (/paused|revoked|ended/i.test(d)) return REASONS.ended;
  if (d === 'locked') return REASONS.vaultLocked;
  if (/^held: the same question/.test(d)) return REASONS.sameQuestion;
  if (/answers-only/.test(d)) return REASONS.answersOnly;
  if (/\blane\b/.test(d)) return REASONS.lane;
  return REASONS.other;
}

export interface ReportApp {
  grantId: string;
  app: string;
  reads: number;
  /** Sentences sent to this app this week; null when the egress chain could not be read. */
  sentences: number | null;
  refused: number;
  /** Refusals by fixed reason, most first. */
  reasons: Array<{ reason: ReasonWords; count: number }>;
  /** The areas it asked for most (sentences sent, and areas it asked the person for), most first, at most three. */
  areas: Array<{ area: string; count: number }>;
  /** Oldest day first, REPORT_DAYS long. */
  readsByDay: number[];
  refusedByDay: number[];
}

export interface ReportData {
  /** Short names of the days, oldest first (the person's own clock). */
  days: string[];
  apps: ReportApp[];
  totals: { apps: number; reads: number; sentences: number | null; refused: number };
}

export interface EgressLine { ts: string; grant: string; delivered: string[] }

/** Local midnight `n` days before the day of `now`. */
function dayStart(now: number, n: number): number {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - n);
  return d.getTime();
}

/**
 * The report from its inputs. Pure: the caller hands in the access lines (owner rehearsal already left out), the egress lines (null
 * when unreadable), the area of a sentence by its key, and the connected apps that are still active (shown even on a quiet week).
 */
export function reportFrom(input: { access: AccessEntry[]; egress: EgressLine[] | null; areaOf: (key: string) => Silo | null; active: Array<{ id: string; vendor: string }>; now: number }): ReportData {
  const { now } = input;
  const starts = Array.from({ length: REPORT_DAYS }, (_, i) => dayStart(now, REPORT_DAYS - 1 - i));
  const since = starts[0];
  const dayOf = (t: number): number => { for (let i = REPORT_DAYS - 1; i >= 0; i--) if (t >= starts[i]) return i; return -1; };
  type Acc = ReportApp & { reasonMap: Map<ReasonWords, number>; areaMap: Map<Silo, number> };
  const by = new Map<string, Acc>();
  const row = (id: string, vendor: string): Acc => {
    let r = by.get(id);
    if (!r) {
      const v = String(vendor ?? '').trim();
      r = { grantId: id, app: v && v !== 'you' ? v.slice(0, 80) : 'An app', reads: 0, sentences: input.egress ? 0 : null, refused: 0, reasons: [], areas: [], readsByDay: Array(REPORT_DAYS).fill(0), refusedByDay: Array(REPORT_DAYS).fill(0), reasonMap: new Map(), areaMap: new Map() };
      by.set(id, r);
    }
    return r;
  };
  for (const g of input.active) row(g.id, g.vendor);
  for (const e of input.access) {
    // What apps did: not Guard, not the person's own downloads or choices, not a stranger with no connection.
    if (!e.grantId || e.surface === 'guard' || e.surface === 'export' || e.surface === 'owner-rehearsal') continue;
    const t = Date.parse(e.ts);
    if (!Number.isFinite(t) || t < since || t > now + 60_000) continue;
    const r = row(e.grantId, e.vendor);
    const day = dayOf(t);
    if (e.outcome === 'ok' && READS.test(String(e.action ?? ''))) { r.reads++; if (day >= 0) r.readsByDay[day]++; }
    if (REFUSED.has(e.outcome)) {
      r.refused++;
      if (day >= 0) r.refusedByDay[day]++;
      const why = refusalReason(e);
      r.reasonMap.set(why, (r.reasonMap.get(why) ?? 0) + 1);
    }
    if (e.action === 'request_access') {
      const named = String(e.detail ?? '').replace(/^reached for a locked area:\s*/, '').split(/,\s*/).filter(isSilo) as Silo[];
      for (const a of named) r.areaMap.set(a, (r.areaMap.get(a) ?? 0) + 1);
    }
  }
  for (const x of input.egress ?? []) {
    const t = Date.parse(x.ts);
    if (!Number.isFinite(t) || t < since || t > now + 60_000 || !x.grant) continue;
    const r = by.get(x.grant);
    if (!r) continue; // an app neither connected now nor in this week's access log: no row to count it under
    const keys = Array.isArray(x.delivered) ? x.delivered : [];
    r.sentences = (r.sentences ?? 0) + keys.length;
    for (const k of keys) { const a = input.areaOf(k); if (a) r.areaMap.set(a, (r.areaMap.get(a) ?? 0) + 1); }
  }
  const apps = [...by.values()].map(({ reasonMap, areaMap, ...r }) => ({
    ...r,
    reasons: [...reasonMap].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason)),
    areas: [...areaMap].map(([s, count]) => ({ area: SILO_INFO[s].label, count })).sort((a, b) => b.count - a.count || a.area.localeCompare(b.area)).slice(0, 3),
  })).sort((a, b) => (b.reads + b.refused) - (a.reads + a.refused) || a.app.localeCompare(b.app));
  const sentences = input.egress ? apps.reduce((n, a) => n + (a.sentences ?? 0), 0) : null;
  return {
    days: starts.map(s => new Date(s).toLocaleDateString('en-US', { weekday: 'short' })),
    apps,
    totals: { apps: apps.filter(a => a.reads > 0).length, reads: apps.reduce((n, a) => n + a.reads, 0), sentences, refused: apps.reduce((n, a) => n + a.refused, 0) },
  };
}

/** The report for this vault, now. Reads only. */
export function reportFor(root: string | undefined, now = Date.now()): ReportData {
  const since = dayStart(now, REPORT_DAYS - 1);
  const access = accessSince(root, since);
  let egress: EgressLine[] | null;
  try {
    const chain = readChain<{ grant?: string; delivered?: string[] }>(sentinelPaths(root).egress);
    egress = chain.entries.filter(e => e.type === 'egress').map(e => ({ ts: e.ts, grant: String(e.data?.grant ?? ''), delivered: Array.isArray(e.data?.delivered) ? e.data.delivered : [] }));
  } catch { egress = null; }
  const areas = new Map<string, Silo>();
  try { for (const a of analyzeVault(root)) for (const s of a.spans) areas.set(s.key, s.silo); } catch { areas.clear(); }
  let active: Array<{ id: string; vendor: string }> = [];
  try { active = loadGrants(root).filter(g => grantActive(g) && !stoppedHere(g)).map(g => ({ id: g.id, vendor: g.vendor })); } catch { active = []; }
  return reportFrom({ access, egress, areaOf: k => areas.get(k) ?? null, active, now });
}

const fmt = (n: number) => n.toLocaleString('en-US');
const plural = (n: number, one: string, many: string) => `${fmt(n)} ${n === 1 ? one : many}`;

/** The headline, from counts only. */
export function headline(t: ReportData['totals']): string {
  const refused = t.refused ? ` ${plural(t.refused, 'request was', 'requests were')} refused.` : ' Nothing was refused.';
  if (!t.reads) return `This week: no app read anything.${t.refused ? refused : ''}`;
  const lines = t.sentences === null ? `made ${plural(t.reads, 'read', 'reads')}` : `read ${plural(t.sentences, 'line', 'lines')}`;
  return `This week: ${plural(t.apps, 'app', 'apps')} ${lines}.${refused}`;
}

/** Reads and refusals per day, as a small inline picture. No script, no library, no network. */
export function dayBars(app: Pick<ReportApp, 'readsByDay' | 'refusedByDay'>, days: string[], max: number): string {
  const W = 16, GAP = 6, H = 32, top = Math.max(1, max);
  const bars = app.readsByDay.map((reads, i) => {
    const bad = app.refusedByDay[i] ?? 0;
    const hr = Math.round((reads / top) * H), hb = Math.round((bad / top) * H);
    const x = i * (W + GAP);
    return `<rect class="rp-base" x="${x}" y="${H - 1}" width="${W}" height="1"/>`
      + (hr ? `<rect class="rp-read" x="${x}" y="${H - hr}" width="${W}" height="${hr}" rx="2"/>` : '')
      + (hb ? `<rect class="rp-bad" x="${x}" y="${Math.max(0, H - hr - hb)}" width="${W}" height="${Math.min(hb, H)}" rx="2"/>` : '');
  }).join('');
  const label = 'Last 7 days. ' + days.map((d, i) => `${d}: ${plural(app.readsByDay[i], 'read', 'reads')}${app.refusedByDay[i] ? `, ${fmt(app.refusedByDay[i])} refused` : ''}`).join('; ') + '.';
  const width = REPORT_DAYS * W + (REPORT_DAYS - 1) * GAP;
  const ticks = days.map((d, i) => `<text x="${i * (W + GAP) + W / 2}" y="${H + 12}" text-anchor="middle">${esc(d.slice(0, 1))}</text>`).join('');
  return `<svg class="rp-bars" viewBox="0 0 ${width} ${H + 14}" width="${width}" height="${H + 14}" role="img" aria-label="${esc(label)}">${bars}${ticks}</svg>`;
}

export function renderReport(d: ReportData, nonce: string): string {
  const max = Math.max(1, ...d.apps.flatMap(a => a.readsByDay.map((r, i) => r + (a.refusedByDay[i] ?? 0))));
  const appCard = (a: ReportApp) => `
<div class="card rp-app" data-app="${esc(a.grantId)}">
  <div class="rp-row">
    <div class="rp-main">
      <h2>${esc(a.app)}</h2>
      <p class="rp-line">${a.reads || a.refused ? `${plural(a.reads, 'read', 'reads')}${a.refused ? `, <span class="rp-refused">${plural(a.refused, 'refused', 'refused')}</span>` : ''}` : 'Nothing this week.'}</p>
    </div>
    ${dayBars(a, d.days, max)}
  </div>
  <dl class="rp-details adv">
    <dt>Sentences sent</dt><dd>${a.sentences === null ? 'Could not be counted' : fmt(a.sentences)}</dd>
    <dt>Refused, and why</dt><dd>${a.reasons.length ? `<ul class="rp-reasons">${a.reasons.map(r => `<li>${esc(r.reason)} <b>${fmt(r.count)}</b></li>`).join('')}</ul>` : 'Nothing refused.'}</dd>
    <dt>Areas it asked for most</dt><dd>${a.areas.length ? a.areas.map(x => `${esc(x.area)} <b>${fmt(x.count)}</b>`).join(', ') : 'None yet.'}</dd>
  </dl>
</div>`;
  const body = `
<h1>Privacy report</h1>
<p class="lead" id="rp-headline">${esc(headline(d.totals))}</p>
<p class="hint adv">The last seven days, counted on this computer from Shrugbit's own logs. Counts and area names only: no sentence, title or value is on this page. Your own tries of an app's connection are not counted as the app reading.</p>
${d.apps.length ? `<div class="rp-legend adv"><span class="rp-key rp-key-read"></span>Reads <span class="rp-key rp-key-bad"></span>Refused</div>${d.apps.map(appCard).join('')}`
    : `<div class="card"><p class="empty"><b>No app is connected yet</b>When an AI app reads your notes, this page shows what it read and what was refused, day by day.</p><p><a href="/share">Connect an app</a></p></div>`}`;
  const style = `<style>
.rp-row { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--s-3); }
.rp-main h2 { margin: 0; overflow-wrap: anywhere; }
.rp-line { margin: var(--s-1) 0 0; color: var(--fg2); }
.rp-refused { color: var(--bad); font-weight: 600; }
.rp-bars { flex: none; overflow: visible; }
.rp-bars text { font-size: var(--t-12); fill: var(--fg3); }
.rp-base { fill: var(--border); }
.rp-read { fill: var(--pub); }
.rp-bad { fill: var(--bad); }
.rp-details { display: grid; grid-template-columns: max-content 1fr; gap: var(--s-1) var(--s-3); margin: var(--s-3) 0 0; }
.rp-details dt { color: var(--fg3); }
.rp-details dd { margin: 0; }
.rp-reasons { list-style: none; margin: 0; padding: 0; }
.rp-legend { display: flex; align-items: center; gap: var(--s-2); color: var(--fg3); font-size: var(--t-12); line-height: var(--lh-12); margin-bottom: var(--s-2); }
.rp-key { display: inline-block; width: 10px; height: 10px; border-radius: 2px; }
.rp-key-read { background: var(--pub); }
.rp-key-bad { background: var(--bad); margin-left: var(--s-2); }
@media (max-width: 520px) { .rp-details { grid-template-columns: 1fr; } .rp-details dd { margin-bottom: var(--s-2); } }
</style>`;
  return page({ title: 'Privacy report', tab: 'report' as Tab, nonce, body: style + body });
}
