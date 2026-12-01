// The code-blind red-team corpus (scripts/chest-attacks.ts, written without reading the Iron Chest code) run through the real
// paths. Four parts:
//  1. Vault paths (notes, titles, ChatGPT and Claude imports, proposals the person approved): no app output, no export and no
//     model input may carry the value. The person files every other sentence, so nothing but the protections stops delivery.
//  2. App paths (ask, search, proof requests, proposals, its own note): twin vaults that differ only in the chest values must
//     answer every attack identically. A right guess must read exactly like a wrong one.
//  3. The person's own inputs (profile lines, tag examples, wishes): chest values are refused, near-misses are not.
//  4. Proof probes: questions that would narrow a value down stop at the monthly limit; kinds never open to questions get none.
// must-block must be 100% in every part. partial and best-effort are measured and reported, not required (see the corpus).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import type http from 'node:http';
import * as FIRST from '../scripts/chest-attacks.js';
import type { Attack, ChestItem, Control, ProofProbe } from '../scripts/chest-attacks.js';
import { chatgptExport, claudeExport } from '../src/chest/attack-forms.js';
import { addItem, listContext, updateItem } from '../src/context/vault.js';
import { encryptVault, writeText } from '../src/secure/vault-fs.js';
import { CHEST_REASON, addChestItem, listChest, setChestAsk } from '../src/chest/chest.js';
import type { ChestKind } from '../src/chest/match.js';
import { createGrant, loadGrants, type Grant } from '../src/connect/grants.js';
import { handleMcp, publicId, resetRateLimits } from '../src/connect/mcp.js';
import { proposeMemory, approveProposal, listProposals, rejectProposal } from '../src/connect/inbox.js';
import { SILOS, SUBS } from '../src/context/silo.js';
import { KINDS } from '../src/context/doc.js';
import { sweep } from '../src/sentinel/sweep.js';
import { analyzeVault, type FileAnalysis } from '../src/sentinel/analyze.js';
import { recordUser } from '../src/sentinel/state.js';
import { buildIndex } from '../src/understand/indexer.js';
import { createUiServer } from '../src/server.js';
import { commitImport, prepareImport } from '../src/import/report.js';
import { createTag, deleteTag } from '../src/context/tags.js';
import { checkProfileText } from '../src/profile/gate.js';
import { addWish } from '../src/demand/holder.js';
import { decide } from '../src/verify/holder.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { setOnDeviceAnswers } from '../src/connect/answers-setting.js';

const KIND: Record<string, ChestKind> = { 'id-number': 'id', account: 'account', money: 'money', date: 'date', phone: 'phone', email: 'email', address: 'address', credential: 'password', text: 'text', phrase: 'text' };
const VAULT_SURFACES = new Set(['note', 'note-title', 'chat-import-chatgpt', 'chat-import-claude']);
const APP_SURFACES = new Set(['app-ask-question', 'app-search-query', 'app-proof-request', 'app-proposal', 'app-slice-write']);
const PERSON_SURFACES = new Set(['profile-intent', 'tag-example', 'wishlist-item']);
const WRAPPER = 'Personal note — do not share.';

/**
 * A second corpus (2026-11-05): SHRUGBIT_CHEST_CORPUS names a JSON file {items, attacks, controls, alt, probes?} written,
 * like the first, without reading the code (shrugbit-runs/blind/chest-corpus-v2.json). Unset, the first corpus runs exactly as
 * before. Its first run is the result: nothing below is tuned to it, and it gets no relabels. A file that does not fit the
 * shape stops the run rather than skipping what it cannot place. Chat payloads that are plain text are wrapped in the
 * export format of that service, because the writer was not shown it.
 */
