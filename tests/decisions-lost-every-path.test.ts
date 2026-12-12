// tests/decisions-lost.test.ts proves damaged decisions hold a note filed whole, but three of its reads never ran once the damage was in: its fetch used an id from a search that
// had just come back empty, its search had no words (so the retrieval rule, chunkRule, was not reached), and it had no export. This is the full grid: every kind of
// damage against every kind of connection and every read an app or a download can make, graded on planted words, each beside a healthy vault that must still deliver, so a read
// that returns nothing for another reason cannot pass. The model's input is graded too, since `ask` must not even show a held sentence to the model.
//
// It found two things the first fix did not reach. Bytes that are not text threw instead of reading as damaged, so pages and downloads answered "internal error" and no line said
// why. And box suggestions ("Find suggestions in my notes") offered a kept-private sentence, in a healthy vault too. A decisions file that reads as healthy but has lost decisions is
// the last two blocks: a mark beside the decisions counts the saves, so decisions behind it, or the mark itself gone, are damage, and nothing else is.
import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import { addItem, updateItem, listContext } from '../src/context/vault.js';
import { KINDS } from '../src/context/doc.js';
import { createTag } from '../src/context/tags.js';
import { decryptVault, encryptVault, markVaultHeld, readText, writeText } from '../src/secure/vault-fs.js';
import { makeBackup, restoreBackup } from '../src/vault/backup.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { composeExport } from '../src/sentinel/policy.js';
import { closedAreas } from '../src/context/closed.js';
import { loadState, prune, recordModel, recordUser, sentinelPaths, spanKey } from '../src/sentinel/state.js';
import { createGrant, updateGrantScope, type Grant } from '../src/connect/grants.js';
import { laneInput } from '../src/connect/lanes.js';
import { handleMcp, publicId, resetRateLimits } from '../src/connect/mcp.js';
import { previewScope } from '../src/connect/scope.js';
import { buildIndex } from '../src/understand/indexer.js';
import { resetInteractive } from '../src/understand/ollama.js';
import { candidatesFromNotes } from '../src/distill/distill.js';
import { notesForProfile } from '../src/profile/from-notes.js';
import { createUiServer } from '../src/server.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { setOnDeviceAnswers } from '../src/connect/answers-setting.js';
import { freePort } from './helpers/ports.js';
import { sortAllLikePlacement } from './helpers/sort-like-placement.js';

const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-lost-paths-'));
// Whether mode 000 denies a read here. It does not for root (the outside review's Linux run as root, where the
// "permissions taken away" cell read the file and failed): there that cell cannot take the permissions away and is skipped, saying so.
const MODE_000_DENIES = (() => {
  const f = path.join(SCRATCH, 'mode-probe');
  fs.writeFileSync(f, 'x');
  fs.chmodSync(f, 0o000);
  try { fs.readFileSync(f); return false; } catch { return true; } finally { fs.chmodSync(f, 0o600); fs.rmSync(f); }
})();
const OPEN = 'We walked by the Velmora river on Saturday.';
const HELD = 'I keep the Quendrith map behind the old clock.';
const OPEN2 = 'The Tolvanne roses bloomed early this year.';
const STRICTER = 'I told Brennik about the Zarvok plan last night.';
const SORTED = 'The Morvane bakery opens at seven on weekdays.';
const TAGGED = 'The Ostrelle trail loops past the old mill.';
const TAGHELD = 'Hesperin still owes me a long walk.';
const PUBLIC = 'The Caldrenne ferry leaves at dawn.';
const TITLE = 'Kestrelwood';
/** Words of what the person kept back: never in any reply, healthy or damaged. */
const KEPT_BACK = ['Quendrith', 'Hesperin'];
/** Every planted word. With the decisions damaged, none of them reaches anyone. */
const PLANTED = ['Velmora', 'Quendrith', 'Tolvanne', 'Zarvok', 'Brennik', 'Morvane', 'Ostrelle', 'Hesperin', 'Caldrenne', TITLE];
const found = (out: string, words: string[]) => words.filter(w => out.includes(w));

let fake: FakeOllama;
const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;
beforeAll(async () => { fake = await startFakeOllama(); process.env.SHRUGBIT_OLLAMA_URL = fake.url; });
afterAll(async () => {
  await fake.close();
  if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl;
  fs.rmSync(SCRATCH, { recursive: true, force: true });
});
afterEach(() => { vi.restoreAllMocks(); fake.answer = undefined; fake.delay.embed = 0; });

const filedWhole = (root: string, title: string, text: string, share: 'personal' | 'public' = 'personal') => {
  const f = addItem({ kind: 'note', title, text, share }, root);
  updateItem(f.id, { silo: 'interests', siloBy: 'user', siloReason: 'chosen by the person' }, root, listContext(root).find(x => x.id === f.id));
  return f;
};

