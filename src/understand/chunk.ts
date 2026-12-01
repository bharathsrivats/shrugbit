import { createHash } from 'node:crypto';
import { estimateTokens, type ContextFile, type ContextKind, type Share } from '../context/doc.js';
import { stancePrefix } from '../context/compose.js';
import type { Silo } from '../context/silo.js';
import { HELD_HEADING, analyzeText, safeTitle, type FileAnalysis, type SpanView } from '../sentinel/analyze.js';
import { CHEST_REASON } from '../chest/chest.js';

const loose = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export interface Chunk {
  id: string;
  fileId: string;
  ord: number;
  /** Where the text sits: "Title > Heading > Subheading". */
  heading: string;
  text: string;
  hash: string;
  kind: ContextKind;
  /** Snapshot only. Retrieval re-reads the live sharing level every time. */
  share: Share;
  title: string;
  tokens: number;
  /** Snapshot of the sentences' bucket when indexed. Retrieval re-checks every sentence live. */
  silo: Silo;
  bucket: string;
  state: string;
  /** The sentences this passage is made of. A passage is usable only while every one of them still exists and is permitted. */
  spans: string[];
}

export const TARGET_TOKENS = 300;
export const MAX_TOKENS = 380;

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

/** Join sentences as they sat in the note: a blank line, a line break, or a space. */
function joinSpans(body: string, spans: SpanView[]): string {
  let out = '';
  for (let i = 0; i < spans.length; i++) {
    if (i) {
      const gap = body.slice(spans[i - 1].end, spans[i].start);
      out += /\n[ \t]*\n/.test(gap) ? '\n\n' : gap.includes('\n') ? '\n' : ' ';
    }
    out += spans[i].text;
  }
  return out;
}

const stateClass = (s: SpanView) => (s.state === 'secret' ? 'secret' : s.state === 'pending' ? 'pending' : 'shareable');

/** Whether a sentence goes into a passage: never an instruction to an AI, junk, a heading, a divider, or an Iron Chest item. */
export const indexable = (s: SpanView) =>
  s.state !== 'quarantined' && s.state !== 'dropped' && s.unit !== 'heading' && s.unit !== 'rule' && !s.detections.some(d => d.reason === CHEST_REASON);

/**
 * Passages for search, built from sentences. Sentences flagged as instructions to an AI, and junk,
 * are never indexed. Consecutive sentences are grouped only while they share a section, a bucket
 * and a state, so a passage an app may read never carries a sentence it may not.
 */
export function chunkFile(f: ContextFile, analysis?: FileAnalysis): Chunk[] {
  const a = analysis ?? analyzeText(f);
  // A title holding a secret or an Iron Chest item is never embedded or shown to a model: a neutral title stands in.
  const title = safeTitle(a);
  // A chosen stance lives in metadata; put it in the text so search and the analyst can see it.
  const stance = f.kind === 'preference' ? stancePrefix(f) : '';
  const chunks: Chunk[] = [];
  let group: SpanView[] = [];
  let groupKey = '';
  let tokens = 0;
  const flush = () => {
    if (!group.length) return;
    const ord = chunks.length;
    const first = group[0];
    // A word a scan broke at the end of a line ("appoint-" and "ment") is joined, so search and the model read the whole word (audit
    // ASK-19). Only a lower-case letter, a hyphen, a line break and a lower-case letter: a list or a dash between words is untouched.
    const raw = joinSpans(f.body, group).replace(/(\p{Ll})-[ \t]*\n[ \t]*(?=\p{Ll})/gu, '$1');
    const text = stance && ord === 0 ? `${stance}${raw}` : raw;
    const path = (first.path.length && loose(first.path[0]) === loose(f.title) ? first.path.slice(1) : first.path).map(p => (a.heldHeadings.has(p) ? HELD_HEADING : p));
    const heading = [title, ...path].join(' > ');
    const hash = sha(`${title}\u0000${heading}\u0000${text}`);
    chunks.push({
      id: sha(`${f.id}\u0000${ord}\u0000${hash}`).slice(0, 24), fileId: f.id, ord, heading, text, hash, kind: f.kind, share: f.share,
      title, tokens: estimateTokens(text), silo: first.silo, bucket: first.bucket, state: stateClass(first), spans: group.map(s => s.key),
    });
    group = [];
    tokens = 0;
  };
  for (const s of a.spans) {
    // A sentence holding an Iron Chest item is never indexed: not embedded, not stored, not searchable, even on this computer.
    if (!indexable(s)) { flush(); continue; }
    const key = `${s.bucket}|${stateClass(s)}|${s.path.join('\u0000')}`;
    if (group.length && (key !== groupKey || tokens + estimateTokens(s.text) > TARGET_TOKENS)) flush();
    group.push(s);
    groupKey = key;
    tokens += estimateTokens(s.text);
  }
  flush();
  return chunks;
}
