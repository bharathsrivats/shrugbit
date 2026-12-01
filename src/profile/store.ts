/**
 * The profile stack on disk: the latest draft the compiler made (only the person sees it) and the files the person
 * approved, one by one. Only approved files are ever given to an app, and each is checked again on approval (the chest
 * may have changed since the draft) and on every read (chest.ts guardEgress). Stored through the vault, so sealed when
 * the vault is encrypted.
 */
import { closedAreas, closedHit } from '../context/closed.js';
import { ruleSilos, type Silo } from '../context/silo.js';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { ensureHome } from '../home.js';
import { readTextIfExists, writeText } from '../secure/vault-fs.js';
import { checkProfileText } from './gate.js';
import { chestNeedles } from '../chest/chest.js';
import { findChest } from '../chest/match.js';

export interface ProfileDraftRecord {
  files: Record<string, string>;
  flags: string[];
  held: Array<{ text: string; why: string }>;
  /** Salted hashes of the words and numbers the person asked to keep out (profile/leftout.ts); no word is kept. */
  ban?: { salt: string; hashes: string[]; lens: number[] };
  model: string;
  created: string;
}
export interface ApprovedFile { path: string; text: string; sha256: string; approved: string }

/** The only paths a profile file may have. */
export const PROFILE_PATH = /^(?:about\.md|preferences\.md|rules\.md|skills\/[a-z0-9-]{1,48}\/SKILL\.md)$/;

const dir = (root?: string) => path.join(ensureHome(root).root, 'profile');
const draftFile = (root?: string) => path.join(dir(root), 'draft.json');
const approvedFile = (root?: string) => path.join(dir(root), 'approved.json');

function readJson<T>(file: string, fallback: T): T {
  const raw = readTextIfExists(file);
  if (raw === null) return fallback;
  try { return JSON.parse(raw) as T; } catch { throw new Error('the profile file is damaged; nothing from it is served until it is repaired'); }
}

export function saveDraft(d: ProfileDraftRecord, root?: string): void {
  for (const p of Object.keys(d.files)) if (!PROFILE_PATH.test(p)) throw new Error(`not a profile file: ${p}`);
  writeText(draftFile(root), JSON.stringify(d));
}

export const readDraft = (root?: string): ProfileDraftRecord | null => readJson<ProfileDraftRecord | null>(draftFile(root), null);

export function approvedProfile(root?: string): ApprovedFile[] {
  const a = readJson<{ files: ApprovedFile[] }>(approvedFile(root), { files: [] });
  return a.files.filter(f => PROFILE_PATH.test(f.path)).sort((x, y) => order(x.path) - order(y.path) || x.path.localeCompare(y.path));
}
const order = (p: string) => (p === 'rules.md' ? 0 : p === 'preferences.md' ? 1 : p === 'about.md' ? 2 : 3);

/** Approves one file of the current draft, exactly as the person saw it (checked again first). */
export function approveProfileFile(p: string, root?: string, expectSha?: string): ApprovedFile {
  if (!PROFILE_PATH.test(p)) throw new Error('not a profile file');
  const d = readDraft(root);
  const text = d?.files[p];
  if (!text) throw new Error('that file is not in the current draft');
  const sha256 = createHash('sha256').update(text).digest('hex');
  if (expectSha && expectSha !== sha256) throw new Error('the draft changed since you looked at it; review it again');
  checkProfileText(text, root);
  const now = new Date().toISOString();
  const rest = approvedProfile(root).filter(f => f.path !== p);
  const file = { path: p, text, sha256, approved: now };
  writeText(approvedFile(root), JSON.stringify({ files: [...rest, file] }));
  return file;
}

const HEADINGS = { 'about.md': '# About me', 'preferences.md': '# Preferences', 'rules.md': '# Rules for AI apps' } as const;

/**
 * Add lines the person approved (from distill) to one profile section. The person ticked each line, so this is their
 * approval; the whole file is checked again before it is kept, as an approved draft would be.
 */
export function addProfileLines(p: keyof typeof HEADINGS, lines: string[], root?: string): ApprovedFile {
  if (!(p in HEADINGS)) throw new Error('not a profile section');
  const clean = lines.map(l => l.replace(/[\r\n]+/g, ' ').trim()).filter(Boolean);
  if (!clean.length) throw new Error('no lines to add');
  const cur = approvedProfile(root).find(f => f.path === p)?.text ?? `${HEADINGS[p]}\n`;
  const text = `${cur.replace(/\s+$/, '')}\n${cur.trim() === HEADINGS[p] ? '\n' : ''}${clean.map(l => `- ${l}`).join('\n')}\n`;
  checkProfileText(text, root);
  const sha256 = createHash('sha256').update(text).digest('hex');
  const file = { path: p, text, sha256, approved: new Date().toISOString() };
  writeText(approvedFile(root), JSON.stringify({ files: [...approvedProfile(root).filter(f => f.path !== p), file] }));
  return file;
}

export function removeProfileFile(p: string, root?: string): boolean {
  const cur = approvedProfile(root);
  const next = cur.filter(f => f.path !== p);
  if (next.length === cur.length) return false;
  writeText(approvedFile(root), JSON.stringify({ files: next }));
  return true;
}

/** Approved files as sections of an app's context: the file's own heading is replaced by the section title. */
/**
 * A profile file as it goes into an app's context: without its lines that hold an Iron Chest value (one put in the chest
 * after the file was approved). Until 2026-10-10 such a line reached the last check whole, which stopped every app's entire
 * context until the person edited the profile; now the line is held, as a sentence would be, and the rest still reaches
 * apps. A value split over two lines is not seen here, and the last check still stops it. The file read on its own, as a
 * resource, is served as approved or refused whole.
 */
const showsClosed = (line: string, closed: Silo[]): boolean => !!closed.length && (closedHit(line, closed) || ruleSilos(line).silos.some(s => closed.includes(s)));

/** A whole file an app asks for: refused if any line shows an area the person closed. */
export const fileShowsClosed = (text: string, root?: string): boolean => { const closed = closedAreas(root); return !!closed.length && text.split('\n').some(l => !/^#/.test(l.trim()) && showsClosed(l, closed)); };

export function profileTextForApps(text: string, root?: string): string {
  const needles = chestNeedles(root);
  const closed = closedAreas(root);
  if (!needles.length && !closed.length) return text;
  return text.split('\n').filter(l => !l.trim() || (!(needles.length && findChest(l, needles).length) && !showsClosed(l, closed))).join('\n');
}

export function profileSections(root?: string): Array<{ id: string; title: string; note: string; body: string }> {
  return approvedProfile(root).map(f => ({
    id: `profile:${f.path}`,
    title: f.path === 'rules.md' ? 'Rules the user set for AI apps' : f.path === 'preferences.md' ? 'The user\'s preferences' : f.path === 'about.md' ? 'About the user' : `A procedure the user wants followed (${f.path.split('/')[1]})`,
    note: 'Written by the user and approved by them in Shrugbit.',
    body: profileTextForApps(f.text, root).replace(/^---[\s\S]*?---\n+/, '').replace(/^# .*\n+/, '').trim(),
  }));
}