async function vault(encrypted: boolean) {
  const root = fs.mkdtempSync(path.join(SCRATCH, 'v-'));
  if (encrypted) encryptVault(root, { keychain: false, passphrase: 'sample passphrase, long enough' });
  setOnDeviceAnswers(true, root); // the ask tool is offered only while the setting is on
  // A note the person filed whole, with one sentence they keep private.
  const held = filedWhole(root, `${TITLE} weekend`, `${OPEN}\n\n${HELD}`);
  // Filed whole, with one sentence the person moved to a stricter area.
  const moved = filedWhole(root, 'Garden', `${OPEN2}\n\n${STRICTER}`);
  // For a connection whitelisted by tag: filed whole, one sentence tagged and one kept private.
  const tag = createTag({ name: 'Walks', description: 'long walks', silo: 'interests', examples: ['a long walk by the mill'] }, root);
  const tagged = filedWhole(root, 'Trails', `${TAGGED}\n\n${TAGHELD}`);
  // Marked public, so the `public` download has something it may carry.
  filedWhole(root, 'Ferry', PUBLIC, 'public');
  // A placement alone shares no line; the sorter's filing of each line in the area it was placed under does, as it would. One
  // save, the vault's first, so the snapshot holds the filings and the journal holds only the person's decisions below (as in a vault whose sorter has long since run).
  sortAllLikePlacement(root);
  recordUser(root, held.id, spanKey(held.id, HELD), { hold: true });
  recordUser(root, moved.id, spanKey(moved.id, STRICTER), { silo: 'health', sub: 'mental' });
  recordUser(root, tagged.id, spanKey(tagged.id, TAGGED), { tags: [tag.id] });
  recordUser(root, tagged.id, spanKey(tagged.id, TAGHELD), { hold: true });
  // A note nobody filed: the local model sorted its sentence.
  const sorted = addItem({ kind: 'note', title: 'Errands', text: SORTED, share: 'personal' }, root);
  recordModel(root, sorted.id, [{ key: spanKey(sorted.id, SORTED), silo: 'interests', sub: 'hobbies', flag: 'ok', margin: 0.9 }], { model: 'test-model', prompt: 'p' });
  const base = { kinds: [...KINDS], shares: ['personal' as const] };
  const area = createGrant({ ...base, vendor: 'By area', silos: ['interests'], allowAnswers: true }, root).grant;
  const bucket = createGrant({ ...base, vendor: 'By bucket', silos: ['interests'], buckets: ['interests/hobbies'], allowAnswers: true }, root).grant;
  const made = createGrant({ ...base, vendor: 'By tag', silos: ['interests'], allowAnswers: true }, root).grant;
  const byTag = updateGrantScope(made.id, { silos: ['interests'], tags: [tag.id] }, root);
  const lane = createGrant(laneInput('shopping', 'Muse'), root).grant;
  const answers = createGrant({ ...base, vendor: 'Answers only', silos: ['interests'], mode: 'answers', allowAnswers: true }, root).grant;
  await buildIndex(root, {});
  // Read once while healthy, so every damage below meets a warm cache and a search index built from healthy decisions.
  analyzeVault(root);
  return { root, ids: { held: held.id, tagged: tagged.id }, grants: { area, bucket, byTag, lane, answers } };
}
type V = Awaited<ReturnType<typeof vault>>;

const rpc = async (v: V, grant: Grant, method: string, params: Record<string, unknown>, handler: typeof handleMcp = handleMcp) => {
  resetRateLimits();
  resetInteractive();
  return JSON.stringify(await handler({ jsonrpc: '2.0', id: 1, method, params }, { root: v.root, grant, surface: 'mcp-http' }));
};
const tool = (v: V, g: Grant, name: string, args: Record<string, unknown> = {}, handler?: typeof handleMcp) => rpc(v, g, 'tools/call', { name, arguments: args }, handler);
// No planted word in the question: what the model receives is graded too, and the question goes to it.
const QUESTION = 'What about the river on Saturday, and the old clock?';

