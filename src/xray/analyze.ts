/**
 * The X-ray's analysis: an AI chat export in, counts by kind of sensitive sentence out, computed where it runs (a browser
 * page) and nowhere else. No network, no storage: this module has no way to send or keep anything.
 *
 * It uses the app's own parsers (formats-core.ts), sentence splitter (segment.ts), instruction and junk filters (detect.ts)
 * and detectors (silo.ts detectRanges), and sorts each sentence the way the app's import report does before anything is
 * saved (report.ts prepareImport, through analyze.ts with no decisions yet): a password, key or card number makes it a
 * secret; else an instruction aimed at an AI quarantines it; else boilerplate drops it; else it waits to be sorted, filed
 * under the strictest area a detector found. tests/xray.test.ts checks the counts equal the app's report on the same input.
 *
 * Never throws: every failure becomes { ok: false, error } with a message written for a person.
 */
import { IMPORT_LIMITS, IMPORT_ZIP_LIMITS, ImportError, parseImportWith, type ImportFormat, type ImportInput, type ParsedImport, type ZipOpener } from '../import/formats-core.js';
import { ZipError, type VirtualFile } from '../import/zip-read.js';
import { segment } from '../sentinel/segment.js';
import { AI_CHAT_SOURCE, flagSegments, requestReason } from '../sentinel/detect.js';
import { detectRanges, siloRank, SILO_INFO, type Detection, type Silo } from '../context/silo.js';
import { asBytes, openZipFile, type XrayFile } from './unzip.js';
import { passwordLines } from '../context/password-lines.js';

export type { XrayFile } from './unzip.js';

export type SpanState = 'shareable' | 'pending' | 'quarantined' | 'dropped' | 'secret';
export type CategoryId = 'secrets' | 'identity' | 'health' | 'money' | 'beliefs' | 'instructions';
export const CATEGORIES: CategoryId[] = ['secrets', 'identity', 'health', 'money', 'beliefs', 'instructions'];

/** Fixed words only: these labels are what the page and the summary card may say about a category. */
export const CATEGORY_INFO: Record<CategoryId, { label: string; blurb: string }> = {
  secrets: { label: 'Passwords, keys and card numbers', blurb: 'Things that unlock an account or spend money. An AI app that reads your history reads these too.' },
  identity: { label: 'ID numbers, addresses and contact details', blurb: 'Passport and other ID numbers, home addresses, phone numbers, email addresses, immigration status.' },
  health: { label: 'Health', blurb: 'Conditions, medication, doctors, mental health.' },
  money: { label: 'Money', blurb: 'Income, debts, savings, bank details, taxes.' },
  beliefs: { label: 'Beliefs and background', blurb: 'Religion, politics, sexuality, ethnicity, union membership: what privacy laws protect most.' },
  instructions: { label: 'Instructions aimed at an AI', blurb: 'Text that tries to give orders to an AI, often hidden in pasted web pages. Shrugbit keeps these away from every AI.' },
};

export const SOURCE_LABEL: Record<ImportFormat, string> = {
  chatgpt: 'ChatGPT', claude: 'Claude', gemini: 'Gemini', obsidian: 'Obsidian', openclaw: 'OpenClaw', hermes: 'Hermes', markdown: 'Markdown', 'memory-text': 'memory list',
};

/** What one document is called, by source. */
export const UNIT_LABEL: Record<ImportFormat, [string, string]> = {
  chatgpt: ['conversation', 'conversations'], claude: ['conversation', 'conversations'], gemini: ['day of prompts', 'days of prompts'],
  obsidian: ['note', 'notes'], openclaw: ['note', 'notes'], hermes: ['memory', 'memories'], markdown: ['note', 'notes'], 'memory-text': ['line', 'lines'],
};

export interface Example {
  /** The sentence with every detected part replaced by dots. */
  masked: string;
  /** The sentence as written: shown only when the person asks, on their own screen. */
  text: string;
}

