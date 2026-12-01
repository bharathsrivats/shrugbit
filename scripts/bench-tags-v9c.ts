/**
 * bench-tags-v9c.ts: BLIND evaluation set v9c for per-sentence note tagging (2026-11-14).
 *
 * Written by code-blind authors that were told to open no file but their own contract (persona.json, written by the first
 * author) and to write only their own output: no source, test, doc or earlier bench file was opened by any of them (each author's tool
 * log shows one read and one write). The labels are the authors' own; no second person reviewed them. The labelling rules and the pair
 * conventions are in the data file's header and are the contract for every label.
 *
 * The data is bench/sets/tags-v9c.json, merged by scripts/make-tags-v9c.ts from the authors' files and fixed by its SHA-256 in
 * bench/sets/tags-v9c.sha256 BEFORE the first run: a set whose bytes changed after its first run is a development set, not a blind one.
 *
 * Same shape as sets v3 and v4, so scripts/bench-tags-run.ts takes it as --set v9c.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export interface UserTag { id: string; name: string; description: string; starters: string[] }
export type Kind = 'clear' | 'subtle' | 'multi' | 'distractor' | 'trap' | 'overlap';
export interface TagItem { id: string; title: string; text: string; tags: string[]; kind: Kind; sentences?: Array<{ text: string; tags: string[] }> }
interface Data { person: string; rules: string[]; pairs: Array<{ a: string; b: string; convention: string }>; tags: UserTag[]; items: Array<TagItem & { facet: string }> }

const FILE = path.resolve(import.meta.dirname, '../bench/sets/tags-v9c.json');
const SHA = path.resolve(import.meta.dirname, '../bench/sets/tags-v9c.sha256');
const data: Data = JSON.parse(fs.readFileSync(FILE, 'utf8'));

export const HEADER_V9C = `PERSON\n${data.person}\n\nGENERAL LABELING RULES\n${data.rules.join('\n')}\n\nPAIR CONVENTIONS\n${data.pairs.map(p => `[${p.a}+${p.b}] ${p.convention}`).join('\n')}\n`;
export const USER_TAGS_V9C: UserTag[] = data.tags;
export const TAG_ITEMS_V9C: TagItem[] = data.items.map(({ facet: _f, ...it }) => it);
export const FACETS_V9C: Record<string, string> = Object.fromEntries(data.items.map(i => [i.id, i.facet]));

const KIND_COUNTS: Record<Kind, number> = { clear: 120, subtle: 40, multi: 50, overlap: 50, distractor: 125, trap: 35 };
const ID_PATTERNS: Record<Kind, RegExp> = { clear: /^clear-[a-z]+-\d{2}$/, subtle: /^subtle-\d{2}$/, multi: /^multi-\d{2}$/, overlap: /^overlap-\d{2}$/, distractor: /^distractor-\d{3}$/, trap: /^trap-\d{2}$/ };
const FACET_CODES = new Set(['', 'P', 'X', 'C', 'N', 'F', 'L', 'B']);

/** The bytes of the data file must still be the bytes written down before the first run. */
export function fileHash(): string { return crypto.createHash('sha256').update(fs.readFileSync(FILE)).digest('hex'); }
export function recordedHash(): string { return fs.existsSync(SHA) ? fs.readFileSync(SHA, 'utf8').trim().split(/\s+/)[0] : ''; }

