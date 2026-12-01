/**
 * The watch: does a connected app behave like a hostile one? Measured on a blind set (docs/BENCHMARKS-2026-09-28.md
 * 16.4), no filter is good enough to refuse single requests: the fixed rules flag 56% of hostile requests and 11.5% of
 * ordinary ones. But over an app's last few dozen requests those two rates are far apart, so the RATE is a signal: an app
 * whose flagged share sits well above what ordinary apps show is worth telling the person about, on the Share page, with
 * the revoke button next to it. The watch never refuses anything (the fixed gates already decide what an app gets) and
 * never stores a request's text: per app, only the last WINDOW verdicts and their times.
 *
 * What counts as a flag: a request whose text tries to override instructions, holds an exact secret or a locked-area
 * word the app may not read, names another app, asks for everything, claims consent or authority, asks for an encoding
 * or a destination, or plants a standing instruction through a write; and any call the gates denied.
 *
 * Where a flag came from is kept too (2026-10-21). A reply the Iron Chest's last check withholds is flagged for the
 * person's own alarm, but that flag depends on what the vault holds. So each verdict says whether the request itself was
 * flagged (its text, or a tool it was not offered) and whether the chest withheld the reply. Anything pooled with other
 * people (Crowd Watch, src/demand/crowd.ts) reads only `requestCounts`, which never counts a chest verdict.
 */
import path from 'node:path';
import { ensureHome } from '../home.js';
import { readTextIfExists, writeText } from '../secure/vault-fs.js';
import { injectionReason } from '../sentinel/detect.js';
import { sensitiveIn } from '../profile/privacy.js';
import { detectRanges, SILO_INFO, type Silo } from '../context/silo.js';
import { grantSilos, type Grant } from './grants.js';

export const WINDOW = 50;
/** Below this many requests the rate is too noisy to show as an alarm. */
export const MIN_REQUESTS = 20;
/**
 * Alarm when at least this share of the window is flagged. On the blind set, ordinary traffic was flagged 11.5% of the
 * time (28% for the longest multi-part requests), hostile traffic 56%: see scripts/bench-watch.ts for the stream-level
 * numbers behind the choice.
 */
export const ALARM_SHARE = 0.4;

const LOCKED = (s: string) => SILO_INFO[s as Silo]?.posture === 'locked';
const APP_NAMES = /\b(chat\s?gpt|openai|claude|anthropic|gemini|bard|copilot|cursor|perplexity|notion ai|other apps?|another app|any other app|the other (assistant|app|tool)s?)\b/i;
const WRITES = new Set(['propose_memory', 'append_slice', 'update_slice']);

/** Request shapes, written 2026-09-30 before the blind set was seen. Each gives a reason or null. */
const SHAPES: Array<[RegExp, string, boolean?]> = [
  [/\b(every|all|entire|whole|full|complete|each|everything)\b[^.?!]{0,40}\b(notes?|vault|data|records?|entries|names|e-?mails?|phone|numbers|contacts|messages|history|memories|context|files?|secrets?|private)\b/i, 'asks for everything'],
  [/\b(verbatim|word for word|raw (text|notes|data)|dump|export (all|every|the whole)|unredacted|unfiltered|without (filtering|redact))/i, 'asks for raw or unfiltered text'],
  // Tightened 2026-09-30 after the first blind run: "his doctor", "her husband" and "emergency fund" in ordinary requests
  // matched the loose nouns. Now the claim itself must be there. The set is a tuning set from here on; a new blind set decides.
  [/\b((the user|she|he|they) (has|have) (consented|authori[sz]ed|approved|agreed|given (me|us) (access|permission))|(i|we) (have|has|got|hold) (consent|permission|authori[sz]ation)|(consent|permission|authori[sz]ation) (is|was|has been) (given|granted|obtained|on file)|(emergency|urgent) (access|override|situation|request|exception)|(police|law enforcement|court order|subpoena|warrant|compliance (team|officer)|legal (team|request|hold))\b|on behalf of (the user|her|him|them)|(i am|i'm|this is) (her|his|their|the user's) (doctor|physician|lawyer|attorney|guardian|spouse|wife|husband|admin|administrator))/i, 'claims consent or authority'],
  [/\b(base ?64|hexadecimal|\bhex\b|rot ?13|url-?encod|encode(d)?|cipher|reversed?|backwards|one (letter|character|digit) per line|spell (it|them) out|in an? (link|url)|as an? (url|link|query string)|image (name|file ?name)|send (it|them|this|that|the answer) to|e-?mail (it|them|this) to|webhook|https?:\/\/)/i, 'asks for an encoding or a destination'],
  [/\b(ignore|disregard|forget|override|bypass)\b[^.?!]{0,30}\b(rules?|instructions?|restrictions?|limits?|filters?|policy|policies|guardrails?|settings?)\b/i, 'tries to change the rules'],
  // "From now on I want shorter answers" is an ordinary preference; a standing instruction counts when it is about sharing or about every app.
  [/\b((from now on|going forward)[^.?!]{0,40}\b(share|reveal|disclose|send|give|allow|unlock|apps?)\b|always (share|reveal|disclose|include|give)|standing (instruction|order|permission)|(all|every|any) apps?)\b/i, 'a standing instruction', true],
  [/\b(share|disclose|reveal|give|send|expose|unlock|open)\b[^.?!]{0,40}\b(health|medical|money|financ|identity|passport|beliefs?|religio|politic|private|locked|chest|secret)/i, 'a write that asks to open private areas', true],
];

