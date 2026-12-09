// Each finding as a test of the behaviour that must hold. Written first against
// the committed tree e0ab0c4, where F1, F2, F3, F5, F7 and F10 fail (the reproduction), then run on, where they pass. The file
// runs unchanged on both: strict filing is turned off where the switch exists, so each test measures its own protection and not the
// strict-filing hold. Simulated notes, temporary vaults, loopback only; no model is called.
import { describe, it, expect, afterAll, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { addItem, getContext } from '../src/context/vault.js';
import * as tagsMod from '../src/context/tags.js';
import { compileWhitelist, createTag } from '../src/context/tags.js';
import { analyzeVault, type SpanView } from '../src/sentinel/analyze.js';
import { loadState, recordModel, recordSubjectChecks, recordTags, recordUser, recordWholeNote } from '../src/sentinel/state.js';
import { spanGate } from '../src/sentinel/policy.js';
import { createGrant, loadGrants, updateGrantScope } from '../src/connect/grants.js';
import { WHOLE_NOTE_BY, enableWholeNote } from '../src/sentinel/whole-note.js';
import { noteHash, wholeNoteGeneration } from '../src/sentinel/whole-note-config.js';
import { ensureHome } from '../src/home.js';
import { KINDS } from '../src/context/doc.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { createUiServer } from '../src/server.js';
import { freePort } from './helpers/ports.js';

process.env.CI = '1';
const roots: string[] = [];
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
/** Strict filing off where the switch exists; a no-op on e0ab0c4, which has no switch. */
const strictOff = (root: string) => { (tagsMod as unknown as { setStrictFiling?: (on: boolean, root: string) => void }).setStrictFiling?.(false, root); };
const vault = (name: string) => { const r = fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-audit1205-${name}-`)); roots.push(r); strictOff(r); return r; };
const spansOf = (root: string, id: string) => analyzeVault(root).find(a => a.file.id === id)!.spans.filter(s => s.unit !== 'heading');
const spanOf = (root: string, id: string, text: string): SpanView => spansOf(root, id).find(s => s.text === text)!;
const editNote = (root: string, id: string, from: string, to: string) => { const f = path.join(ensureHome(root).context, getContext(id, root)!.file); fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(from, to)); };
type Model = { silo: string; sub: string; margin?: number; alts?: string[] };
function sorted(root: string, id: string, model: (t: string) => Model) {
  recordModel(root, id, spansOf(root, id).map(s => { const m = model(s.text); return { key: s.key, silo: m.silo as never, sub: m.sub, flag: 'ok' as const, margin: m.margin ?? 0.9, alts: m.alts ?? [`${m.silo}/${m.sub}`] }; }), { model: 'embed:test', prompt: 'embed-v1' });
}

// ---------- a server on a free loopback port ----------
let server: http.Server | null = null;
let origin = '';
async function serve(root: string) {
  const port = await freePort();
  origin = `http://127.0.0.1:${port}`;
  server = createUiServer({ port, mcpPort: port + 1, root, autoSweep: false });
  await new Promise<void>(r => server!.listen(port, '127.0.0.1', () => r()));
}
afterEach(() => { server?.close(); server = null; });
const post = async (p: string, body: unknown) => { const r = await fetch(`${origin}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json() as any }; };
type Item = { fileId: string; key: string; text: string; kind: string; lines?: Array<{ key: string }>; also?: Array<{ fileId: string; key: string }>; oneLine?: true; suggest?: { tag: string; noBulk?: true } };
const list = async () => (await post('/api/review/list', { limit: 1000 })).json as { items: Item[]; batches: Array<{ lines: Array<{ fileId: string; key: string }> }>; quick: Array<{ lines: Array<{ fileId: string; key: string }> }>; phones: Array<{ fileId: string; key: string }> };
async function contextFor(root: string, scope: { silos?: string[]; tags?: string[] }): Promise<string> {
  resetRateLimits();
  const g = createGrant({ vendor: `App ${Math.random()}`, kinds: [...KINDS], shares: ['personal'], ...(scope.silos ? { silos: scope.silos as never } : {}) }, root).grant;
  if (scope.tags) updateGrantScope(g.id, compileWhitelist(scope.tags, root), root);
  const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_context', arguments: { max_tokens: 50000 } } }, { root, grant: loadGrants(root).find(x => x.id === g.id)!, surface: 'mcp-stdio' }) as { result: { content: Array<{ text: string }> } };
  return r.result.content[0].text;
}

describe('A bulk "Looks right" (an area-only answer) does not stop the re-check of a reader filing', () => {
  it('a reader filing stands while the note is unchanged; after "Looks right" and a later edit of the note, it is taken back', () => {
    const root = vault('f1');
    const garden = createTag({ name: 'Garden', description: 'My vegetable plot and what grows there.', silo: 'interests', examples: ['Sowed the beans in row three.'] }, root).id;
    enableWholeNote(root);
    const L = 'Sowed the broad beans by the shed.';
    const id = addItem({ kind: 'note', title: 'Saturday', text: L, share: 'personal' }, root).id;
    sorted(root, id, () => ({ silo: 'interests', sub: 'hobbies', alts: ['interests/hobbies', 'interests/media'] }));
    const key = spanOf(root, id, L).key;
    recordTags(root, id, [{ key, tag: null, top: [garden, 'media'], margin: 0.01, second: 0.3 }], `sig-${id}`);
    const f = analyzeVault(root).find(a => a.file.id === id)!.file;
    recordWholeNote(root, id, [{ key, sig: loadState(root).state.tag![key].sig, h: 'h-1', nh: noteHash(f.title, f.body), g: wholeNoteGeneration(root)!, tag: garden, chk: { mentions: [garden], own: true } }], WHOLE_NOTE_BY);
    expect(spanOf(root, id, L).tags).toEqual([garden]);
    // One tap on "Looks right" for the area (an area-only answer), the note unchanged: the filing stands.
    recordUser(root, id, key, { area: 'interests' });
    expect(spanOf(root, id, L).user?.area).toBe('interests');
    expect(spanOf(root, id, L).tags).toEqual([garden]);
    // The note is edited: a private line now comes before L. The reader never read this text, so its filing is taken back.
    editNote(root, id, L, `Mum's chemo starts on Monday. ${L}`);
    expect(spanOf(root, id, L).tags).toEqual([]);
  });
});

