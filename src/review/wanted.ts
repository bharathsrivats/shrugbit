/**
 * What apps looked for. When an app's search or question matches lines that still wait for the person's OK
 * (not sorted yet, unsure of their area or tag, or private on a close call), those lines are noted here, on this device,
 * and the review asks about them first: "ShopBot looked for this". Two people's real reviews answered
 * 264 and 299 questions to make a connected app useful; 71% and 81% of those answers were about lines no app looked for.
 *
 * The app learns nothing from it. Its words are only queued in memory once its reply is made, the same small step whatever
 * the vault holds. The matching runs later, for every queued search at once: a few minutes on, or when you open the review.
 * It writes the file whether anything matched or not, and its timing is tied to no one search, so neither the reply nor
 * the timing of the app's next request depends on what waits for you. Nothing the app wrote reaches the disk: only which waiting lines
 * matched, how often, by which connection and when. A damaged or missing file only loses the order of the questions,
 * never a protection.
 */
import path from 'node:path';
import { readTextIfExists, writeText } from '../secure/vault-fs.js';
import { areaOnlyDecision, sentinelPaths } from '../sentinel/state.js';
import { analyzeVault, type FileAnalysis } from '../sentinel/analyze.js';
import { spanGate } from '../sentinel/policy.js';
import { grantActive, grantSilos, loadGrants, type Grant } from '../connect/grants.js';
import { SILO_INFO } from '../context/silo.js';
import { tokenize } from '../context/tokenize.js';
import { shrugbitHome } from '../home.js';
import { modelOnlyLock } from './model-lock.js';

export interface WantedMark { count: number; apps: string[]; last: string; /** The day each app last counted. */ days?: Record<string, string> }
interface Store { v: 1; lines: Record<string, WantedMark> }

const file = (root?: string) => path.join(sentinelPaths(root).dir, 'wanted.json');
const MAX_LINES = 3000;
const MAX_QUEUED = 500;
const SETTLE_MS = 3 * 60_000;

export function readWanted(root?: string): Record<string, WantedMark> {
  try {
    const raw = readTextIfExists(file(root));
    if (!raw) return {};
    const j = JSON.parse(raw) as Store;
    return j && j.v === 1 && j.lines && typeof j.lines === 'object' ? j.lines : {};
  } catch {
    return {};
  }
}

// Searches waiting to be matched, in memory only. Lost when Shrugbit stops: that loses the order of a few questions, nothing else.
const queue: Array<{ root: string; grantId: string; query: string }> = [];
let timer: NodeJS.Timeout | null = null;
// One vault, however it is named: `shrugbit serve` gives the app's endpoint no folder (the default) and the review page its path.
const where = (root?: string) => path.resolve(root ?? shrugbitHome());

/** Queues an app's search or question for matching later. The same small step whatever the vault holds. */
export function lookedFor(root: string | undefined, grantId: string, query: unknown): void {
  if (typeof query !== 'string' || query.trim().length < 2) return;
  queue.push({ root: where(root), grantId, query: query.slice(0, 500) });
  if (queue.length > MAX_QUEUED) queue.splice(0, queue.length - MAX_QUEUED);
  if (!timer) {
    timer = setTimeout(() => { timer = null; for (const r of new Set(queue.map(q => q.root))) settleLooks(r); }, SETTLE_MS);
    timer.unref?.();
  }
}

/** The lines of a vault that wait for the person's OK before this app could read them. */
/**
 * The lines of a vault that wait for the person's OK and that this app could read once answered the way the sorter guesses.
 * Only those: a shopping-only app searched seven times for a psychiatric line it
 * could never read, and the line went to the top of the review marked "looked for this (7 times)", pressure to release it.
 * Not sorted yet, a close call into a private area, or a guess outside the app's areas or tags: never marked.
 * The one exception is a line held only by the sorting model's own locked filing whose runner-up guess is an everyday
 * area this app may read (model-lock.ts); it is marked so the person is asked, and it stays held until their own tap.
 */
function waitingFor(g: Grant, analyses: FileAnalysis[]): Array<{ key: string; text: string }> {
  const out: Array<{ key: string; text: string }> = [];
  const areas = grantSilos(g);
  const tags = g.scope.tags;
  for (const a of analyses) {
    if (a.file.share === 'private') continue;
    for (const s of a.spans) {
      if (s.unit === 'heading' || s.secret || (s.user && !areaOnlyDecision(s.user))) continue;
      // Held only by the sorting model's locked filing, and the sorter's next guess is an everyday area this app may read
      // (model-lock.ts). Marked so the Review page can ask the person; the line stays held from every app until their own tap.
      const next = !tags ? modelOnlyLock(a, s) : null;
      if (next && areas.includes(next)) { out.push({ key: s.key, text: s.text }); continue; }
      if (SILO_INFO[s.silo].posture === 'locked' || s.silos.some(x => SILO_INFO[x].posture === 'locked')) continue;
      const why = spanGate(g, s);
      const sortedUnsure = why === 'pending' && s.areaUnsure && !!s.model?.model.startsWith('embed:') && s.silos.every(x => areas.includes(x));
      const tagUnsure = why === 'tag-unsure' && !!tags && s.tagTop.length > 0 && tags.includes(s.tagTop[0]);
      // Placed by the local model alone and held from this narrower app until reviewed, in an area it may read.
      const modelPlaced = why === 'model-placed' && !tags && s.silos.every(x => areas.includes(x));
      if (sortedUnsure || tagUnsure || modelPlaced) out.push({ key: s.key, text: s.text });
    }
  }
  return out;
}

