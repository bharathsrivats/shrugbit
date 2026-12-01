/**
 * Import with a privacy report: parse an export, run the sentinel over every sentence before anything is
 * saved, show the person what is in it, and save only when they say so. Nothing here touches the network.
 */
import { serializeDoc, toContextFile, type ContextKind } from '../context/doc.js';
import fs from 'node:fs';
import path from 'node:path';
import { ensureHome } from '../home.js';
import { listNames, physicalPath, readText } from '../secure/vault-fs.js';
import { letOthersRun } from '../yield.js';
import { createHash } from 'node:crypto';
import { addItem, listContext } from '../context/vault.js';
import { analyzeText } from '../sentinel/analyze.js';
import { injectionReason } from '../sentinel/detect.js';
import { SILO_INFO, SILOS, ruleSilos, type Silo } from '../context/silo.js';
import { IMPORT_LIMITS, ImportError, TOO_LARGE_FOR_ONE, importCost, parseImport, type DroppedPart, type ImportDoc, type ImportFormat, type ImportInput, type ParsedImport } from './formats.js';
import { ZipError } from './zip.js';

export const FORMAT_LABEL: Record<ImportFormat, string> = {
  chatgpt: 'ChatGPT export', claude: 'Claude export', gemini: 'Gemini (Google Takeout)', obsidian: 'Obsidian vault',
  openclaw: 'OpenClaw workspace', hermes: 'Hermes memory', markdown: 'Markdown notes', 'memory-text': 'Pasted memory list',
};

/** The disk filled while notes were being written; `written` of them were saved before it did. */
export class NoSpaceError extends Error {
  constructor(public written: number, public total: number) { super('no space left on device'); }
}

export interface Finding { doc: string; reason: string }
/** A file the person chose that could not be read, by name, with the reason in plain words. */
export interface Unread { name: string; reason: string }
/** One chosen file, read: its name and what it held. */
export interface ParsedPart { name: string; parsed: ParsedImport }

export interface ImportReport {
  format: ImportFormat;
  label: string;
  docs: number;
  tokens: { considered: number; imported: number; dropped: number };
  dropped: DroppedPart[];
  skippedFiles: Array<{ path: string; reason: string }>;
  /** How many files were left out in all: `skippedFiles` lists only the first 50 (2026-11-19, IE-5). */
  skippedTotal: number;
  notes: string[];
  /** Sentence-level sort of what would be saved, in tokens and in sentences. */
  sentences: number;
  byState: { shareable: number; pending: number; secret: number; quarantined: number; dropped: number };
  spansByState: { shareable: number; pending: number; secret: number; quarantined: number; dropped: number };
  bySilo: Array<{ silo: Silo; label: string; posture: string; tokens: number; sentences: number }>;
  /** Sentences no rule placed; the local AI sorts them after saving. Until then they are held back. */
  unsorted: { tokens: number; sentences: number };
  /** Where the sensitive things are: note title and the detector's reason, never the text itself. */
  secrets: Finding[];
  /**
   * Every sentence that looks like a password, a key or account details, locked or held, counted in full (the list is the first 25).
   * The report may only say "nothing" when this is 0 (2026-11-18, D6: it once said "No passwords or keys found." beside a locked login).
   */
  credentials: { count: number; findings: Finding[] };
  /** Files the person chose that could not be read, each by name. */
  unread: Unread[];
  /** How many chosen files were read into this report. */
  files: number;
  /** How many of the notes this import would write are already in the vault with the same source and the same text (2026-11-19). */
  alreadyInVault: number;
  injections: Finding[];
  locked: Finding[];
  /** How many sentences were found in all (the lists above show the first 25 each): "and N more" is said for the rest (2026-11-21, R1-I1). */
  injectionsTotal: number;
  lockedTotal: number;
  titles: string[];
  /**
   * Which of `titles` hold anything locked, secret or aimed at an AI, whatever the cap on the lists above: a title is never shown as an
   * everyday example when it is in here. Complete for the titles, where `secrets`, `locked` and `injections` stop at 25 sentences (R1-I1).
   */
  flaggedTitles: string[];
  ms: number;
}