describe('The bulk phone-line filing refuses a line with an inherited lock or any private sign', () => {
  it('"Mum\'s chemo... Call her on <number>": the phone line is not listed, a forged request files nothing, and no Family app reads it', async () => {
    const root = vault('f2');
    const A = "Mum's chemo is going badly.";
    const B = 'Call her on 510-555-0123 if it gets worse.';
    const id = addItem({ kind: 'note', title: 'Mum', text: `${A} ${B}`, share: 'personal' }, root).id;
    sorted(root, id, t => (t === A ? { silo: 'health', sub: 'condition' } : { silo: 'family', sub: 'relatives' }));
    const b = spanOf(root, id, B);
    // The phone line takes the Health lock from the line before.
    expect(b.silos).toContain('health');
    await serve(root);
    expect((await list()).phones.map(p => p.key)).not.toContain(b.key);
    const r = await post('/api/review/file-phones', { lines: [{ fileId: id, key: b.key }] });
    expect(r.json.filed).toBe(0);
    expect(loadState(root).state.user[b.key]).toBeUndefined();
    expect(await contextFor(root, { silos: ['family'] })).not.toContain('510-555-0123');
  });
});

describe('One tap never files a copy in another note when the copy or its note shows a lock or a private sign', () => {
  it('Kids tapped on "She is doing much better now." files the line in the note about the children only, never its copy in the chemo note', async () => {
    const root = vault('f3');
    const kids = createTag({ name: 'The kids', description: 'Our children, school and their friends.', silo: 'family', examples: ['Picked the kids up from school.'] }, root).id;
    const C = 'She is doing much better now.';
    const a = addItem({ kind: 'note', title: 'Kids', text: `We took the kids to the zoo.\n\n${C}`, share: 'personal' }, root).id;
    const b = addItem({ kind: 'note', title: 'Mum', text: `Mum started chemo on Monday.\n\nThe weather was lovely all week.\n\n${C}`, share: 'personal' }, root).id;
    for (const id of [a, b]) {
      sorted(root, id, t => (/chemo/.test(t) ? { silo: 'health', sub: 'condition' } : { silo: 'family', sub: 'children', margin: 0.9 }));
      recordTags(root, id, spansOf(root, id).map(s => ({ key: s.key, tag: null, top: [kids, 'family'], margin: 0.01, second: 0.3 })), `sig-${id}`);
    }
    updateGrantScope(createGrant({ vendor: 'Kids app', kinds: ['note'], shares: ['personal'] }, root).grant.id, compileWhitelist([kids], root), root);
    await serve(root);
    const { items } = await list();
    const ka = spanOf(root, a, C).key, kb = spanOf(root, b, C).key;
    const head = items.find(x => (x.fileId === a && x.key === ka) || (x.fileId === b && x.key === kb));
    expect(head, 'the line is asked about').toBeTruthy();
    await post('/api/review/decide', { fileId: head!.fileId, key: head!.key, tags: [kids] });
    // Whichever copy the card stood for, the copy in the chemo note is never filed by this tap.
    expect(loadState(root).state.user[kb]).toBeUndefined();
  });
});

