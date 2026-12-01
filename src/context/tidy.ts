/**
 * Tidy up: notes that make the vault bigger without making it more useful to the person's apps, offered to the person, who
 * decides each one ("Move to Trash", which can be undone, or "Keep", which is remembered for that exact text). Nothing is
 * removed automatically. A vault that keeps growing with copies and spent one-offs crowds the context apps read and the
 * passages a search returns (2026-10-03).
 *
 * Each kind on purpose cautious, since a note wrongly offered costs the person a look but a note wrongly removed costs them
 * a fact. Version 1 (only exact copies, notes made only of tasks, and notes the rules dropped) found none of 39 clutter
 * notes in a blind person's 110 (2026-10-03): real copies are lightly edited, real one-offs mix the plan with ordinary
 * lines, and real noise is receipts, tickets and forwarded chains. Now:
 *  - copy: says the same as another note (the near-duplicate test apps' context uses), or almost every one of its words
 *    (four in five, eight words or more) is in one note of similar length. The shorter, or older, copy is offered.
 *  - past one-off: an everyday note older than 60 days about one particular day (named in its title or first line, "Sat
 *    12 April", "by 28 May") with signs of a plan (a time of day, booking, bringing, ordering, tickets), or made only of
 *    tasks, dated plans and passing situations; never one with anything that comes back ("every Thursday") or lasts (a
 *    preference, a birthday, an anniversary: dates that matter every year are never offered).
 *  - receipt or ticket: four lines or more, most of them amounts, totals, card or booking lines.
 *  - chain or spam: "share this with all your contacts", "copy and paste", "you have won", in several languages.
 *  - nothing kept: every line was dropped by the fixed rules as holding no lasting information, or the note is only a
 *    placeholder ("test", "asdf", "untitled").
 * Superseded facts (an old address beside a new one) need the meaning of both notes and are not offered.
 */
import crypto from 'node:crypto';
import path from 'node:path';
import { ensureHome } from '../home.js';
import { readTextIfExists, writeText } from '../secure/vault-fs.js';
import { analyzeVault, type FileAnalysis } from '../sentinel/analyze.js';
import { DURABLE_CUE, notLasting } from '../distill/distill.js';
import { COMES_BACK, ONE_DAY, taskLike } from '../profile/from-notes.js';
import { DuplicateIndex, normalize, tokenSet } from './compose.js';

export type TidyKind = 'copy' | 'past one-off' | 'receipt or ticket' | 'chain or spam' | 'nothing kept';
export interface TidyItem { id: string; title: string; kind: TidyKind; why: string; created: string; key: string }