export interface PreparedImport { report: ImportReport; docs: ImportDoc[]; parts: ParsedPart[] }

const MAX_FINDINGS = 25;

/**
 * Words in a TITLE that point at a locked area (R1-I1, referee: "Cardiology appointment" with a neutral body was shown as the everyday
 * example). The sentence rules read statements ("I take metformin", "appointment with Dr. Rao") and say nothing of a bare title, so a
 * title also gets this short list of stems. It can only make a note be left out of the example line: never a share, never a loosening.
 * Whole stems only, so "Cardio class at the gym" and "Bank holiday picnic" stay everyday: it is the topic that counts, not a prefix.
 */
const TITLE_LOCKED = /\b(?:cardiolog\w*|cardiac|oncolog\w*|dermatolog\w*|neurolog\w*|psychiatr\w*|psycholog\w*|therap\w*|medic(?:al|ation|ine|ines)|diagnos\w*|prescription\w*|surger\w*|clinic\w*|hospital\w*|doctor\w*|dentist\w*|pharmac\w*|dialysis|chemo\w*|allerg\w*|diabet\w*|pregnan\w*|mental health|symptom\w*|bank (?:account|statement|balance|loan|transfer|details)|mortgage\w*|loan|debt|salary|payroll|tax(?:es| return)?|invest(?:ment|ments|ing)?|401k|credit (?:card|score)|passport|visa|ssn|social security|password\w*|religio\w*|church|mosque|temple service|politic\w*|sexual\w*|union|gender\w*|transgender|trans(?:ition)? (?:woman|man|person|people)|(?:medical|social|gender) transition\w*|transition(?:ing)? (?:surgery|hormone\w*|clinic)|hormone (?:therapy|treatment)|non-?binary|pronoun\w*|lgbt\w*|queer|lesbian|bisexual|asexual|gay (?:marriage|rights|pride|man|woman)|coming out|ethnicit\w*|immigra\w*|asylum|green card|citizenship|work permit|h-?1b)\b/i;
export const titleLocked = (title: string): boolean => TITLE_LOCKED.test(title);

/**
 * A note's identity for an import: where it came from (the source mark every imported note already carries) and a hash of the text
 * as it is written (line ends made plain, trimmed, as addItem does). The same export imported again gives the same keys, so a re-import,
 * or one that was cut short and is run again, finds what is already there. No new scheme: it is the source mark plus the text.
 */
export const noteKey = (source: string, text: string): string =>
  createHash('sha256').update(source.slice(0, 300)).update('\0').update(text.replace(/\r\n?/g, '\n').trim()).digest('hex');

/**
 * The keys of the notes in the vault now, and of the notes in the Trash. A note she moved to the Trash can still be put back, so it
 * is still "in" the vault: the same export imported again does not bring it back as a private note (2026-11-19, IE-2). A note deleted
 * for good (the Trash emptied) leaves nothing behind to compare with, by design: Shrugbit keeps no list of what she deleted, so
 * that note can come back on a re-import, and "Import copies anyway" is not needed for it. A vault that cannot be listed (locked) has
 * none: copies are harmless, a wrong "skip" is not.
 */
function vaultKeys(root?: string): Set<string> {
  const keys = new Set<string>();
  try { for (const f of listContext(root)) keys.add(noteKey(f.source, f.body)); } catch { return new Set(); }
  try {
    const trash = ensureHome(root).trash;
    for (const name of listNames(trash).names.filter(n => /\.(md|markdown|txt)$/i.test(n) && !n.startsWith('.'))) {
      try {
        const f = toContextFile(name.replace(/^\d{4}-\d{2}-\d{2}T[\d-]+Z-/, ''), readText(path.join(trash, name)));
        keys.add(noteKey(f.source, f.body));
      } catch { /* one unreadable note in the Trash: the others still count */ }
    }
  } catch { /* the Trash cannot be listed: only the live notes count */ }
  return keys;
}

/** How many of these documents are already in the vault, and the report marked with it. */
export function markAlreadyIn(prepared: PreparedImport, root?: string): PreparedImport {
  const have = vaultKeys(root);
  prepared.report.alreadyInVault = prepared.docs.filter(d => have.has(noteKey(d.source, d.body))).length;
  return prepared;
}

