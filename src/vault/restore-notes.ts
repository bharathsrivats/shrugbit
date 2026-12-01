/**
 * The notes of a restore, the stricter of the backup and the vault in use (2026-11-29, referee N1 and N1b). A note's sharing level and
 * whole-note area live in its own file, so a restore that brought the file back as it was gave a note made private since, or filed
 * Health since, to the apps that read it before. For each note of the backup, against the same note in the vault in use:
 *  - the sharing level: the stricter (private, then personal, then public; a level nobody chose counts as private); personal in the
 *    backup against public now: private, because an app may read personal notes alone (2026-11-30, referee V1);
 *  - the area the person gave the whole note: the stricter; two of the same strictness that differ, or one taken back since: private;
 *  - the section (kind): the one it has now;
 *  - in the Trash now: it comes back in the Trash;
 *  - back under another name since (the line decisions are kept by name), gone from the vault in use, or its name now another note's:
 *    private; so is a note whose text changed since while the person held or filed a line the backup does not have.
 * A vault in use that has never held a note, a decision or a reply to an app has nothing stricter to keep: the notes come back as they
 * were, and the report says so.
 * The same note is the one of that name with a line in common, else one the decisions log carried to another name, or with the same
 * words. Nothing is ever loosened. The report names notes by id only.
 */
import path from 'node:path';
import { parseDoc, serializeDoc, toContextFile, type ContextFile } from '../context/doc.js';
import { listContext, trashedNotes } from '../context/vault.js';
import { siloRank } from '../context/silo.js';
import { segment } from '../sentinel/segment.js';
import { loadState, sentinelPaths, spanKey } from '../sentinel/state.js';
import { fileInfo, listNames, readLines, vaultHeld } from '../secure/vault-fs.js';

const EXT = /\.(md|markdown|txt)$/i;
const STAMP = /^\d{4}-\d{2}-\d{2}T[\d-]+Z-/;
const LEVEL = { public: 0, personal: 1, private: 2 } as const;
const level = (f: ContextFile) => (f.shareExplicit ? f.share : 'private' as const);
const fold = (id: string) => id.normalize('NFC').toLowerCase();
const words = (body: string) => body.replace(/\s+/g, ' ').trim();
const linesOf = (body: string) => new Set(body.split('\n').map(l => words(l)).filter(l => /[\p{L}\p{N}]/u.test(l)));
const common = (a: string, b: string) => { const x = linesOf(a); for (const l of linesOf(b)) if (x.has(l)) return true; return x.size === 0 && words(a) === words(b); };
const list = (ids: string[]) => { const s = [...new Set(ids)].sort(); return s.length > 20 ? `${s.slice(0, 20).join(', ')} and ${s.length - 20} more` : s.join(', '); };
const notes = (ids: string[]) => { const n = new Set(ids).size; return `${n} ${n === 1 ? 'note' : 'notes'}`; };

/** What the vault in use says about its notes; null when it cannot be read. */
function readNotes(cur: string) {
  try {
    const live = listContext(cur);
    const t = trashedNotes(cur);
    const { state, damaged } = loadState(cur);
    // Where each note that came back under another name went.
    const carried = new Map<string, string[]>();
    for (const l of readLines(path.join(cur, 'sentinel', 'decisions.jsonl'))) {
      if (!l.includes('"carried"')) continue;
      const e = JSON.parse(l) as { type?: string; data?: { from?: unknown; to?: unknown } };
      if (e.type === 'carried' && typeof e.data?.from === 'string' && typeof e.data.to === 'string') carried.set(e.data.from, [...(carried.get(e.data.from) ?? []), e.data.to]);
    }
    // Never held a note: no note and no Trash (none that cannot be read either), no decision ever saved, nothing ever given to an app.
    const empty = ['context', 'trash'].every(d => { const n = listNames(path.join(cur, d)); return !n.damaged.length && !n.names.some(x => EXT.test(x)); });
    const p = sentinelPaths(cur);
    const never = empty && !damaged && !vaultHeld(cur, 'state') && [p.decisions, p.state, p.journal, p.egress].every(f => !fileInfo(f));
    return { never, live, trash: t.notes, unreadableTrash: t.unreadable, state, damaged, carried };
  } catch { return null; }
}

