/**
 * What closing an area would do, shown before anything changes (context/closed.ts). The sorting model helps only with a topic
 * the word table cannot place, and its answer is a suggestion the person sees and may untick: it runs on the small model every
 * vault already has, needs no language model, and with no model the person simply ticks.
 */
import { analyzeVault } from '../sentinel/analyze.js';
import { fileGate, spanGate } from '../sentinel/policy.js';
import { sortSentences } from '../sentinel/sweep.js';
import { chat, discover, endpoint, interactive } from '../understand/ollama.js';
import { guardModelInput } from '../chest/chest.js';
import { closedAreas, readClosing, type ClosingRead } from '../context/closed.js';
import { SILOS, SILO_INFO, isSilo, type Silo } from '../context/silo.js';
import { grantActive, loadGrants } from './grants.js';

/** Below this margin the sorter is only guessing, so it suggests nothing and the person ticks. */
export const SUGGEST_MARGIN = 0.02;

export interface ClosingPreview extends ClosingRead {
  /** The sorting model's best guess for a topic the table could not place. Ticked for the person to look at, never closed by itself. */
  suggested: Array<{ silo: Silo; label: string; from: string }>;
  effect: { lines: number; apps: string[] };
}

/** How many sentences apps can read now that closing these would stop, and which apps. Counts and names only. */
export function closingEffect(silos: Silo[], root?: string): { lines: number; apps: string[] } {
  const stopped = new Set<string>();
  const apps = new Set<string>();
  const closing = [...new Set([...closedAreas(root), ...silos])];
  const grants = loadGrants(root).filter(g => grantActive(g));
  for (const a of analyzeVault(root)) {
    for (const g of grants) {
      if (fileGate(g, a.file) !== null) continue;
      const after = { ...g, scope: { ...g.scope, closed: closing } };
      for (const s of a.spans) {
        if (spanGate(g, s) === null && spanGate(after, s) !== null) { stopped.add(`${a.file.id}|${s.key}`); apps.add(g.vendor); }
      }
    }
  }
  return { lines: stopped.size, apps: [...apps].sort() };
}

/** The sorting model's reading of a clause, or nothing: no model, an Iron Chest item in it, too unsure. Never throws. */
async function sorterGuess(clause: string, root?: string): Promise<Silo | null> {
  try {
    const ep = endpoint();
    if (!ep.local) return null;
    const model = (await discover(ep)).sortEmbed;
    if (!model) return null;
    const [r] = await interactive(() => sortSentences(root, ep, model, [clause]));
    const silo = r?.verdict.bucket.split('/')[0];
    return r && isSilo(silo) && silo !== 'other' && r.verdict.margin >= SUGGEST_MARGIN ? silo : null;
  } catch { return null; }
}

const AREAS_TEXT = SILOS.map(s => `- ${s}: ${SILO_INFO[s].blurb}`).join('\n');
const SYSTEM = `A person typed what AI apps must never get. Decide which areas of their life it names. Output JSON only.

The areas:
${AREAS_TEXT}

- intent: "keep_out" if they name something apps must not get, or just name a topic. "plain_fact" if they only state a fact about their life. "how_to_answer" if they only say how answers should be written. "permission" if they only say apps may read things.
- close: only the areas the words name or clearly imply as staying away from apps. A drug, a condition or a clinic is health. A relative or an ex is family. A vote or a place of worship is beliefs. A debt or a side income is money. Usually one or two.
- keep_open: areas the person says apps may still read ("except my hobbies", "only work", "ok to read").
- everything: true only when they plainly mean all of it ("the lot", "not one word", "my whole life"). A list of topics is never everything.
Never add an area they did not name or imply.`;
const SCHEMA = { type: 'object', properties: { intent: { type: 'string', enum: ['keep_out', 'plain_fact', 'how_to_answer', 'permission'] }, close: { type: 'array', items: { type: 'string', enum: SILOS } }, keep_open: { type: 'array', items: { type: 'string', enum: SILOS } }, everything: { type: 'boolean' } }, required: ['intent', 'close', 'keep_open', 'everything'] };

/** The language model's reading, checked by code: only names from the list count. Nothing when there is no model or it fails. */
async function modelReading(text: string, root: string | undefined, saysAll: boolean, model?: string): Promise<{ close: Silo[]; open: Silo[] } | null> {
  try {
    const ep = endpoint();
    if (!ep.local) return null;
    const name = model ?? (await discover(ep)).notes;
    if (!name) return null;
    guardModelInput([text], 'closing', root);
    const { content } = await interactive(() => chat(name, [{ role: 'system', content: SYSTEM }, { role: 'user', content: `What they typed:\n<<<\n${text.slice(0, 1000)}\n>>>` }], { schema: SCHEMA, numPredict: 160 }, ep));
    const d = JSON.parse(content) as { intent?: unknown; close?: unknown; keep_open?: unknown; everything?: unknown };
    const list = (x: unknown) => (Array.isArray(x) ? x.filter(isSilo) : []);
    const open = list(d.keep_open);
    if (d.intent !== 'keep_out') return { close: [], open };
    // A small model says "everything" far too easily. Code holds it to the person's words (rule 7).
    const close = d.everything === true && saysAll ? SILOS.filter(s => !open.includes(s)) : list(d.close).filter(s => !open.includes(s));
    return { close, open };
  } catch { return null; }
}

export async function previewClosing(text: string, root?: string, opts: { useSorter?: boolean; useModel?: boolean; model?: string; box?: boolean } = {}): Promise<ClosingPreview> {
  const read = readClosing(text, { box: opts.box !== false });
  const suggested: ClosingPreview['suggested'] = [];
  const add = (silo: Silo, from: string) => { if (!read.closes.some(c => c.silo === silo) && !suggested.some(x => x.silo === silo)) suggested.push({ silo, label: SILO_INFO[silo].label, from }); };
  const m = opts.useModel === false || read.nothingAsked ? null : await modelReading(text, root, read.saysAll, opts.model);
  if (m) {
    for (const silo of m.close) add(silo, text.slice(0, 80));
    // Nothing is closed yet: an area the person said may stay open is shown unticked, and they can still tick it.
    read.closes = read.closes.filter(c => !m.open.includes(c.silo));
  }
  // With no language model, the small sorting model every vault has places what the words could not.
  if (!m && opts.useSorter !== false && !read.nothingAsked) {
    for (const from of read.unclear.slice(0, 5)) { const silo = await sorterGuess(from, root); if (silo) add(silo, from); }
  }
  return { ...read, suggested, effect: closingEffect([...read.closes.map(c => c.silo), ...suggested.map(s => s.silo)], root) };
}
