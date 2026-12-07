import YAML from 'yaml';
import { isSilo, ruleSilos, siloRank, strictest, type Silo, type SiloBy } from './silo.js';

export type ContextKind = 'about' | 'value' | 'preference' | 'skill' | 'memory' | 'note';
export type Stance = 'value' | 'more' | 'avoid';
export type Share = 'public' | 'personal' | 'private';

export const KINDS: ContextKind[] = ['about', 'value', 'preference', 'skill', 'memory', 'note'];
export const SHARES: Share[] = ['public', 'personal', 'private'];
export const STANCES: Stance[] = ['value', 'more', 'avoid'];

export const KIND_LABEL: Record<ContextKind, string> = {
  about: 'About me',
  value: 'Values',
  preference: 'Preferences',
  skill: 'Skills',
  memory: 'Memories and learnings',
  note: 'Notes',
};

export interface ContextFile {
  id: string;
  file: string;
  kind: ContextKind;
  stance: Stance | null;
  title: string;
  share: Share;
  /** False when the file never had a sharing level chosen by the user (treated as private). */
  shareExplicit: boolean;
  tags: string[];
  source: string;
  created: string;
  updated: string;
  priority: number;
  /** Which part of life this note is about. Null until sorted; unsorted notes count as "other". */
  silo: Silo | null;
  /** Who chose the silo. The model can only tighten a model-chosen silo; it never overrides the user. */
  siloBy: SiloBy | null;
  siloReason: string;
  /** The silo that policy uses: the stored one, tightened by what the detectors find. A user-chosen silo is never tightened. */
  effectiveSilo: Silo;
  /** A locked silo the detectors found in the text (email, ID number, medication...), with the reason. */
  detected: Silo | null;
  detectedReason: string;
  /** Looks like a password, key or card number. Never shared through any connection. */
  secret: boolean;
  body: string;
  bytes: number;
  tokens: number;
  warnings: string[];
  meta: Record<string, unknown>;
}

export interface ParsedDoc {
  meta: Record<string, unknown>;
  body: string;
  hadFrontmatter: boolean;
  warnings: string[];
}

const FRONTMATTER = /^---\n(?:([\s\S]*?)\n)?(?:---|\.\.\.)[ \t]*(?:\n|$)/;
const MAX_FRONTMATTER = 64 * 1024;

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Split optional YAML frontmatter from a markdown body. Never throws. */
export function parseDoc(raw: string): ParsedDoc {
  const text = raw.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const warnings: string[] = [];
  const m = FRONTMATTER.exec(text);
  if (!m) return { meta: {}, body: text.trim(), hadFrontmatter: false, warnings };

  const yamlText = m[1] ?? '';
  const body = text.slice(m[0].length).trim();
  if (yamlText.length > MAX_FRONTMATTER) {
    warnings.push('frontmatter too large; ignored');
    return { meta: {}, body, hadFrontmatter: true, warnings };
  }
  try {
    const parsed = YAML.parse(yamlText, { schema: 'core', maxAliasCount: 20, uniqueKeys: false, prettyErrors: false });
    if (parsed === null || parsed === undefined) return { meta: {}, body, hadFrontmatter: true, warnings };
    if (!isPlainObject(parsed)) {
      warnings.push('frontmatter is not a key/value map; ignored');
      return { meta: {}, body, hadFrontmatter: true, warnings };
    }
    return { meta: parsed, body, hadFrontmatter: true, warnings };
  } catch {
    warnings.push('frontmatter unreadable; kept as text');
    return { meta: {}, body: text.trim(), hadFrontmatter: false, warnings };
  }
}

export function serializeDoc(meta: Record<string, unknown>, body: string): string {
  const y = YAML.stringify(meta, { lineWidth: 0 }).trimEnd();
  return `---\n${y}\n---\n\n${body.trim()}\n`;
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : null;
}

function shrugbitMeta(meta: Record<string, unknown>): Record<string, unknown> {
  return isPlainObject(meta.shrugbit) ? meta.shrugbit : {};
}

/** Claude-style memory files: `type` at top level or under `metadata`. */
const MEMORY_TYPE_TO_KIND: Record<string, ContextKind> = {
  user: 'about',
  feedback: 'preference',
  project: 'memory',
  reference: 'note',
};

function memoryType(meta: Record<string, unknown>): string | null {
  const nested = isPlainObject(meta.metadata) ? str(meta.metadata.type) : null;
  const t = (nested ?? str(meta.type))?.toLowerCase() ?? null;
  return t && t in MEMORY_TYPE_TO_KIND ? t : null;
}

