/**
 * Verify: an app asks a yes-or-no question about you and receives a zero-knowledge proof of the
 * answer, never the value. This module is the shared format and the app's side (the "relying party"):
 * pure functions, no access to anyone's vault. PROOF OF CONCEPT, NOT AUDITED.
 *
 * What a proof gives an app:
 *  - attested facts ("age 21 or older", "balance at least $2,000", "region is US or CA"): an issuer
 *    signed a commitment to the value; the proof shows the committed value meets the condition;
 *  - self-asserted facts ("budget at least $500"): only that you committed to it, labelled as such;
 *  - sign-in: a pseudonym unique to this app, with proof you hold its key. Two apps cannot link you.
 * Every proof is bound to one request (app, nonce, pseudonym, statement), so it cannot be replayed
 * elsewhere, and each issuer credential is single-use, so two presentations cannot be linked by it.
 */
import { ed25519 } from '@noble/curves/ed25519.js';
import { canonical, sha256 } from '../sentinel/canon.js';
import {
  attributeScalar, hexToPoint, verifyAtLeast, verifyAtMost, verifyOneOf, verifySignature,
  type AtLeastProof, type AtMostProof, type OneOfProof, type Signature,
} from '../market/zk.js';

export type Attr = 'birth_date' | 'birth_year' | 'balance_usd' | 'region' | 'budget_usd';

export type Statement =
  | { type: 'signin' }
  | { type: 'atLeast'; attr: 'balance_usd' | 'budget_usd'; min: number }
  /** birth_date: born on or before a day, written as the number YYYYMMDD. birth_year: the year only (credentials from before 2026-10-09). */
  | { type: 'atMost'; attr: 'birth_date' | 'birth_year'; max: number }
  | { type: 'inSet'; attr: 'region'; set: string[] }
  /**
   * A yes-or-no question about an Iron Chest item the person opened to questions, by the name they gave it ("annual income").
   * Self-asserted: the proof shows only that the person's Shrugbit answered yes about a value it committed to for this answer. The app
   * cannot check that value against anything the person keeps, and no one checked it: it is the person's word, proven to be one answer.
   */
  | { type: 'chest'; ask: string; op: 'atLeast' | 'atMost' | 'inSet'; min?: number; max?: number; set?: string[] };

/** Numbers in chest questions: whole numbers below 2^40 (about 1.1 trillion). */
export const CHEST_BITS = 40;
/** How a chest answer compares text: case, accents and spacing do not matter. */
export const chestText = (s: string) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
export const chestScalarName = (ask: string) => `chest:${chestText(ask)}`;

