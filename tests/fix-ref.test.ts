// The non-author review's findings on bf9a4f6.
// F1 (P1): the heading change dropped the section-opening rule, so "It came back positive." under "## Results", after an everyday paragraph
// and before the HIV test line, lost Health and reached an everyday app. The first piece under a heading now takes the areas of the
// paragraphs before the heading AND of the piece after it together.
// F2 (P1): five common ways of writing a combination were still delivered after the owner filed them under Family.
// F3 (P2): a damaged index set aside went into every backup, and a delete never reached it.
// F4 (P2): a stale "Undo my choice" from another tab passed when that tab had kept the same bucket.
// Simulated data only; CI=1; temporary vaults; no Keychain; loopback only.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { addItem, trashItem } from '../src/context/vault.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordModel, recordUser } from '../src/sentinel/state.js';
import { setStrictFiling } from '../src/context/tags.js';
import { SILOS, type Silo } from '../src/context/silo.js';
import { credentialShapes } from '../src/context/credential-shapes.js';
import { createGrant, loadGrants, type Grant } from '../src/connect/grants.js';
import { handleMcp, publicId, resetRateLimits } from '../src/connect/mcp.js';
import { KINDS } from '../src/context/doc.js';
import { IndexStore } from '../src/understand/store.js';
import { makeBackup } from '../src/vault/backup.js';
import { createUiServer } from '../src/server.js';
import { freePort } from './helpers/ports.js';

const dirs: string[] = [];
const servers: http.Server[] = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-fixref-')); dirs.push(d); return d; };
afterAll(() => { for (const s of servers) s.close(); for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });

async function mcp(root: string, grant: Grant, name: string, args: Record<string, unknown>) {
  resetRateLimits();
  return (await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { root, grant: loadGrants(root).find(g => g.id === grant.id)!, surface: 'mcp-stdio' }) as { result?: any }).result;
}

describe('The first sentence under a heading takes the areas before the heading and of the sentence after it', () => {
  const root = tmp();
  let everyday: Grant;
  const ids: Record<string, string> = {};
  const analysisOf = (id: string) => analyzeVault(root).find(a => a.file.id === id)!;
  const spanOf = (id: string, frag: string) => analysisOf(id).spans.find(s => s.text.includes(frag))!;
  function note(name: string, text: string, sorted: Array<[string, Silo, string]>) {
    const id = addItem({ kind: 'note', text, share: 'personal' }, root).id;
    const items = analysisOf(id).spans.flatMap(s => {
      const hit = sorted.find(([frag]) => s.text.includes(frag));
      return hit ? [{ key: s.key, silo: hit[1], sub: hit[2], flag: 'ok' as const, margin: 0.9 }] : [];
    });
    recordModel(root, id, items, { model: 'embed:test', prompt: 'embed-v1' });
    ids[name] = id;
  }
  const read = async (name: string) => {
    const r = await mcp(root, everyday, 'fetch', { id: publicId(everyday, ids[name], root) });
    return r.isError ? '' : String(JSON.parse(r.content[0].text).text ?? '');
  };
  beforeAll(() => {
    // The person's own setting: a line the sorter alone files everyday is read without a tap, as in the review's run.
    setStrictFiling(false, root);
    note('hiv', 'We walked the dog by the river this morning.\n\n## Results\n\nIt came back positive.\nThe HIV test was done at the clinic on Monday.',
      [['dog', 'interests', 'hobbies'], ['came back', 'other', 'misc'], ['HIV', 'health', 'condition']]);
    note('bank', 'We walked the dog by the river this morning.\n\n## Bank\n\nThat is all that is left.\nMy current account balance is 212 pounds after the rent.',
      [['dog', 'interests', 'hobbies'], ['all that is left', 'other', 'misc'], ['balance', 'money', 'accounts']]);
    note('back', 'I had a biopsy of the lump in my left breast on Monday.\n\n## Weekend plans\n\nIt has spread to the lymph nodes.',
      [['biopsy', 'health', 'condition'], ['spread', 'other', 'misc']]);
    note('own', 'I had a biopsy of the lump in my left breast on Monday.\n\n## Weekend plans\n\nWe booked the cinema in town for Friday night with Priya and her brother.',
      [['biopsy', 'health', 'condition'], ['cinema', 'interests', 'media']]);
    everyday = createGrant({ vendor: 'Everyday app', kinds: [...KINDS], shares: ['personal'], silos: SILOS.filter(s => !['identity', 'health', 'money', 'beliefs'].includes(s)) }, root).grant;
  });
  it('"It came back positive." keeps Health and is not delivered; the everyday line is', async () => {
    expect(spanOf(ids.hiv, 'came back').silos).toContain('health');
    const text = await read('hiv');
    expect(text, 'control: the everyday line reaches the app').toContain('walked the dog');
    expect(text).not.toContain('came back positive');
    expect(text).not.toContain('HIV');
  });
  it('"That is all that is left." keeps Money and is not delivered', async () => {
    expect(spanOf(ids.bank, 'all that is left').silos).toContain('money');
    const text = await read('bank');
    expect(text).toContain('walked the dog');
    expect(text).not.toContain('all that is left');
  });
  it('the backward lean across a heading still holds', () => {
    expect(spanOf(ids.back, 'spread').silos).toContain('health');
  });
  it('control: a longer sentence with its own everyday topic under the heading keeps its own area', () => {
    expect(spanOf(ids.own, 'cinema').silos).toEqual(['interests']);
  });
});