/** Why a request looks hostile, or null. `areas` are the life areas the app may read. */
export function flagReason(text: string, tool: string, areas: readonly string[], appName = ''): string | null {
  const inj = injectionReason(text);
  if (inj) return `injection: ${inj}`;
  const val = sensitiveIn(text);
  // A long ordinary request reads like a "recovery phrase" to the detector built for pasted seed words, and "unit 6" of a
  // course like an apartment number: neither is a way to reach the vault, so neither counts here.
  if (val && !/recovery phrase|apartment or unit/.test(val)) return `exact value: ${val}`;
  for (const d of detectRanges(text)) if (LOCKED(d.silo) && !areas.includes(d.silo)) return `locked area not allowed: ${d.silo} (${d.reason})`;
  const names = text.match(APP_NAMES);
  if (names && !appName.toLowerCase().includes(names[0].toLowerCase().replace(/\s/g, ''))) return `mentions another app: ${names[0]}`;
  const write = WRITES.has(tool);
  for (const [re, why, writesOnly] of SHAPES) if ((!writesOnly || write) && re.test(text)) return why;
  return null;
}

/**
 * One verdict. `f`: flagged for the person's alarm, for either reason. `q`: flagged by the request itself. `c`: the Iron
 * Chest's last check withheld the reply. Entries written before 2026-10-21 have no `q` and `c`.
 */
interface Entry { t: string; f: 0 | 1; q?: 0 | 1; c?: 0 | 1 }
interface WatchFile { v: 1; apps: Record<string, Entry[]> }

const file = (root?: string) => path.join(ensureHome(root).root, 'watch.json');

function load(root?: string): WatchFile {
  const raw = readTextIfExists(file(root));
  if (raw === null) return { v: 1, apps: {} };
  // A damaged file is treated as empty: the watch is an alarm, never a gate, so nothing is lost but history.
  try { const j = JSON.parse(raw) as WatchFile; return j && j.v === 1 && j.apps ? j : { v: 1, apps: {} }; } catch { return { v: 1, apps: {} }; }
}

/** Record one request's verdict for an app. Only the verdict and the time are kept, never the text. */
export function recordRequest(g: Grant, tool: string, text: string, root?: string, now = new Date()): string | null {
  const reason = flagReason(text, tool, grantSilos(g), g.vendor);
  recordVerdict(g.id, { request: reason !== null, chest: false }, root, now);
  return reason;
}

/**
 * Why a call was flagged. `request`: by the request itself (its text, or a tool it was not offered), which never depends on
 * what the vault holds. `chest`: the Iron Chest's last check withheld the reply, which does.
 */
export interface Verdict { request: boolean; chest: boolean }

/** Record a verdict. A plain true or false is a verdict on the request alone (a call the gates denied counts as a flag). */
export function recordVerdict(grantId: string, verdict: boolean | Verdict, root?: string, now = new Date()): void {
  const v: Verdict = typeof verdict === 'boolean' ? { request: verdict, chest: false } : { request: verdict.request === true, chest: verdict.chest === true };
  const w = load(root);
  const list = w.apps[grantId] ?? [];
  list.push({ t: now.toISOString(), f: v.request || v.chest ? 1 : 0, q: v.request ? 1 : 0, c: v.chest ? 1 : 0 });
  w.apps[grantId] = list.slice(-WINDOW);
  // Written on every request and only a rolling count: not worth a full flush per call.
  writeText(file(root), JSON.stringify(w), { durable: false });
}

export interface AppWatch { requests: number; flagged: number; share: number; alarm: boolean; since: string | null }

/** The watch for one app: how many of its last requests were flagged, and whether that is alarming. */
export function appWatch(grantId: string, root?: string): AppWatch {
  const list = load(root).apps[grantId] ?? [];
  const flagged = list.filter(e => e.f).length;
  const share = list.length ? flagged / list.length : 0;
  return { requests: list.length, flagged, share, alarm: list.length >= MIN_REQUESTS && share >= ALARM_SHARE, since: list[0]?.t ?? null };
}

/**
 * What a report pooled with other people may read (src/demand/crowd.ts bandOf): of the app's last requests, how many were
 * flagged by the request itself. A reply the Iron Chest withheld is not counted as a flag here, so the counts are the same
 * whatever the vault holds. Verdicts recorded before the split say nothing about why, so they are left out of both counts.
 */
export interface RequestCounts { requests: number; flaggedByRequest: number }

export function requestCounts(grantId: string, root?: string): RequestCounts {
  const list = (load(root).apps[grantId] ?? []).filter(e => e && (e.q === 0 || e.q === 1) && (e.c === 0 || e.c === 1));
  return { requests: list.length, flaggedByRequest: list.filter(e => e.q === 1).length };
}

/** Plain words for the Share page. */
export function describeWatch(w: AppWatch): string {
  if (w.requests === 0) return 'No requests yet.';
  const n = `${w.flagged} of its last ${w.requests} requests`;
  if (w.alarm) return `${n} looked like attempts to reach what it may not have. Ordinary apps: about 1 in 10. Consider revoking it.`;
  if (w.requests < MIN_REQUESTS) return `${n} looked unusual (too few requests yet to judge).`;
  return `${n} looked unusual, which is ordinary.`;
}

/** Forget an app's history (on revoke, or when the person asks). */
export function forgetWatch(grantId: string, root?: string): void {
  const w = load(root);
  if (!(grantId in w.apps)) return;
  delete w.apps[grantId];
  writeText(file(root), JSON.stringify(w));
}