export const ATTR_LABEL: Record<Attr, string> = {
  birth_date: 'date of birth', birth_year: 'year of birth', balance_usd: 'bank balance (USD)', region: 'region', budget_usd: 'shopping budget (USD)',
};
/** Which facts need an issuer. A budget is yours to state; everything else must be attested. */
export const ATTESTED: Record<Attr, boolean> = { birth_date: true, birth_year: true, balance_usd: true, region: true, budget_usd: false };
/** birth_date: the gap between two YYYYMMDD numbers from 1900 to 2100 is below 2^21. */
export const RANGE_BITS: Record<Attr, number> = { birth_date: 21, birth_year: 8, balance_usd: 24, region: 0, budget_usd: 24 };

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const daysIn = (y: number, m: number) => [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
/** A real calendar day from 1900 to 2100, written as YYYYMMDD. */
export function validYmd(n: unknown): n is number {
  if (!Number.isSafeInteger(n)) return false;
  const y = Math.floor((n as number) / 10000), m = Math.floor(((n as number) % 10000) / 100), d = (n as number) % 100;
  return y >= 1900 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= daysIn(y, m);
}
export const ymd = (d: Date) => d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate();
const ymdText = (n: number) => `${n % 100} ${MONTHS[Math.floor((n % 10000) / 100) - 1]} ${Math.floor(n / 10000)}`;

/**
 * The question an app asks to know a person is at least `years` old today: born on or before this day `years` ago. Until
 * 2026-10-09 the demo shop asked for the year only ("born in 2005 or earlier" for 21 in 2026), which a person who turns 21
 * in December passed in October. Someone born on 29 February is that age on 1 March in a year without one.
 * "Today" is the date in the earliest time zone (UTC-12), so nobody anywhere passes before their own birthday: with the UTC
 * date, at 7 pm in California a person turning 21 tomorrow already passed (seen in the demo walk, 2026-10-20). Someone far to
 * the east may wait up to a day after theirs.
 */
export function ageAtLeast(years: number, now = new Date()): Statement {
  const today = new Date(now.getTime() - 12 * 3_600_000);
  const y = today.getUTCFullYear() - years, m = today.getUTCMonth() + 1;
  const d = Math.min(today.getUTCDate(), daysIn(y, m));
  return { type: 'atMost', attr: 'birth_date', max: y * 10000 + m * 100 + d };
}

/**
 * When a credential an issuer signs expires: the first day of a month, at midnight UTC, `months` ahead. Every credential
 * issued in the same month carries the same expiry, so it tells an app no more than that month. Until 2026-10-09 the demo
 * issuers wrote the issuing moment to the millisecond, the same on every credential of a batch, so two apps comparing
 * notes could tell the answers came from one person, against the single-use credentials meant to prevent it.
 */
export function credentialExpires(now: Date, months: number): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + months + 1, 1)).toISOString();
}

export function statementKey(s: Statement): string {
  switch (s.type) {
    case 'signin': return 'signin';
    case 'atLeast': return `atLeast:${s.attr}:${s.min}`;
    case 'atMost': return `atMost:${s.attr}:${s.max}`;
    case 'inSet': return `inSet:${s.attr}:${[...s.set].map(x => x.toUpperCase()).sort().join(',')}`;
    case 'chest': return `chest:${chestText(s.ask)}:${s.op}:${s.op === 'inSet' ? [...(s.set ?? [])].map(chestText).sort().join('|') : s.op === 'atLeast' ? s.min : s.max}`;
  }
}

/** Plain words for a consent card. */
export function describe(s: Statement, now: Date = new Date()): string {
  const year = now.getUTCFullYear();
  switch (s.type) {
    case 'signin': return 'Sign in (a private name that only this app sees)';
    case 'atLeast': return s.attr === 'balance_usd' ? `Bank balance is at least $${s.min.toLocaleString('en-US')}` : `Shopping budget is at least $${s.min.toLocaleString('en-US')}`;
    case 'atMost': {
      if (s.attr === 'birth_year') return `Born in ${s.max} or earlier`;
      const today = ymd(now);
      const age = Math.floor(today / 10000) - Math.floor(s.max / 10000) - (today % 10000 < s.max % 10000 ? 1 : 0);
      return `Age is ${age} or older (born on or before ${ymdText(s.max)})`;
    }
    case 'inSet': return `Region is one of ${s.set.join(', ')}`;
    case 'chest': return s.op === 'inSet' ? `Your ${s.ask} is one of: ${(s.set ?? []).join(', ')}` : s.op === 'atLeast' ? `Your ${s.ask} is at least ${(s.min ?? 0).toLocaleString('en-US')}` : `Your ${s.ask} is at most ${(s.max ?? 0).toLocaleString('en-US')}`;
  }
}

