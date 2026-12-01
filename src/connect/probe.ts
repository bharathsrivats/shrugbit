/**
 * The enumeration alarm (2026-11-18): an app that holds a grant probes for a value by sending many reads that are identical except for
 * one run of digits ("is my PIN 0000", "0001", ... "9999"), across search and ask. The guess budget (src/guard/guesses.ts) counts what an
 * app SENDS OUT through Guard; this counts what an app ASKS the vault, per grant, which Guard never sees. Neither the per-hour rate limit
 * (600 reads) nor the watch (which never refuses) stops 10,000 reads over a few days.
 *
 * How it works. Each read's text is folded to a TEMPLATE: the matcher's own folding (src/chest/match.ts base: compatibility forms,
 * invisible characters, look-alike letters, other scripts' digits made 0 to 9, accents, lower case), spacing collapsed, and every run of
 * digits replaced by one placeholder. "Is my PIN 4821?" and "is  my pin 0007 ?" are one template. The digit runs of the read are its
 * FILLING. Per grant and template Shrugbit keeps the DISTINCT fillings seen in the last 30 days (a keyed code of each, never a number as
 * written); a template is HELD for that grant when it has more than K distinct fillings, counting both whole fillings (all the runs of a
 * read, in order) and single runs (so a read that packs many guesses into one is counted too). The count depends only on what the app
 * sent: it is the same whether or not any guess was right, and never reads the vault, so the hold tells an asker nothing.
 *
 * A held read gets exactly what a read the Iron Chest's last check withholds gets (src/connect/mcp.ts): the same words, the same shape,
 * and the same work is done first, so it takes as long. Every later read of that template by that grant is held the same way; other
 * templates and other grants are untouched. The hold lives in the vault (sealed with it), survives a restart, and only the person
 * clears it (the Guard page, through the browser key; releaseProbeHold below writes the release to the chained log first).
 *
 * K and the window come from measurement, not taste: scripts/bench-probe-hold.ts, record in bench/results.
 *
 * What it does not stop, stated: an app that changes the WORDS around the number from one guess to the next ("pin 0001", "code is
 * 0002", ...) makes a new template each time; digits written out as words ("zero zero zero one"); and digit runs under a different
 * grant (a person who makes the same app a second connection starts a second count). The guess budget and the per-hour limits still apply.
 *
 * What is kept, and where: per grant one sealed file in guard/ whose name is a keyed code of the grant id (src/secure/vault-secret.ts). In it,
 * per template: a keyed code of the template, a keyed 40-bit code per filling with the time first seen, and, only once a template is held, its
 * first 80 characters with the digits already folded away (so the Guard page can say which question it was), unless the Iron Chest's own
 * check holds that text back (then the page says so instead). A count that cannot be read or written holds the read (fail closed).
 */
import path from 'node:path';
import { ensureHome } from '../home.js';
import { listNames, readTextIfExists, remove, writeText } from '../secure/vault-fs.js';
import { vaultCode } from '../secure/vault-secret.js';
import { appendChained, withFileLock } from '../sentinel/chain.js';
import { sentinelPaths } from '../sentinel/state.js';
import { base, SHORT_MAX, SHORT_MIN } from '../chest/match.js';
import { chestHits } from '../chest/chest.js';

/** Distinct fillings of one template, in the window, past which the template is held for that grant. */
export const PROBE_K = 60;
/** How long a filling counts. */
export const PROBE_WINDOW_MS = 30 * 24 * 3600_000;
/** The part of a read's text that is answered (callTool cuts a query or a question at this many characters): the part that is folded. */
export const READ_TEXT_MAX = 500;
/** Templates a grant may have in the count at once (the least recently touched goes first) and held templates before every digit-bearing read is held. */
export const MAX_TEMPLATES = 200;
export const MAX_HELD = 100;
const SHOWN_MAX = 80;
/** New templates a grant may start in an hour before every digit-bearing read of it is held: starting that many is a way to push a count out of the file. */
export const CHURN_PER_HOUR = 300;
/**
 * Distinct numbers a grant may send, across every template and both tools, in the window, before its reads that carry a number are held
 * (review R1 P1-2: one extra word per read made a new template each time, and the per-template count never started). Higher than K because
 * it counts every question of the app together; chosen from scripts/bench-probe-hold.ts: above what ordinary use sends, under 1% of a
 * 4-digit space. Dates, times and years are not counted (below), so calendar-style apps are not held by it.
 */