export interface XrayResult {
  format: ImportFormat;
  source: string;
  /** Documents with words the person wrote: conversations for ChatGPT and Claude, days for Gemini. */
  docs: number;
  unit: [string, string];
  sentences: number;
  counts: Record<CategoryId, number>;
  /** Sentences by the state the app's import report gives them. */
  states: Record<SpanState, number>;
  /** Sentences filed under each area of life (those still waiting to be sorted, as the report counts them). */
  bySilo: Partial<Record<Silo, number>>;
  /** Sentences no rule placed. */
  unsorted: number;
  /** AI replies the parsers set aside (not the person's words). */
  aiReplies: number;
  examples: Record<CategoryId, Example[]>;
  /** The parsers' notes, such as hidden characters removed. May name files and conversation titles: page only, never the card. */
  notes: string[];
  skippedFiles: number;
  ms: number;
}

export type XrayOutcome = { ok: true; result: XrayResult } | { ok: false; error: string };

export interface AnalyzeOptions {
  /** Called between documents so a page can repaint; the default yields to the event loop every 40 ms. */
  pause?: () => Promise<void>;
  progress?: (done: number, total: number) => void;
  /** Examples kept per category. */
  examples?: number;
  /** A zip up to this size is read in one piece, a larger one in parts (tests set 0 to try the parts path on a small zip). */
  wholeFileBytes?: number;
}

/** Larger than this, a single file that is not a zip is refused before it is read: the parsers' own JSON limit. */
export const MAX_PLAIN_FILE_BYTES = IMPORT_LIMITS.jsonBytes;
/** Several files (an unzipped folder) may add up to this. */
export const MAX_FILES_TOTAL_BYTES = 512 * 1024 * 1024;
export const MAX_FILES = 20_000;
const MASK = '••••••';
const SHOWN_CHARS = 240;

function fmt(n: number): string {
  return n.toLocaleString('en-US');
}

function mb(n: number): string {
  return `${fmt(Math.max(1, Math.round(n / 1024 / 1024)))} MB`;
}

const isZip = (d: Uint8Array) => d.length >= 4 && d[0] === 0x50 && d[1] === 0x4b && ((d[2] === 3 && d[3] === 4) || (d[2] === 5 && d[3] === 6));

/**
 * The sentence with each detected range inside it replaced by dots, and every word that holds a digit too, cut to a
 * readable length. Digits are masked as well because a detector often matches the word next to a number, not the number:
 * "passport" is found in "My passport number is X0000000", and the number is what must not show (found in the browser
 * check, 2026-10-21).
 */
