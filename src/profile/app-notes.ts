/**
 * Notes for one app: what the person wants a particular app to know or do ("ChatGPT: answer in bullet points, I'm a
 * nurse on nights"), and what they want to see on each social feed ("Instagram: only climbing and friends; no diets").
 *
 *  - A note for an AI app is served only to that app (a connection whose name matches, or one connection chosen on the
 *    Share tab), first in its context, like the profile. It is checked on saving: nothing from the Iron Chest, nothing
 *    that tries to loosen a protection, and no secret that must never be sent to any app (a card, an ID number, a
 *    password, a code, a key, a recovery phrase); contact details are allowed, with a warning, because the person is
 *    choosing to give them to that one app.
 *  - A note for a feed stays on this device. No app reads it; a future feed helper would use it, on this device, to pick
 *    posts. The page shows how Shrugbit reads it ("show: climbing, friends; hide: diets") so the person can check.
 */
import { profileTextForApps } from './store.js';
import path from 'node:path';
import { ensureHome } from '../home.js';
import { readTextIfExists, writeText } from '../secure/vault-fs.js';
import { refuseChest } from '../chest/chest.js';
import { loosensProtection } from './gate.js';
import { contactIn, secretIn } from './privacy.js';
import { readDetails } from '../demand/fit.js';
import type { Grant } from '../connect/grants.js';

export const AI_APPS = [
  { id: 'chatgpt', label: 'ChatGPT', match: ['chatgpt', 'openai'] },
  { id: 'claude', label: 'Claude', match: ['claude', 'anthropic'] },
  { id: 'cursor', label: 'Cursor', match: ['cursor'] },
  { id: 'gemini', label: 'Gemini', match: ['gemini'] },
  { id: 'copilot', label: 'Copilot', match: ['copilot'] },
] as const;

export const FEEDS = [
  { id: 'x', label: 'X (Twitter)' }, { id: 'instagram', label: 'Instagram' }, { id: 'youtube', label: 'YouTube' }, { id: 'tiktok', label: 'TikTok' },
  { id: 'reddit', label: 'Reddit' }, { id: 'linkedin', label: 'LinkedIn' }, { id: 'facebook', label: 'Facebook' },
] as const;

const MAX = 2000;
interface Store { v: 1; notes: Record<string, { text: string; updated: string }> }
const file = (root?: string) => path.join(ensureHome(root).root, 'app-notes.json');

function load(root?: string): Store {
  const raw = readTextIfExists(file(root));
  if (raw === null) return { v: 1, notes: {} };
  try {
    const j = JSON.parse(raw) as Store;
    if (j.v === 1 && j.notes && typeof j.notes === 'object') return j;
  } catch { /* fall through */ }
  // Fail closed: a damaged file serves nothing to any app rather than a guess.
  throw new Error('the app notes file is damaged; no app note is served until it is repaired');
}

const KEY = /^(?:ai:(?:chatgpt|claude|cursor|gemini|copilot)|feed:(?:x|instagram|youtube|tiktok|reddit|linkedin|facebook)|grant:g_[A-Za-z0-9_-]{4,40})$/;

export interface SaveResult { key: string; saved: boolean; warnings: string[] }

/** Save (or clear, with empty text) a note. Throws with a plain reason when the text may not be kept. */
export function saveAppNote(key: string, text: string, root?: string): SaveResult {
  if (!KEY.test(key)) throw new Error('unknown app');
  const t = typeof text === 'string' ? text.replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').trim() : '';
  if (t.length > MAX) throw new Error(`a note for one app can be up to ${MAX.toLocaleString('en-US')} characters`);
  const s = load(root);
  if (!t) {
    delete s.notes[key];
    writeText(file(root), JSON.stringify(s));
    return { key, saved: true, warnings: [] };
  }
  // Checked for every note, including feed notes that stay on this device: Iron Chest items are never copied anywhere.
  refuseChest(t, 'This note', root);
  const loosen = loosensProtection(t);
  if (loosen) throw new Error(`This note ${loosen}, so it was not saved. What is protected stays protected whatever a note says.`);
  const warnings: string[] = [];
  if (key.startsWith('ai:') || key.startsWith('grant:')) {
    const secret = secretIn(t);
    if (secret) throw new Error(`This note ${secret}, which is never sent to any app. Put it in the Iron Chest instead; nothing was saved.`);
    for (const c of contactIn(t)) warnings.push(`This app will see ${c}.`);
  }
  s.notes[key] = { text: t, updated: new Date().toISOString() };
  writeText(file(root), JSON.stringify(s));
  return { key, saved: true, warnings };
}

const slug = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ' ');

/** The notes a connection may read: its own, and the one for the AI app whose name it carries. Answers-only reads none. */
export function notesForGrant(g: Pick<Grant, 'id' | 'vendor' | 'mode'>, root?: string): Array<{ id: string; title: string; note: string; body: string }> {
  if ((g.mode ?? 'read') !== 'read') return [];
  const s = load(root);
  const out: Array<{ id: string; title: string; note: string; body: string }> = [];
  const own = s.notes[`grant:${g.id}`];
  if (own) out.push({ id: `profile:app-note-${g.id}`, title: `Your instructions for ${g.vendor}`, note: 'Written by the user for this app only.', body: own.text });
  const v = ` ${slug(g.vendor)} `;
  for (const a of AI_APPS) {
    const n = s.notes[`ai:${a.id}`];
    // Whole words only (2026-10-27, conformance S9b-1: a match at the start of a word gave the note for Claude to an app
    // named "Claudette Recipes"). "Claude Desktop", "claude.ai" and "Claude (phone access)" still match.
    if (n && a.match.some(m => v.includes(` ${m} `))) out.push({ id: `profile:app-note-${a.id}`, title: `Your instructions for ${a.label}`, note: 'Written by the user for this app only.', body: n.text });
  }
  return out.map(n => ({ ...n, body: profileTextForApps(n.body, root) })).filter(n => n.body.trim());
}

/** How Shrugbit reads a feed note: what to show and what to hide. */
export function readFeedNote(text: string): { show: string[]; hide: string[] } {
  const d = readDetails(text.replace(/\bonly\b/gi, ''), { feed: true });
  const own = (k: string) => d.shown.get(k) ?? k;
  return { show: d.want.map(a => a.map(own).join(' or ')), hide: d.avoid.map(own) };
}

/** Everything for the page: AI apps, connected apps and feeds, with their notes. */
export function listAppNotes(grants: Array<Pick<Grant, 'id' | 'vendor' | 'mode'>>, root?: string) {
  const s = load(root);
  const get = (key: string) => s.notes[key] ?? null;
  return {
    ai: AI_APPS.map(a => ({ key: `ai:${a.id}`, label: a.label, note: get(`ai:${a.id}`), connected: grants.filter(g => a.match.some(m => ` ${slug(g.vendor)} `.includes(` ${m}`))).map(g => g.vendor) })),
    connected: grants.filter(g => !AI_APPS.some(a => a.match.some(m => ` ${slug(g.vendor)} `.includes(` ${m}`)))).map(g => ({ key: `grant:${g.id}`, label: g.vendor, note: get(`grant:${g.id}`), answersOnly: (g.mode ?? 'read') !== 'read' })),
    feeds: FEEDS.map(f => { const n = get(`feed:${f.id}`); return { key: `feed:${f.id}`, label: f.label, note: n, reading: n ? readFeedNote(n.text) : null }; }),
  };
}