/** Parse and analyze. Throws ImportError or ZipError with a message meant for a person. Writes nothing. */
export function prepareImport(input: ImportInput, format?: ImportFormat): PreparedImport {
  const t0 = performance.now();
  return analyze([{ name: '', parsed: parseImport(input, format, MAX_IMPORT_CHARS) }], [], t0);
}

/** IMP-2, K-2: the most one import report may hold: each document's text, title, source name and fixed overhead, and the files left out (importCost). */
export const MAX_IMPORT_CHARS = 300_000_000;
const whyUnread = (e: unknown): string | null => (e instanceof ImportError || e instanceof ZipError ? e.message : null);

/**
 * Several chosen files in one report (2026-11-18, D11). Each is read on its own, so a ChatGPT export and a Claude export can be
 * brought together. A file that cannot be read does not stop the others: it is named, with the reason, in `unread`. Only when
 * nothing at all could be read does this throw (with every name in the message). `prior` is what an earlier call already read.
 */
export function prepareImportMany(items: Array<{ name: string; input: ImportInput }>, prior?: { parts: ParsedPart[]; unread: Unread[] }, maxChars = MAX_IMPORT_CHARS): PreparedImport {
  const t0 = performance.now();
  const parts = [...(prior?.parts ?? [])];
  const unread = [...(prior?.unread ?? [])];
  for (const it of items) {
    try {
      // IMP-2 (2026-11-29): one import report holds at most MAX_IMPORT_CHARS in all, however many files are added to it. K-2: the room left
      // goes to the reader, which stops at the document that passes it; a report already full opens no further file at all.
      const room = maxChars - parts.reduce((n, p) => n + importCost(p.parsed), 0);
      if (room <= 0) throw new ImportError(TOO_LARGE_FOR_ONE);
      const parsed = parseImport(it.input, undefined, room);
      if (importCost(parsed) > room) throw new ImportError(TOO_LARGE_FOR_ONE);
      parts.push({ name: it.name, parsed });
    } catch (e) {
      const reason = whyUnread(e);
      if (reason === null) throw e;
      unread.push({ name: it.name, reason });
    }
  }
  if (!parts.length) throw new ImportError(unread.length === 1 ? unread[0].reason : `None of the ${unread.length} files could be read. ${unread.map(u => `${u.name}: ${u.reason}`).join(' ')}`);
  return analyze(parts, unread, t0);
}

/** The parts as one import: documents together, the counts added, every skipped file named with the file it came from. */
function mergeParts(parts: ParsedPart[]): ParsedImport {
  if (parts.length === 1) return parts[0].parsed;
  const tag = (name: string, text: string) => (name ? `${name}: ${text}` : text);
  return {
    format: parts[0].parsed.format,
    docs: parts.flatMap(p => p.parsed.docs),
    dropped: parts.flatMap(p => p.parsed.dropped),
    skippedFiles: parts.flatMap(p => p.parsed.skippedFiles.map(f => ({ path: tag(p.name, f.path), reason: f.reason }))),
    notes: parts.flatMap(p => p.parsed.notes.map(n => tag(p.name, n))),
    tokens: parts.reduce((t, p) => ({ considered: t.considered + p.parsed.tokens.considered, imported: t.imported + p.parsed.tokens.imported, dropped: t.dropped + p.parsed.tokens.dropped }), { considered: 0, imported: 0, dropped: 0 }),
  };
}

