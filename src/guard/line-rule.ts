/**
 * The password line rule (src/context/password-lines.ts) applied by Shrugbit Guard as a layer of its own (2026-11-26). The rule protects the
 * vault's sharing paths; Guard's checks (guard-checks.ts) keep their own frozen view of the detectors, which tests/guard-speed-equivalence.test.ts
 * proves unchanged, so the rule is applied here, on top of them, at the places Guard decides what passes:
 *
 * - an answer, an error or a notice from a server: every line the rule holds is replaced by Guard's note for a secret, in every text of it and
 *   in its field names; and when the texts read one after another, line by line (a word in one field, its value in the next), still hold such a
 *   line, nothing of it goes;
 * - a log line from a server: the same cut;
 * - a call going out: held like any other secret when the rule holds a line in any part of its arguments, or in its pieces read line by line.
 *
 * The same single function the vault uses (passwordLines); no word list of its own. It reads only what Guard's checks already let through, so it
 * can only withhold more, never release.
 */
import { credentialShaped, mentionsPasswordWord, passwordLines } from '../context/password-lines.js';
import type { Detection } from '../context/silo.js';
import { contentOf, joinings, MAX_DEPTH, mediaBytesKey, NOTE, partsOf, valuesOf, type Counts } from './guard-checks.js';

const held = (text: string): Detection[] => {
  const out: Detection[] = [];
  passwordLines(text, out);
  return out;
};

/** True when the line rule holds anything in this text. */
export const holdsPasswordLine = (text: string): boolean => text.length > 0 && held(text).length > 0;

/** The text with every held line replaced by Guard's note for a secret, and how many were replaced. */
export function cutPasswordLines(text: string): { text: string; cuts: number } {
  if (!text) return { text, cuts: 0 };
  const found = held(text).sort((a, b) => a.start - b.start);
  if (!found.length) return { text, cuts: 0 };
  let out = '';
  let at = 0;
  let cuts = 0;
  for (const d of found) {
    if (d.end <= at) continue;
    out += text.slice(at, Math.max(at, d.start)) + NOTE.secret;
    at = d.end;
    cuts++;
  }
  return { text: out + text.slice(at), cuts };
}

/**
 * The ways Guard joins a value's pieces, those with a line between each piece (joinings in guard-checks.ts also runs them together, which would
 * put an address or a field name on the same line as a password word and hold ordinary mail). A word in one field and its value in the next
 * meet on consecutive lines, which the rule holds.
 */
const linedJoinings = (v: unknown): string[] => { const j = joinings(v); return [j[1], j[3], j[5]]; };

/**
 * A password word in one field and its value one to three fields away, before or after it, with other fields between (2026-11-26, audit round 2
 * of 4b0c4c3: {label: "password", note: "see below", value: "Zq8!vT2m"} passed both layers). Each piece with a password word is read with each of
 * its neighbours up to `reach` pieces away that is shaped like a credential, as the next line; the rule decides. Reach 4 (three fields between) over the values alone and over the content strings, 9 over
 * the pieces with field names (a name sits between each two values). Each piece is read a bounded number of times: linear in the size.
 */
const ADDRESS = /^(?:[^\s@]+@[^\s@]+\.[\p{L}]{2,}|[a-z][a-z0-9+.-]*:\/\/\S+)$/iu;
const nearValue = (t: string): boolean => { const x = t.trim(); return x.length <= 200 && !ADDRESS.test(x) && credentialShaped(x); };
function labelNearValue(pieces: string[], reach: number): boolean {
  for (let i = 0; i < pieces.length; i++) {
    if (!pieces[i] || pieces[i].trim().length > 80 || !mentionsPasswordWord(pieces[i])) continue;
    for (let k = 1; k <= reach; k++) {
      for (const j of [i + k, i - k]) {
        // Only a neighbour shaped like a credential and not an address: a plain word in a nearby field ("text", "2.0", a name), an email
        // address or a web address (a recipient beside a subject that mentions a password) is not a value.
        if (j < 0 || j >= pieces.length || !pieces[j]?.trim() || !nearValue(pieces[j])) continue;
        if (holdsPasswordLine(`${pieces[i].trim()}\n${pieces[j].trim()}`)) return true;
      }
    }
  }
  return false;
}
const nearReadings = (v: unknown): boolean => labelNearValue(valuesOf(v), 4) || labelNearValue(contentOf(v), 4) || labelNearValue(partsOf(v), 9);