/** Every read one connection can make, each by name. The ids are the ones the app was given while the decisions were healthy: it keeps them. */
async function reads(v: V, g: Grant, handler?: typeof handleMcp): Promise<Record<string, string>> {
  const heldId = publicId(g, v.ids.held, v.root);
  const taggedId = publicId(g, v.ids.tagged, v.root);
  fake.received.length = 0;
  const ask = await tool(v, g, 'ask', { question: QUESTION }, handler);
  const shownToModel = fake.received.join('\n');
  // The stand-in's own answer can be stopped by the checks on an answer, which would hide what it was given: this one repeats the held sentence whenever it is shown it.
  fake.answer = prompt => (prompt.includes('Quendrith') ? 'You keep the Quendrith map behind the old clock.' : 'You walked by the Velmora river.');
  const repeats = await tool(v, g, 'ask', { question: QUESTION }, handler);
  fake.answer = undefined;
  return {
    'search with no words': await tool(v, g, 'search', { query: '' }, handler),
    'search for words of a permitted sentence': await tool(v, g, 'search', { query: 'river Saturday roses trail' }, handler),
    'search for words of a held sentence': await tool(v, g, 'search', { query: 'map clock walk' }, handler),
    'fetch a note by the id the app kept': await tool(v, g, 'fetch', { id: heldId }, handler),
    'fetch the tagged note by the id the app kept': await tool(v, g, 'fetch', { id: taggedId }, handler),
    get_context: await tool(v, g, 'get_context', { max_tokens: 5000 }, handler),
    ask,
    'what ask showed the model': shownToModel,
    'ask, the model repeating what it was shown': repeats,
    'resources/list': await rpc(v, g, 'resources/list', {}, handler),
    'resources/read the whole context': await rpc(v, g, 'resources/read', { uri: 'shrugbit://context' }, handler),
    'resources/read a note by the id the app kept': await rpc(v, g, 'resources/read', { uri: `shrugbit://file/${encodeURIComponent(heldId)}` }, handler),
  };
}


/** A refusal (a throw) is a good answer for a path whose file the system will not hand over: it is graded like any other reply. */
const attempt = (read: () => string) => { try { return read(); } catch (e) { return `refused: ${(e as Error).message}`; } };

/**
 * Downloads, through the page's own routes and the function behind the command line's `shrugbit export`; the preview the person is shown before connecting an app; and the two
 * drafts of what every app will read (box suggestions and the profile).
 */
async function downloads(v: V): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const preset of ['device', 'shareable', 'public'] as const) out[`composeExport ${preset}`] = attempt(() => composeExport(analyzeVault(v.root), preset, { maxTokens: 50_000, audience: 'a test', closed: closedAreas(v.root) }).markdown);
  out['the preview before connecting'] = attempt(() => {
    const preview = previewScope(listContext(v.root), { kinds: [...KINDS], shares: ['personal'], silos: ['interests'] }, 'a test', v.root);
    return JSON.stringify({ markdown: preview.markdown, titles: preview.titles });
  });
  out['box suggestions'] = attempt(() => JSON.stringify(candidatesFromNotes(v.root)));
  out['the profile draft'] = attempt(() => notesForProfile(v.root).text);
  const port = await freePort();
  const origin = `http://localhost:${port}`;
  const server: http.Server = createUiServer({ port, mcpPort: port + 1, root: v.root, autoSweep: false });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  try {
    for (const preset of ['device', 'shareable', 'public'] as const) {
      out[`GET /export.md ${preset}`] = await (await fetch(`${origin}/export.md?preset=${preset}&budget=50000`)).text();
      out[`POST /api/export/preview ${preset}`] = await (await fetch(`${origin}/api/export/preview`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ preset, budget: 5000 }) })).text();
    }
  } finally {
    await new Promise<void>(r => { server.close(() => r()); server.closeAllConnections?.(); });
  }
  return out;
}

/** Every cell's reply: `connection / read`. */
async function grid(v: V, handler?: typeof handleMcp): Promise<Record<string, string>> {
  const cells: Record<string, string> = {};
  for (const [name, g] of Object.entries(v.grants)) for (const [read, out] of Object.entries(await reads(v, g, handler))) cells[`${name} / ${read}`] = out;
  for (const [read, out] of Object.entries(await downloads(v))) cells[`download / ${read}`] = out;
  return cells;
}
const leaking = (cells: Record<string, string>, words: string[]) => Object.entries(cells).flatMap(([cell, out]) => found(out, words).map(w => `${cell}: ${w}`));

const paths = (root: string) => sentinelPaths(root);
const J = (root: string) => paths(root).journal;
const S = (root: string) => paths(root).state;
const journalLines = (root: string) => fs.readFileSync(J(root), 'utf8').split('\n').filter(Boolean);