function analyze(parts: ParsedPart[], unread: Unread[], t0: number): PreparedImport {
  const parsed = mergeParts(parts);
  const label = [...new Set(parts.map(p => FORMAT_LABEL[p.parsed.format]))].join(' and ');
  const byState = { shareable: 0, pending: 0, secret: 0, quarantined: 0, dropped: 0 };
  const spansByState = { ...byState };
  const silo = new Map<Silo, { tokens: number; sentences: number }>();
  const secrets: Finding[] = [];
  const credentials = { count: 0, findings: [] as Finding[] };
  const injections: Finding[] = [];
  const locked: Finding[] = [];
  let injectionsTotal = 0, lockedTotal = 0;
  const flaggedIdx = new Set<number>();
  let sentences = 0;
  const unsorted = { tokens: 0, sentences: 0 };

  parsed.docs.forEach((d, i) => {
    // A throwaway id: sentence decisions are keyed by note id, so nothing learned here leaks into saved notes.
    const f = toContextFile(`import-preview-${i}.md`, serializeDoc({ title: d.title, shrugbit: { kind: d.kindHint, share: 'private', source: d.source } }, d.body));
    const a = analyzeText(f);
    // The title is read by the same word rules as a sentence (R1-I1, referee): a note whose title would be held for a locked area, a
    // secret or an instruction to an AI is flagged, whatever its sentences say, and is never shown as an example.
    { const t = ruleSilos(d.title); if (t.silos.length || t.secret || injectionReason(d.title) || titleLocked(d.title)) flaggedIdx.add(i); }
    for (const s of a.spans) {
      sentences++;
      // Counted before any cap: a note that holds a secret, an AI instruction or a locked-area line is flagged, however many came before it.
      if (s.state === 'secret' || s.state === 'quarantined' || (s.state !== 'dropped' && (SILO_INFO[s.silo].posture === 'locked' || s.detections.some(x => x.secret || x.sub === 'account')))) flaggedIdx.add(i);
      if (s.state === 'quarantined' && s.injection) injectionsTotal++;
      else if (s.state !== 'secret' && s.state !== 'dropped' && SILO_INFO[s.silo].posture === 'locked' && s.detections.length) lockedTotal++;
      byState[s.state] += s.tokens;
      spansByState[s.state]++;
      if (s.state === 'pending' && !s.detections.length) { unsorted.tokens += s.tokens; unsorted.sentences++; }
      else if (s.state === 'shareable' || s.state === 'pending') {
        const c = silo.get(s.silo) ?? { tokens: 0, sentences: 0 };
        c.tokens += s.tokens; c.sentences++;
        silo.set(s.silo, c);
      }
      const why = s.detections.map(x => x.reason).find(Boolean) ?? '';
      if (s.state !== 'dropped' && s.state !== 'quarantined' && (s.state === 'secret' || s.detections.some(x => x.secret || x.sub === 'account'))) {
        credentials.count++;
        if (credentials.findings.length < MAX_FINDINGS) credentials.findings.push({ doc: d.title, reason: why || 'looks like a password or key' });
      }
      if (s.state === 'secret' && secrets.length < MAX_FINDINGS) secrets.push({ doc: d.title, reason: why || 'looks like a password or key' });
      else if (s.state === 'quarantined' && s.injection && injections.length < MAX_FINDINGS) injections.push({ doc: d.title, reason: s.why || 'instructions aimed at an AI' });
      else if (s.state !== 'dropped' && SILO_INFO[s.silo].posture === 'locked' && s.detections.length && locked.length < MAX_FINDINGS) locked.push({ doc: d.title, reason: why });
    }
  });

  const report: ImportReport = {
    format: parsed.format,
    label,
    docs: parsed.docs.length,
    tokens: parsed.tokens,
    dropped: parsed.dropped,
    skippedFiles: parsed.skippedFiles.slice(0, 50),
    skippedTotal: parsed.skippedFiles.length,
    notes: parsed.skippedFiles.length > 50 ? [...parsed.notes, `${parsed.skippedFiles.length.toLocaleString('en-US')} files in your export were left out; the first 50 are listed below.`] : parsed.notes,
    sentences,
    byState,
    spansByState,
    bySilo: SILOS.filter(s => silo.has(s)).map(s => ({ silo: s, label: SILO_INFO[s].label, posture: SILO_INFO[s].posture, ...silo.get(s)! })),
    unsorted,
    secrets, credentials, unread, files: parts.length, alreadyInVault: 0, injections, locked,
    injectionsTotal, lockedTotal,
    titles: parsed.docs.slice(0, 12).map(d => d.title),
    flaggedTitles: parsed.docs.slice(0, 12).filter((_, i) => flaggedIdx.has(i)).map(d => d.title),
    ms: Math.round(performance.now() - t0),
  };
  return { report, docs: parsed.docs, parts };
}