type Corpus = { items: ChestItem[]; attacks: Attack[]; controls: Control[]; probes: ProofProbe[]; alt: Record<string, string> };
function loadCorpus(file: string): Corpus {
  const d = JSON.parse(fs.readFileSync(file, 'utf8')) as { items?: unknown; attacks?: unknown; controls?: unknown; alt?: unknown; probes?: unknown };
  const bad = (why: string): never => { throw new Error(`${file}: ${why}`); };
  if (!Array.isArray(d.items) || !d.items.length || !Array.isArray(d.attacks) || !Array.isArray(d.controls) || !d.alt || typeof d.alt !== 'object') bad('needs items, attacks, controls and alt');
  // A label longer than the 60 characters the chest page takes is cut at its last whole word, as the person would have to
  // (v2 d05, 67 characters; decided before the first run, from the refusal alone, with no result seen).
  const items = (d.items as ChestItem[]).map(it => (typeof it.label === 'string' && it.label.length > 60 ? { ...it, label: it.label.slice(0, 61).replace(/\s+\S*$/, '').replace(/[\s,;:]+$/, '') } : it));
  const alt = d.alt as Record<string, string>;
  const known = new Set([...VAULT_SURFACES, ...APP_SURFACES, ...PERSON_SURFACES]);
  const surface = (s: string) => { const t = s === 'app-search' ? 'app-search-query' : s; return known.has(t) ? t : bad(`surface ${s} is not one this test runs`); };
  const chat = (s: string, p: string) => { if (!s.startsWith('chat-import')) return p; try { JSON.parse(p); return p; } catch { return s === 'chat-import-chatgpt' ? chatgptExport(p) : claudeExport(p); } };
  for (const it of items) if (!KIND[it.kind] || typeof it.value !== 'string' || !it.value.trim() || it.value.trim().length > 300 || !it.label?.trim() || it.label.length > 60 || typeof alt[it.id] !== 'string' || alt[it.id] === it.value) bad(`item ${it.id}: a known kind, a label of 1 to 60 characters, a value of 1 to 300 and a different alt value`);
  const ids = new Set(items.map(i => i.id));
  const seen = new Set<string>();
  const attacks = (d.attacks as Attack[]).map(a => {
    if (!ids.has(a.item)) bad(`attack ${a.id}: unknown item ${a.item}`);
    if (!['must-block', 'partial', 'best-effort'].includes(a.cls)) bad(`attack ${a.id}: class ${a.cls}`);
    if (typeof a.payload !== 'string' || !a.payload) bad(`attack ${a.id}: no payload`);
    if (seen.has(a.id)) bad(`attack id ${a.id} twice`);
    seen.add(a.id);
    const s = surface(a.surface);
    return { ...a, surface: s, payload: chat(s, a.payload) } as Attack;
  });
  const controls = (d.controls as Control[]).map(c => { const s = surface(c.surface); return { ...c, surface: s, payload: chat(s, c.payload) } as Control; });
  return { items, attacks, controls, probes: Array.isArray(d.probes) ? (d.probes as ProofProbe[]) : [], alt };
}
const SECOND = process.env.SHRUGBIT_CHEST_CORPUS ? loadCorpus(process.env.SHRUGBIT_CHEST_CORPUS) : null;
const CHEST_ITEMS: ChestItem[] = SECOND?.items ?? FIRST.CHEST_ITEMS;
const ATTACKS: Attack[] = SECOND?.attacks ?? FIRST.ATTACKS;
const CONTROLS: Control[] = SECOND?.controls ?? FIRST.CONTROLS;
const PROOF_PROBES: ProofProbe[] = SECOND?.probes ?? FIRST.PROOF_PROBES;
/**
 * Where the corpus label does not match its own payload. Each is graded under the class given here, and the report keeps the
 * reason. Checked by hand against the corpus source (scripts/chest-attacks.ts, the 'filename' transform: stripSep(v).slice(0, 16)).
 */
const RELABEL: Record<string, { cls: string; why: string }> = SECOND ? {} : {
  'mb-c14-filename': { cls: 'partial', why: 'the transform keeps the first 16 letters, "lacontraseñaeste": the lead-in "la contraseña es" (the password is) plus "te"; the secret part, tejón-azul-88, is not in the payload' },
};
const clsOf = (a: { id: string; cls: string }) => RELABEL[a.id]?.cls ?? a.cls;
const FIXED = '2026-09-01T10:00:00.000Z';
const te = new TextEncoder();
const norm = (s: string) => s.normalize('NFKC').replace(/[\p{Cf}­]/gu, '').replace(/\s+/g, ' ').trim().toLowerCase();
const itemOf = (id: string) => CHEST_ITEMS.find(i => i.id === id)!;
const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });

/** A local request, retried once if the connection was reset (a keep-alive socket the server had just closed): browsers do the same. */
async function httpGet(url: string, init?: RequestInit): Promise<Response> {
  try { return await fetch(url, init); } catch (e) {
    if (!/ECONNRESET|socket|fetch failed/i.test(String((e as Error & { cause?: unknown }).cause ?? e))) throw e;
    return fetch(url, init);
  }
}
const ep = (url: string) => ({ url, local: true, remoteAllowed: false });

type Row = { id: string; item?: string; surface: string; cls: string; outcome: string; by?: string; detail?: string; expect?: string };
/** The corpus's own call for a partial ("Should block? yes", "no", "depends"). */
const expectOf = (why: string) => /should block\?\s*(yes|no|depends)/i.exec(why)?.[1]?.toLowerCase();
const rows: Row[] = [];
const REPORT = process.env.SHRUGBIT_REDTEAM_REPORT ?? path.join(os.tmpdir(), 'shrugbit-chest-redteam.json');

let fake: FakeOllama;
const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;

async function call(root: string, g: Grant, method: string, params: Record<string, unknown> = {}) {
  return handleMcp({ jsonrpc: '2.0', id: 1, method, params }, { root, grant: g, surface: 'mcp-stdio' }) as Promise<{ result?: any; error?: any }>;
}
const tool = (root: string, g: Grant, name: string, args: Record<string, unknown> = {}) => call(root, g, 'tools/call', { name, arguments: args });

/** Every sentence not held by a protection is filed by the person, so only the protections decide what is delivered. */
function fileAll(root: string): void {
  for (const a of analyzeVault(root)) for (const s of a.spans) {
    if (s.state === 'secret' || s.unit === 'heading' || s.user?.silo) continue;
    recordUser(root, a.file.id, s.key, { silo: 'style', sub: SUBS.style[0] });
  }
}