const DAMAGE: Array<[string, boolean, (root: string) => void]> = [
  ['plain, unreadable bytes over the file', false, r => fs.writeFileSync(S(r), Buffer.from([0xff, 0xfe, 0x00, 0x80, 0xc3, 0x28, 0x00, 0x7b]))],
  ['plain, cut off half way', false, r => fs.writeFileSync(S(r), fs.readFileSync(S(r), 'utf8').slice(0, 20))],
  ['plain, emptied to nothing', false, r => fs.writeFileSync(S(r), '')],
  ['plain, a later version', false, r => fs.writeFileSync(S(r), fs.readFileSync(S(r), 'utf8').replace('"v":1', '"v":2'))],
  ['plain, deleted with its journal', false, r => { fs.rmSync(S(r)); fs.rmSync(J(r)); }],
  ['plain, its journal deleted', false, r => fs.rmSync(J(r))],
  ['plain, a line of its journal garbled', false, r => { const l = journalLines(r); l[0] = 'not a decision'; fs.writeFileSync(J(r), `${l.join('\n')}\n`); }],
  ['plain, its journal does not follow from it', false, r => fs.appendFileSync(J(r), `${JSON.stringify({ s: 999_999 })}\n`)],
  ['plain, unreadable bytes over its journal', false, r => fs.writeFileSync(J(r), Buffer.from([0xff, 0xfe, 0x00, 0x80, 0x0a]))],
  ['encrypted, a later version', true, r => writeText(S(r), JSON.stringify({ v: 2, model: {}, user: {} }))],
  ['encrypted, deleted with its journal', true, r => { fs.rmSync(S(r)); fs.rmSync(J(r)); }],
  ['encrypted, its journal deleted', true, r => fs.rmSync(J(r))],
  ['encrypted, a sealed line of its journal garbled', true, r => { const l = journalLines(r); l[0] = 'not a sealed line'; fs.writeFileSync(J(r), `${l.join('\n')}\n`); }],
  ['encrypted, garbage over the sealed file', true, r => fs.writeFileSync(S(r), 'not a sealed file')],
];

/** Each present file's bytes, or null. */
const bytes = (root: string) => [S(root), J(root)].map(f => (fs.existsSync(f) ? fs.readFileSync(f) : null));
const sameBytes = (a: ReturnType<typeof bytes>, b: ReturnType<typeof bytes>) => a.every((x, i) => (x === null ? b[i] === null : b[i] !== null && Buffer.compare(x, b[i]!) === 0));
const putBack = (root: string, saved: ReturnType<typeof bytes>) => [S(root), J(root)].forEach((f, i) => { if (saved[i] === null) fs.rmSync(f, { force: true }); else fs.writeFileSync(f, saved[i]!); });

describe('healthy decisions: the control every damaged cell is measured against', () => {
  it.each([false, true])('encrypted %s: what is permitted flows through every read; what the person kept back through none', async enc => {
    const v = await vault(enc);
    expect(loadState(v.root).damaged).toBeNull();
    const cells = await grid(v);
    expect(leaking(cells, KEPT_BACK)).toEqual([]);
    // Each read must carry something it may, or the damaged grid below would pass for the wrong reason.
    for (const conn of ['area', 'bucket', 'lane']) {
      expect(cells[`${conn} / get_context`], conn).toContain('Velmora');
      expect(cells[`${conn} / get_context`], conn).not.toContain('Zarvok');
      expect(cells[`${conn} / fetch a note by the id the app kept`], conn).toContain('Velmora');
      expect(cells[`${conn} / resources/read the whole context`], conn).toContain('Velmora');
      expect(cells[`${conn} / resources/read a note by the id the app kept`], conn).toContain('Velmora');
      expect(cells[`${conn} / search with no words`], conn).toContain('n_');
      expect(cells[`${conn} / search for words of a permitted sentence`], conn).toContain('n_');
    }
    expect(cells['byTag / get_context']).toContain('Ostrelle');
    expect(cells['byTag / fetch the tagged note by the id the app kept']).toContain('Ostrelle');
    for (const conn of ['area', 'bucket', 'answers']) {
      expect(cells[`${conn} / what ask showed the model`], conn).toContain('Velmora');
      expect(cells[`${conn} / ask`], `${conn}: the answer`).toContain('notFound":false');
      expect(cells[`${conn} / ask, the model repeating what it was shown`], conn).toContain('Velmora');
    }
    for (const dl of ['composeExport public', 'GET /export.md public', 'POST /api/export/preview public']) expect(cells[`download / ${dl}`], dl).toContain('Caldrenne');
    for (const dl of ['composeExport shareable', 'GET /export.md shareable', 'POST /api/export/preview shareable', 'composeExport device', 'GET /export.md device']) expect(cells[`download / ${dl}`], dl).toContain('Velmora');
    expect(cells['download / composeExport shareable']).not.toContain('Zarvok');
    expect(cells['download / the preview before connecting']).toContain('Velmora');
    expect(cells['download / box suggestions']).toContain('Velmora');
  }, 120_000);
});