describe('Every private sign keeps a line out of the standing rule, batches, grid columns and quick cards', () => {
  const signs: Array<[string, (root: string, id: string, key: string) => void, Model?]> = [
    ['the second embedder ranks Medical in its first three', (root, id, key) => recordTags(root, id, [{ key, tag: null, top: ['hobbies', 'media'], margin: 0.2, second: 0.25, pair: { top: ['media', 'medical', 'hobbies'], margin: 0.2 } } as never], 'sig-pair')],
    ['the area sorter offers a locked alternative', (root, id, key) => recordTags(root, id, [{ key, tag: null, top: ['hobbies', 'media'], margin: 0.2, second: 0.25 }], 'sig-alt'), { silo: 'interests', sub: 'hobbies', alts: ['interests/hobbies', 'health/condition'] }],
    ['the subject check names a protected subject', (root, id, key) => { recordTags(root, id, [{ key, tag: null, top: ['hobbies', 'media'], margin: 0.2, second: 0.25 }], 'sig-chk'); expect(recordSubjectChecks(root, id, [{ key, of: 'hobbies', mentions: ['hobbies', 'protected:health'], own: true }], 'check:test')).toBe(1); }],
    ['the second guess is a locked tag', (root, id, key) => recordTags(root, id, [{ key, tag: null, top: ['hobbies', 'medical'], margin: 0.2, second: 0.25 }], 'sig-top')],
  ];
  for (const [name, mark, model] of signs) {
    it(name, async () => {
      const root = vault('f4');
      const T = 'Book the tennis court for Saturday.';
      const id = addItem({ kind: 'note', title: 'Tennis', text: T, share: 'personal' }, root).id;
      sorted(root, id, () => model ?? { silo: 'interests', sub: 'hobbies', margin: 0.004, alts: ['interests/hobbies', 'interests/media'] });
      const key = spanOf(root, id, T).key;
      mark(root, id, key);
      updateGrantScope(createGrant({ vendor: 'Hobby app', kinds: ['note'], shares: ['personal'] }, root).grant.id, compileWhitelist(['hobbies'], root), root);
      await serve(root);
      const { items, batches, quick } = await list();
      const c = items.find(x => x.fileId === id && x.key === key);
      // It is asked on a card of its own, answered one line per tap; a suggestion on it is one the standing rule skips (noBulk).
      expect(c, 'the line is asked about').toBeTruthy();
      expect(c!.oneLine, 'one line per tap').toBe(true);
      if (c!.suggest) expect(c!.suggest.noBulk, 'standing rule skips noBulk').toBe(true);
      for (const g of [...batches, ...quick]) expect(g.lines).not.toContainEqual({ fileId: id, key });
      const grid = (await post('/api/review/grid', {})).json.columns as Array<{ approve: boolean; lines: Array<{ fileId: string; key: string }> }>;
      for (const col of grid.filter(x => x.approve)) expect(col.lines.map(l => ({ fileId: l.fileId, key: l.key }))).not.toContainEqual({ fileId: id, key });
      expect((await post('/api/review/decide-batch', { lines: [{ fileId: id, key }], suggested: 'hobbies' })).json.filed ?? 0).toBe(0);
      expect(loadState(root).state.user[key]).toBeUndefined();
    });
  }
});