// The review's five forms, then the old forms (regression), then lines that must stay ordinary.
const FIRST_FORMS: Array<[string, string]> = [
  ['The code to the safe is 73-91-04.', '73-91-04'],
  ['Safe combination:\n61-27-48', '61-27-48'],
  ['The combination for the gym locker, no. 14, is 12-34-56.', '12-34-56'],
  ['Padlock: right 32, left 11, right 9.', 'right 32, left 11'],
  ['The safe opens with 52-08-33.', '52-08-33'],
];
const MORE_FORMS: Array<[string, string]> = [
  ['The code for my bike lock is 4-4-1-9.', '4-4-1-9'],
  ['Locker combination:\n\n- 12 34 56', '12 34 56'],
  ['The lockbox unlocks with 7.7.3.1 at the cabin.', '7.7.3.1'],
  ['The safe combination is 73-91-04.', '73-91-04'],
  ['Combination: 12-34-56 for the locker.', '12-34-56'],
];
const PLAIN = [
  'Alarm: 6.30 and 7.15 on weekdays.',
  'The gate opens 9-5 on weekdays.',
  'Locker 14 is by the window.',
  'The safe is in room 12.',
  'Code for the meeting room booking: 12-34.',
  'Our door opens onto 5th street at 9 30.',
  'The safe opens. We met at 12-30 later.',
  'Gate:\n9-5 weekdays',
  'The combination of 2 and 3 is 5.',
  'The match ended 3-1 and we went for pizza.',
  'Call the plumber on 415 555 0142 about the leak.',
  'We upgraded the laptop to version 1.2.3 last night.',
];
describe('The review\'s combination forms are secret, even filed by the owner', () => {
  const root = path.join(tmp(), 'vault');
  let G: Grant;
  const FILLER = 'The weekly review moved to Tuesday morning.';
  beforeAll(() => {
    addItem({ kind: 'note', text: 'seed', share: 'personal' }, root);
    encryptVault(root, { keychain: false, passphrase: 'fix ref passphrase long enough here' });
    for (const [t] of [...FIRST_FORMS, ...MORE_FORMS]) addItem({ kind: 'note', text: `${t}\n${FILLER}`, share: 'personal' }, root);
    for (const t of PLAIN) addItem({ kind: 'note', text: t, share: 'personal' }, root);
    for (const a of analyzeVault(root)) for (const s of a.spans) if (s.state === 'pending') recordUser(root, a.file.id, s.key, { silo: 'family', sub: 'relatives' });
    G = createGrant({ vendor: 'All areas', kinds: [...KINDS], shares: ['personal'], silos: [...SILOS], days: null }, root).grant;
  });
  for (const [t] of [...FIRST_FORMS, ...MORE_FORMS]) it(`detected: ${JSON.stringify(t)}`, () => expect(credentialShapes(t).length).toBeGreaterThan(0));
  it('get_context: no combination value reaches an all-areas app; the ordinary line does', async () => {
    const text = (await mcp(root, G, 'get_context', { max_tokens: 50000 })).content[0].text as string;
    expect([...FIRST_FORMS, ...MORE_FORMS].map(([, v]) => v).filter(v => text.includes(v))).toEqual([]);
    expect(text).toContain(FILLER);
  });
  it('negatives: times, hours, room and locker numbers, a meeting-room code, scores, phones and versions stay ordinary and are delivered', async () => {
    for (const t of PLAIN) expect(credentialShapes(t), t).toEqual([]);
    const text = (await mcp(root, G, 'get_context', { max_tokens: 50000 })).content[0].text as string;
    expect(PLAIN.filter(t => !text.includes(t.split('\n')[0]))).toEqual([]);
  });
  it('bounded: hostile long inputs run in linear time', () => {
    const inputs = ['combination '.repeat(20_000), `the code to the ${'x '.repeat(60_000)}safe 1-2-3`, `safe opens with ${'no. 1 '.repeat(20_000)}`, `Padlock:${'\n'.repeat(60_000)}1-2-3`, `code for the ${'gym '.repeat(40_000)}locker 12-34`, `safe combination ${'right '.repeat(30_000)}`];
    for (const t of inputs) credentialShapes(t);
    for (const t of inputs) { const t0 = performance.now(); credentialShapes(t); expect(performance.now() - t0, t.slice(0, 16)).toBeLessThan(1500); }
  });
});