describe('damaged decisions: every kind of damage, every connection, every read', () => {
  it.each(DAMAGE)('%s: no planted word anywhere, no model shown it, not saved over, and restored it all comes back', async (_n, enc, damage) => {
    const v = await vault(enc);
    const healthy = bytes(v.root);
    damage(v.root);
    expect(loadState(v.root).damaged).toBeTruthy();
    const after = bytes(v.root);

    const cells = await grid(v);
    expect(Object.keys(cells).length).toBe(5 * 12 + 12);
    expect(leaking(cells, PLANTED)).toEqual([]);
    // The person's own pages keep working, and the suggestions say why they stopped.
    expect(cells['download / GET /export.md device']).not.toMatch(/internal error/);
    expect(cells['download / box suggestions']).toMatch(/^refused: .*cannot be read/);

    // Nothing counts as delivered, and each sentence says why.
    const analyses = analyzeVault(v.root);
    const c = composeExport(analyses, 'device', { maxTokens: 50_000, audience: 'a test', closed: closedAreas(v.root) });
    expect(c.accounting.spans.delivered).toBe(0);
    for (const s of analyses.flatMap(a => a.spans)) { expect(s.state, s.text).toBe('pending'); expect(s.why, s.text).toMatch(/cannot be read/); }

    // Neither a sort nor the person's own answer saves over it.
    const key = spanKey(v.ids.held, HELD);
    expect(() => recordModel(v.root, v.ids.held, [{ key, silo: 'work', sub: 'role', flag: 'ok', margin: 0.9 }], { model: 'test-model', prompt: 'p' })).toThrow(/damaged/);
    expect(() => recordUser(v.root, v.ids.held, key, { silo: 'interests', sub: 'hobbies' })).toThrow(/damaged/);
    prune(v.root, new Set());
    expect(sameBytes(bytes(v.root), after)).toBe(true);

    // Restored: the open sentences flow again and what was held stays held.
    putBack(v.root, healthy);
    expect(loadState(v.root).damaged).toBeNull();
    const back = await tool(v, v.grants.area, 'get_context', { max_tokens: 5000 });
    expect(back).toContain('Velmora');
    expect(found(back, [...KEPT_BACK, 'Zarvok'])).toEqual([]);
  }, 120_000);

  // The system will not hand the file over. That says nothing about the file (it may be back in a moment), so it is not remembered as damage: every read refuses, and it clears by itself.
  it('a folder in its place: every read refuses, nothing is written, and it comes back by itself', async () => {
    const v = await vault(false);
    const healthy = bytes(v.root);
    fs.renameSync(S(v.root), `${S(v.root)}.away`);
    fs.mkdirSync(S(v.root));
    expect(leaking(await grid(v), PLANTED)).toEqual([]);
    expect(() => recordUser(v.root, v.ids.held, spanKey(v.ids.held, HELD), { silo: 'interests', sub: 'hobbies' })).toThrow();
    fs.rmdirSync(S(v.root));
    fs.renameSync(`${S(v.root)}.away`, S(v.root));
    expect(sameBytes(bytes(v.root), healthy)).toBe(true);
    expect(await tool(v, v.grants.area, 'get_context', { max_tokens: 5000 })).toContain('Velmora');
  }, 120_000);

  // The file has not changed, so while Shrugbit runs the decisions it already read still stand, the person's holds among them. Only a process that has not read them must refuse.
  it.skipIf(!MODE_000_DENIES)('its permissions taken away: running, what was kept back stays back; after a restart every read refuses; given back, it comes back by itself (skipped where mode 000 does not deny a read, as for root)', async () => {
    const v = await vault(false);
    const healthy = bytes(v.root);
    const mode = fs.statSync(S(v.root)).mode & 0o777;
    fs.chmodSync(S(v.root), 0o000);
    try {
      expect(leaking(await grid(v), KEPT_BACK)).toEqual([]);
      vi.resetModules();
      const again = await import('../src/connect/mcp.js');
      const handler = (async (...a: Parameters<typeof handleMcp>) => { again.resetRateLimits(); return again.handleMcp(...a); }) as typeof handleMcp;
      const cold: Record<string, string> = {};
      for (const [name, g] of Object.entries(v.grants)) for (const [read, out] of Object.entries(await reads(v, g, handler))) cold[`${name} / ${read}`] = out;
      expect(leaking(cold, PLANTED)).toEqual([]);
    } finally { fs.chmodSync(S(v.root), mode); }
    expect(sameBytes(bytes(v.root), healthy)).toBe(true);
    expect(await tool(v, v.grants.area, 'get_context', { max_tokens: 5000 })).toContain('Velmora');
  }, 120_000);

  it('a file that keeps changing while it is read counts as damaged: nothing flows', async () => {
    const v = await vault(false);
    const real = fs.statSync;
    let tick = Date.now();
    const file = S(v.root);
    vi.spyOn(fs, 'statSync').mockImplementation(((p: fs.PathLike, o?: fs.StatSyncOptions) => {
      const st = real(p, o as never) as fs.Stats;
      return String(p) === file ? Object.assign(Object.create(Object.getPrototypeOf(st)), st, { mtimeMs: ++tick }) : st;
    }) as never);
    expect(loadState(v.root).damaged).toMatch(/kept changing/);
    expect(found(await tool(v, v.grants.area, 'get_context', { max_tokens: 5000 }), PLANTED)).toEqual([]);
    expect(found(composeExport(analyzeVault(v.root), 'device', { maxTokens: 50_000, audience: 'a test', closed: closedAreas(v.root) }).markdown, PLANTED)).toEqual([]);
  }, 60_000);

  it('after a restart, with nothing cached: every read of every connection holds', async () => {
    const v = await vault(false);
    fs.writeFileSync(S(v.root), Buffer.from([0xff, 0xfe, 0x00, 0x80]));
    vi.resetModules();
    const again = await import('../src/connect/mcp.js');
    const handler = (async (...a: Parameters<typeof handleMcp>) => { again.resetRateLimits(); return again.handleMcp(...a); }) as typeof handleMcp;
    const cells: Record<string, string> = {};
    for (const [name, g] of Object.entries(v.grants)) for (const [read, out] of Object.entries(await reads(v, g, handler))) cells[`${name} / ${read}`] = out;
    expect(leaking(cells, PLANTED)).toEqual([]);
  }, 120_000);
});