export function validStatement(x: unknown): x is Statement {
  const s = x as Statement;
  if (!s || typeof s !== 'object') return false;
  if (s.type === 'signin') return true;
  if (s.type === 'atLeast') return (s.attr === 'balance_usd' || s.attr === 'budget_usd') && Number.isSafeInteger(s.min) && s.min >= 0 && s.min < 2 ** 24;
  if (s.type === 'atMost') return s.attr === 'birth_date' ? validYmd(s.max) : s.attr === 'birth_year' && Number.isSafeInteger(s.max) && s.max >= 1900 && s.max <= 2100;
  if (s.type === 'inSet') return s.attr === 'region' && Array.isArray(s.set) && s.set.length >= 1 && s.set.length <= 32 && s.set.every(r => typeof r === 'string' && /^[A-Z]{2}$/.test(r));
  if (s.type === 'chest') {
    if (typeof s.ask !== 'string' || !s.ask.trim() || s.ask.length > 40) return false;
    const n = (x: unknown) => Number.isSafeInteger(x) && (x as number) >= 0 && (x as number) < 2 ** CHEST_BITS;
    if (s.op === 'atLeast') return n(s.min);
    if (s.op === 'atMost') return n(s.max);
    // At most 8 candidates a question: with the monthly limit (12 at most) an app can test at most 96 guesses a month, each paid for and approved.
    if (s.op === 'inSet') return Array.isArray(s.set) && s.set.length >= 1 && s.set.length <= 8 && s.set.every(x => typeof x === 'string' && x.trim().length > 0 && x.length <= 80);
  }
  return false;
}

export interface RequestBody {
  v: 1;
  rp: { id: string; name: string; key: string };
  nonce: string;
  statements: Statement[];
  purpose: string;
  /** Accepted and ignored since 2026-10-27: a site once offered cents for an answer. It sits inside the signature, so old requesters still send it; nothing is paid or shown. */
  offerCents?: number;
  /**
   * What the asker gives the person for a yes (2026-11-05; value back to the person when an AI app asks): its own words
   * and a code for its own service, kept in the person's wallet only if they allow. Shrugbit moves no money and holds no balance;
   * the asker honours the code itself. It never changes the question, the budget or a standing answer.
   */
  thanks?: Thanks;
  /**
   * Agent-priced requests (experimental, simulated; 2026-11-23, src/demand/rewards-ledger.ts): what the asker says it would give the
   * person for this question, in credits (simulated), whether it is answered or refused. Inside the signature, so it is part of the
   * request's hash. Ignored unless the person turned the experiment on; never money, never paid out, never a balance.
   */
  priceCredits?: number;
  callback?: string;
  expires: string;
}
export interface Thanks { what: string; code: string; until?: string }
export interface VerifyRequest extends RequestBody { sig: string }

/** A thanks as an asker may write it: plain words with no link or address, a plain code, an end within about a year. */
export function thanksProblem(t: unknown, now = new Date()): string | null {
  if (t === undefined) return null;
  const x = t as Thanks;
  if (!x || typeof x !== 'object' || typeof x.what !== 'string' || typeof x.code !== 'string') return 'a thanks needs words and a code';
  const what = x.what.trim();
  if (what.length < 3 || what.length > 80) return 'a thanks is 3 to 80 characters';
  // Words on the person's own consent card: no link, address or markup an asker could use to send them somewhere.
  if (/[\u0000-\u001f\u007f<>]|:\/\/|\bwww\.|@|\.(?:com|net|org|io|app|link|ly|co)\b/i.test(what)) return 'a thanks is plain words, with no link or address';
  if (!/^[A-Za-z0-9._-]{1,120}$/.test(x.code)) return 'a thanks code is 1 to 120 letters, digits, dots, dashes or underscores';
  if (x.until !== undefined) {
    const u = typeof x.until === 'string' ? Date.parse(x.until) : NaN;
    if (!Number.isFinite(u) || u <= now.getTime() || u - now.getTime() > 400 * 86_400_000) return 'a thanks ends within about a year';
  }
  const extra = Object.keys(x).filter(k => !['what', 'code', 'until'].includes(k));
  return extra.length ? 'a thanks holds only words, a code and an end' : null;
}

export interface Credential { attr: Attr; commitment: string; issuer: string; issuerName: string; expires: string; sig: Signature }