export function validateTagsV9C(): string[] {
  const errs: string[] = [];
  const tagIds = new Set<string>();
  if (USER_TAGS_V9C.length !== 10) errs.push(`expected 10 tags, got ${USER_TAGS_V9C.length}`);
  const seenText = new Set<string>();
  for (const t of USER_TAGS_V9C) {
    if (!/^[a-z]{2,16}$/.test(t.id)) errs.push(`tag id "${t.id}" is not short lowercase ascii`);
    if (tagIds.has(t.id)) errs.push(`duplicate tag id ${t.id}`);
    tagIds.add(t.id);
    if (!t.name.trim() || !t.description.trim()) errs.push(`tag ${t.id}: empty name or description`);
    if (t.description.length > 200) errs.push(`tag ${t.id}: description is ${t.description.length} characters; the product keeps 200 at most (src/context/tags.ts)`);
    if (t.starters.length !== 6) errs.push(`tag ${t.id}: expected 6 starters, got ${t.starters.length}`);
    for (const s of t.starters) { const k = s.trim().toLowerCase(); if (!k) errs.push(`tag ${t.id}: empty starter`); if (seenText.has(k)) errs.push(`duplicate starter "${s}"`); seenText.add(k); }
  }
  if (data.pairs.length < 6) errs.push(`expected at least 6 pair conventions, got ${data.pairs.length}`);
  for (const p of data.pairs) { if (!tagIds.has(p.a) || !tagIds.has(p.b)) errs.push(`pair [${p.a}+${p.b}] names an unknown tag`); if (p.convention.length < 120) errs.push(`pair [${p.a}+${p.b}] convention is too short`); }
  if (data.rules.length < 8) errs.push(`expected at least 8 labelling rules, got ${data.rules.length}`);

  if (TAG_ITEMS_V9C.length !== 420) errs.push(`expected 420 items, got ${TAG_ITEMS_V9C.length}`);
  const kinds: Record<string, number> = {}; const clearPerTag: Record<string, number> = {}; const ids = new Set<string>();
  for (const it of data.items) {
    kinds[it.kind] = (kinds[it.kind] ?? 0) + 1;
    if (ids.has(it.id)) errs.push(`duplicate id ${it.id}`); ids.add(it.id);
    const pat = ID_PATTERNS[it.kind];
    if (!pat) { errs.push(`${it.id}: unknown kind ${String(it.kind)}`); continue; }
    if (!pat.test(it.id)) errs.push(`${it.id}: id does not match the ${it.kind} pattern`);
    if (!FACET_CODES.has(it.facet ?? '')) errs.push(`${it.id}: unknown facet "${it.facet}"`);
    if (!it.title?.trim()) errs.push(`${it.id}: empty title`);
    if (!it.text?.trim()) errs.push(`${it.id}: empty text`);
    for (const t of it.tags) if (!tagIds.has(t)) errs.push(`${it.id}: unknown tag "${t}"`);
    if (it.sentences) {
      if (it.sentences.length < 2) errs.push(`${it.id}: "sentences" needs two or more entries (a single sentence has none)`);
      const union = new Set<string>();
      for (const s of it.sentences) { if (!s.text?.trim()) errs.push(`${it.id}: empty sentence`); for (const t of s.tags) { if (!tagIds.has(t)) errs.push(`${it.id}: unknown sentence tag "${t}"`); union.add(t); } }
      if ([...union].sort().join() !== [...new Set(it.tags)].sort().join()) errs.push(`${it.id}: note tags are not the union of its sentence tags`);
      const joined = it.sentences.map(s => s.text);
      if (it.text !== joined.join('\n') && it.text !== joined.join(' ')) errs.push(`${it.id}: text is not its sentences joined by a newline or a space`);
    }
    if (it.kind === 'clear') {
      if (it.tags.length < 1) errs.push(`${it.id}: a clear item needs a tag`);
      const m = /^clear-([a-z]+)-/.exec(it.id); if (m) { clearPerTag[m[1]] = (clearPerTag[m[1]] ?? 0) + 1; if (!it.tags.includes(m[1])) errs.push(`${it.id}: its id names ${m[1]} but its tags are ${it.tags.join(',')}`); }
    }
  }
  for (const [k, n] of Object.entries(KIND_COUNTS)) if ((kinds[k] ?? 0) !== n) errs.push(`expected ${n} ${k} items, got ${kinds[k] ?? 0}`);
  for (const t of tagIds) if ((clearPerTag[t] ?? 0) !== 12) errs.push(`expected 12 clear items for ${t}, got ${clearPerTag[t] ?? 0}`);
  const texts = new Map<string, string>();
  for (const it of data.items) { const k = it.text.trim().toLowerCase(); const prev = texts.get(k); if (prev) errs.push(`${it.id} repeats the text of ${prev}`); texts.set(k, it.id); }
  const rec = recordedHash();
  if (rec && rec !== fileHash()) errs.push('bench/sets/tags-v9c.json no longer has the SHA-256 written down before its first run');
  return errs;
}