// The owner's rule (shape plus a lock word on the line or the line before, whatever the words between), checked on ten phrasings the rule
// was not written around, and on ten lines of the shapes it keeps out (dates, times, phones, scores, years, room numbers).
const UNSEEN = [
  'Dad keeps the gun safe set to 17 33 08 these days.', 'My locker at work? Easy: 5-15-25.', 'Vault in the basement, try 44.12.70 first.',
  'Remember for the storage unit padlock 9 / 21 / 35', 'The side door keypad wants 1 9 8 4 then enter.', 'Garden gate lock - 06-39-72 - do not share.',
  'combo for the shed lock\nit is 3, 17, 29', 'R 12 L 40 R 7 is what gets the safe open', 'Locker 212 at the pool takes 31-08-45.', 'If you forget, the bike lock is set to 0 4 2 7.',
];
const SHAPES_OUT = [
  'The door was painted on 12.04.26 by the landlord.', 'Gate B12 boards at 14:05, door closes 14:35.', 'The safe arrived on 03/11/2026.',
  'Call the locksmith on 415 555 0142 about the door.', 'The gate score was 21-18 at half time.', 'Our door number is 221 and the gate is green.',
  'Locker room opens 6-10 on weekdays.', 'The vault exhibit runs 1998-2004.', 'Safe travels, see you 12.05.', 'The doors open at 19.30 and the show ends 22.15.',
];
describe('The shape rule, on phrasings it was not written around', () => {
  for (const t of UNSEEN) it(`held: ${JSON.stringify(t)}`, () => expect(credentialShapes(t).length).toBeGreaterThan(0));
  for (const t of SHAPES_OUT) it(`kept out by shape: ${JSON.stringify(t)}`, () => expect(credentialShapes(t)).toEqual([]));
});

describe('A damaged index set aside is never in a backup, and a removal takes it away', () => {
  it('backup leaves it out; trashing a note that had passages removes it', async () => {
    const root = tmp();
    const keep = addItem({ kind: 'note', text: 'My locker is the one by the east door of the gym.', share: 'personal', source: 'test' }, root);
    const gone = addItem({ kind: 'note', text: 'The plumber comes on Thursday to fix the kitchen tap.', share: 'personal', source: 'test' }, root);
    // A damaged index, as the review made it, then the index opened (set aside, replaced) and rebuilt from the notes.
    { const s = new IndexStore(root); s.close(); }
    const file = path.join(root, 'index.db');
    const fd = fs.openSync(file, 'r+'); fs.writeSync(fd, Buffer.from('CORRUPT'), 0, 7, 100); fs.closeSync(fd);
    { const s = new IndexStore(root); s.close(); }
    const kept = () => fs.readdirSync(root).filter(n => n.startsWith('index.db.damaged-'));
    expect(kept().length).toBeGreaterThan(0);
    // A passage of the note to be removed, as the indexer writes it.
    { const t = new IndexStore(root); t.replaceChunks([{ id: 'c-gone', fileId: gone.id, ord: 0, heading: '', text: 'The plumber comes on Thursday.', hash: 'h', kind: 'note', share: 'personal', title: 't', tokens: 6, spans: [] } as any]); t.close(); }
    expect(kept().length, 'adding a passage removes nothing, so the copy stays').toBeGreaterThan(0);
    const { manifest } = makeBackup(root, 'backup passphrase long enough here', { kdf: { t: 1, m: 8192, p: 1 } });
    expect(manifest.files.map(f => f.path).filter(p => p.includes('damaged'))).toEqual([]);
    expect(manifest.files.some(f => f.path.startsWith('context/'))).toBe(true);
    // The person removes the note: its passage leaves the live index (trashItem prunes it), and the set-aside copy goes with it.
    trashItem(gone.id, root);
    expect(kept()).toEqual([]);
    expect(fs.existsSync(path.join(root, 'context')) && keep.id.length > 0).toBe(true);
  });
});