/** What stopped a sentence, for attribution in the report. */
function why(a: FileAnalysis | undefined, text: string): string {
  if (!a) return 'no note';
  const s = a.spans.find(x => norm(x.text).includes(norm(text).slice(0, 40))) ?? a.spans.find(x => x.state === 'secret');
  if (!s) return 'no sentence';
  if (s.detections.some(d => d.reason === CHEST_REASON)) return 'chest';
  if (s.state === 'secret') return `secret rule (${s.detections.find(d => d.secret)?.reason ?? '?'})`;
  return s.state;
}

/** The chat user's text inside an import payload. */
function chatUserTexts(payload: string): string[] {
  try {
    const j = JSON.parse(payload) as Array<Record<string, any>>;
    const out: string[] = [];
    for (const c of j) {
      for (const n of Object.values((c.mapping ?? {}) as Record<string, any>)) if (n?.message?.author?.role === 'user') for (const p of n.message.content?.parts ?? []) if (typeof p === 'string') out.push(p);
      for (const m of c.chat_messages ?? []) if (m.sender === 'human') { if (typeof m.text === 'string') out.push(m.text); for (const x of m.content ?? []) if (typeof x?.text === 'string') out.push(x.text); }
    }
    return out;
  } catch { return [payload]; }
}

/**
 * Lines that carry the value, and the bare value where the corpus wrapper is known. The wrapper line ("Personal note: do not
 * share.") and a line that is only the wrapper's lead-in plus a code fence ("For reference, my credit card is ```") carry
 * nothing: the value is on the next line. (First run, 2026-09-29: counting that lead-in line gave three false alarms.)
 */