export const GRANT_K = 150;
/** The same for numbers written as a date or a time (counted apart, against a higher limit: "12:34" is also a PIN). */
export const DATED_K = 300;
/** Allowed templates a grant may have (the person's "this question may carry many numbers"). */
export const MAX_ALLOWED = 100;
const HOUR = 3600_000;

interface Rec { u: number; f: Array<[string, number]>; n: Array<[string, number]>; held?: number; show?: string; count?: number }
interface File { grant: string; chk?: string; c?: number[]; templates: Record<string, Rec>; all?: number; d?: Array<[string, number]>; g?: Array<[string, number]>; gh?: number; a?: string[] }

const dir = (root?: string) => path.join(ensureHome(root).root, 'guard');
const fileOf = (root: string | undefined, grant: string) => path.join(dir(root), `probe-${vaultCode(root, 'probe-file-v1', grant).slice(0, 32)}.json`);
const tCode = (root: string | undefined, grant: string, template: string) => vaultCode(root, 'probe-template-v1', `${grant}\u0000${template}`).slice(0, 24);
const fCode = (root: string | undefined, grant: string, template: string, filling: string) => vaultCode(root, 'probe-filling-v1', `${grant}\u0000${template}\u0000${filling}`).slice(0, 10);

const MONTH = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?';
const DATE_SHAPES = [
  /\b\d{4}-\d{1,2}-\d{1,2}\b/g, /\b\d{1,2}[/.]\d{1,2}[/.]\d{2,4}\b/g, /\b\d{1,2}:\d{2}(?::\d{2})?\b/g,
  new RegExp(`\\b${MONTH} \\d{1,2}(?:st|nd|rd|th)?(?:,? \\d{4})?\\b`, 'g'), new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)? (?:of )?${MONTH}(?:,? \\d{4})?\\b`, 'g'),
];

/**
 * The numbers of a folded read that count against the grant as a whole (not per template): runs of 4 to 6 digits (the lengths of a short Iron Chest value; 7 or more are held by shape in the matcher), after dates, times and
 * month-and-day forms are taken out and without years (1900 to 2100), plus the digits of the whole read joined when it has several runs
 * ("4 8 2 1", "48-21", "4.8.2.1" are 4821). A read with none of these is not counted at grant level.
 */
export function countable(folded: string): { nums: string[]; dated: string[] } {
  let t = folded;
  // Dates and times are not counted with the rest, so an ordinary calendar app is not held; but they are not free either: "12:34" is a
  // PIN too. Their digits are counted apart, against a higher limit (DATED_K).
  const dated = new Set<string>();
  for (const re of DATE_SHAPES) t = t.replace(re, m => { const d = m.replace(/\D/g, ''); if (d.length >= 3 && d.length <= 8) dated.add(d); return ' '; });
  const year = (r: string) => r.length === 4 && Number(r) >= 1900 && Number(r) <= 2100;
  const runs = t.match(/\d+/g) ?? [];
  const out = new Set(runs.filter(r => r.length >= SHORT_MIN && r.length <= SHORT_MAX && !year(r)));
  const all = runs.join('');
  if (runs.length > 1 && all.length >= SHORT_MIN && all.length <= SHORT_MAX && !year(all)) out.add(all);
  return { nums: [...out], dated: [...dated] };
}

/** A read's text as a template (and its folded text), and its digit runs (the filling). No runs: nothing to count. */
export function templateOf(text: string): { template: string; runs: string[]; folded: string } {
  const b = base(String(text).slice(0, READ_TEXT_MAX)).replace(/\s+/g, ' ').trim();
  return { template: b.replace(/\d+/g, '#'), runs: b.match(/\d+/g) ?? [], folded: b };
}

/**
 * A keyed check value of the vault's secret, kept inside every probe file (2026-11-18, review R1 P1-4). The vault makes a new secret when
 * its own is lost or damaged, and then every file name and code here changes: the old holds would silently stop applying. A file whose
 * check value is not the current secret's is therefore a loud failure (below), never a fresh start.
 */
const chkOf = (root: string | undefined) => vaultCode(root, 'probe-check-v1', 'check').slice(0, 24);
const PROBE_NAME = /^probe-[0-9a-f]{32}\.json$/;

/** Every probe file in the folder: its name and what it parses to (null when damaged). */
function probeFiles(root: string | undefined): Array<{ name: string; file: File | null }> {
  const out: Array<{ name: string; file: File | null }> = [];
  for (const name of listNames(dir(root)).names) {
    if (!PROBE_NAME.test(name)) continue;
    let file: File | null = null;
    try {
      const f = JSON.parse(readTextIfExists(path.join(dir(root), name)) ?? 'null') as File | null;
      if (f && typeof f.grant === 'string' && typeof f.templates === 'object' && f.templates !== null) file = f;
    } catch { file = null; }
    out.push({ name, file });
  }
  return out;
}
/** Files that were written under another secret: the secret was lost, damaged or replaced since. */
const foreign = (root: string | undefined) => { const mine = chkOf(root); return probeFiles(root).filter(x => x.file && x.file.chk !== undefined && x.file.chk !== mine); };

function read(root: string | undefined, grant: string): File {
  const raw = readTextIfExists(fileOf(root, grant));
  if (raw === null) {
    // No count under the current secret. If counts exist from another one, the secret changed: fail closed (the caller holds the read).
    if (foreign(root).length) throw new Error('the probe counts were made under another vault secret');
    return { grant, templates: {} };
  }
  const f = JSON.parse(raw) as File;   // throws on damage: the caller holds the read
  if (typeof f !== 'object' || f === null || typeof f.templates !== 'object' || f.templates === null || f.grant !== grant) throw new Error('the probe counts are damaged');
  if (f.chk !== undefined && f.chk !== chkOf(root)) throw new Error('the probe counts were made under another vault secret');
  return f;
}
const save = (root: string | undefined, f: File) => writeText(fileOf(root, f.grant), JSON.stringify({ ...f, chk: chkOf(root) }));
const lockOf = (root: string | undefined, grant: string) => `${fileOf(root, grant)}.lock`;
const BUSY = 'the probe counts are busy in another Shrugbit process';

/** What the page may say about a held template: its text without digits, or a plain note when the Iron Chest holds that text back. */
function display(root: string | undefined, template: string): string {
  const t = [...template].slice(0, SHOWN_MAX).join('');
  try { if (chestHits(t, root).length) return '(a question the Iron Chest holds back from this page)'; } catch { return '(a question this page cannot show)'; }
  return t;
}

/** Notes that this grant started a new template; past the hourly allowance the grant's digit reads are held (fail closed). */
function churn(f: File, now: number): void {
  // A start stamped after `now` (the date was moved back) counts as having just happened: dropping it would let a moved date silence the alarm (time matrix, 2026-11-18).
  f.c = (f.c ?? []).map(t => Math.min(t, now)).filter(t => now - t < HOUR);
  f.c.push(now);
  if (f.c.length > CHURN_PER_HOUR && f.all === undefined) f.all = now;
}

/** The file work of a count, for a read that is not counted: the grant's own file read and written back unchanged. Best effort only. */
function sameFileWork(root: string | undefined, grant: string): void {
  try {
    withFileLock(lockOf(root, grant), () => {
      const raw = readTextIfExists(fileOf(root, grant));
      if (raw === null) return;
      const f = JSON.parse(raw) as File;
      if (typeof f !== 'object' || f === null || typeof f.templates !== 'object' || f.templates === null || f.grant !== grant || f.chk !== chkOf(root)) return;
      save(root, f);
    });
  } catch { /* not counted: nothing to hold, nothing to report */ }
}

export interface ProbeVerdict { held: boolean; newlyHeld: boolean }

/**
 * Counts one read of one grant and says whether the read is held. Called for every search and ask the grant sends that carries a digit run,
 * before the read is answered, so a right guess and a wrong one are counted alike. Throws when the counts cannot be read or written
 * (the caller holds the read) and when the vault is locked or the file lock is busy (the caller's usual answers).
 */
export function countRead(root: string | undefined, grant: string, text: string, now = Date.now()): ProbeVerdict {
  const { template, runs, folded } = templateOf(text);
  // A read with no number is not counted, but it rewrites this grant's count file as it is, under the same lock, as a counted read does
  // (2026-11-26, probe-hold-ask-timing): skipping the file work made a numbered question about 8 ms slower than one without, so a held
  // numbered ask stood out from an ordinary miss by its time. It never creates a file, never throws, never holds, and leaves a file it
  // cannot read or one made under another vault secret untouched (those stay loud failures for the digit reads, as below).
  if (!runs.length) { sameFileWork(root, grant); return { held: false, newlyHeld: false }; }
  const { nums, dated } = countable(folded);
  return withFileLock(lockOf(root, grant), () => {
    const f = read(root, grant);
    if (f.all !== undefined) { save(root, f); return { held: true, newlyHeld: false }; }
    const code = tCode(root, grant, template);
    // A question the person said may carry many numbers: not counted, not held (but never past the caps above).
    if (f.a?.includes(code)) { save(root, f); return { held: false, newlyHeld: false }; }
    // The grant as a whole: distinct numbers across every template and both tools, so a changed word or a new separator does not start a new count.
    if (nums.length) {
      const keepG = ([, t]: [string, number]) => now - t < PROBE_WINDOW_MS;
      f.g = (f.g ?? []).filter(keepG);
      for (const n of nums) { const h = fCode(root, grant, '', `g${n}`); if (!f.g.some(([x]) => x === h)) f.g.push([h, now]); }
      if (f.g.length > GRANT_K && f.gh === undefined) f.gh = now;
    }
    if (dated.length) {
      f.d = (f.d ?? []).filter(([, t]) => now - t < PROBE_WINDOW_MS);
      for (const n of dated) { const h = fCode(root, grant, '', `d${n}`); if (!f.d.some(([x]) => x === h)) f.d.push([h, now]); }
      if (f.d.length > DATED_K && f.gh === undefined) f.gh = now;
    }
    const grantHeld = f.gh !== undefined && (nums.length > 0 || dated.length > 0);
    let rec = f.templates[code];
    // Written again as it is: a held read does the same file work as a counted one, so how long a read takes does not say which it was.
    if (rec?.held !== undefined) { save(root, f); return { held: true, newlyHeld: false }; }
    const distinct = new Set(runs);
    // One read with more distinct numbers than the whole allowance is a packed enumeration: held at once, without hashing them all.
    if (distinct.size > PROBE_K) {
      rec = { u: now, f: [], n: [], held: now, show: display(root, template), count: distinct.size };
      if (f.templates[code] === undefined) churn(f, now);
      f.templates[code] = rec;
      return finish(root, f, true, now);
    }
    if (rec === undefined) churn(f, now);
    rec = rec ?? { u: now, f: [], n: [] };
    const keep = ([, t]: [string, number]) => now - t < PROBE_WINDOW_MS;
    rec.f = rec.f.filter(keep); rec.n = rec.n.filter(keep);
    let changed = false;
    const add = (list: Array<[string, number]>, h: string) => { if (!list.some(([x]) => x === h)) { list.push([h, now]); changed = true; } };
    add(rec.f, fCode(root, grant, template, runs.join('\u0001')));
    for (const r of distinct) add(rec.n, fCode(root, grant, template, `n${r}`));
    const count = Math.max(rec.f.length, rec.n.length);
    if (count > PROBE_K) { rec.held = now; rec.show = display(root, template); rec.count = count; changed = true; }
    if (changed || f.templates[code] === undefined) { rec.u = now; f.templates[code] = rec; return finish(root, f, rec.held !== undefined || grantHeld, now); }
    save(root, f);   // nothing new: written as it is, for the same reason
    return { held: grantHeld, newlyHeld: false };
  }, BUSY);
}

/**
 * Keeps the file within its caps, writes it, and answers. Past the held cap, or when room cannot be made without dropping a count that is
 * at or above half of K, every digit-bearing read of the grant is held (fail closed). Room is made from the smallest counts first and never
 * from a count at or above half of K, so filling the file with other templates cannot push a count out (review R1 P1-3).
 */
function finish(root: string | undefined, f: File, newlyHeld: boolean, now: number): ProbeVerdict {
  const entries = Object.entries(f.templates);
  const heldN = entries.filter(([, r]) => r.held !== undefined).length;
  if (heldN > MAX_HELD && f.all === undefined) f.all = now;
  const size = (r: Rec) => Math.max(r.f.length, r.n.length);
  const free = entries.filter(([, r]) => r.held === undefined).sort((a, b) => size(a[1]) - size(b[1]) || a[1].u - b[1].u);
  const over = free.length - MAX_TEMPLATES;
  let dropped = 0;
  for (const [c, r] of free) {
    if (dropped >= over) break;
    if (size(r) >= PROBE_K / 2) break;   // sorted by size: every one left is protected
    delete f.templates[c]; dropped++;
  }
  if (dropped < over && f.all === undefined) f.all = now;
  save(root, f);
  return { held: newlyHeld || f.all !== undefined, newlyHeld };
}

export interface ProbeHold { grant: string; code: string; shown: string; since: string; fillings: number; all?: boolean; kind?: 'secret' | 'damaged' | 'grant' }

/**
 * Every hold now, newest first. Two more rows are not about one question: the vault's secret changed since the counts were made (every
 * question carrying a number is held for every app until the person lets Shrugbit start again), and a count file that is damaged (that app's
 * questions carrying a number are held). Both have a code the person's button releases.
 */
export function probeHolds(root?: string): ProbeHold[] {
  const out: ProbeHold[] = [];
  const mine = chkOf(root);
  let strange = false;
  for (const { name, file: f } of probeFiles(root)) {
    if (!f) { out.push({ grant: '*', code: `file:${name}`, shown: '', since: new Date().toISOString(), fillings: 0, kind: 'damaged' }); continue; }
    if (f.chk !== undefined && f.chk !== mine) { strange = true; continue; }
    for (const [code, r] of Object.entries(f.templates)) {
      if (r && typeof r.held === 'number') out.push({ grant: f.grant, code, shown: typeof r.show === 'string' ? r.show : '', since: new Date(r.held).toISOString(), fillings: typeof r.count === 'number' ? r.count : 0 });
    }
    if (typeof f.all === 'number') out.push({ grant: f.grant, code: 'all', shown: '', since: new Date(f.all).toISOString(), fillings: 0, all: true });
    if (typeof f.gh === 'number') out.push({ grant: f.grant, code: 'grant', shown: '', since: new Date(f.gh).toISOString(), fillings: Math.max(Array.isArray(f.g) ? f.g.length : 0, Array.isArray(f.d) ? f.d.length : 0), kind: 'grant' });
  }
  if (strange) out.push({ grant: '*', code: 'secret', shown: '', since: new Date().toISOString(), fillings: 0, kind: 'secret' });
  return out.sort((a, b) => (a.since < b.since ? 1 : -1));
}

/** Whether a hold with this code exists for this grant (the page route releases only a hold that exists). */
export function knownProbeHold(root: string | undefined, grant: string, code: string): boolean {
  try {
    if (grant === '*') {
      if (code === 'secret') return foreign(root).length > 0;
      const m = /^file:(.+)$/.exec(code);
      return !!m && probeFiles(root).some(x => x.name === m[1] && x.file === null);
    }
    const f = read(root, grant);
    return code === 'all' ? f.all !== undefined : code === 'grant' ? f.gh !== undefined : f.templates[code]?.held !== undefined;
  } catch { return false; }
}

export interface ReleaseRecord { grant: string; code: string; by: 'page'; fillings: number; all: boolean }

/**
 * Only the person calls this (the Guard page's button, after the server's browser-key, same-origin and POST checks): one held template is
 * cleared with its count. The release is first written to the chained log of what left this computer; if that cannot be written nothing
 * is cleared. Releasing "all" (a cap was passed) clears every hold and the cap of that grant. The two rows that are not a question: "secret"
 * removes the counts made under another secret, and "file:<name>" removes one damaged count file (nothing else can be removed by name).
 */
export function releaseProbeHold(root: string | undefined, grant: string, code: string, now = new Date()): ReleaseRecord {
  if (grant === '*') {
    return withFileLock(path.join(dir(root), 'probe-admin.lock'), () => {
      if (!knownProbeHold(root, grant, code)) throw new Error('that count is not held');
      const names = code === 'secret' ? foreign(root).map(x => x.name) : [code.slice('file:'.length)];
      const rec: ReleaseRecord = { grant, code: code === 'secret' ? 'secret' : 'damaged-file', by: 'page', fillings: names.length, all: true };
      appendChained(sentinelPaths(root).egress, 'probe-release', rec, now);
      for (const n of names) remove(path.join(dir(root), n));
      return rec;
    }, BUSY);
  }
  return withFileLock(lockOf(root, grant), () => {
    const f = read(root, grant);
    if (code === 'grant') {
      if (f.gh === undefined) throw new Error('that app is not held for trying many numbers');
      const rec: ReleaseRecord = { grant, code, by: 'page', fillings: f.g?.length ?? 0, all: false };
      appendChained(sentinelPaths(root).egress, 'probe-release', rec, now);
      delete f.gh; f.g = []; f.d = [];
      save(root, f);
      return rec;
    }
    const all = code === 'all';
    if (all ? f.all === undefined : f.templates[code]?.held === undefined) throw new Error('that question is not held');
    const rec: ReleaseRecord = { grant, code, by: 'page', fillings: all ? 0 : f.templates[code].count ?? 0, all };
    appendChained(sentinelPaths(root).egress, 'probe-release', rec, now);
    if (all) { delete f.all; for (const [c, r] of Object.entries(f.templates)) if (r.held !== undefined) delete f.templates[c]; }
    else delete f.templates[code];
    save(root, f);
    return rec;
  }, BUSY);
}

/**
 * Only the person calls this (the Guard page's "Allow this question to carry many numbers", through the same checks as a release): a held
 * question is cleared and from now on it is neither counted nor held for that app (an hourly question with a time in it, a calendar app).
 * Written to the chained log first. At most MAX_ALLOWED questions per app.
 */
export function allowProbeQuestion(root: string | undefined, grant: string, code: string, now = new Date()): void {
  withFileLock(lockOf(root, grant), () => {
    const f = read(root, grant);
    if (f.templates[code]?.held === undefined) throw new Error('that question is not held');
    if ((f.a ?? []).length >= MAX_ALLOWED) throw new Error('too many questions are allowed for this app already');
    appendChained(sentinelPaths(root).egress, 'probe-allow', { grant, code }, now);
    delete f.templates[code];
    f.a = [...(f.a ?? []), code];
    save(root, f);
  }, BUSY);
}