describe('Delivery checks each tag\'s own area against the line\'s areas', () => {
  it('an app given Mum\'s care (a Health tag) and The kids never reads a Health line through the kids tag', () => {
    const root = vault('f5');
    const mum = createTag({ name: "Mum's care", description: "Mum's treatment, her doctors and appointments.", silo: 'health', examples: ['Took Mum to her oncology appointment.'] }, root).id;
    const kids = createTag({ name: 'The kids', description: 'Our children, school and their friends.', silo: 'family', examples: ['Picked the kids up from school.'] }, root).id;
    const T = 'Her inhaler is in the school bag.';
    const id = addItem({ kind: 'note', title: 'School', text: T, share: 'personal' }, root).id;
    sorted(root, id, () => ({ silo: 'health', sub: 'condition' }));
    const key = spanOf(root, id, T).key;
    // The tag layer files it under The kids by itself (one embedder, clear margin, the second guess far behind).
    recordTags(root, id, [{ key, tag: kids, top: [kids, 'family'], margin: 0.2, second: 0.1 }], 'sig-f5');
    const { grant } = createGrant({ vendor: 'Family organiser', kinds: ['note'], shares: ['personal'] }, root);
    updateGrantScope(grant.id, compileWhitelist([mum, kids], root), root);
    const sp = spanOf(root, id, T);
    expect(sp.silos).toEqual(['health']);
    // HINT L1: an everyday tag takes no line with no tap while the area sorter's record holds a locked area:
    // the line's own area is Health, so it now waits as a card naming The kids; the gate stays closed either way.
    expect(sp.tags).toEqual([]);
    expect(sp.strictHeld).toContain(kids);
    expect(spanGate(loadGrants(root).find(g => g.id === grant.id)!, sp)).not.toBeNull();
    // Control: the same line filed under the Health tag reaches the app (the tag's own area is Health).
    recordTags(root, id, [{ key, tag: mum, top: [mum, kids], margin: 0.2, second: 0.1 }], 'sig-f5b');
    const sp2 = spanOf(root, id, T);
    expect(sp2.tags).toEqual([mum]);
    expect(spanGate(loadGrants(root).find(g => g.id === grant.id)!, sp2)).toBeNull();
  });
});

describe('The same sentence twice in one note', () => {
  it('a tap on it never files the occurrence that follows a private line', async () => {
    const root = vault('f7');
    const kids = createTag({ name: 'The kids', description: 'Our children, school and their friends.', silo: 'family', examples: ['Picked the kids up from school.'] }, root).id;
    const S = 'She was very brave about it.';
    const id = addItem({ kind: 'note', title: 'Week', text: `We took the kids to the zoo. ${S}\n\nMum started chemo on Monday. ${S}`, share: 'personal' }, root).id;
    sorted(root, id, t => (/chemo/.test(t) ? { silo: 'health', sub: 'condition' } : { silo: 'family', sub: 'children' }));
    recordTags(root, id, spansOf(root, id).map(s => ({ key: s.key, tag: null, top: [kids, 'family'], margin: 0.01, second: 0.3 })), `sig-${id}`);
    updateGrantScope(createGrant({ vendor: 'Kids app', kinds: ['note'], shares: ['personal'] }, root).grant.id, compileWhitelist([kids], root), root);
    const occ = spansOf(root, id).filter(s => s.text === S);
    expect(occ.length).toBe(2);
    await serve(root);
    const r = await post('/api/review/decide', { fileId: id, key: occ[0].key, tags: [kids] });
    expect(r.status).not.toBe(200);
    expect(loadState(root).state.user[occ[0].key]).toBeUndefined();
    // Keep private still covers it.
    expect((await post('/api/review/decide', { fileId: id, key: occ[0].key, hold: true })).status).toBe(200);
  });
});