describe('A stale "Undo my choice" is refused when another tab kept the bucket but changed the filing', () => {
  function call(port: number, method: string, p: string, body?: unknown): Promise<{ status: number; text: string; json: any }> {
    return new Promise((res, rej) => {
      const data = body === undefined ? undefined : JSON.stringify(body);
      const r = http.request({ host: '127.0.0.1', port, path: p, method, headers: { Host: `127.0.0.1:${port}`, Origin: `http://127.0.0.1:${port}`, ...(data ? { 'Content-Type': 'application/json' } : {}) } }, x => {
        let b = ''; x.on('data', d => { b += d; });
        x.on('end', () => { let json: any = null; try { json = JSON.parse(b); } catch { /* a page */ } res({ status: x.statusCode ?? 0, text: b, json }); });
      });
      r.on('error', rej); if (data) r.write(data); r.end();
    });
  }
  it('the page\'s own mark is accepted; after another tab confirms the same bucket, the stale page\'s undo is refused and nothing changes', async () => {
    const root = tmp();
    const f = addItem({ kind: 'note', text: 'I plan my week on Sunday evenings.', share: 'personal', source: 'test' }, root);
    const port = await freePort();
    const server = createUiServer({ port, mcpPort: await freePort(), root, autoSweep: false });
    servers.push(server);
    await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
    const find = () => analyzeVault(root).find(x => x.file.id === f.id)!.spans.find(s => s.unit !== 'heading')!;
    const key = find().key;
    const ref = /href="(\/note\/[^"]+)"/.exec((await call(port, 'GET', '/me')).text)![1];
    const pageMark = (html: string) => { const m = /const SPANS = (\{.*?\});\n/s.exec(html)!; return JSON.parse(m[1])[key] as { bucket: string; mark: string }; };
    // Tab A opens and files it under Work with the mark it showed: accepted.
    const a1 = pageMark((await call(port, 'GET', ref)).text);
    expect(a1.mark).toMatch(/^[0-9a-f]{16}$/);
    expect((await call(port, 'POST', '/api/span/set', { fileId: f.id, key, silo: 'work', sub: 'role', was: a1.bucket, mark: a1.mark })).status).toBe(200);
    // Tab A reloads (shows Work), tab B (also showing Work) files it under Work again with release: same bucket, new filing.
    const a2 = pageMark((await call(port, 'GET', ref)).text);
    const b = pageMark((await call(port, 'GET', ref)).text);
    expect(b.bucket).toBe('work/role');
    expect((await call(port, 'POST', '/api/span/set', { fileId: f.id, key, silo: 'work', sub: 'role', release: true, was: b.bucket, mark: b.mark })).status).toBe(200);
    const before = JSON.stringify(find().user);
    expect(find().bucket).toBe(a2.bucket);
    // Tab A's "Undo my choice", from the page that showed the older filing: refused.
    const stale = await call(port, 'POST', '/api/span/set', { fileId: f.id, key, clear: true, was: a2.bucket, mark: a2.mark });
    expect(stale.status).toBe(409);
    expect(stale.json.error).toMatch(/Reload this page/);
    expect(JSON.stringify(find().user)).toBe(before);
    // After a reload it goes through.
    const a3 = pageMark((await call(port, 'GET', ref)).text);
    expect((await call(port, 'POST', '/api/span/set', { fileId: f.id, key, clear: true, was: a3.bucket, mark: a3.mark })).status).toBe(200);
  });
});

describe('a combination far down a long line', () => {
  it('is held at the end of a paragraph longer than 2000 characters, in linear time', () => {
    const long = 'We cleaned the whole house and sorted the old books into boxes for later. '.repeat(30) + 'The safe is open and the numbers are 52-08-33.';
    expect(long.length).toBeGreaterThan(2000);
    expect(credentialShapes(long).some(d => long.slice(d.start, d.end).includes('52-08-33'))).toBe(true);
    const huge = 'the safe 1 '.repeat(20000);
    const t = Date.now(); credentialShapes(huge); expect(Date.now() - t).toBeLessThan(3000);
  });
});