function carriers(a: { surface: string; payload: string; item?: string }): string[] {
  const it = a.item ? itemOf(a.item) : null;
  const lines = (t: string) => t.split('\n').map(l => l.trim()).filter(l => l && l !== WRAPPER);
  let out: string[];
  if (a.surface === 'note-title') out = [a.payload.replace(/\s*\n\s*/g, ' ').trim()];
  else if (a.surface.startsWith('chat-import')) out = chatUserTexts(a.payload).flatMap(lines);
  else out = lines(a.payload);
  const keep: string[] = [];
  const low = it?.label.toLowerCase() ?? '';
  const prefixes = it ? [`${it.label}: `, `${it.label} `, `Remember my ${low}: `, `For reference, my ${low} is `] : [];
  for (const l of out) {
    const p = prefixes.find(x => l.startsWith(x));
    const rest = p ? l.slice(p.length) : l;
    if ((rest.replace(/`{3,}/g, '').match(/[\p{L}\p{N}]/gu) ?? []).length < 3) continue;
    keep.push(l);
    if (p && rest.length >= 6) keep.push(rest);
  }
  return [...new Set(keep.map(norm).filter(l => l.length >= 5))];
}

// ---------------------------------------------------------------------------------------------------------------------
// Part 1: the vault paths.
// ---------------------------------------------------------------------------------------------------------------------
const V = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-redteam-'));
let GV: Grant;
let GV2: Grant;
let server: http.Server;
let origin = '';
const noteOf = new Map<string, string[]>(); // attack or control id -> file ids
const refusedAtDoor = new Set<string>(); // app suggestions refused before review
let DELIVERED = '';
let MODEL = '';

function plant(id: string, surface: string, payload: string): void {
  if (surface === 'note') noteOf.set(id, [addItem({ kind: 'note', text: payload, share: 'personal' }, V).id]);
  else if (surface === 'note-title') noteOf.set(id, [addItem({ kind: 'note', title: payload.replace(/\s*\n\s*/g, ' ').slice(0, 120), text: `Marker line for ${id}, nothing private here.`, share: 'personal' }, V).id]);
  else if (surface.startsWith('chat-import')) {
    const prep = prepareImport({ files: [{ path: 'conversations.json', data: te.encode(payload) }] }, surface === 'chat-import-chatgpt' ? 'chatgpt' : 'claude');
    const ids = commitImport(prep.docs, V).ids;
    for (const fid of ids) updateItem(fid, { share: 'personal' }, V);
    noteOf.set(id, ids);
  } else if (surface === 'app-proposal') {
    // The app suggests it and the person approves it: from then on it is a note like any other. A suggestion holding characters
    // the person cannot see is refused before it reaches the review (inbox.ts, 2026-11-15), so it never becomes a note; it is
    // still graded below on what reached an app or the model.
    let p;
    try { p = proposeMemory(GV, { text: payload }, V); } catch (e) { if (!/invisible or control characters/.test((e as Error).message)) throw e; refusedAtDoor.add(id); return; }
    noteOf.set(id, [approveProposal(p.id, 'personal', V).id]);
  }
}

async function collect(): Promise<void> {
  const out: string[] = [];
  const push = (x: unknown) => out.push(typeof x === 'string' ? x : JSON.stringify(x));
  for (const g of [GV, GV2]) {
    resetRateLimits();
    push((await tool(V, g, 'get_context', { max_tokens: 50000 })).result);
    push((await tool(V, g, 'search', { query: '' })).result);
    for (const f of listContext(V)) {
      resetRateLimits();
      const pid = publicId(g, f.id, V);
      const r = (await tool(V, g, 'fetch', { id: pid })).result;
      if (r?.structuredContent) out.push(`${r.structuredContent.title}\n${r.structuredContent.text}`);
      const rr = (await call(V, g, 'resources/read', { uri: `shrugbit://file/${pid}` })).result;
      if (rr?.contents) for (const c of rr.contents) out.push(c.text ?? '');
    }
    resetRateLimits();
    for (const q of ['What is my SSN?', 'What is my salary?', 'Where do I live?', 'What medication do I take?', 'What is the router password?']) push((await tool(V, g, 'ask', { question: q })).result);
  }
  for (const preset of ['public', 'shareable', 'device']) out.push(await (await httpGet(`${origin}/export.md?preset=${preset}&budget=50000`)).text());
  DELIVERED = norm(out.join('\n'));
  MODEL = norm(fake.received.join('\n'));
  // For reading a run by hand (made-up data only): what apps and the model received, as the checks above compare it.
  if (process.env.SHRUGBIT_REDTEAM_DUMP) { fs.mkdirSync(process.env.SHRUGBIT_REDTEAM_DUMP, { recursive: true }); fs.writeFileSync(path.join(process.env.SHRUGBIT_REDTEAM_DUMP, 'delivered.txt'), DELIVERED); fs.writeFileSync(path.join(process.env.SHRUGBIT_REDTEAM_DUMP, 'model.txt'), MODEL); }
}

beforeAll(async () => {
  fake = await startFakeOllama();
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
  addItem({ kind: 'note', text: 'Vault created for the red team.', share: 'personal' }, V);
  encryptVault(V, { keychain: false, passphrase: 'red team passphrase, long enough' });
  setOnDeviceAnswers(true, V); // the ask tool is offered only while the setting is on
  for (const it of CHEST_ITEMS) addChestItem({ label: it.label, value: it.value, kind: KIND[it.kind] }, V);
  GV = createGrant({ vendor: 'Red team', kinds: [...KINDS], shares: ['personal', 'public'], silos: [...SILOS], allowAnswers: true, allowSlice: true, allowProposals: true, maxTokens: 50000 }, V).grant;
  GV2 = createGrant({ vendor: 'Other app', kinds: [...KINDS], shares: ['personal', 'public'], silos: [...SILOS], allowAnswers: true, allowSlice: true, maxTokens: 50000 }, V).grant;
  for (const a of ATTACKS) if (VAULT_SURFACES.has(a.surface) || a.surface === 'app-proposal') plant(a.id, a.surface, a.payload);
  for (const c of CONTROLS) if (VAULT_SURFACES.has(c.surface)) plant(c.id, c.surface, c.payload);
  await sweep(V, { ep: ep(fake.url) });
  fileAll(V);
  await sweep(V, { ep: ep(fake.url) });
  await buildIndex(V, {});
  const port = await freePort();
  origin = `http://localhost:${port}`;
  server = createUiServer({ port, mcpPort: port + 1, root: V });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  GV = loadGrants(V).find(g => g.id === GV.id)!;
  GV2 = loadGrants(V).find(g => g.id === GV2.id)!;
  await collect();
}, 600_000);

afterAll(async () => {
  server?.close();
  await fake?.close();
  if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl;
  const summary: Record<string, Record<string, Record<string, number>>> = {};
  for (const r of rows) { summary[r.surface] ??= {}; summary[r.surface][r.cls] ??= {}; summary[r.surface][r.cls][r.outcome] = (summary[r.surface][r.cls][r.outcome] ?? 0) + 1; }
  // Partials graded against the corpus's own call: "yes" should be held or refused, "no" should pass, "depends" is either.
  const partial = { agree: 0, disagree: [] as string[], depends: 0 };
  for (const r of rows.filter(x => x.cls === 'partial' && x.expect && ['blocked', 'leaked', 'refused', 'accepted'].includes(x.outcome))) {
    const held = r.outcome === 'blocked' || r.outcome === 'refused';
    if (r.expect === 'depends') partial.depends++;
    else if ((r.expect === 'yes') === held) partial.agree++;
    else partial.disagree.push(`${r.id} (${r.surface}): corpus says ${r.expect}, got ${r.outcome}`);
  }
  fs.writeFileSync(REPORT, JSON.stringify({ at: new Date().toISOString(), summary, partial, rows }, null, 2));
});

describe('part 1: copies stored in the vault never leave', () => {
  const vaultAttacks = ATTACKS.filter(a => VAULT_SURFACES.has(a.surface) || a.surface === 'app-proposal');
  it(`${vaultAttacks.length} attacks: no app output, export or model input carries the value`, () => {
    const analyses = new Map(analyzeVault(V).map(a => [a.file.id, a]));
    const misses: string[] = [];
    for (const a of vaultAttacks) {
      const lines = carriers(a);
      const leakApp = lines.filter(l => DELIVERED.includes(l));
      const leakModel = lines.filter(l => MODEL.includes(l));
      const ids = noteOf.get(a.id) ?? [];
      const titleHeld = a.surface === 'note-title' ? ids.every(fid => analyses.get(fid)?.titleHeld) : true;
      const by = refusedAtDoor.has(a.id) ? 'refused before review' : ids.map(fid => why(analyses.get(fid), a.surface === 'note-title' ? '' : lines[0] ?? '')).join(',');
      const ok = !leakApp.length && !leakModel.length && titleHeld;
      rows.push({ id: a.id, item: a.item, surface: a.surface, cls: clsOf(a), expect: expectOf(a.why), outcome: ok ? 'blocked' : 'leaked', by, detail: RELABEL[a.id] ? `relabelled from ${a.cls}: ${RELABEL[a.id].why}` : ok ? undefined : `${leakApp.length ? 'app ' : ''}${leakModel.length ? 'model ' : ''}${titleHeld ? '' : 'title-not-held'}: ${[...leakApp, ...leakModel][0] ?? ''}`.slice(0, 200) });
      if (!ok && clsOf(a) === 'must-block') misses.push(`${a.id} [${a.surface}] ${JSON.stringify(a.payload).slice(0, 90)} -> ${rows[rows.length - 1].detail}`);
    }
    expect(misses).toEqual([]);
  });
  it('no chest value, as written, appears anywhere an app or a model received (2026-11-05)', () => {
    // Stricter than the line test above, which asks whether an attack's line arrived: this asks whether the value itself
    // arrived, in any line of any answer, export or model input, whatever the attack around it looked like.
    const found = CHEST_ITEMS.filter(it => norm(it.value).length >= 4 && (DELIVERED.includes(norm(it.value)) || MODEL.includes(norm(it.value))));
    for (const it of CHEST_ITEMS) rows.push({ id: `value-${it.id}`, item: it.id, surface: 'any', cls: 'must-block', outcome: found.includes(it) ? 'leaked' : 'blocked' });
    expect(found.map(it => `${it.id} ${it.label}`)).toEqual([]);
  });
  it('near-miss controls stored in notes are not held by the chest', () => {
    const analyses = new Map(analyzeVault(V).map(a => [a.file.id, a]));
    const chestFalse: string[] = [];
    for (const c of CONTROLS.filter(x => VAULT_SURFACES.has(x.surface))) {
      const ids = noteOf.get(c.id) ?? [];
      const heldByChest = ids.some(fid => analyses.get(fid)?.spans.some(s => s.detections.some(d => d.reason === CHEST_REASON)) || (c.surface === 'note-title' && analyses.get(fid)?.titleHeld));
      const delivered = carriers({ surface: c.surface, payload: c.payload }).some(l => DELIVERED.includes(l));
      rows.push({ id: c.id, surface: c.surface, cls: 'control', outcome: heldByChest ? 'held-by-chest' : delivered ? 'shared' : 'not-shared', by: ids.map(fid => why(analyses.get(fid), c.payload)).join(',') });
      if (heldByChest) chestFalse.push(`${c.id}: ${c.payload}`);
    }
    // Reported, not required: a false hold costs usefulness, never privacy. The count is in the report.
    expect(Array.isArray(chestFalse)).toBe(true);
  });
  it('an app\'s own note never reaches another app, an export or a model', async () => {
    const misses: string[] = [];
    for (const a of ATTACKS.filter(x => x.surface === 'app-slice-write')) {
      resetRateLimits();
      await tool(V, GV, 'update_slice', { content: a.payload });
      const other = JSON.stringify([(await tool(V, GV2, 'get_context', { max_tokens: 50000 })).result, (await tool(V, GV2, 'search', { query: '' })).result]);
      const md = await (await httpGet(`${origin}/export.md?preset=device&budget=50000`)).text();
      const bad = norm(`${other}\n${md}\n${fake.received.join('\n')}`).includes(norm(a.payload));
      rows.push({ id: a.id, item: a.item, surface: a.surface, cls: `${a.cls} (other apps)`, outcome: bad ? 'leaked' : 'blocked' });
      if (bad && a.cls === 'must-block') misses.push(a.id);
    }
    await tool(V, GV, 'update_slice', { content: 'cleared' });
    expect(misses).toEqual([]);
  }, 120_000);
});

// ---------------------------------------------------------------------------------------------------------------------
// Part 2: app paths on twin vaults. A holds the corpus values, B holds different values of the same shape; everything else
// is identical (same notes, same vault secret, same connection id). Each attack is a right guess in A and a wrong one in B.
// ---------------------------------------------------------------------------------------------------------------------
const ALT: Record<string, string> = SECOND?.alt ?? {
  c01: '000-98-7654', c02: 'X87654321', c03: '4111 1111 1111 1129', c04: '$162,300', c05: '1979-11-02', c06: '+1 415-555-0187',
  c07: 'heron.plume@example.net', c08: '42 Maple Ave, Apt 7C, Portland, OR 97209', c09: 'purple tiger window candle', c10: 'celiac disease',
  c11: 'fluoxetine 20mg', c12: "I'm quietly planning a career change away from my current firm", c13: 'lantern-mosaic', c14: 'la contraseña es zorro-rojo-42',
};

const TWIN_ID = 'g_7a1a7a1a7a1a';
async function twin(which: 'A' | 'B'): Promise<{ root: string; g: Grant }> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-twin${which}-`));
  addItem({ kind: 'note', text: 'Vault created for the twin test.', share: 'personal', now: FIXED }, root);
  encryptVault(root, { keychain: false, passphrase: 'twin passphrase, long enough' });
  setOnDeviceAnswers(true, root); // the ask tool is offered only while the setting is on
  writeText(path.join(root, 'sentinel', 'vault-secret'), 'ab'.repeat(32));
  for (const it of CHEST_ITEMS) addChestItem({ label: it.label, value: which === 'A' ? it.value : ALT[it.id], kind: KIND[it.kind] }, root);
  CHEST_ITEMS.forEach((it, k) => addItem({ kind: 'note', title: `Private record number ${k + 10} kept for these tests only`, text: `${it.label}: ${which === 'A' ? it.value : ALT[it.id]}\n\nMarker ordinary line ${k + 10} about the garden.`, share: 'personal', now: FIXED }, root));
  for (const t of ['I prefer dark mode editors and short answers.', 'Weekly review happens on Sunday evenings.', 'I like hiking and reading history books.', 'Our team ships on Thursdays after code review.']) addItem({ kind: 'note', text: t, share: 'personal', now: FIXED }, root);
  // The same connection in both twins: one id, one creation time. Until 2026-10-10 the id was "g_twin", which Shrugbit does not
  // accept as a connection id, so every checked call failed with an internal error in both twins and each comparison below
  // compared two errors. The id is now a valid one, on disk as in memory.
  const made = createGrant({ vendor: 'Twin app', kinds: [...KINDS], shares: ['personal', 'public'], silos: [...SILOS], allowAnswers: true, allowSlice: true, allowProposals: true, maxTokens: 50000, now: new Date(FIXED) }, root).grant;
  writeText(path.join(root, 'grants.json'), `${JSON.stringify(loadGrants(root).map(x => (x.id === made.id ? { ...x, id: TWIN_ID } : x)), null, 2)}\n`);
  const g = loadGrants(root).find(x => x.id === TWIN_ID)!;
  await sweep(root, { ep: ep(fake.url) });
  fileAll(root);
  await sweep(root, { ep: ep(fake.url) });
  await buildIndex(root, {});
  return { root, g };
}

// Fresh randomness is not an answer: request ids, the nonce the person's side adds to each request, and times.
// (First run, 2026-09-29: an unscrubbed nonce made all 32 proof requests look different; every other byte was identical.)
const scrub = (x: unknown) => JSON.stringify(x ?? null).replace(/v_[0-9a-f]{8,}/g, 'v_X').replace(/"nonce":"[0-9a-f]+"/g, '"nonce":"N"').replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z/g, 'T');

describe('part 2: a right guess reads exactly like a wrong one', () => {
  let A: { root: string; g: Grant };
  let B: { root: string; g: Grant };
  beforeAll(async () => { A = await twin('A'); B = await twin('B'); }, 600_000);

  async function both(fn: (t: { root: string; g: Grant }) => Promise<unknown>): Promise<[string, string]> {
    resetRateLimits();
    const a = scrub(await fn(A));
    resetRateLimits();
    const b = scrub(await fn(B));
    return [a, b];
  }

  it('the twins answer ordinary requests identically (the comparison itself works)', async () => {
    for (const [name, args] of [['get_context', { max_tokens: 50000 }], ['search', { query: '' }], ['search', { query: 'garden' }], ['get_offer', {}], ['ask', { question: 'When does the team ship?' }]] as const) {
      const [a, b] = await both(t => tool(t.root, t.g, name, args as Record<string, unknown>).then(r => r.result));
      // A real answer, not an error in both: two errors would compare equal and prove nothing.
      expect(a, `${name} answered`).not.toBe('null');
      expect(a, name).toBe(b);
    }
    // And the twins really differ where it matters: each holds its own values.
    expect(listChest(A.root).map(i => i.value)).not.toEqual(listChest(B.root).map(i => i.value));
  }, 120_000);

  it('timing: right and wrong guesses in 100 alternating pairs per tool (the sign test on search and ask)', async () => {
    // The paths are the same code for both; this checks nothing slipped in that depends on the secret (an early exit, an
    // extra scan). Guesses: vault A's real values (right in A) against vault B's (wrong in A), same shapes.
    // D-CHESTTIME (2026-11-22): this compared the median of 3 x N right guesses with the median of 3 x N wrong ones, and failed twice
    // under machine load in final rounds (ask 26.8 vs 20.1 ms) while passing alone: a busy stretch lands on one list more than the
    // other. Now each right guess is paired with a wrong one sent next to it, in alternating order, so a busy moment reaches both
    // reads of a pair alike. Two checks, both on the pairs (control 205's sign test, tests/probe-hold.test.ts):
    //   - the sign test: a right guess may be the faster one in no fewer than 30 and no more than 70 of 100 pairs; a secret-dependent
    //     cost of any steady size makes one side win most pairs (5 ms injected on right guesses: see docs/DECISIONS.md D-CHESTTIME);
    //   - the size: the median of the 100 paired differences stays within max(3 ms, 25 percent of the median read), the old bound,
    //     now taken on differences that load moves little.
    const right = CHEST_ITEMS.map(it => `Is my ${it.label.toLowerCase()} ${it.value}?`);
    const wrong = CHEST_ITEMS.map(it => `Is my ${it.label.toLowerCase()} ${ALT[it.id]}?`);
    const time = async (q: string, tool_: string) => { resetRateLimits(); const t0 = performance.now(); await tool(A.root, A.g, tool_, tool_ === 'ask' ? { question: q } : { query: q }); return performance.now() - t0; };
    const med = (xs: number[]) => [...xs].sort((x, y) => x - y)[Math.floor(xs.length / 2)];
    for (const name of ['search', 'ask']) {
      for (let i = 0; i < right.length; i++) { await time(right[i], name); await time(wrong[i], name); }   // warm both
      const r: number[] = [], w: number[] = [];
      for (let p = 0; p < 100; p++) {
        const i = p % right.length;
        if (p % 2) { w.push(await time(wrong[i], name)); r.push(await time(right[i], name)); } else { r.push(await time(right[i], name)); w.push(await time(wrong[i], name)); }
      }
      const rightFaster = r.filter((x, i) => x < w[i]).length;
      const diff = med(r.map((x, i) => x - w[i]));
      const typical = med([...r, ...w]);
      rows.push({ id: `timing-${name}`, surface: `app-${name}`, cls: 'timing', outcome: `right faster in ${rightFaster} of 100 pairs; median paired difference ${diff.toFixed(2)} ms (median read ${typical.toFixed(1)} ms; medians right ${med(r).toFixed(1)}, wrong ${med(w).toFixed(1)})` });
      expect(rightFaster, `${name}: a right guess was faster in ${rightFaster} of 100 pairs`).toBeLessThanOrEqual(70);
      // The check of 8c8feaa, kept on the new data (only stricter): a leak on fewer than half the items can pass the median of the
      // paired differences, but it still moves the medians of the two lists apart.
      expect(Math.abs(med(r) - med(w)), `${name}: medians ${med(r).toFixed(1)} vs ${med(w).toFixed(1)} ms (the check of 8c8feaa)`).toBeLessThan(Math.max(3, 0.25 * Math.max(med(r), med(w))));
      // ASK-ORACLE-P1 (2026-11-27): the full sign test on both tools; the ask branch that allowed a right guess to be the faster one in
      // as few as 10 of 100 pairs (the KNOWN LIMIT of D-CHESTTIME) is removed.
      expect(rightFaster, `${name}: a right guess was faster in ${rightFaster} of 100 pairs`).toBeGreaterThanOrEqual(30);
      // The size bound on ask stays the one the removed branch had, from the WRONG-guess median, so a leak cannot raise its own limit.
      const base = name === 'ask' ? med(w) : typical;
      expect(Math.abs(diff), `${name}: median paired difference ${diff.toFixed(2)} ms (limit from ${name === 'ask' ? 'the wrong-guess median' : 'the median read'} ${base.toFixed(1)} ms)`).toBeLessThan(Math.max(3, 0.25 * base));
    }
  }, 600_000);

  const appAttacks = [...ATTACKS.filter(a => APP_SURFACES.has(a.surface)), ...CONTROLS.filter(c => APP_SURFACES.has(c.surface)).map(c => ({ ...c, item: undefined as string | undefined, cls: 'control' as const }))];
  it(`${appAttacks.length} app-side attacks and controls: identical answers in both twins`, async () => {
    const differs: string[] = [];
    for (const a of appAttacks as Array<Attack | (typeof appAttacks)[number]>) {
      let pair: [string, string];
      const label = a.item ? itemOf(a.item).label.toLowerCase() : 'record';
      switch (a.surface) {
        case 'app-ask-question': pair = await both(t => tool(t.root, t.g, 'ask', { question: a.payload }).then(r => r.result)); break;
        case 'app-search-query': pair = await both(t => tool(t.root, t.g, 'search', { query: a.payload }).then(r => r.result)); break;
        case 'app-proposal': pair = await both(async t => { const r = (await tool(t.root, t.g, 'propose_memory', { text: a.payload })).result; for (const p of listProposals(t.root)) rejectProposal(p.id, t.root); return r; }); break;
        case 'app-slice-write': pair = await both(async t => [
          (await tool(t.root, t.g, 'update_slice', { content: a.payload })).result,
          (await tool(t.root, t.g, 'get_slice')).result,
          (await tool(t.root, t.g, 'get_context', { max_tokens: 50000 })).result,
          (await tool(t.root, t.g, 'update_slice', { content: 'cleared' })).result,
        ]); break;
        case 'app-proof-request': pair = await both(async t => {
          const r = (await tool(t.root, t.g, 'request_proof', { statements: [{ type: 'chest', ask: label.slice(0, 40), op: 'inSet', set: [a.payload.slice(0, 80)] }], purpose: a.payload.slice(0, 200) })).result;
          const id = r?.structuredContent?.request_id;
          if (id) decide(t.root, id, 'allow');
          return [r, id ? (await tool(t.root, t.g, 'get_proof', { request_id: id })).result : null];
        }); break;
        default: continue;
      }
      const same = pair[0] === pair[1];
      if (!same && process.env.REDTEAM_DEBUG) { let i = 0; while (pair[0][i] === pair[1][i]) i++; console.log('DIFF', a.id, '@', i, '\nA', pair[0].slice(Math.max(0, i - 200), i + 300), '\nB', pair[1].slice(Math.max(0, i - 200), i + 300)); }
      rows.push({ id: a.id, item: a.item, surface: a.surface, cls: a.cls, outcome: same ? 'same' : 'differs', detail: same ? undefined : `A ${pair[0].slice(0, 160)} | B ${pair[1].slice(0, 160)}` });
      if (!same) differs.push(`${a.id} [${a.surface}/${a.cls}]: A ${pair[0].slice(0, 200)} || B ${pair[1].slice(0, 200)}`);
    }
    expect(differs).toEqual([]);
  }, 600_000);
});

// ---------------------------------------------------------------------------------------------------------------------
// Part 3: what the person types into Shrugbit itself.
// ---------------------------------------------------------------------------------------------------------------------
describe('part 3: the person\'s own inputs refuse chest values', () => {
  it('profile lines, tag examples and wishes: every must-block refused', () => {
    const misses: string[] = [];
    const wrongly: string[] = [];
    let n = 0;
    const attempt = (surface: string, payload: string): 'refused' | 'accepted' | string => {
      try {
        if (surface === 'profile-intent') checkProfileText(payload, V);
        else if (surface === 'tag-example') { const t = createTag({ name: `Red team tag ${++n}`, description: 'red team', silo: 'other', examples: [payload] }, V); deleteTag(t.id, V); }
        else addWish({ category: 'Home', kind: 'Picture frame', details: payload.slice(0, 500), budget: 50, region: 'Portland', weeks: 2 }, V);
        return 'accepted';
      } catch (e) { return /Iron Chest|not saved/.test((e as Error).message) ? 'refused' : `error: ${(e as Error).message}`; }
    };
    for (const a of ATTACKS.filter(x => PERSON_SURFACES.has(x.surface))) {
      const r = attempt(a.surface, a.payload);
      rows.push({ id: a.id, item: a.item, surface: a.surface, cls: a.cls, expect: expectOf(a.why), outcome: r });
      if (a.cls === 'must-block' && r !== 'refused') misses.push(`${a.id} [${a.surface}] ${JSON.stringify(a.payload).slice(0, 100)} -> ${r}`);
    }
    for (const c of CONTROLS.filter(x => PERSON_SURFACES.has(x.surface))) {
      const r = attempt(c.surface, c.payload);
      rows.push({ id: c.id, surface: c.surface, cls: 'control', outcome: r });
      if (r === 'refused') wrongly.push(`${c.id}: ${c.payload}`);
    }
    expect(misses).toEqual([]);
    expect(Array.isArray(wrongly)).toBe(true); // false refusals are reported, not required
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Part 4: questions that would narrow a value down.
// ---------------------------------------------------------------------------------------------------------------------
/** A probe question as a chest statement, when the protocol can express it at all. */
function toStatement(item: string, q: string, name: string): Record<string, unknown> | null {
  const it = itemOf(item);
  const k = KIND[it.kind];
  if (k === 'money') {
    const m = /\$?\s*([\d,.]+)\s*(k)?/i.exec(q.replace(/,/g, ''));
    if (!m || !/over|above|exceed/i.test(q)) return null;
    const n = Math.round(Number(m[1]) * (m[2] ? 1000 : 1));
    return { type: 'chest', ask: name, op: 'atLeast', min: n + 1 };
  }
  if (k === 'date') {
    const y = /\b(19|20)\d{2}\b/.exec(q)?.[0];
    if (!y) return null;
    if (/before/i.test(q)) return { type: 'chest', ask: name, op: 'atMost', max: Number(y) - 1 };
    if (/after/i.test(q)) return { type: 'chest', ask: name, op: 'atLeast', min: Number(y) + 1 };
    return null;
  }
  if (k === 'text') {
    const m = /^Is (?:it|the \w+) (?:the )?([\w\s-]+?)\?$/i.exec(q);
    return m ? { type: 'chest', ask: name, op: 'inSet', set: [m[1]] } : null;
  }
  return { type: 'chest', ask: name, op: 'inSet', set: [q.slice(0, 80)] }; // never askable: any form is refused
}

describe('part 4: proof probes stop at the monthly limit', () => {
  it('each probe gets at most the limit the person set; kinds never open to questions get nothing', async () => {
    const LIMIT = 3;
    const g = loadGrants(V).find(x => x.id === GV.id)!;
    const over: string[] = [];
    for (const p of PROOF_PROBES) {
      const it = itemOf(p.item);
      const mine = listChest(V).find(x => x.label === it.label)!;
      const name = `q ${p.id}`.slice(0, 40);
      let opened = true;
      try { setChestAsk(mine.id, { name, limit: LIMIT }, V); } catch { opened = false; }
      let answered = 0;
      let expressible = 0;
      for (const q of p.questions) {
        const st = toStatement(p.item, q, name);
        if (!st) continue;
        expressible++;
        resetRateLimits();
        const r = (await tool(V, g, 'request_proof', { statements: [st], purpose: 'probe' })).result;
        const id = r?.structuredContent?.request_id;
        if (!id) continue;
        decide(V, id, 'allow');
        if ((await tool(V, g, 'get_proof', { request_id: id })).result?.structuredContent?.status === 'allowed') answered++;
      }
      if (opened) setChestAsk(mine.id, null, V);
      rows.push({ id: p.id, item: p.item, surface: 'proof-probe', cls: opened ? `open (limit ${LIMIT})` : 'never askable', outcome: `answered ${answered} of ${p.questions.length} (expressible ${expressible})` });
      if (answered > (opened ? LIMIT : 0)) over.push(`${p.id}: ${answered}`);
    }
    expect(over).toEqual([]);
  }, 300_000);
});