export const ONE_OFF_DAYS = 60;
const EVERYDAY = new Set(['note', 'memory']);
/** Signs of a plan for that day: a time, a booking, something to bring, order, post or pick up, tickets, a party. */
const PLAN = /\b\d{1,2}[:.]\d{2}\b|\b(?:book(?:ed|ing)?|bring|order(?:ed)?|post(?:ed)?|pick(?:ed)? up|collect|deliver(?:y|ed)?|tickets?|flight|train|ferry|party|appointment|reservation|check-?in|meet(?:ing)? at|remember to|don'?t forget|deadline|due)\b/i;
/** Dates that matter every year. */
const ANNUAL = /\b(?:birthdays?|bday|anniversar(?:y|ies)|born|name ?day)\b/i;
/** A line of a till receipt, a booking or a ticket. */
const AMOUNT = /(?:[$£€¥₹]|\b(?:kr|dkk|sek|nok|eur|usd|gbp|chf|pln|zł|zar|jpy|inr)\.?)\s?\d|\d+[.,]\d{2}\b(?!\s*%)/i;
const RECEIPT_WORD = /\b(?:total|subtotal|sum|vat|tax|moms|mwst|iva|tva|change|cash|card|visa|mastercard|dankort|receipt|kvittering|quittung|ricevuta|recibo|invoice|order (?:no|number)|booking (?:ref|reference|no)|confirmation|pnr|boarding|gate|seat|flight|departs?|arrives?|platform|coach|ticket|parking)\b/i;
/** Forwarded chains, hoaxes and scam text. */
const CHAIN = /\b(?:forward this|share (?:this )?with (?:all )?(?:your|ur) (?:friends|contacts)|copy and paste|send (?:this )?to \d+ (?:people|friends)|you have (?:been selected|won)|claim your (?:prize|reward)|verify your account|del (?:dette )?med alle|kopi[eé]r denne|teile (?:das|dies) mit allen|reenv[ií]a|comparte (?:esto )?con todos|partage(?:z)? avec tous|condividi con tutti|udostępnij wszystkim)\b/i;
/** A placeholder, not a note. */
const PLACEHOLDER = /^(?:test(?:ing)?(?: note)?|asdf\w*|qwerty\w*|untitled|new note|placeholder|lorem ipsum.*|x+|\.+|-+|hello world)$/i;

const keepFile = (root?: string) => path.join(ensureHome(root).root, 'tidy-keep.json');
/** A note's "Keep" holds for this exact text: an edited note is judged again. */
const keyOf = (a: FileAnalysis) => `${a.file.id}:${crypto.createHash('sha256').update(a.file.body).digest('hex').slice(0, 16)}`;

function kept(root?: string): Set<string> {
  try { return new Set((JSON.parse(readTextIfExists(keepFile(root)) ?? '{}') as { keys?: string[] }).keys ?? []); } catch { return new Set(); }
}

/** Remember the person's "Keep" for these notes (by the keys tidySuggestions gave them). */
export function keepNotes(keys: string[], root?: string): number {
  const all = kept(root);
  for (const k of keys) if (typeof k === 'string' && /^[\w.-]{1,200}:[0-9a-f]{16}$/.test(k)) all.add(k);
  writeText(keepFile(root), JSON.stringify({ v: 1, keys: [...all].slice(-20_000) }));
  return all.size;
}

const lines = (a: FileAnalysis) => a.spans.filter(s => s.unit !== 'heading' && s.text.trim());
const day = (iso: string | undefined) => (iso && !Number.isNaN(Date.parse(iso)) ? iso.slice(0, 10) : '');

export function tidySuggestions(root?: string, now = new Date()): { items: TidyItem[]; notes: number } {
  const files = analyzeVault(root);
  const keep = kept(root);
  const out: TidyItem[] = [];
  const offered = new Set<string>();
  const add = (a: FileAnalysis, kind: TidyKind, why: string) => {
    const key = keyOf(a);
    if (keep.has(key) || offered.has(a.file.id)) return;
    offered.add(a.file.id);
    out.push({ id: a.file.id, title: a.file.title, kind, why, created: day(a.file.created), key });
  };

  // Copies: the longest wording of each is kept (the newer of two equal ones); every other is offered against it.
  const items = files.filter(a => a.file.body.trim()).map(a => { const norm = normalize(a.file.body); return { a, norm, set: tokenSet(norm) }; })
    .sort((x, y) => y.set.size - x.set.size || (Date.parse(y.a.file.created ?? '') || 0) - (Date.parse(x.a.file.created ?? '') || 0) || x.a.file.id.localeCompare(y.a.file.id));
  const distinct = new DuplicateIndex<{ a: FileAnalysis; norm: string; set: Set<string> }>(items);
  // Every word of a shorter note inside one longer note: found through the shorter note's rarest word.
  const df = new Map<string, number>();
  for (const it of items) for (const w of it.set) df.set(w, (df.get(w) ?? 0) + 1);
  const holding = new Map<string, number[]>();
  const keptItems: typeof items = [];
  // Every word of a shorter note inside one longer note; or, for notes of eight words or more, four in five of them inside
  // one of similar length (at most two and a half times as long): a copy edited a little. Found through the rarest words.
  const inside = (it: (typeof items)[number]): { k: (typeof items)[number]; all: boolean } | undefined => {
    if (it.set.size < 5) return undefined;
    // Four in five words shared means one of its n - ceil(4n/5) + 1 rarest words is in the other note: three were not enough
    // when the copy's rarest words were the ones added to it (a Japanese shopping list with "キッチンペーパー" added, 2026-10-04).
    const probe = Math.max(3, it.set.size - Math.ceil((it.set.size * 4) / 5) + 1);
    const rare = [...it.set].sort((x, y) => (df.get(x) ?? 0) - (df.get(y) ?? 0) || x.localeCompare(y)).slice(0, probe);
    const seen = new Set<number>();
    for (const w of rare) for (const i of holding.get(w) ?? []) {
      if (seen.has(i)) continue;
      seen.add(i);
      const k = keptItems[i];
      const shared = [...it.set].filter(w2 => k.set.has(w2)).length;
      if (shared === it.set.size && k.set.size > it.set.size) return { k, all: true };
      if (it.set.size >= 8 && shared * 5 >= it.set.size * 4 && k.set.size * 2 <= it.set.size * 5) return { k, all: false };
    }
    return undefined;
  };
  const when = (k: FileAnalysis['file']) => (day(k.created) ? ` (${day(k.created)})` : '');
  for (const item of items) {
    const i = distinct.find(item);
    if (i !== -1) { const k = distinct.kept[i].a.file; add(item.a, 'copy', `Says the same as "${k.title}"${when(k)}, which stays.`); continue; }
    const big = inside(item);
    if (big) { add(item.a, 'copy', `${big.all ? 'Everything' : 'Almost everything'} in it is also in "${big.k.a.file.title}"${when(big.k.a.file)}, which stays.`); continue; }
    distinct.push(item);
    keptItems.push(item);
    for (const w of item.set) { const l = holding.get(w) ?? []; l.push(keptItems.length - 1); holding.set(w, l); }
  }

  const cutoff = now.getTime() - ONE_OFF_DAYS * 86_400_000;
  for (const a of files) {
    if (!EVERYDAY.has(a.file.kind)) continue;
    const ls = lines(a);
    if (!ls.length) continue;
    const texts = [a.file.title, ...ls.map(s => s.text)];
    if (ls.every(s => s.state === 'dropped') || ls.every(s => PLACEHOLDER.test(s.text.trim().replace(/[!?.:]+$/, '')))) { add(a, 'nothing kept', 'Nothing in it holds lasting information.'); continue; }
    if (texts.some(t => CHAIN.test(t))) { add(a, 'chain or spam', 'Reads like a forwarded chain message, a hoax or spam.'); continue; }
    if (ls.length >= 4 && ls.filter(s => AMOUNT.test(s.text) || RECEIPT_WORD.test(s.text)).length * 2 > ls.length) {
      add(a, 'receipt or ticket', 'Reads like a receipt, a booking or a ticket. Keep it if you need it for a refund or a warranty.');
      continue;
    }
    const created = Date.parse(a.file.created ?? '');
    if (Number.isNaN(created) || created > cutoff) continue;
    // About one particular day: named in the title or the first line, with signs of a plan, and nothing that recurs or lasts.
    // Notes made only of tasks, dated plans or passing situations count too, as in version 1.
    if (texts.some(t => ANNUAL.test(t) || COMES_BACK.test(t) || DURABLE_CUE.test(t))) continue;
    const aboutOneDay = [a.file.title, ls[0].text].some(t => ONE_DAY.test(t)) && texts.some(t => PLAN.test(t));
    if (aboutOneDay || ls.every(s => taskLike(a, s) || notLasting(s.text))) add(a, 'past one-off', `From ${day(a.file.created)}: a plan for one particular day, now past, with nothing lasting in it.`);
  }
  const order: TidyKind[] = ['copy', 'past one-off', 'receipt or ticket', 'chain or spam', 'nothing kept'];
  return { items: out.sort((x, y) => order.indexOf(x.kind) - order.indexOf(y.kind) || x.created.localeCompare(y.created)), notes: files.length };
}