/** Merges the notes of `out` (the backup's files, as they will be written) with the vault in use. */
export function mergeNotes(out: Map<string, Buffer>, cur: string, at: string, rep: { tightened: string[]; mayLoosen: string[] }): void {
  const now = readNotes(cur);
  if (now?.never) {
    const n = [...out.keys()].filter(rel => /^context\/[^/]+$/.test(rel) && EXT.test(rel)).length;
    if (n) rep.mayLoosen.push('Notes: the Shrugbit you use now has never held a note, so the notes come back with the sharing levels and areas they had in the backup.');
    return;
  }
  const said: Record<'level' | 'split' | 'area' | 'kind' | 'unclear' | 'renamed' | 'gone' | 'edited' | 'trashed' | 'unread', string[]> = { level: [], split: [], area: [], kind: [], unclear: [], renamed: [], gone: [], edited: [], trashed: [], unread: [] };
  const liveBy = new Map((now?.live ?? []).map(f => [fold(f.id), f]));
  const group = (fs: ContextFile[], of: (f: ContextFile) => string) => { const m = new Map<string, ContextFile[]>(); for (const f of fs) { const k = of(f); m.set(k, [...(m.get(k) ?? []), f]); } return m; };
  const liveWords = group(now?.live ?? [], f => words(f.body));
  const trashWords = group(now?.trash ?? [], f => words(f.body));
  const trashBy = group(now?.trash ?? [], f => fold(f.id));
  for (const [rel, raw] of [...out]) {
    const m = /^(context|trash)\/([^/]+)$/.exec(rel);
    if (!m || !EXT.test(m[2]) || m[2].startsWith('.')) continue;
    const inTrash = m[1] === 'trash';
    const file = inTrash ? m[2].replace(STAMP, '') : m[2];
    let text: string;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(raw); } catch { continue; } // not text: no app ever reads it
    const b = toContextFile(file, text);
    let makePrivate = false;
    const matches: ContextFile[] = [];
    let trashed: ContextFile | null = null;
    if (!now) { if (!inTrash) { makePrivate = true; if (level(b) !== 'private') said.unread.push(b.id); } }
    else {
      const named = liveBy.get(fold(b.id));
      const same = named && common(b.body, named.body) ? named : undefined;
      if (named) matches.push(named);
      const trashNamed = (trashBy.get(fold(b.id)) ?? []).filter(t => common(b.body, t.body));
      if (!same) {
        // Not under its name: where the decisions log says it went, or where its words are now.
        const ids = new Set<string>();
        const walk = (id: string) => { for (const to of now.carried.get(id) ?? []) if (!ids.has(to)) { ids.add(to); walk(to); } };
        walk(b.id);
        const moved = [...now.live.filter(f => ids.has(f.id)), ...(words(b.body) ? liveWords.get(words(b.body)) ?? [] : [])];
        const bin = [...trashNamed, ...now.trash.filter(f => ids.has(f.id)), ...(words(b.body) ? trashWords.get(words(b.body)) ?? [] : [])];
        matches.push(...moved, ...bin);
        if (moved.length) { makePrivate = true; if (!inTrash && level(b) !== 'private') said.renamed.push(b.id); }
        else if (bin.length) { trashed = bin[0]; if (!trashNamed.length) makePrivate = true; }
        else if (!inTrash) { makePrivate = true; if (level(b) !== 'private') said.gone.push(b.id); }
      } else if (words(same.body) !== words(b.body)) {
        // Edited since: a line held or filed since that the backup does not have may be one of these lines in other words.
        const had = new Set(segment(b.body).map(s => spanKey(b.id, s.text)));
        const touched = now.damaged || segment(same.body).some(s => { const k = spanKey(same.id, s.text); const u = now.state.user[k]; return !had.has(k) && (!!u?.hold || !!u?.silo || !!u?.tags?.length || !!now.state.undone?.[k]); });
        if (touched) { makePrivate = true; if (level(b) !== 'private') said.edited.push(b.id); }
      }
    }
    // The stricter level, and the area the person gave the whole note.
    let share = level(b);
    let silo = b.silo, by = b.siloBy, kind = b.kind;
    const said1 = { level: false, area: false };
    for (const c of matches) {
      if (LEVEL[level(c)] > LEVEL[share]) { share = level(c); said1.level = true; }
      const bu = by === 'user' && silo ? silo : null;
      const cu = c.siloBy === 'user' && c.silo ? c.silo : null;
      if (bu === cu) {
        if (!bu && c.silo && (!silo || siloRank(c.silo) > siloRank(silo))) { silo = c.silo; by = c.siloBy; }
      } else if (cu && (!bu || siloRank(cu) > siloRank(bu))) { silo = cu; by = 'user'; said1.area = true; }
      else if (bu && cu && siloRank(bu) > siloRank(cu)) { /* the backup's is stricter */ }
      else { if (share !== 'private') said.unclear.push(b.id); makePrivate = true; }
    }
    const here = matches[0];
    if (here && here.id === b.id && here.kind !== kind) { kind = here.kind; said.kind.push(b.id); }
    // The levels do not nest: an app may be given personal notes and not public ones. Personal from the backup over public now
    // would give such an app a note it cannot read today, so neither is kept.
    if (!makePrivate && share === 'personal' && matches.some(c => level(c) === 'public')) { makePrivate = true; said1.level = false; said.split.push(b.id); }
    if (makePrivate) share = 'private';
    if (said1.level && !makePrivate) said.level.push(b.id);
    if (said1.area) said.area.push(b.id);
    let bytes = raw;
    if (share !== level(b) || silo !== b.silo || by !== b.siloBy || kind !== b.kind) {
      const doc = parseDoc(text);
      const meta: Record<string, unknown> = { ...doc.meta };
      const own = typeof meta.shrugbit === 'object' && meta.shrugbit !== null && !Array.isArray(meta.shrugbit) ? { ...(meta.shrugbit as Record<string, unknown>) } : {};
      if (share !== level(b)) { own.share = share; delete own.suggested_share; delete meta.share; }
      if (silo !== b.silo || by !== b.siloBy) { if (silo) { own.silo = silo; own.silo_by = by; } delete own.silo_reason; }
      if (kind !== b.kind) own.kind = kind;
      meta.shrugbit = own;
      bytes = Buffer.from(serializeDoc(meta, doc.body), 'utf8');
    }
    if (trashed && !inTrash) {
      out.delete(rel);
      let to = `trash/${at.replace(/[:.]/g, '-')}-${file}`;
      for (let i = 2; out.has(to); i++) to = `trash/${at.replace(/[:.]/g, '-')}-${file.replace(EXT, `-${i}$&`)}`;
      out.set(to, bytes);
      said.trashed.push(b.id);
    } else if (bytes !== raw) out.set(rel, bytes);
  }
  const say = (k: keyof typeof said, f: (n: string, l: string, one: boolean) => string) => { if (said[k].length) rep.tightened.push(f(notes(said[k]), list(said[k]), new Set(said[k]).size === 1)); };
  say('level', (n, l, one) => `${n} ${one ? 'keeps' : 'keep'} the stricter sharing level set since the backup: ${l}.`);
  say('split', (n, l, one) => `${n} marked personal in the backup and public now ${one ? 'comes' : 'come'} back private until you choose: ${l}.`);
  say('area', (n, l, one) => `${n} ${one ? 'keeps' : 'keep'} the area you gave the whole note since the backup: ${l}.`);
  say('kind', (n, l, one) => `${n} ${one ? 'stays' : 'stay'} in the section ${one ? 'it is' : 'they are'} in now: ${l}.`);
  say('trashed', (n, l, one) => `${n} in the Trash now ${one ? 'comes' : 'come'} back in the Trash: ${l}.`);
  say('unclear', (n, l, one) => `${n} whose area differs between the backup and now, or was taken back since, ${one ? 'comes' : 'come'} back private until you choose: ${l}.`);
  say('renamed', (n, l, one) => `${n} now under another name ${one ? 'comes' : 'come'} back private under the old one: ${l}.`);
  say('gone', (n, l, one) => `${n} not in the Shrugbit you use now ${one ? 'comes' : 'come'} back private until you choose: ${l}.`);
  say('edited', (n, l, one) => `${n} edited since, with a line you held or filed since, ${one ? 'comes' : 'come'} back private until you choose: ${l}.`);
  say('unread', (n, l, one) => `The notes you use now could not be read, so ${n} ${one ? 'comes' : 'come'} back private until you choose: ${l}.`);
  if (now?.unreadableTrash) rep.mayLoosen.push(`Trash: ${now.unreadableTrash} ${now.unreadableTrash === 1 ? 'note' : 'notes'} in the Trash you use now could not be read, so a note from the backup may be one of them.`);
}