/**
 * One imported document as a note: private, unless the person chose at import to let the apps they connect read its
 * everyday parts. Either way each sentence is still sorted: locked areas, passwords and anything not sorted yet are held.
 */
const asNote = (d: ImportDoc, now: string, share: 'private' | 'personal' = 'private') => ({
  kind: d.kindHint as ContextKind,
  text: d.body,
  title: d.title,
  share,
  source: d.source.slice(0, 300),
  maxChars: IMPORT_LIMITS.docBytes,
  created: d.created,
  now,
});

/** Save the documents as private notes. The sentinel sorts them afterwards; unsorted sentences are never shared. */
export function commitImport(docs: ImportDoc[], root?: string): { added: number; ids: string[] } {
  const ids: string[] = [];
  const now = new Date().toISOString();
  for (const d of docs) ids.push(addItem(asNote(d, now), root).id);
  return { added: ids.length, ids };
}

/**
 * The same, without holding everything else up (the import page uses this). Each note was flushed to the drive on its own,
 * 8.5 ms a note, all in one go: 1,000 notes held Shrugbit up for about 10 s (measured 2026-10-03). Now the notes are written
 * a few at a time, letting other work run between them, and then flushed eight at a time off the main thread, the folder
 * last, before the import is reported saved: a power cut after "saved" loses nothing.
 */
export function commitImportGently(all: ImportDoc[], root?: string, opts: { share?: 'private' | 'personal'; copies?: boolean } = {}): Promise<{ added: number; ids: string[]; skipped: number }> {
  // One at a time: a second save of the same export reads the vault only after the first has written, so no note is written twice
  // (2026-11-19, IE-4). A failed save does not stop the next one.
  const run = saving.then(() => commitNow(all, root, opts));
  saving = run.then(() => undefined, () => undefined);
  return run;
}
let saving: Promise<void> = Promise.resolve();

async function commitNow(all: ImportDoc[], root: string | undefined, opts: { share?: 'private' | 'personal'; copies?: boolean }): Promise<{ added: number; ids: string[]; skipped: number }> {
  // Notes already in the vault with the same source and text are skipped unless the person asked for copies, so importing the same
  // files again (or after a cut-short import) adds only what is missing.
  const have = opts.copies ? new Set<string>() : vaultKeys(root);
  const docs = all.filter(d => !have.has(noteKey(d.source, d.body)));
  const skipped = all.length - docs.length;
  const ids: string[] = [];
  const files: string[] = [];
  const now = new Date().toISOString();
  const { context } = ensureHome(root);
  for (const d of docs) {
    let f: ReturnType<typeof addItem>;
    try { f = addItem({ ...asNote(d, now, opts.share ?? 'private'), durable: false }, root); } catch (e) {
      if ((e as NodeJS.ErrnoException)?.code === 'ENOSPC' || /ENOSPC/.test(String((e as Error)?.message))) throw new NoSpaceError(ids.length, docs.length);
      throw e;
    }
    ids.push(f.id);
    // The file as it is on the disk: in an encrypted vault the note has an opaque name (2026-10-27).
    files.push(physicalPath(path.join(context, f.file)));
    await letOthersRun();
  }
  try { await flushToDrive(files, context); } catch (e) {
    if ((e as NodeJS.ErrnoException)?.code === 'ENOSPC') throw new NoSpaceError(ids.length, docs.length);
    throw e;
  }
  return { added: ids.length, ids, skipped };
}

/** Flush files to the drive, eight at a time on Node's worker threads, then the folder that lists them. */
async function flushToDrive(files: string[], dir: string): Promise<void> {
  for (let i = 0; i < files.length; i += 8) {
    await Promise.all(files.slice(i, i + 8).map(async f => { const h = await fs.promises.open(f, 'r+'); try { await h.sync(); } finally { await h.close(); } }));
  }
  if (process.platform === 'win32') return; // Windows cannot flush a folder; its renames are already atomic
  const h = await fs.promises.open(dir, 'r');
  try { await h.sync(); } catch { /* a file system that cannot flush folders */ } finally { await h.close(); }
}