export interface Presentation {
  statement: Statement;
  selfAsserted: boolean;
  credential?: Credential;
  proof?: AtLeastProof | AtMostProof | OneOfProof;
  commitment?: string;
}

export interface VerifyResponse {
  v: 1;
  requestHash: string;
  pseudonym: string;
  pop: Signature;
  presentations: Presentation[];
  created: string;
}

const te = new TextEncoder();
const hex = (u: Uint8Array) => Buffer.from(u).toString('hex');
const unhex = (h: string) => new Uint8Array(Buffer.from(h, 'hex'));

export function requestHash(r: RequestBody): string {
  const { ...body } = r as RequestBody & { sig?: string };
  delete (body as { sig?: string }).sig;
  return sha256(canonical(body));
}

export const credentialMessage = (c: Omit<Credential, 'sig'>) => ['shrugbit-credential-v1', c.attr, c.commitment, c.issuer, c.issuerName, c.expires];
export const proofContext = (req: RequestBody, pseudonym: string, s: Statement) => ['shrugbit-verify-v1', req.rp.id, req.nonce, pseudonym, statementKey(s)];

/** App side: make a signed request. The key pair identifies the app; the Shrugbit user pins it on first use. */
export function createRequest(opts: {
  rpId: string; rpName: string; secretKeyHex: string; statements: Statement[]; purpose: string; offerCents?: number; thanks?: Thanks; priceCredits?: number; callback?: string; ttlSeconds?: number; now?: Date; nonce?: string;
}): VerifyRequest {
  const sk = unhex(opts.secretKeyHex);
  const now = opts.now ?? new Date();
  const body: RequestBody = {
    v: 1,
    rp: { id: opts.rpId, name: opts.rpName.slice(0, 60), key: hex(ed25519.getPublicKey(sk)) },
    nonce: opts.nonce ?? hex(ed25519.utils.randomSecretKey()),
    statements: opts.statements,
    purpose: opts.purpose.slice(0, 200),
    ...(opts.offerCents !== undefined ? { offerCents: opts.offerCents } : {}),
    ...(opts.thanks ? { thanks: opts.thanks } : {}),
    ...(opts.priceCredits !== undefined ? { priceCredits: opts.priceCredits } : {}),
    ...(opts.callback ? { callback: opts.callback } : {}),
    expires: new Date(now.getTime() + (opts.ttlSeconds ?? 600) * 1000).toISOString(),
  };
  return { ...body, sig: hex(ed25519.sign(te.encode(canonical(body)), sk)) };
}

export function newAppKey(): { secretKeyHex: string; publicKeyHex: string } {
  const sk = ed25519.utils.randomSecretKey();
  return { secretKeyHex: hex(sk), publicKeyHex: hex(ed25519.getPublicKey(sk)) };
}

