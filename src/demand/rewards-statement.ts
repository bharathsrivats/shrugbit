/**
 * The data-dividend statement and its offline check (experimental, simulated), 2026-11-27. A statement is one local file the person saves:
 * the receipts by month, app and credits (simulated), the receipts themselves, and a signature with the ledger's own receipt key.
 * `shrugbit rewards verify <file>` checks a statement or a ledger export with nothing but the file: no vault, no network.
 * Simulated only: no money moves, Shrugbit holds no balance, nothing is paid out. A receipt holds no value of the person's.
 */
import path from 'node:path';
import { ed25519 } from '@noble/curves/ed25519.js';
import { homePaths } from '../home.js';
import { canonical, entryDigest, GENESIS, readChain, type ChainEntry } from '../sentinel/chain.js';
import { checkLedger, LEDGER_FILE, receiptSigner, signatureOk, UNIT, verifyReceipt, type Receipt } from './rewards-ledger.js';
import { agentRewardsOn, SIMULATED_NOTE } from './rewards-setting.js';

export const STATEMENT_FORMAT = 'shrugbit-rewards-statement-v1';
export const LEDGER_FORMAT = 'shrugbit-rewards-ledger-v1';

export interface Line { requests: number; answered: number; refused: number; credits: number }
export interface Month extends Line { month: string; apps: Array<Line & { app: string }> }
export interface StatementBody { experimental: true; note: string; unit: string; made: string; receipts: number; head: string; totalCredits: number; months: Month[]; /** Names for connected apps, as this computer knew them when the statement was made. */ names: Record<string, string> }
export interface Statement { format: typeof STATEMENT_FORMAT; body: StatementBody; signer: string; sig: string; entries: Array<ChainEntry<Receipt>> }

const zero = (): Line => ({ requests: 0, answered: 0, refused: 0, credits: 0 });
const add = (l: Line, r: Receipt) => { l.requests++; if (r.decision === 'answered') l.answered++; else l.refused++; l.credits += r.price; };

/** Receipts by month (UTC) and by app, oldest month first. */
export function monthsOf(receipts: Receipt[]): Month[] {
  const months = new Map<string, { total: Line; apps: Map<string, Line> }>();
  for (const r of receipts) {
    const k = r.at.slice(0, 7);
    const m = months.get(k) ?? { total: zero(), apps: new Map<string, Line>() };
    const a = m.apps.get(r.asker) ?? zero();
    add(m.total, r); add(a, r);
    m.apps.set(r.asker, a); months.set(k, m);
  }
  return [...months.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([month, m]) => ({ month, ...m.total, apps: [...m.apps.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([app, l]) => ({ app, ...l })) }));
}

const bytes = (b: StatementBody) => new TextEncoder().encode(canonical([STATEMENT_FORMAT, b]));

/** The ledger's entries, only when the whole ledger checks out. Throws a plain sentence otherwise. */
function goodEntries(root: string | undefined): { entries: Array<ChainEntry<Receipt>>; signer: string } {
  if (!agentRewardsOn(root)) throw new Error('Agent-priced requests (experimental, simulated) is off, so there is no statement to make.');
  const c = checkLedger(root);
  if (!c.ok) throw new Error('The rewards ledger on this computer cannot be checked, so no statement is made.');
  const chain = readChain<Receipt>(path.join(homePaths(root).root, LEDGER_FILE));
  if (!c.signer || !chain.entries.length) throw new Error('There are no receipts yet, so there is no statement to make.');
  return { entries: chain.entries, signer: c.signer };
}

export function makeStatement(root: string | undefined, names: Record<string, string> = {}, now = new Date()): Statement {
  const { entries, signer } = goodEntries(root);
  const rs = entries.map(e => e.data);
  const used = new Set(rs.map(r => r.asker));
  const body: StatementBody = { experimental: true, note: SIMULATED_NOTE, unit: UNIT, made: now.toISOString(), receipts: rs.length, head: entries.at(-1)!.h, totalCredits: rs.reduce((n, r) => n + r.price, 0), months: monthsOf(rs), names: Object.fromEntries(Object.entries(names).filter(([k]) => used.has(k))) };
  const s = receiptSigner(root);
  if (!s || s.pub !== signer) throw new Error('The receipt key does not match the ledger, so no statement is made.');
  const statement: Statement = { format: STATEMENT_FORMAT, body, signer, sig: s.sign(bytes(body)), entries };
  // Never hand out a file this program's own check refuses.
  const v = checkExport(JSON.stringify(statement));
  if (!v.ok) throw new Error(`The statement did not pass its own check: ${v.problems[0]}`);
  return statement;
}

export function ledgerExport(root: string | undefined): { format: typeof LEDGER_FORMAT; entries: Array<ChainEntry<Receipt>> } {
  const out = { format: LEDGER_FORMAT as typeof LEDGER_FORMAT, entries: goodEntries(root).entries };
  const v = checkExport(JSON.stringify(out));
  if (!v.ok) throw new Error(`The export did not pass its own check: ${v.problems[0]}`);
  return out;
}

export interface Verdict { ok: boolean; kind: 'statement' | 'ledger' | 'unknown'; problems: string[]; receipts: number; credits: number; signer: string | null; months: Month[] }