class TooDeepForLineRule extends Error {}

/**
 * Pictures, sound and files the person allowed (--allow-media) as pure base64 (2026-11-26, round 72): the rule read the letters of the encoding
 * as words and found "pwd" in a 4032 px HEIC photo, cut a piece out of its bytes, and the photo arrived broken. Guard's checks pass such bytes
 * whole or withhold them whole (bytesWithheld in guard-checks.ts: the Iron Chest in every encoding, secret shapes, instructions); the rule now
 * does the same. The letters of base64 hold no words, so it reads the decoded text instead, for a file whose type is text (text/*, JSON, XML,
 * YAML, CSV, JavaScript): a password line there refuses the whole answer. Binary media (pictures, sound, PDF) are not read by this rule.
 */
const TEXT_TYPE = /^(?:text\/|application\/(?:json|xml|yaml|x-yaml|csv|javascript|x-sh|toml)\b|[^;]*\+(?:json|xml)\b)/i;
function decodedTextHolds(v: unknown, depth = 0): boolean {
  if (depth > MAX_DEPTH) throw new TooDeepForLineRule('too deeply nested');
  if (Array.isArray(v)) return v.some(x => decodedTextHolds(x, depth + 1));
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  const k = mediaBytesKey(o);
  if (k && typeof o.mimeType === 'string' && TEXT_TYPE.test(o.mimeType) && holdsPasswordLine(Buffer.from(o[k] as string, 'base64').toString('utf8'))) return true;
  return Object.values(o).some(x => decodedTextHolds(x, depth + 1));
}
/** The value as the rule reads it whole: each allowed media value without its bytes (they are judged above, not as words). */
function withoutBytes(v: unknown, depth = 0): unknown {
  if (depth > MAX_DEPTH) throw new TooDeepForLineRule('too deeply nested');
  if (Array.isArray(v)) return v.map(x => withoutBytes(x, depth + 1));
  if (!v || typeof v !== 'object') return v;
  const o = v as Record<string, unknown>;
  const k = mediaBytesKey(o);
  const out: Record<string, unknown> = {};
  for (const [key, x] of Object.entries(o)) if (key !== k) out[key] = withoutBytes(x, depth + 1);
  return out;
}

function cutIn(v: unknown, counts: Counts, depth: number): unknown {
  if (depth > MAX_DEPTH) throw new TooDeepForLineRule('too deeply nested');
  if (typeof v === 'string') { const r = cutPasswordLines(v); counts.secret += r.cuts; return r.text; }
  if (Array.isArray(v)) return v.map(x => cutIn(x, counts, depth + 1));
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    const bytesKey = mediaBytesKey(v as Record<string, unknown>);
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (k === bytesKey) { out[k] = x; continue; }
      // A field name the rule holds goes with its value, as Guard's checks do for a field name they withhold.
      if (holdsPasswordLine(k)) { counts.secret++; continue; }
      out[k] = cutIn(x, counts, depth + 1);
    }
    return out;
  }
  return v;
}

/**
 * An answer, error or notice after Guard's checks, with every held line cut (counted under `secret` in `counts`). `whole` is true when the
 * texts joined still hold a password line (a word and its value in separate fields): then nothing of it may go. Throws on a value nested
 * deeper than Guard reads; callers refuse it.
 */
export function cutPasswordLinesIn(v: unknown, counts: Counts): { value: unknown; whole: boolean } {
  const value = cutIn(v, counts, 0);
  const read = withoutBytes(value);
  const whole = [...new Set([...linedJoinings(read), contentOf(read).join('\n')])].some(holdsPasswordLine) || nearReadings(read) || decodedTextHolds(value);
  return { value, whole };
}

/** Does a call going out carry a line the rule holds, in any part of its arguments or their pieces read line by line? */
export function outgoingPasswordLines(args: unknown): boolean {
  return [...new Set([...partsOf(args), ...linedJoinings(args)])].some(holdsPasswordLine) || nearReadings(args);
}