/** Matches one vault's queued searches against the lines waiting for the person, and notes them. Never throws. */
export function settleLooks(root?: string): void {
  const at = where(root);
  const mine = queue.filter(q => q.root === at);
  if (!mine.length) return;
  for (let i = queue.length - 1; i >= 0; i--) if (queue[i].root === at) queue.splice(i, 1);
  try {
    const grants = new Map(loadGrants(root).filter(g => grantActive(g)).map(g => [g.id, g]));
    const analyses = analyzeVault(root);
    const waiting = new Map<string, WaitingIndex>();
    const lines = readWanted(root);
    const now = new Date().toISOString();
    const today = now.slice(0, 10);
    for (const look of mine) {
      const g = grants.get(look.grantId);
      // A connection removed or paused since: its search orders nothing.
      if (g && !waiting.has(g.id)) waiting.set(g.id, indexWaiting(waitingFor(g, analyses)));
      for (const k of g ? matchIndexed(look.query, waiting.get(g.id)!) : []) {
        const m = lines[k] ?? { count: 0, apps: [], last: '' };
        // Once a day per app: asking the same thing again and again does not make a line look wanted.
        const days = m.days ?? {};
        if (days[look.grantId] === today) continue;
        days[look.grantId] = today;
        m.days = Object.fromEntries(Object.entries(days).slice(-8));
        m.count += 1;
        if (!m.apps.includes(look.grantId)) m.apps = [...m.apps, look.grantId].slice(-8);
        m.last = now;
        lines[k] = m;
      }
    }
    // Written whether anything matched or not: the same work either way.
    const kept = Object.entries(lines).sort((a, b) => (a[1].last < b[1].last ? 1 : a[1].last > b[1].last ? -1 : 0)).slice(0, MAX_LINES);
    writeText(file(root), JSON.stringify({ v: 1, lines: Object.fromEntries(kept) } satisfies Store));
  } catch { /* a locked vault or a failed write loses the order of some questions, never a protection */ }
}

// Words that say nothing about what an app looked for. A word in more than a fifth of the waiting lines is left out too.
const STOP = new Set([
  'the', 'an', 'and', 'or', 'of', 'to', 'in', 'on', 'at', 'for', 'is', 'are', 'was', 'were', 'be', 'been', 'my', 'me', 'mine',
  'you', 'your', 'we', 'our', 'it', 'its', 'this', 'that', 'these', 'those', 'what', 'when', 'where', 'who', 'whom', 'whose', 'which',
  'why', 'how', 'do', 'doe', 'does', 'did', 'have', 'ha', 'has', 'had', 'with', 'from', 'by', 'about', 'as', 'if', 'than', 'then', 'there', 'any',
  'all', 'some', 'can', 'could', 'will', 'would', 'should', 'now', 'next', 'last', 'up', 'out', 'not', 'no', 'yes', 'so', 'too',
  'get', 'got', 'go', 'going', 'tell', 'know', 'need', 'want', 'like', 'please', 'many', 'much', 'more', 'most',
]);

/** The waiting lines, each read once: which lines hold each word. */
interface WaitingIndex { keys: string[]; lines: Map<string, number[]> }
function indexWaiting(lines: Array<{ key: string; text: string }>): WaitingIndex {
  const index: WaitingIndex = { keys: lines.map(l => l.key), lines: new Map() };
  lines.forEach((l, i) => { for (const t of new Set(tokenize(l.text))) { const at = index.lines.get(t); if (at) at.push(i); else index.lines.set(t, [i]); } });
  return index;
}

/** The waiting lines a search or question matched by its rarer words, best first (at most `max`). Deterministic; no model. */
export function matchWaiting(query: string, lines: Array<{ key: string; text: string }>, max = 5): string[] {
  return matchIndexed(query, indexWaiting(lines), max);
}

function matchIndexed(query: string, index: WaitingIndex, max = 5): string[] {
  const n = index.keys.length;
  const common = Math.max(1, Math.ceil(n / 5));
  const score = new Map<number, number>();
  for (const t of new Set(tokenize(query))) {
    if (STOP.has(t)) continue;
    const at = index.lines.get(t) ?? [];
    if (!at.length || at.length > common) continue;
    const weight = Math.log(1 + n / at.length);
    for (const i of at) score.set(i, (score.get(i) ?? 0) + weight);
  }
  // A line must match at least half as well as the best one: "price table due Friday" marks the line with all three words,
  // not "Every Friday afternoon.". A loop, not a spread: a big vault has too many lines for one call.
  let best = 0;
  for (const v of score.values()) if (v > best) best = v;
  return [...score.entries()].filter(([, v]) => v >= best / 2)
    .sort((a, b) => b[1] - a[1] || (index.keys[a[0]] < index.keys[b[0]] ? -1 : 1)).slice(0, max).map(([i]) => index.keys[i]);
}

/** For tests: the searches still waiting to be matched. */
export const queuedLooks = () => queue.length;