export function inferKind(fileName: string, meta: Record<string, unknown>, body: string): ContextKind {
  const explicit = str(shrugbitMeta(meta).kind);
  if (explicit && (KINDS as string[]).includes(explicit)) return explicit as ContextKind;

  const mt = memoryType(meta);
  if (mt) return MEMORY_TYPE_TO_KIND[mt];

  const base = fileName.toLowerCase().replace(/\.(md|markdown|txt)$/, '');
  if (base === 'skill' || /(^|[-_ ])skills?([-_ ]|$)/.test(base)) return 'skill';
  if (str(meta.name) && str(meta.description) && /\b(when to use|use this skill|instructions|steps)\b/i.test(body)) return 'skill';
  if (/memor|learning|lesson|journal/.test(base)) return 'memory';
  if (/pref|likes|taste|favou?rite/.test(base)) return 'preference';
  if (/value|principle|belief|ethic/.test(base)) return 'value';
  if (/about|(^|[-_ ])bio([-_ ]|$)|profile|resume|(^|[-_ ])cv([-_ ]|$)|identity|^me$/.test(base)) return 'about';

  const tags = readTags(meta, '');
  for (const k of KINDS) if (tags.includes(k)) return k;

  const head = body.slice(0, 600).toLowerCase();
  // Third-person openers are how ChatGPT and Claude write exported memories ("Prefers...", "Is learning...").
  const opener = head.replace(/^[\s>*#-]+/, '');
  if (/\b(when to use|step \d|steps:|procedure|how to\b)/.test(head)) return 'skill';
  if (/\bi (value|believe|care about)\b|\bprinciples?\b/.test(head) || /^(values|believes|cares about)\b/.test(opener)) return 'value';
  if (/\bi (prefer|like|love|enjoy|dislike|hate|avoid)\b|\bfavou?rite\b|\bshow me more\b/.test(head)
    || /^(prefers|likes|loves|enjoys|dislikes|hates|avoids|wants|would like)\b/.test(opener)) return 'preference';
  if (/\b(i learned|lesson learned|remember that|last (week|month|year)|yesterday)\b/.test(head) || /^(learned|realized|decided)\b/.test(opener)) return 'memory';
  if (/\b(i am|i'm|i work|my name|i live|my job|my role|i studied)\b/.test(head)
    || /^(is|works|lives|has|was|studied|grew up|speaks|owns|uses)\b/.test(opener)) return 'about';
  return 'note';
}

export function inferStance(kind: ContextKind, meta: Record<string, unknown>, text: string): Stance | null {
  const explicit = str(shrugbitMeta(meta).stance);
  if (explicit && (STANCES as string[]).includes(explicit)) return explicit as Stance;
  if (kind === 'value') return 'value';
  if (kind !== 'preference') return null;
  return /\b(avoids?|dislikes?|hates?|never|no more|less of|stop showing)\b/i.test(text) ? 'avoid' : 'more';
}

function readTags(meta: Record<string, unknown>, body: string): string[] {
  const out = new Set<string>();
  const t = meta.tags;
  if (Array.isArray(t)) for (const x of t) if (typeof x === 'string') out.add(x.trim().toLowerCase());
  if (typeof t === 'string') for (const x of t.split(',')) out.add(x.trim().toLowerCase());
  for (const m of body.matchAll(/(?:^|\s)#([A-Za-z][\w/-]{1,40})/g)) out.add(m[1].toLowerCase());
  out.delete('');
  return [...out].sort().slice(0, 20);
}

function readTitle(id: string, meta: Record<string, unknown>, body: string): string {
  const t = str(meta.title) ?? str(meta.name);
  if (t) return t.slice(0, 120);
  const h = /^#{1,6}\s+(.+)$/m.exec(body);
  if (h) return h[1].trim().slice(0, 120);
  const first = body.split('\n').map(l => l.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim()).find(l => l.length > 0);
  if (first) return first.length > 80 ? `${first.slice(0, 77)}...` : first;
  return id;
}

function readShare(meta: Record<string, unknown>): { share: Share; explicit: boolean } {
  const s = str(shrugbitMeta(meta).share) ?? str(meta.share);
  if (s && (SHARES as string[]).includes(s)) return { share: s as Share, explicit: true };
  // Fail closed: a file whose sharing level was never chosen stays on the device.
  return { share: 'private', explicit: false };
}

/** A silo written by anything but the user counts as model-chosen, so it can be tightened but never trusted to loosen. */
function readSilo(own: Record<string, unknown>): { silo: Silo | null; siloBy: SiloBy | null; siloReason: string } {
  const s = str(own.silo);
  if (!s || !isSilo(s)) return { silo: null, siloBy: null, siloReason: '' };
  return { silo: s, siloBy: own.silo_by === 'user' ? 'user' : 'model', siloReason: (str(own.silo_reason) ?? '').slice(0, 80) };
}

function readPriority(meta: Record<string, unknown>): number {
  const p = shrugbitMeta(meta).priority;
  return typeof p === 'number' && Number.isInteger(p) && p >= 1 && p <= 5 ? p : 3;
}

export function toContextFile(file: string, raw: string): ContextFile {
  const id = file.replace(/\.(md|markdown|txt)$/i, '');
  const doc = parseDoc(raw);
  const kind = inferKind(file, doc.meta, doc.body);
  const own = shrugbitMeta(doc.meta);
  const { share, explicit } = readShare(doc.meta);
  const stored = readSilo(own);
  const rules = ruleSilos(doc.body.length > 200_000 ? doc.body.slice(0, 200_000) : doc.body);
  const detected = strictest(rules.silos);
  const base: Silo = stored.silo ?? 'other';
  const effectiveSilo: Silo = stored.siloBy === 'user' && stored.silo
    ? stored.silo
    : detected && siloRank(detected) > siloRank(base) ? detected : base;
  const silos = { ...stored, effectiveSilo, detected, detectedReason: rules.reasons[0] ?? '', secret: rules.secret };
  return {
    id,
    file,
    kind,
    stance: inferStance(kind, doc.meta, doc.body),
    title: readTitle(id, doc.meta, doc.body),
    share,
    shareExplicit: explicit,
    tags: readTags(doc.meta, doc.body),
    source: str(own.source) ?? 'file',
    created: str(own.created) ?? str(doc.meta.created) ?? str(doc.meta.date) ?? '',
    updated: str(own.updated) ?? str(doc.meta.modified) ?? '',
    priority: readPriority(doc.meta),
    ...silos,
    body: doc.body,
    bytes: Buffer.byteLength(raw, 'utf8'),
    tokens: estimateTokens(doc.body),
    warnings: doc.warnings,
    meta: doc.meta,
  };
}