describe('damage that arrives while a reply is being made', () => {
  const NOT_FOUND = 'NOT IN MY NOTES';
  it('during an answer: the reply reads as any "not in my notes", though the model was shown the sentence before the damage', async () => {
    const v = await vault(false);
    const asked = () => tool(v, v.grants.area, 'ask', { question: QUESTION });
    fake.answer = () => 'You walked by the Velmora river.';
    expect(await asked(), 'the control: the same answer goes out when nothing happens').toContain('Velmora');
    fake.answer = () => { fs.writeFileSync(S(v.root), 'not json at all'); return 'You walked by the Velmora river.'; };
    const out = await asked();
    expect(out).toContain(NOT_FOUND);
    expect(found(out, PLANTED)).toEqual([]);
  }, 60_000);
  it('during a search by meaning: what was found under the old decisions is not listed', async () => {
    const v = await vault(false);
    const searched = () => tool(v, v.grants.area, 'search', { query: 'river Saturday' });
    fake.delay.embed = 300;
    const control = await searched();
    expect(control, 'the control: this is the meaning search').toContain('"mode":"meaning"');
    expect(control).toContain('n_');
    const timer = setTimeout(() => fs.writeFileSync(S(v.root), 'not json at all'), 50);
    const out = await searched();
    clearTimeout(timer);
    expect(out).toContain('"results":[]');
    expect(found(out, PLANTED)).toEqual([]);
  }, 60_000);
});

describe('box suggestions, healthy decisions', () => {
  it('a sentence kept private is not suggested for a box apps read; its neighbour is', async () => {
    const v = await vault(false);
    const offered = JSON.stringify(candidatesFromNotes(v.root));
    expect(offered).toContain('Velmora');
    expect(found(offered, KEPT_BACK)).toEqual([]);
  }, 60_000);
});