/** Checks the text of a statement, a ledger export, or a ledger file's lines. Pure: reads nothing else, writes nothing. */
export function checkExport(text: string): Verdict {
  const out: Verdict = { ok: false, kind: 'unknown', problems: [], receipts: 0, credits: 0, signer: null, months: [] };
  const bad = (why: string) => { out.problems.push(why); return out; };
  try {
    let doc: any;
    try { doc = JSON.parse(text); } catch {
      try { doc = { format: LEDGER_FORMAT, entries: text.split('\n').filter(l => l.trim()).map(l => JSON.parse(l)) }; } catch { return bad('This file cannot be read as a statement or a ledger export (a sealed ledger file from an encrypted vault must be exported from the page first).'); }
    }
    if (doc && doc.seq === 1 && doc.type === 'receipt') doc = { format: LEDGER_FORMAT, entries: [doc] };
    if (doc?.format !== STATEMENT_FORMAT && doc?.format !== LEDGER_FORMAT) return bad('This is not a Shrugbit rewards statement or ledger export.');
    out.kind = doc.format === STATEMENT_FORMAT ? 'statement' : 'ledger';
    const entries = doc.entries as Array<ChainEntry<Receipt>>;
    if (!Array.isArray(entries) || !entries.length) return bad('There are no receipts in this file.');
    const signer = out.kind === 'statement' ? doc.signer : entries[0]?.data?.signer;
    if (typeof signer !== 'string' || !/^[0-9a-f]{64}$/.test(signer)) return bad('The signing key in this file is missing or malformed.');
    out.signer = signer;
    let prev = GENESIS;
    const seen = new Set<string>();
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      if (!e || e.seq !== i + 1 || e.prev !== prev) return bad(`Chain: receipt ${i + 1} is missing, out of order, or does not follow the one before it.`);
      if (entryDigest(e) !== e.h) return bad(`Chain: receipt ${i + 1} was changed after it was written.`);
      if (e.type !== 'receipt' || !signatureOk(e.data, signer)) return bad(`Signature: receipt ${i + 1} does not carry a valid signature from this file's key.`);
      if (!verifyReceipt(e.data, signer)) return bad(`Price: receipt ${i + 1} charges more than was offered, or its price does not follow from the rules it records.`);
      // The chain is not signed, so a copied receipt could be chained in again: the same signed receipt twice is counted never.
      if (seen.has(e.data.sig)) return bad(`Replay: receipt ${i + 1} is a copy of an earlier one in this file.`);
      seen.add(e.data.sig);
      prev = e.h;
    }
    const rs = entries.map(e => e.data);
    out.receipts = rs.length;
    out.credits = rs.reduce((n, r) => n + r.price, 0);
    out.months = monthsOf(rs);
    if (out.kind === 'statement') {
      const b = doc.body as StatementBody;
      if (!b || typeof doc.sig !== 'string' || !/^[0-9a-f]{128}$/.test(doc.sig) || !ed25519.verify(Buffer.from(doc.sig, 'hex'), bytes(b), Buffer.from(signer, 'hex'), { zip215: false })) return bad('Signature: the statement was changed after it was signed, or was not signed by this key.');
      if (b.unit !== UNIT || b.receipts !== rs.length || b.head !== prev) return bad('Totals: the statement does not cover exactly the receipts in the file.');
      if (b.totalCredits !== out.credits || canonical(b.months) !== canonical(out.months)) return bad('Totals: the statement\'s sums by month and app do not match its receipts.');
    }
    out.ok = true;
    return out;
  } catch {
    return bad('This file is damaged and cannot be checked.');
  }
}

/** The verdict in plain words, saying what the check proves and what it does not. */
export function verdictText(v: Verdict): string {
  if (!v.ok) return [`FAILED: ${v.problems[0] ?? 'the file could not be checked'}`, 'Do not rely on any number in this file.', SIMULATED_NOTE].join('\n');
  return [
    `PASSED: ${v.kind === 'statement' ? 'data-dividend statement' : 'ledger export'} (experimental). ${SIMULATED_NOTE}`,
    `Receipts: ${v.receipts}. Total: ${v.credits} ${UNIT}.`,
    ...v.months.map(m => `  ${m.month}: ${m.requests} requests, ${m.answered} answered, ${m.refused} refused, ${m.credits} credits (simulated)`),
    `Signing key: ${v.signer}`,
    '',
    'This proves:',
    '  - the receipts in the file are in one unbroken chain, from the first one;',
    '  - each receipt is signed by the key above, and none was changed since;',
    '  - no receipt appears twice;',
    '  - each price that records its pricing rules follows from them and is not above the offer the receipt records;',
    v.kind === 'statement' ? '  - the same key signed the statement, and its sums match its receipts.' : '  - the totals above were added up here from those receipts.',
    'It does not prove:',
    '  - whose key that is: anyone can make a key and a file that passes. Compare the key with one you already know to be yours;',
    '  - that nothing was left out: receipts cut from the end, or a whole second ledger, do not show in one file;',
    '  - that a question was really asked, that a time is true, or that anyone agreed to a price or owes anything;',
    '  - app names in a statement, which are labels the computer that made it chose.',
  ].join('\n');
}
