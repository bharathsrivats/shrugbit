import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { ensureHome } from '../home.js';
import { onLock, readDbSnapshot, setDbSnapshot, vaultStatus, writeDbSnapshot } from '../secure/vault-fs.js';
import type { Chunk } from './chunk.js';
import type { AnalystNote } from './notes.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS chunks (
  id TEXT PRIMARY KEY, file_id TEXT NOT NULL, ord INTEGER NOT NULL, heading TEXT NOT NULL, text TEXT NOT NULL,
  hash TEXT NOT NULL, kind TEXT NOT NULL, share TEXT NOT NULL, title TEXT NOT NULL, tokens INTEGER NOT NULL,
  silo TEXT NOT NULL DEFAULT 'other', bucket TEXT NOT NULL DEFAULT 'other/misc', state TEXT NOT NULL DEFAULT 'pending', spans TEXT NOT NULL DEFAULT '[]'
);
CREATE INDEX IF NOT EXISTS chunks_file ON chunks(file_id);
CREATE TABLE IF NOT EXISTS vectors (
  chunk_id TEXT NOT NULL, role TEXT NOT NULL, model TEXT NOT NULL, dim INTEGER NOT NULL, vec BLOB NOT NULL,
  PRIMARY KEY (chunk_id, role, model)
);
CREATE TABLE IF NOT EXISTS notes (
  chunk_id TEXT PRIMARY KEY, model TEXT NOT NULL, prompt_version TEXT NOT NULL, json TEXT NOT NULL, created TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`;

function parseSpans(v: unknown): string[] {
  try { const j = JSON.parse(String(v ?? '[]')); return Array.isArray(j) ? j.filter((x): x is string => typeof x === 'string') : []; } catch { return []; }
}

const toBlob = (v: Float32Array) => Buffer.from(v.buffer, v.byteOffset, v.byteLength);
const fromBlob = (b: Buffer) => new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));

/**
 * In an encrypted vault the index lives in memory while the vault is unlocked, one copy per process,
 * and is saved sealed a moment after each change, when the last user lets go, and on exit or lock.
 */
interface Shared { db: Database.Database; refs: number; dirty: boolean; timer: ReturnType<typeof setTimeout> | null; root: string; unhook: () => void }
const shared = new Map<string, Shared>();
const SAVE_DELAY_MS = 1500;
let exitHooked = false;

function persist(s: Shared): void {
  if (!s.dirty) return;
  if (s.timer) { clearTimeout(s.timer); s.timer = null; }
  // The search index can be rebuilt from the notes, so its snapshot is not flushed to the drive.
  writeDbSnapshot(s.root, 'index.db', s.db.serialize(), { durable: false });
  s.dirty = false;
}

function closeShared(abs: string): void {
  const s = shared.get(abs);
  if (!s) return;
  try { persist(s); } finally { s.db.close(); s.unhook(); shared.delete(abs); }
}

/** Save and close this vault's in-memory index (before encryption is turned off). */
export function closeIndex(root: string): void {
  closeShared(path.resolve(root));
}

/** Save every open encrypted index. Safe to call more than once. */
export function persistAllIndexes(): void {
  for (const s of shared.values()) { try { persist(s); } catch { /* a locked vault cannot be saved; nothing to lose on disk */ } }
}

function hookExit(): void {
  if (exitHooked) return;
  exitHooked = true;
  process.on('exit', persistAllIndexes);
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    process.once(sig, () => { persistAllIndexes(); process.kill(process.pid, sig); });
  }
}

function openShared(root: string): Shared {
  const abs = path.resolve(root);
  const have = shared.get(abs);
  if (have) { have.refs++; return have; }
  const snap = readDbSnapshot(abs, 'index.db');
  // An image taken from a WAL-mode file says so in its header, and an in-memory copy cannot open a WAL file.
  if (snap && snap.length > 19 && (snap[18] === 2 || snap[19] === 2)) { snap[18] = 1; snap[19] = 1; }
  const db = snap ? new Database(snap) : new Database(':memory:');
  db.pragma('secure_delete = ON'); // what is deleted is zeroed in the image that gets sealed
  db.exec(SCHEMA);
  migrate(db);
  const scrubbed = scrubOnce(db);
  const s: Shared = { db, refs: 1, dirty: scrubbed, timer: null, root: abs, unhook: () => {} };
  s.unhook = onLock(abs, () => closeShared(abs));
  shared.set(abs, s);
  hookExit();
  return s;
}

/** A plain copy of a SQLite file, for encrypting it. */
/**
 * Prune the search index to these live notes, model-free. Opens nothing when no index exists yet (a vault never indexed gets no
 * empty index file from a Trash). Returns how many passages were removed.
 */
export function pruneIndexTo(root: string | undefined, liveFileIds: Set<string>): number {
  const p = ensureHome(root);
  if (!fs.existsSync(path.join(p.root, 'index.db')) && !fs.existsSync(path.join(p.root, 'index.db.sbe'))) return 0;
  const s = new IndexStore(root);
  try { return s.pruneTo(liveFileIds); } finally { s.close(); }
}

/** Removes every damaged index set aside in this vault (`index.db.damaged-*` and its -wal and -shm files). Returns how many files went. */
export function dropDamagedCopies(root: string): number {
  let n = 0;
  let names: string[] = [];
  try { names = fs.readdirSync(root); } catch { return 0; }
  for (const name of names) if (name.startsWith('index.db.damaged-')) { try { fs.rmSync(path.join(root, name), { force: true }); n++; } catch { /* tried again on the next removal */ } }
  return n;
}

export function sqliteSnapshot(file: string): Buffer {
  const db = new Database(file, { fileMustExist: true });
  try {
    db.pragma('wal_checkpoint(TRUNCATE)');
    db.pragma('journal_mode = DELETE'); // the copy must not claim a write-ahead log it does not have
    db.exec('VACUUM'); // free pages of an older index can hold removed text; the sealed copy starts without them
    return db.serialize();
  } finally { db.close(); }
}
// An unlock that finishes a stopped "turn encryption on" seals the index with this copy (secure/vault-fs.ts finishMigration).
setDbSnapshot(sqliteSnapshot);

/**
 * An index made before secure_delete was on may hold removed text in its free pages. Rebuilt once, marked in its meta
 * table, so the cost is paid by the first opening only. Returns true when it rebuilt (a sealed index then needs saving).
 */
function scrubOnce(db: Database.Database): boolean {
  if (db.prepare("SELECT 1 FROM meta WHERE key = 'scrubbed'").get()) return false;
  db.exec('VACUUM');
  db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('scrubbed', '1')").run();
  return true;
}

/** Indexes made before sentence-level sorting lack these columns; they are added, and their old passages are never used for apps. */
function migrate(db: Database.Database): void {
  const cols = new Set((db.prepare('PRAGMA table_info(chunks)').all() as Array<{ name: string }>).map(c => c.name));
  const add: Array<[string, string]> = [['silo', "'other'"], ['bucket', "'other/misc'"], ['state', "'pending'"], ['spans', "'[]'"]];
  for (const [name, def] of add) if (!cols.has(name)) db.exec(`ALTER TABLE chunks ADD COLUMN ${name} TEXT NOT NULL DEFAULT ${def}`);
}

/**
 * What every search reads, kept between searches. Each search read every passage and decoded every vector from
 * the database again: at 30,000 notes a search took 9.4 s (median), most of it decoding and collecting the copies
 * (BENCHMARKS 35). Kept per vault folder, and dropped the moment the index changes: every write stamps a new change mark in
 * the index's own meta table, in this process or another, and a search compares only that mark (file times were no use:
 * SQLite folds its write-ahead file back in whenever the last connection closes). Locking drops what is kept, so no passage
 * text outlives a lock. Passages are frozen: a reader cannot change what the next search reads.
 */
interface ReadCache { key: string; chunks?: Chunk[]; vectors: Map<string, Map<string, Map<string, Float32Array>>> }
const readCaches = new Map<string, ReadCache>();
const lockHooked = new Set<string>();
/** For tests: the vault folders whose search reads are kept now. */
export function cachedIndexRoots(): string[] { return [...readCaches.keys()]; }


/** SQLite saying the file is not a readable database: damaged pages or a header that is not one. */
function isCorrupt(e: unknown): boolean {
  const x = e as { code?: unknown; message?: unknown };
  return (typeof x?.code === 'string' && /^SQLITE_(CORRUPT|NOTADB)/.test(x.code)) || /malformed|not a database/i.test(String(x?.message ?? ''));
}

/** Moves a damaged index (and its write-ahead files) to a name beside it, and returns that name. Nothing is deleted. */
function setAside(file: string): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const to = `${file}.damaged-${stamp}`;
  fs.renameSync(file, to);
  for (const ext of ['-wal', '-shm']) { try { fs.renameSync(file + ext, to + ext); } catch { /* none to move */ } }
  return path.basename(to);
}

/** Roots whose index was found damaged and replaced, with the name the damaged one was kept under, until the page says so once. */
const rebuilt = new Map<string, string>();
/** The name a damaged index of this vault was set aside under since this was last asked, or null. Said once, on the Notes page. */
export function takeIndexRebuilt(root: string): string | null {
  const key = path.resolve(ensureHome(root).root);
  const name = rebuilt.get(key) ?? null;
  rebuilt.delete(key);
  return name;
}

function openPlain(file: string): Database.Database {
  if (!fs.existsSync(file)) fs.writeFileSync(file, '', { mode: 0o600 });
  const db = new Database(file);
  try {
    // Deleted text is overwritten with zeros in its page, not just unlinked (a line the person removed
    // stayed readable in index.db, and in the sealed snapshot). Off by default in SQLite; set on every connection that writes.
    db.pragma('secure_delete = ON');
    db.pragma('journal_mode = WAL');
    db.pragma('busy_timeout = 5000');
    db.exec(SCHEMA);
    migrate(db);
    if (scrubOnce(db)) { try { db.pragma('wal_checkpoint(TRUNCATE)'); } catch { /* emptied when the last reader closes */ } }
  } catch (e) { try { db.close(); } catch { /* already closed */ } throw e; }
  return db;
}

/** The local index: chunk text, vectors and analyst notes. Lives next to the vault, owner-only. */
export class IndexStore {
  readonly db: Database.Database;
  private readonly sharedHandle: Shared | null;
  private closed = false;
  private readonly rootAbs: string;

  constructor(root?: string) {
    const p = ensureHome(root);
    this.rootAbs = path.resolve(p.root);
    if (!lockHooked.has(this.rootAbs)) { lockHooked.add(this.rootAbs); const r = this.rootAbs; onLock(r, () => { readCaches.delete(r); }); }
    if (vaultStatus(p.root).encrypted) {
      this.sharedHandle = openShared(p.root);
      this.db = this.sharedHandle.db;
      return;
    }
    this.sharedHandle = null;
    const file = path.join(p.root, 'index.db');
    try {
      this.db = openPlain(file);
    } catch (e) {
      // The index only holds what is rebuilt from the notes (search passages and analyst notes), so a damaged file is set aside whole,
      // never deleted, and a new empty one takes its place. Anything else wrong with it is not this.
      if (!isCorrupt(e)) throw e;
      const aside = setAside(file);
      this.db = openPlain(file);
      rebuilt.set(this.rootAbs, aside);
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    const s = this.sharedHandle;
    if (!s) { this.db.close(); return; }
    s.refs--;
    // Short-lived commands exit right after; save now so nothing waits on a timer.
    if (s.refs <= 0) { s.refs = 0; persist(s); }
  }

  private touch(): void {
    // A new change mark for every reader of this index, here or in another process.
    this.db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('changed', ?)").run(`${Date.now()}-${Math.random().toString(36).slice(2)}`);
    readCaches.delete(this.rootAbs);
    const s = this.sharedHandle;
    if (!s) return;
    s.dirty = true;
    if (s.timer) clearTimeout(s.timer);
    s.timer = setTimeout(() => { s.timer = null; try { persist(s); } catch { /* retried on the next change or on exit */ } }, SAVE_DELAY_MS);
    s.timer.unref?.();
  }

  /** The kept reads for this index as it is now, or a new empty set when anything changed. */
  private reads(): ReadCache {
    const mark = this.db.prepare("SELECT value FROM meta WHERE key = 'changed'").get() as { value: string } | undefined;
    const key = `${this.sharedHandle ? 'sealed' : 'plain'}|${mark?.value ?? '-'}`;
    const have = readCaches.get(this.rootAbs);
    if (have && have.key === key) return have;
    const fresh: ReadCache = { key, vectors: new Map() };
    readCaches.set(this.rootAbs, fresh);
    return fresh;
  }

  chunks(): Chunk[] {
    const c = this.reads();
    if (!c.chunks) c.chunks = this.readChunks().map(x => Object.freeze({ ...x, spans: Object.freeze(x.spans) as string[] }));
    return c.chunks;
  }

  private readChunks(): Chunk[] {
    return (this.db.prepare('SELECT * FROM chunks ORDER BY file_id, ord').all() as Array<Record<string, unknown>>).map(r => ({
      id: String(r.id), fileId: String(r.file_id), ord: Number(r.ord), heading: String(r.heading), text: String(r.text),
      hash: String(r.hash), kind: r.kind as Chunk['kind'], share: r.share as Chunk['share'], title: String(r.title), tokens: Number(r.tokens),
      silo: r.silo as Chunk['silo'], bucket: String(r.bucket), state: String(r.state), spans: parseSpans(r.spans),
    }));
  }

  /** Make the stored chunks exactly this set. Returns how many old chunks were removed. */
  replaceChunks(chunks: Chunk[]): number {
    const keep = new Set(chunks.map(c => c.id));
    const old = (this.db.prepare('SELECT id FROM chunks').all() as Array<{ id: string }>).map(r => r.id).filter(id => !keep.has(id));
    const ins = this.db.prepare(`INSERT INTO chunks (id, file_id, ord, heading, text, hash, kind, share, title, tokens, silo, bucket, state, spans)
      VALUES (@id, @fileId, @ord, @heading, @text, @hash, @kind, @share, @title, @tokens, @silo, @bucket, @state, @spansJson)
      ON CONFLICT(id) DO UPDATE SET share = excluded.share, kind = excluded.kind, title = excluded.title,
        silo = excluded.silo, bucket = excluded.bucket, state = excluded.state, spans = excluded.spans`);
    const del = this.deleters();
    this.db.transaction(() => {
      for (const id of old) for (const d of del) d.run(id);
      for (const c of chunks) ins.run({ ...c, silo: c.silo ?? 'other', bucket: c.bucket ?? 'other/misc', state: c.state ?? 'pending', spansJson: JSON.stringify(c.spans ?? []) });
    })();
    this.afterDelete(old.length);
    this.touch();
    return old.length;
  }

  private deleters() {
    return [this.db.prepare('DELETE FROM chunks WHERE id = ?'), this.db.prepare('DELETE FROM vectors WHERE chunk_id = ?'), this.db.prepare('DELETE FROM notes WHERE chunk_id = ?')];
  }

  private afterDelete(n: number): void {
    // A damaged index set aside (setAside) still holds passages of notes the person has since removed or changed. When
    // passages leave the live index (a note moved to Trash or rewritten), the set-aside copies go too, so a delete reaches them.
    if (n) dropDamagedCopies(this.rootAbs);
    // A plain vault's write-ahead file still holds the old page images until it is folded back and emptied.
    if (n && !this.sharedHandle) { try { this.db.pragma('wal_checkpoint(TRUNCATE)'); } catch { /* another reader holds it; closing the last one empties it */ } }
  }

  /** Passages whose note is not among these live notes (moved to Trash, or removed while Shrugbit was closed). */
  orphanCount(liveFileIds: Set<string>): number {
    return (this.db.prepare('SELECT file_id FROM chunks').all() as Array<{ file_id: string }>).filter(r => !liveFileIds.has(r.file_id)).length;
  }

  /**
   * Remove every passage, vector and analyst note whose note is not among these live notes, with no model (and a rebuild needs the model server).
   * Returns how many passages were removed.
   */
  pruneTo(liveFileIds: Set<string>): number {
    const gone = (this.db.prepare('SELECT id, file_id FROM chunks').all() as Array<{ id: string; file_id: string }>).filter(r => !liveFileIds.has(r.file_id)).map(r => r.id);
    if (!gone.length) return 0;
    const del = this.deleters();
    this.db.transaction(() => { for (const id of gone) for (const d of del) d.run(id); })();
    this.afterDelete(gone.length);
    this.touch();
    return gone.length;
  }

  hasVector(chunkId: string, role: string, model: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM vectors WHERE chunk_id = ? AND role = ? AND model = ?').get(chunkId, role, model);
  }

  putVectors(rows: Array<{ chunkId: string; role: string; model: string; vec: Float32Array }>): void {
    const ins = this.db.prepare('INSERT OR REPLACE INTO vectors (chunk_id, role, model, dim, vec) VALUES (?, ?, ?, ?, ?)');
    this.db.transaction(() => { for (const r of rows) ins.run(r.chunkId, r.role, r.model, r.vec.length, toBlob(r.vec)); })();
    this.touch();
  }

  /**
   * chunk id -> role -> vector, for one embedding model. Every search reads them all, so a caller names the one role it
   * uses (`only`) or the one it never uses (`not`), and the others are not read.
   */
  vectors(model: string, pick: { only?: string; not?: string } = {}): Map<string, Map<string, Float32Array>> {
    const c = this.reads();
    const k = `${model}\u0000${pick.only ?? ''}\u0000${pick.not ?? ''}`;
    let v = c.vectors.get(k);
    if (!v) { v = this.readVectors(model, pick); c.vectors.set(k, v); }
    return v;
  }

  private readVectors(model: string, pick: { only?: string; not?: string }): Map<string, Map<string, Float32Array>> {
    const out = new Map<string, Map<string, Float32Array>>();
    const rows = pick.only ? this.db.prepare('SELECT chunk_id, role, vec FROM vectors WHERE model = ? AND role = ?').all(model, pick.only)
      : pick.not ? this.db.prepare('SELECT chunk_id, role, vec FROM vectors WHERE model = ? AND role != ?').all(model, pick.not)
      : this.db.prepare('SELECT chunk_id, role, vec FROM vectors WHERE model = ?').all(model);
    for (const r of rows as Array<{ chunk_id: string; role: string; vec: Buffer }>) {
      if (!out.has(r.chunk_id)) out.set(r.chunk_id, new Map());
      out.get(r.chunk_id)!.set(r.role, fromBlob(r.vec));
    }
    return out;
  }

  /** Passages that have a plain vector but none of this role (an index made before the role existed). */
  lackingRole(role: string): number {
    return (this.db.prepare(`SELECT COUNT(DISTINCT r.chunk_id) AS n FROM vectors r JOIN chunks c ON c.id = r.chunk_id
      WHERE r.role = 'raw' AND NOT EXISTS (SELECT 1 FROM vectors b WHERE b.chunk_id = r.chunk_id AND b.model = r.model AND b.role = ?)`).get(role) as { n: number }).n;
  }

  noteIsCurrent(chunkId: string, model: string, promptVersion: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM notes WHERE chunk_id = ? AND model = ? AND prompt_version = ?').get(chunkId, model, promptVersion);
  }

  putNote(chunkId: string, note: AnalystNote): void {
    this.db.prepare('INSERT OR REPLACE INTO notes (chunk_id, model, prompt_version, json, created) VALUES (?, ?, ?, ?, ?)')
      .run(chunkId, note.model, note.promptVersion, JSON.stringify(note), new Date().toISOString());
    this.touch();
  }

  notes(): Map<string, AnalystNote> {
    const out = new Map<string, AnalystNote>();
    for (const r of this.db.prepare('SELECT chunk_id, json FROM notes').all() as Array<{ chunk_id: string; json: string }>) {
      try { out.set(r.chunk_id, JSON.parse(r.json) as AnalystNote); } catch { /* a damaged row is skipped */ }
    }
    return out;
  }

  /** The model that wrote most existing notes, so an index is not rewritten when a sibling model happens to be loaded. */
  dominantNotesModel(): string | null {
    const r = this.db.prepare('SELECT model, COUNT(*) AS n FROM notes GROUP BY model ORDER BY n DESC, model LIMIT 1').get() as { model: string } | undefined;
    return r ? r.model : null;
  }

  /** The embedding model recorded by the last completed index run. */
  indexEmbedModel(): string | null {
    const last = this.getMeta('lastReport');
    if (!last) return null;
    try { return (JSON.parse(last) as { models?: { embed?: string | null } }).models?.embed ?? null; } catch { return null; }
  }

  getMeta(key: string): string | null {
    const r = this.db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined;
    return r ? r.value : null;
  }

  setMeta(key: string, value: string): void {
    this.db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(key, value);
    this.touch();
  }
}