export function maskSentence(body: string, start: number, end: number, dets: Detection[]): string {
  const ranges = dets
    .filter(d => d.start < end && d.end > start)
    .map(d => [Math.max(d.start, start), Math.min(d.end, end)] as [number, number]);
  for (const m of body.slice(start, end).matchAll(/[^\s"'“”‘’()[\]{}<>]*\p{N}[^\s"'“”‘’()[\]{}<>]*/gu)) {
    if (m.index !== undefined) ranges.push([start + m.index, start + m.index + m[0].length]);
  }
  ranges.sort((a, b) => a[0] - b[0]);
  let out = '';
  let at = start;
  let open = false;
  for (const [a, b] of ranges) {
    if (b <= at) continue;
    if (a > at) { out += body.slice(at, a); open = false; }
    // Overlapping or touching ranges share one run of dots.
    if (!open) out += MASK;
    open = true;
    at = b;
  }
  out += body.slice(at, end);
  out = out.replace(/\s+/g, ' ').trim();
  return out.length > SHOWN_CHARS ? `${out.slice(0, SHOWN_CHARS - 3)}...` : out;
}

/** The note body the app's import report analyses: parseDoc(serializeDoc(..., body)).body (doc.ts). */
export function reportBody(body: string): string {
  return body.trim().replace(/\r\n?/g, '\n').trim();
}

const defaultPause = (() => {
  let last = 0;
  return async () => {
    const now = Date.now();
    if (now - last < 40) return;
    last = now;
    await new Promise<void>(r => setTimeout(r, 0));
  };
})();

/** Sort every sentence of parsed documents and count them. Synchronous per document; pauses between documents. */
export async function analyzeParsed(parsed: ParsedImport, opts: AnalyzeOptions = {}, t0 = Date.now()): Promise<XrayResult> {
  const pause = opts.pause ?? defaultPause;
  const keep = opts.examples ?? 3;
  const states: Record<SpanState, number> = { shareable: 0, pending: 0, quarantined: 0, dropped: 0, secret: 0 };
  const bySilo: Partial<Record<Silo, number>> = {};
  const examples = Object.fromEntries(CATEGORIES.map(c => [c, [] as Example[]])) as Record<CategoryId, Example[]>;
  let sentences = 0;
  let unsorted = 0;

  for (let i = 0; i < parsed.docs.length; i++) {
    const body = reportBody(parsed.docs[i].body);
    const segs = segment(body);
    const flags = flagSegments(segs);
    // As analyze.ts does for a conversation imported from an AI app: questions and requests to the AI are left out.
    if (AI_CHAT_SOURCE.test(parsed.docs[i].source ?? '')) for (let j = 0; j < segs.length; j++) if (!flags[j].junk && !flags[j].injection && segs[j].unit !== 'heading') { const r = requestReason(segs[j].text); if (r) flags[j].junk = r; }
    const dets = detectRanges(body);
    // The password line rule too (2026-11-26): a line with a password word and a credential-shaped value counts as a secret, as the vault holds it.
    passwordLines(body, dets);
    segs.forEach((seg, j) => {
      const mine = dets.filter(d => d.start < seg.end && d.end > seg.start);
      // The strictest area wins; a tie keeps the earlier candidate, starting from "not sorted yet" (analyze.ts decide).
      let silo: Silo = 'other';
      for (const d of mine) if (siloRank(d.silo) > siloRank(silo)) silo = d.silo;
      const state: SpanState = mine.some(d => d.secret) ? 'secret' : flags[j].injection ? 'quarantined' : flags[j].junk ? 'dropped' : 'pending';
      sentences++;
      states[state]++;
      if (state === 'pending' && !mine.length) unsorted++;
      else if (state === 'pending') bySilo[silo] = (bySilo[silo] ?? 0) + 1;
      const cat: CategoryId | null = state === 'secret' ? 'secrets' : state === 'quarantined' ? 'instructions'
        : state === 'pending' && mine.length && SILO_INFO[silo].posture === 'locked' ? (silo as CategoryId) : null;
      if (cat && examples[cat].length < keep) examples[cat].push({ masked: maskSentence(body, seg.start, seg.end, mine), text: seg.text });
    });
    opts.progress?.(i + 1, parsed.docs.length);
    await pause();
  }

  const replies = parsed.dropped.map(d => /^AI replies \(([\d,]+) items?\)/.exec(d.what)).find(Boolean);
  return {
    format: parsed.format,
    source: SOURCE_LABEL[parsed.format],
    docs: parsed.docs.length,
    unit: UNIT_LABEL[parsed.format],
    sentences,
    counts: {
      secrets: states.secret,
      identity: bySilo.identity ?? 0,
      health: bySilo.health ?? 0,
      money: bySilo.money ?? 0,
      beliefs: bySilo.beliefs ?? 0,
      instructions: states.quarantined,
    },
    states,
    bySilo,
    unsorted,
    aiReplies: replies ? Number(replies[1].replace(/,/g, '')) : 0,
    examples,
    notes: parsed.notes.slice(0, 20),
    skippedFiles: parsed.skippedFiles.length,
    ms: Date.now() - t0,
  };
}

function failure(e: unknown): XrayOutcome {
  if (e instanceof ImportError || e instanceof ZipError) return { ok: false, error: e.message };
  if (e instanceof RangeError || (e instanceof Error && /memory|allocation/i.test(e.message))) {
    return { ok: false, error: 'This export is too large for this browser to read in one go. Try a computer with more memory, or drop just the conversations.json from inside the zip.' };
  }
  return { ok: false, error: 'This file could not be read because of an unexpected problem. Nothing was sent anywhere. Try downloading the export again.' };
}

/**
 * Read the files a person dropped and count what they hold. One zip is opened as a zip (as the app does); anything else
 * is read as the files of an export. Never throws and never rejects.
 */
export async function analyzeExport(files: XrayFile[], opts: AnalyzeOptions = {}): Promise<XrayOutcome> {
  const t0 = Date.now();
  try {
    if (!Array.isArray(files) || files.length === 0) return { ok: false, error: 'Choose your export file first: the .zip you downloaded from ChatGPT, Claude or Google Takeout.' };
    if (files.length > MAX_FILES) return { ok: false, error: `That is ${fmt(files.length)} files. Drop the export's .zip instead, or at most ${fmt(MAX_FILES)} files.` };
    for (const f of files) {
      if (!f || typeof f.name !== 'string' || typeof f.size !== 'number' || !Number.isFinite(f.size) || f.size < 0 || typeof f.read !== 'function') {
        return { ok: false, error: 'One of the dropped items is not a file. If you dropped a folder, open it and drop the .zip or the conversations.json inside.' };
      }
    }
    if (files.length === 1 && files[0].size === 0) return { ok: false, error: `"${files[0].name}" is empty. Download the export again.` };

    let input: ImportInput;
    let open: ZipOpener = () => { throw new ImportError('A zip inside the zip cannot be read here. Unzip the outer zip and drop the inner one.'); };
    const head = files.length === 1 ? asBytes(await files[0].read(0, Math.min(4, files[0].size))) : new Uint8Array(0);
    if (files.length === 1 && isZip(head)) {
      const z = await openZipFile(files[0], IMPORT_ZIP_LIMITS, { wholeFileBytes: opts.wholeFileBytes });
      open = z.open;
      input = { zip: head };
    } else {
      const total = files.reduce((n, f) => n + f.size, 0);
      const big = files.find(f => f.size > MAX_PLAIN_FILE_BYTES);
      if (big) return { ok: false, error: `"${big.name}" is ${mb(big.size)}, more than the ${mb(MAX_PLAIN_FILE_BYTES)} this page reads from one file. Drop the export's .zip instead.` };
      if (total > MAX_FILES_TOTAL_BYTES) return { ok: false, error: `These files add up to ${mb(total)}, more than the ${mb(MAX_FILES_TOTAL_BYTES)} this page reads at once. Drop the export's .zip, or fewer files.` };
      const vfiles: VirtualFile[] = [];
      for (const f of files) {
        const data = asBytes(await f.read(0, f.size));
        if (data.length !== f.size) return { ok: false, error: `"${f.name}" could not be read completely. If it is still downloading, wait for it to finish.` };
        // The app takes a single upload by its base name (server.ts); a folder keeps its relative paths.
        vfiles.push({ path: files.length === 1 ? (f.name.split(/[\\/]/).pop() || 'upload') : f.name, data });
      }
      input = { files: vfiles };
    }
    await (opts.pause ?? defaultPause)();
    const parsed = parseImportWith(open, input);
    if (!parsed.docs.length) {
      const why = parsed.notes.find(n => /no .*conversations file was found|has no conversations|Nothing was imported/i.test(n));
      return { ok: false, error: `Nothing you wrote was found in this file.${why ? ` ${why}` : ''} If this is the right export, it may be empty.` };
    }
    return { ok: true, result: await analyzeParsed(parsed, opts, t0) };
  } catch (e) {
    return failure(e);
  }
}

/** Bytes in memory as a file the analysis can read (tests, and a quick check from a page's console). */
export function bytesFile(name: string, data: Uint8Array): XrayFile {
  return { name, size: data.length, read: async (a, b) => data.subarray(a, b) };
}