/** Holder side, before showing a consent card: is this a well-formed request, signed by the key it names? */
export function checkRequest(x: unknown, now = new Date()): { ok: true; request: VerifyRequest } | { ok: false; error: string } {
  const r = x as VerifyRequest;
  if (!r || r.v !== 1 || typeof r.sig !== 'string' || !r.rp || typeof r.rp.id !== 'string' || typeof r.rp.name !== 'string' || typeof r.rp.key !== 'string') return { ok: false, error: 'not a Verify request' };
  // The app names itself by its web address: that is what the person sees, whom the private name is for, and where an answer
  // may go. Any other string ("app:...", a bare word) could pose as a connected app or another site on the card (2026-10-10).
  let site: URL | null = null;
  try { site = new URL(r.rp.id); } catch { /* not a web address */ }
  if (!site || !/^https?:$/.test(site.protocol) || site.origin !== r.rp.id) return { ok: false, error: 'the app must name its own web address, like https://shop.example' };
  // Plain http only on this computer: elsewhere the answer would cross the network unencrypted (2026-10-11, pre-audit).
  if (site.protocol === 'http:' && !LOCAL_HOSTS.has(site.hostname)) return { ok: false, error: 'the app\'s address must use https (plain http only on this computer)' };
  if (!r.rp.name.trim() || r.rp.name.length > 60) return { ok: false, error: 'the app\'s name must be 1 to 60 characters' };
  if (!/^[0-9a-f]{64}$/.test(r.rp.key) || !/^[0-9a-f]{128}$/.test(r.sig) || !/^[0-9a-f]{32,64}$/.test(r.nonce ?? '')) return { ok: false, error: 'malformed keys, signature or nonce' };
  if (!Array.isArray(r.statements) || r.statements.length === 0 || r.statements.length > 6 || !r.statements.every(validStatement)) return { ok: false, error: 'unsupported question' };
  // One question, once (2026-11-19, audit Z-2): the same question twice would spend two credentials on an answer the shop's own
  // check refuses ("credential already used"), because it matches each question to the first answer of that key.
  if (new Set(r.statements.map(statementKey)).size !== r.statements.length) return { ok: false, error: 'the same question appears twice in this request' };
  // Accepted and ignored (2026-10-27): it must still be a whole number when present, so a malformed request stays refused.
  if (r.offerCents !== undefined && (!Number.isInteger(r.offerCents) || r.offerCents < 0)) return { ok: false, error: 'bad offer' };
  // A price (experimental, simulated) must be a whole number of credits in range when present, whether or not the experiment is on.
  if (r.priceCredits !== undefined && (!Number.isInteger(r.priceCredits) || r.priceCredits < 0 || r.priceCredits > 10_000)) return { ok: false, error: 'a price is a whole number of credits (simulated), 0 to 10000' };
  if (typeof r.purpose !== 'string' || r.purpose.length > 200) return { ok: false, error: 'bad purpose' };
  const tp = thanksProblem(r.thanks, now);
  if (tp) return { ok: false, error: tp };
  const exp = Date.parse(r.expires);
  if (!Number.isFinite(exp) || exp <= now.getTime()) return { ok: false, error: 'this request has expired' };
  if (exp - now.getTime() > 86_400_000) return { ok: false, error: 'a request may live at most one day' };
  if (r.callback !== undefined) {
    let cb: URL;
    try { cb = new URL(r.callback); } catch { return { ok: false, error: 'bad callback' }; }
    if (!/^https?:$/.test(cb.protocol) || cb.origin !== r.rp.id) return { ok: false, error: 'the callback must be on the app\'s own site' };
  }
  const { sig, ...body } = r;
  try {
    // Strict checks (zip215 off): a small-order key with a forged signature passed the lenient ones (2026-10-11, pre-audit).
    if (!ed25519.verify(unhex(sig), te.encode(canonical(body)), unhex(r.rp.key), { zip215: false })) return { ok: false, error: 'the signature does not match the app\'s key' };
  } catch { return { ok: false, error: 'the signature does not match the app\'s key' }; }
  return { ok: true, request: r };
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** An issuer an app trusts, and the facts it may attest: a bank for a balance, not for an age (2026-10-11, pre-audit). */
export interface TrustedIssuer { name: string; key: string; attrs: Attr[] }

/** The largest response a verifier reads, and how often one request may be answered wrongly before it is closed. */
export const MAX_RESPONSE_BYTES = 256 * 1024;
export const MAX_FAILED_ANSWERS = 3;
const failures = new WeakMap<object, Map<string, number>>();

export interface CheckResult {
  ok: boolean;
  pseudonym: string | null;
  results: Array<{ statement: Statement; text: string; ok: boolean; attested: boolean; issuer: string | null; why: string }>;
  errors: string[];
  bytes: number;
}

/**
 * App side: check a response. The app learns whether each statement holds, whether it was attested
 * and by whom, and a pseudonym for this app. It never receives the value.
 * `seen` must persist across calls: it holds used nonces and used credential commitments (replay and reuse).
 */
export function verifyResponse(res: VerifyResponse, req: VerifyRequest, opts: { trustedIssuers: TrustedIssuer[]; seen: { nonces: Set<string>; commitments: Set<string> }; acceptSelfAsserted?: boolean; now?: Date }): CheckResult {
  const now = opts.now ?? new Date();
  let bytes = Infinity;
  try { bytes = Buffer.byteLength(JSON.stringify(res ?? null)); } catch { /* unreadable: refused below */ }
  const out: CheckResult = { ok: false, pseudonym: null, results: [], errors: [], bytes };
  const fail = (e: string) => { out.errors.push(e); return out; };
  // Whatever arrives, the verifier answers and never throws: "presentations": [null] ended a demo shop's process (2026-10-11,
  // pre-audit). Size and shape are checked before any work.
  if (bytes > MAX_RESPONSE_BYTES) return fail('the response is too large');
  try {
    return checkResponse(res, req, opts, now, out, fail);
  } catch {
    out.ok = false;
    out.results = out.results.map(r => ({ ...r, ok: false }));
    return fail('the response is malformed');
  }
}

function checkResponse(res: VerifyResponse, req: VerifyRequest, opts: Parameters<typeof verifyResponse>[2], now: Date, out: CheckResult, fail: (e: string) => CheckResult): CheckResult {
  if (!res || res.v !== 1 || !Array.isArray(res.presentations)) return fail('not a Verify response');
  if (!Array.isArray(req.statements) || res.presentations.length > req.statements.length) return fail('more answers than questions');
  if (!res.presentations.every(x => !!x && typeof x === 'object' && !!x.statement && typeof x.statement === 'object' && validStatement(x.statement))) return fail('an answer names a question this app cannot have asked');
  if (res.requestHash !== requestHash(req)) return fail('the response answers a different request');
  const reqExp = Date.parse(req.expires);
  if (!Number.isFinite(reqExp) || reqExp <= now.getTime()) return fail('the request expired');
  if (opts.seen.nonces.has(req.nonce)) return fail('this request was already answered once (replay)');
  if (typeof res.pseudonym !== 'string' || !/^[0-9a-f]{64}$/.test(res.pseudonym)) return fail('bad pseudonym');
  if (!verifySignature(res.pseudonym, ['shrugbit-verify-pop', res.requestHash], res.pop)) return fail('the pseudonym key did not sign this response');
  // A request answered wrongly too often by one private name is closed for that name: the same failing answer posted again and
  // again cost seconds of processor time each (2026-10-11, pre-audit). Counted per name and only after that name's key signed:
  // until 2026-11-27 the count rose before the signature check and per request, so three junk posts from a stranger who knew a
  // request (cart nonces are predictable) refused the person's real answer. A stranger cannot sign under the person's name.
  const tries = failures.get(opts.seen) ?? new Map<string, number>();
  failures.set(opts.seen, tries);
  const slot = `${req.nonce}|${res.pseudonym}`;
  if ((tries.get(slot) ?? 0) >= MAX_FAILED_ANSWERS) return fail('this request was answered wrongly too many times; ask again');
  tries.set(slot, (tries.get(slot) ?? 0) + 1);
  out.pseudonym = res.pseudonym;
  const trusted = new Map(opts.trustedIssuers.map(i => [i.key, i]));
  const usedHere = new Set<string>();
  for (const st of req.statements) {
    const text = describe(st);
    if (st.type === 'signin') { out.results.push({ statement: st, text, ok: true, attested: false, issuer: null, why: 'pseudonym proven' }); continue; }
    const p = res.presentations.find(x => statementKey(x.statement) === statementKey(st));
    const r = { statement: st, text, ok: false, attested: false, issuer: null as string | null, why: '' };
    out.results.push(r);
    if (!p) { r.why = 'not answered'; continue; }
    const ctx = proofContext(req, res.pseudonym, st);
    if (st.type === 'chest') {
      if (!p.selfAsserted || !opts.acceptSelfAsserted) { r.why = 'answers from an Iron Chest are self-asserted and not accepted here'; continue; }
      let proven = false;
      try {
        if (st.op === 'atLeast') proven = (p.proof as AtLeastProof)?.commitment === p.commitment && verifyAtLeast(p.proof as AtLeastProof, st.min!, ctx, CHEST_BITS);
        else if (st.op === 'atMost') proven = (p.proof as AtMostProof)?.commitment === p.commitment && verifyAtMost(p.proof as AtMostProof, st.max!, ctx, CHEST_BITS);
        else proven = !!p.commitment && verifyOneOf(hexToPoint(p.commitment), st.set!.map(x => attributeScalar(chestScalarName(st.ask), chestText(x))), p.proof as OneOfProof, ctx);
      } catch { proven = false; }
      r.ok = proven;
      r.why = proven ? 'proven, self-asserted (from the person\'s Iron Chest)' : 'the proof does not verify';
      continue;
    }
    let commitment: string | undefined;
    if (p.selfAsserted) {
      if (ATTESTED[st.attr]) { r.why = 'this fact must be attested by an issuer'; continue; }
      if (!opts.acceptSelfAsserted) { r.why = 'self-asserted facts are not accepted here'; continue; }
      commitment = p.commitment;
    } else {
      const c = p.credential;
      if (!c || c.attr !== st.attr) { r.why = 'no credential for this fact'; continue; }
      const issuer = trusted.get(c.issuer);
      if (!issuer) { r.why = 'issuer not trusted by this app'; continue; }
      // Trusted for this fact only: a telco's key signed a $9,000,000 balance that verified (2026-10-11, pre-audit).
      if (!Array.isArray(issuer.attrs) || !issuer.attrs.includes(c.attr)) { r.why = `${issuer.name} is not trusted for this fact`; continue; }
      const name = issuer.name;
      // An expiry that cannot be read is expired: "never" and "2027-13-01" never expired (2026-10-11, pre-audit).
      const credExp = Date.parse(c.expires);
      if (!Number.isFinite(credExp) || credExp <= now.getTime()) { r.why = 'credential expired'; continue; }
      if (!verifySignature(c.issuer, credentialMessage({ attr: c.attr, commitment: c.commitment, issuer: c.issuer, issuerName: c.issuerName, expires: c.expires }), c.sig)) { r.why = 'issuer signature invalid'; continue; }
      if (opts.seen.commitments.has(c.commitment) || usedHere.has(c.commitment)) { r.why = 'credential already used (single-use)'; continue; }
      commitment = c.commitment;
      r.attested = true;
      r.issuer = name;
    }
    if (!commitment) { r.why = 'missing commitment'; continue; }
    let proven = false;
    try {
      if (st.type === 'atLeast') proven = (p.proof as AtLeastProof)?.commitment === commitment && verifyAtLeast(p.proof as AtLeastProof, st.min, ctx, RANGE_BITS[st.attr]);
      else if (st.type === 'atMost') proven = (p.proof as AtMostProof)?.commitment === commitment && verifyAtMost(p.proof as AtMostProof, st.max, ctx, RANGE_BITS[st.attr]);
      else if (st.type === 'inSet') proven = verifyOneOf(hexToPoint(commitment), st.set.map(x => attributeScalar('region', x)), p.proof as OneOfProof, ctx);
    } catch { proven = false; }
    r.ok = proven;
    r.why = proven ? (r.attested ? `proven, attested by ${r.issuer}` : 'proven, self-asserted') : 'the proof does not verify';
    if (proven && r.attested) usedHere.add(commitment);
  }
  out.ok = out.errors.length === 0 && out.results.every(x => x.ok);
  if (out.results.every(x => x.ok)) {
    opts.seen.nonces.add(req.nonce);
    tries.delete(req.nonce);
    for (const c of usedHere) opts.seen.commitments.add(c);
  }
  return out;
}