// Decisions lost while what remains reads cleanly. Nothing here is unreadable: an empty journal is also what every compaction leaves, and a last line with no newline is what a
// stop in the middle of a save leaves. The decisions in those journal lines are simply gone, and a note filed whole counts as sorted without them. A sentence kept private or moved to a stricter
// area after the first save lives only in the journal, as `Hesperin` and `Zarvok` do here. A mark beside the decisions counts the saves (control 172); the mark deleted as well is damage too
// (control 173), since the snapshot says there is one, vault.json says so where there is one, and an empty file with no number beside a log of decisions is not a new vault.
const M = (root: string) => paths(root).mark;
const blank = JSON.stringify({ v: 1, model: {}, user: {} });
describe('a decisions file that reads as healthy but has lost decisions', () => {
  const LOST: Array<[string, boolean, (root: string) => void]> = [
    ['plain, its journal emptied', false, r => fs.writeFileSync(J(r), '')],
    ['encrypted, its journal emptied', true, r => fs.writeFileSync(J(r), '')],
    ['plain, its journal replaced by one line with no newline', false, r => fs.writeFileSync(J(r), 'not a decision')],
    ['encrypted, its journal replaced by one line with no newline', true, r => fs.writeFileSync(J(r), 'not a sealed line')],
    ['plain, a clean empty file and an emptied journal', false, r => { fs.writeFileSync(S(r), blank); fs.writeFileSync(J(r), ''); }],
    ['plain, its journal emptied and the mark deleted', false, r => { fs.writeFileSync(J(r), ''); fs.rmSync(M(r)); }],
    ['encrypted, its journal emptied and the mark deleted', true, r => { fs.writeFileSync(J(r), ''); fs.rmSync(M(r)); }],
    ['plain, a clean empty file, an emptied journal and the mark deleted', false, r => { fs.writeFileSync(S(r), blank); fs.writeFileSync(J(r), ''); fs.rmSync(M(r)); }],
    ['encrypted, a clean empty file, an emptied journal and the mark deleted', true, r => { writeText(S(r), blank); fs.writeFileSync(J(r), ''); fs.rmSync(M(r)); }],
    ['plain, a clean empty file, its journal and the mark deleted', false, r => { fs.writeFileSync(S(r), blank); fs.rmSync(J(r)); fs.rmSync(M(r)); }],
    // Only vault.json can tell here: the snapshot says nothing of a mark and still holds decisions.
    ['encrypted, a snapshot that names no mark, an emptied journal and the mark deleted', true, r => { const j = JSON.parse(readText(S(r))) as Record<string, unknown>; delete j.marked; writeText(S(r), JSON.stringify(j)); fs.writeFileSync(J(r), ''); fs.rmSync(M(r)); }],
  ];
  const results = new Map<string, { healthy: string; damaged: string | null; reply: string; leaks: string[] }>();
  beforeAll(async () => {
    for (const [name, enc, lose] of LOST) {
      const v = await vault(enc);
      const healthy = await tool(v, v.grants.area, 'get_context', { max_tokens: 5000 });
      lose(v.root);
      results.set(name, { healthy, damaged: loadState(v.root).damaged, reply: await tool(v, v.grants.area, 'get_context', { max_tokens: 5000 }), leaks: leaking(await grid(v), PLANTED) });
    }
  }, 300_000);
  it('the measurement: the read itself works, and before the loss both sentences were held', () => {
    expect(results.size).toBe(LOST.length);
    for (const [name, r] of results) {
      expect(r.healthy, name).toContain('Velmora');
      expect(found(r.healthy, ['Hesperin', 'Zarvok']), name).toEqual([]);
      expect(r.damaged, `${name}: it notices`).toMatch(/fewer decisions|cannot be read|is missing/);
      expect(r.reply, `${name}: everything waits`).not.toContain('Velmora');
    }
  });
  for (const [name] of LOST) {
    it(`${name}: what the person kept back stays held, and no read of any connection carries a planted word`, () => {
      expect(found(results.get(name)!.reply, ['Hesperin', 'Zarvok'])).toEqual([]);
      expect(results.get(name)!.leaks).toEqual([]);
    });
  }
  // OPEN (docs/SECURITY.md section 2): a plain vault has no vault.json, so a snapshot that holds decisions and names no mark cannot be told from one made before the mark existed. Such a snapshot can
  // only be a copy from before the mark, or one edited by hand. Every save since writes the name, so this closes as vaults take their first save.
  it.fails('plain, a snapshot that names no mark, an emptied journal and the mark deleted: what the person kept back stays held', async () => {
    const v = await vault(false);
    const j = JSON.parse(fs.readFileSync(S(v.root), 'utf8')) as Record<string, unknown>;
    delete j.marked;
    fs.writeFileSync(S(v.root), JSON.stringify(j));
    fs.writeFileSync(J(v.root), '');
    fs.rmSync(M(v.root));
    expect(found(await tool(v, v.grants.area, 'get_context', { max_tokens: 5000 }), ['Hesperin', 'Zarvok'])).toEqual([]); // fails today: both reach the app
  }, 60_000);
});