describe('One request files only the lines the card showed together', () => {
  it('keys naming a line that was not part of the card are refused and nothing is filed', async () => {
    const root = vault('f10');
    const A = 'Book the tennis court for Saturday.';
    const B = 'Finished the crossword in pen.';
    const id = addItem({ kind: 'note', title: 'Weekend', text: `${A}\n\n${B}`, share: 'personal' }, root).id;
    sorted(root, id, () => ({ silo: 'interests', sub: 'hobbies', alts: ['interests/hobbies', 'interests/media'] }));
    const ka = spanOf(root, id, A).key, kb = spanOf(root, id, B).key;
    recordTags(root, id, [{ key: ka, tag: null, top: ['hobbies', 'media'], margin: 0.01, second: 0.3 }, { key: kb, tag: null, top: ['media', 'hobbies'], margin: 0.01, second: 0.3 }], `sig-${id}`);
    updateGrantScope(createGrant({ vendor: 'Hobby app', kinds: ['note'], shares: ['personal'] }, root).grant.id, compileWhitelist(['hobbies', 'media'], root), root);
    await serve(root);
    const { items } = await list();
    const ca = items.find(x => x.fileId === id && x.key === ka)!;
    expect(ca, 'line A is asked about').toBeTruthy();
    expect((ca.lines ?? []).map(l => l.key)).not.toContain(kb);
    const r = await post('/api/review/decide', { fileId: id, key: ka, keys: [kb], tags: ['hobbies'] });
    expect(r.status).toBe(409);
    expect(loadState(root).state.user).toEqual({});
  });
});

describe('F2 (strict filing): the bulk phone-line filing passes the strict-filing choke point', () => {
  it('with strict filing on, a plain phone line filed in bulk reaches an app given its area, but an app given its tag only after a tap on its own card', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-audit1205-f2s-')); roots.push(root);   // strict filing as it ships: not set, so on
    const P = "Joe's Pizza: 510-555-0199, open till 11.";
    const id = addItem({ kind: 'note', title: 'Pizza', text: P, share: 'personal' }, root).id;
    sorted(root, id, () => ({ silo: 'shopping', sub: 'orders' }));
    const key = spanOf(root, id, P).key;
    await serve(root);
    expect((await list()).phones.map(p => p.key)).toContain(key);
    expect((await post('/api/review/file-phones', { lines: [{ fileId: id, key }] })).json.filed).toBe(1);
    expect(loadState(root).state.user[key]).toMatchObject({ silo: 'shopping', bulk: true });
    expect(await contextFor(root, { silos: ['shopping'] })).toContain('510-555-0199');
    expect(await contextFor(root, { tags: ['shopping'] })).not.toContain('510-555-0199');
    // Its own card offers the tag strict filing held; one tap on it, and the tag app reads it.
    const c = (await list()).items.find(x => x.fileId === id && x.key === key);
    expect(c?.suggest).toMatchObject({ tag: 'shopping', strict: true });
    expect((await post('/api/review/decide', { fileId: id, key, tags: ['shopping'] })).status).toBe(200);
    expect(await contextFor(root, { tags: ['shopping'] })).toContain('510-555-0199');
  });
});

describe('F5 (locked tags): a private line never reaches an app through a locked tag of another subject', () => {
  it('a Health line the tag layer files under a Money tag waits for an app given that Money tag and a Health tag', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-audit1205-f5l-')); roots.push(root);   // strict filing on: locked filings are left as they are
    const mum = createTag({ name: "Mum's care", description: "Mum's treatment, her doctors and appointments.", silo: 'health', examples: ['Took Mum to her oncology appointment.'] }, root).id;
    const bills = createTag({ name: 'Bills', description: 'Household bills and what we owe.', silo: 'money', examples: ['Paid the gas bill.'] }, root).id;
    const T = 'The scan showed a shadow on her lung.';
    const id = addItem({ kind: 'note', title: 'Scan', text: T, share: 'personal' }, root).id;
    sorted(root, id, () => ({ silo: 'health', sub: 'condition' }));
    const key = spanOf(root, id, T).key;
    recordTags(root, id, [{ key, tag: bills, top: [bills, mum], margin: 0.2, second: 0.1 }], 'sig-f5l');
    const { grant } = createGrant({ vendor: 'Household', kinds: ['note'], shares: ['personal'] }, root);
    updateGrantScope(grant.id, compileWhitelist([mum, bills], root), root);
    const sp = spanOf(root, id, T);
    expect(sp.tags).toEqual([bills]);
    expect(sp.silos).toContain('health');
    expect(spanGate(loadGrants(root).find(g => g.id === grant.id)!, sp)).toBe('tag');
  });
});