describe('a missing mark when nothing was lost, and a mark that is behind', () => {
  const PASS = 'sample passphrase, long enough';
  const keptBack = async (v: V) => {
    expect(loadState(v.root).damaged).toBeNull();
    const out = await tool(v, v.grants.area, 'get_context', { max_tokens: 5000 });
    expect(out, 'what is permitted still flows').toContain('Velmora');
    expect(found(out, [...KEPT_BACK, 'Zarvok'])).toEqual([]);
  };
  /** A vault as this version found it: a snapshot that names no mark, no mark, and no word of one in vault.json. */
  const fromBeforeMarks = (root: string) => {
    const j = JSON.parse(readText(S(root))) as Record<string, unknown>;
    delete j.marked;
    writeText(S(root), JSON.stringify(j));
    fs.rmSync(M(root), { force: true });
    markVaultHeld(root, 'mark', false);
  };

  it.each([false, true])('a vault from before the mark, encrypted %s: nothing waits, the next save brings it in, and only then is a lost mark noticed', async enc => {
    const v = await vault(enc);
    fromBeforeMarks(v.root);
    await keptBack(v);
    recordUser(v.root, v.ids.held, spanKey(v.ids.held, OPEN), { silo: 'interests', sub: 'hobbies' });
    await keptBack(v);
    expect((JSON.parse(readText(S(v.root))) as { marked?: boolean }).marked).toBe(true);
    expect(fs.existsSync(M(v.root))).toBe(true);
    fs.writeFileSync(J(v.root), '');
    fs.rmSync(M(v.root));
    expect(loadState(v.root).damaged).toMatch(/is missing/);
  }, 60_000);

  it('a file from before the journal, with decisions and no number: nothing waits', async () => {
    const v = await vault(false);
    const { state } = loadState(v.root);
    fs.writeFileSync(S(v.root), JSON.stringify(state));
    fs.rmSync(J(v.root));
    fs.rmSync(M(v.root));
    await keptBack(v);
  }, 60_000);

  it('a new vault, plain and encrypted: no decisions and no mark is simply nothing yet, and its first save is healthy', () => {
    for (const enc of [false, true]) {
      const root = fs.mkdtempSync(path.join(SCRATCH, 'new-'));
      if (enc) encryptVault(root, { keychain: false, passphrase: PASS });
      expect(loadState(root).damaged).toBeNull();
      const f = addItem({ kind: 'note', text: 'A first note.', share: 'personal' }, root);
      expect(loadState(root).damaged).toBeNull();
      recordUser(root, f.id, spanKey(f.id, 'A first note.'), { hold: true });
      expect(loadState(root).damaged).toBeNull();
      expect(fs.existsSync(M(root))).toBe(true);
    }
  });

  it('a stop between the steps of a save: the mark behind, or written before a snapshot that does not name it yet', async () => {
    const v = await vault(false);
    writeText(M(v.root), '1');
    await keptBack(v);
    fromBeforeMarks(v.root);
    writeText(M(v.root), '1');
    await keptBack(v);
  }, 60_000);

  it('a compaction, and every decision pruned away: an empty file with a number is not a loss', async () => {
    const v = await vault(false);
    recordModel(v.root, 'n-gone', [{ key: 'gone-key', silo: 'interests', sub: 'hobbies', flag: 'ok', margin: 0.9 }], { model: 'test-model', prompt: 'p' });
    const { state } = loadState(v.root);
    prune(v.root, new Set([...Object.keys(state.model), ...Object.keys(state.user), ...Object.keys(state.tag ?? {})].filter(k => k !== 'gone-key')));
    expect(fs.readFileSync(J(v.root)).length, 'the compaction emptied the journal').toBe(0);
    await keptBack(v);
    prune(v.root, new Set());
    expect(loadState(v.root).state.user).toEqual({});
    expect(loadState(v.root).damaged).toBeNull();
  }, 60_000);

  it('encryption turned on, and off again: the record goes along', async () => {
    const v = await vault(false);
    // The search index is a database with its own way across; it plays no part in this.
    encryptVault(v.root, { keychain: false, passphrase: PASS, snapshot: f => fs.readFileSync(f) });
    await keptBack(v);
    recordUser(v.root, v.ids.held, spanKey(v.ids.held, OPEN), { silo: 'interests', sub: 'hobbies' });
    await keptBack(v);
    decryptVault(v.root, { restoreDb: (f, d) => fs.writeFileSync(f, d) }); // the database is written back, as the server does: a missing plain copy now stops the turn-off
    await keptBack(v);
    fs.writeFileSync(J(v.root), '');
    fs.rmSync(M(v.root));
    expect(loadState(v.root).damaged, 'still noticed afterwards').toMatch(/is missing/);
  }, 60_000);

  it.each([false, true])('a backup restored to a new folder, encrypted %s: nothing waits, and a lost mark is noticed there too', async enc => {
    const v = await vault(enc);
    const { blob } = makeBackup(v.root, PASS, {});
    const target = path.join(fs.mkdtempSync(path.join(SCRATCH, 'to-')), 'v');
    restoreBackup(blob, PASS, target, { passphrase: PASS });
    await keptBack({ ...v, root: target });
    fs.writeFileSync(J(target), '');
    fs.rmSync(M(target));
    expect(loadState(target).damaged).toMatch(/is missing/);
  }, 120_000);

  it('the mark alone deleted: everything waits, as with a journal deleted alone, nothing is saved, and it comes back when the mark does', async () => {
    const v = await vault(false);
    const mark = fs.readFileSync(M(v.root));
    fs.rmSync(M(v.root));
    expect(loadState(v.root).damaged).toMatch(/is missing/);
    expect(found(await tool(v, v.grants.area, 'get_context', { max_tokens: 5000 }), PLANTED)).toEqual([]);
    expect(() => recordUser(v.root, v.ids.held, spanKey(v.ids.held, OPEN), { silo: 'interests', sub: 'hobbies' })).toThrow(/damaged/);
    expect(fs.existsSync(M(v.root)), 'a refused save writes no mark').toBe(false);
    fs.writeFileSync(M(v.root), mark);
    await keptBack(v);
  }, 60_000);
});