describe('Ticking lines into a new everyday tag uses the shared private-sign definition', () => {
  it('a line whose second guess is Medical is offered to no tick and is skipped when sent anyway; a plain line is filed', async () => {
    const root = vault('ticks');
    const A = 'Book the tennis court for Saturday.';
    const B = 'Restring the old racket.';
    const id = addItem({ kind: 'note', title: 'Tennis', text: `${A}\n\n${B}`, share: 'personal' }, root).id;
    sorted(root, id, () => ({ silo: 'interests', sub: 'hobbies', alts: ['interests/hobbies', 'interests/media'] }));
    const ka = spanOf(root, id, A).key, kb = spanOf(root, id, B).key;
    recordTags(root, id, [{ key: ka, tag: null, top: ['hobbies', 'medical'], margin: 0.2, second: 0.25 }, { key: kb, tag: null, top: ['hobbies', 'media'], margin: 0.2, second: 0.25 }], `sig-${id}`);
    await serve(root);
    const r = await post('/api/tags/create', { name: 'Tennis club', description: 'My tennis club and matches.', silo: 'interests', confirmed: [{ fileId: id, key: ka }, { fileId: id, key: kb }] });
    expect(r.status).toBe(200);
    expect(r.json.confirmed).toBe(1);
    expect(r.json.skipped).toBe(1);
    expect(loadState(root).state.user[ka]).toBeUndefined();
    expect(loadState(root).state.user[kb]).toBeTruthy();
  });
});

describe('The grid offers a copy from another note only under the same check as the one-card answer', () => {
  it('a clear Kids suggestion: the copy in a note with a line kept private is not a tick row of the Kids column', async () => {
    const root = vault('gridcopy');
    const kids = createTag({ name: 'The kids', description: 'Our children, school and their friends.', silo: 'family', examples: ['Picked the kids up from school.'] }, root).id;
    // No opener that points back ("She...") and more than six words. The line sits two paragraphs after the kept-private line, and the
    // follow-on rule now reads three paragraphs back (follow-on.ts): "She is doing much better now." takes that line's lock, which makes the copy in
    // that note a stricter card of its own (no tick row, a warning). Stricter, and not what this test measures (the grid's own copy check).
    const C = 'Our youngest is doing much better now than in the spring.';
    const a = addItem({ kind: 'note', title: 'Kids', text: `We took the kids to the zoo.\n\n${C}`, share: 'personal' }, root).id;
    // The other note's lock here is a line the person chose to keep private: not a firm locked area, so the card keeps its suggestion
    // (the merge drops a suggestion that differs between copies), and only noteShowsLock tells the copy apart.
    const H = 'Ana told me what happened at home.';
    const b = addItem({ kind: 'note', title: 'Ana', text: `${H}\n\nThe weather was lovely all week.\n\n${C}`, share: 'personal' }, root).id;
    for (const id of [a, b]) {
      sorted(root, id, () => ({ silo: 'family', sub: 'children', margin: 0.9, alts: ['family/children', 'family/home'] }));
      recordTags(root, id, spansOf(root, id).map(s => ({ key: s.key, tag: null, top: [kids, 'family'], margin: 0.2, second: 0.25 })), `sig-${id}`);
    }
    recordUser(root, b, spanOf(root, b, H).key, { hold: true });
    updateGrantScope(createGrant({ vendor: 'Kids app', kinds: ['note'], shares: ['personal'] }, root).grant.id, compileWhitelist([kids], root), root);
    await serve(root);
    const ka = spanOf(root, a, C).key, kb = spanOf(root, b, C).key;
    const { items } = await list();
    const head = items.find(x => (x.fileId === a && x.key === ka) || (x.fileId === b && x.key === kb))!;
    expect(head, 'the line is asked about').toBeTruthy();
    expect(head.suggest?.tag, 'a clear suggestion').toBe(kids);
    const grid = (await post('/api/review/grid', {})).json.columns as Array<{ approve: boolean; tag: string | null; lines: Array<{ fileId: string; key: string }> }>;
    const col = grid.find(c => c.approve && c.tag === kids);
    expect(col, 'the Kids column').toBeTruthy();
    expect(col!.lines.map(l => `${l.fileId}|${l.key}`)).toContain(`${a}|${ka}`);
    expect(col!.lines.map(l => `${l.fileId}|${l.key}`)).not.toContain(`${b}|${kb}`);
  });
});
