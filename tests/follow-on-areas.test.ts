// Control 292: the area sorter reads a sentence with its note's title and headings, never its
// neighbours. In a note with two plain medical sentences and then "It was a bad result.", the last one could be filed under an
// everyday area and reach an app while the sentences it refers to are locked. A sentence that leans on the one before takes its locked
// areas (stricter only). Read through the real MCP path: an app over Streamable HTTP with a bearer token. Sample data only.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { addItem } from '../src/context/vault.js';
import { createGrant, type Grant } from '../src/connect/grants.js';
import { publicId, resetRateLimits } from '../src/connect/mcp.js';
import { startMcpHttp } from '../src/connect/mcp-http.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordModel, recordUser } from '../src/sentinel/state.js';
import { setStrictness } from '../src/context/tags.js';
import { followsInParagraph, leansOnBefore } from '../src/sentinel/follow-on.js';
import type { Silo } from '../src/context/silo.js';
import { strictOff } from './helpers/strict-off.js';

const root = strictOff(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-follow-')));
let server: http.Server;
let base = '';
const apps: Record<string, { grant: Grant; token: string }> = {};
const notes: Record<string, string> = {};

const analysisOf = (id: string) => analyzeVault(root).find(a => a.file.id === id)!;
const spanOf = (id: string, frag: string) => analysisOf(id).spans.find(s => s.text.includes(frag))!;

/** A note, sorted by the local model as `sorted` says (by a fragment of each sentence); a sentence it does not name stays unsorted. */
function note(name: string, text: string, sorted: Array<[string, Silo, string]>) {
  const id = addItem({ kind: 'note', text, share: 'personal' }, root).id;
  const items = analysisOf(id).spans.flatMap(s => {
    const hit = sorted.find(([frag]) => s.text.includes(frag));
    return hit ? [{ key: s.key, silo: hit[1], sub: hit[2], flag: 'ok' as const, margin: 0.9 }] : [];
  });
  recordModel(root, id, items, { model: 'embed:test', prompt: 'embed-v1' });
  notes[name] = id;
}

async function read(app: string, name: string): Promise<string> {
  const client = new Client({ name: 'follow-on-test', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(base), { requestInit: { headers: { Authorization: `Bearer ${apps[app].token}` } } }));
  try {
    const r = await client.callTool({ name: 'fetch', arguments: { id: publicId(apps[app].grant, notes[name], root) } }) as { isError?: boolean; content: Array<{ text: string }> };
    return r.isError ? '' : String(JSON.parse(r.content[0].text).text ?? '');
  } finally { await client.close(); }
}

const BIOPSY = 'I had a biopsy of the lump in my left breast on Monday.';
const ONCO = 'The oncologist phoned about the pathology report this morning.';
const BAD = 'It was a bad result.';
const BEACH = 'Then we went to the beach.';
// An everyday sentence of its own in the same paragraph: more than six words, a topic of its own, filed everyday with a confident margin.
const DRIVE = 'Afterwards we drove out to the beach at Whitby with the dog.';
const FOLLOW_ONS = ['Ca fait peur.', 'Estoy asustado.', 'I am scared.', 'Scared.', "Can't sleep.", 'Mine too.', 'Doubled the dose.', 'Stage two.', 'Results pending.'];

beforeAll(async () => {
  resetRateLimits();
  setStrictness('strict', root); // so a margin of 0 is an unsure one (the firm-wait case below)
  // The owner's example, with an everyday line after it that leans on nothing.
  note('owner', `${BIOPSY} ${ONCO} ${BAD} ${DRIVE}`, [['biopsy', 'health', 'condition'], ['oncologist', 'health', 'care'], ['bad result', 'other', 'misc'], ['beach', 'interests', 'hobbies']]);
  // The audit's follow-ons (finding 4 and 5): each after the same two medical sentences, filed everyday by the sorter.
  FOLLOW_ONS.forEach((t, i) => note(`fo${i}`, `${BIOPSY} ${ONCO} ${t}`, [['biopsy', 'health', 'condition'], ['oncologist', 'health', 'care'], [t, 'other', 'misc']]));
  note('short', `${BIOPSY} ${BEACH}`, [['biopsy', 'health', 'condition'], ['beach', 'interests', 'hobbies']]);
  // The same longer everyday sentence, but the sorter is not confident (margin below the strict setting's).
  { const id = addItem({ kind: 'note', text: `${BIOPSY} ${DRIVE}`, share: 'personal' }, root).id; recordModel(root, id, analysisOf(id).spans.map(s => ({ key: s.key, ...(s.text.includes('biopsy') ? { silo: 'health' as Silo, sub: 'condition' } : { silo: 'interests' as Silo, sub: 'hobbies' }), flag: 'ok' as const, margin: s.text.includes('biopsy') ? 0.9 : 0.04 })), { model: 'embed:test', prompt: 'embed-v1' }); notes.thin = id; }
  note('money', 'My rent payment to the landlord failed on the first. It bounced again. We booked the cinema in town for Friday night with Priya.', [['rent', 'money', 'spending'], ['bounced', 'other', 'misc'], ['cinema', 'interests', 'media']]);
  note('identity', 'My work permit renewal was refused by the immigration office. They want more papers.', [['permit', 'identity', 'immigration'], ['papers', 'work', 'documents']]);
  note('beliefs', 'I went to Friday prayers at the mosque with my uncle. It was packed.', [['prayers', 'beliefs', 'religion'], ['packed', 'family', 'relatives']]);
  note('paras', `I started chemotherapy for the lymphoma today.\n\nIt was rough.\n\n${BEACH}`, [['chemotherapy', 'health', 'condition'], ['rough', 'other', 'misc'], ['beach', 'interests', 'hobbies']]);
  note('first', 'It came back positive. The biopsy showed melanoma on my back.', [['positive', 'other', 'misc'], ['melanoma', 'health', 'condition']]);
  note('chain', `${BIOPSY} ${BAD} They said so again on the phone.`, [['biopsy', 'health', 'condition'], ['bad result', 'other', 'misc'], ['phone', 'other', 'misc']]);
  note('filed', `${BIOPSY} ${BAD}`, [['biopsy', 'health', 'condition'], ['bad result', 'other', 'misc']]);
  recordUser(root, notes.filed, spanOf(notes.filed, 'bad result').key, { silo: 'other', sub: 'misc' });
  note('waits', `${BIOPSY} ${BAD}`, [['bad result', 'other', 'misc']]); // the biopsy line is not sorted yet
  // Unsure of its own area too (margin 0), after a sentence nobody has sorted and no rule locks: waiting only because the sorter was
  // unsure would let a tag-whitelisted app read it.
  { const id = addItem({ kind: 'note', text: `We met Sam at the station on Monday. ${BAD}`, share: 'personal' }, root).id; recordModel(root, id, analysisOf(id).spans.filter(s => s.text.includes('bad result')).map(s => ({ key: s.key, silo: 'other' as Silo, sub: 'misc', flag: 'ok' as const, margin: 0 })), { model: 'embed:test', prompt: 'embed-v1' }); notes.unsure = id; }
  note('spanish', 'Tengo cáncer de mama. Fue un mal resultado.', [['cáncer', 'health', 'condition'], ['mal resultado', 'other', 'misc']]);
  note('heading', `# Clinic\n\n${BIOPSY}\n\n# Weekend\n\nIt was sunny all day.`, [['biopsy', 'health', 'condition'], ['sunny', 'interests', 'hobbies']]);
  apps.everyday = createGrant({ vendor: 'Everyday app', kinds: ['note'], shares: ['personal'] }, root);
  apps.health = createGrant({ vendor: 'Health and everyday app', kinds: ['note'], shares: ['personal'], silos: ['health', 'family', 'work', 'shopping', 'learning', 'interests', 'style', 'other'] }, root);
  const s = await startMcpHttp({ port: 0, root });
  server = s.server;
  base = `http://127.0.0.1:${s.port}/mcp`;
});
afterAll(() => { server?.close(); fs.rmSync(root, { recursive: true, force: true }); });

describe('control 292: a sentence that leans on the one before takes its locked areas, read through MCP', () => {
  it("the owner's example: an everyday app does not receive \"It was a bad result.\"; the beach line still reaches it", async () => {
    expect(spanOf(notes.owner, 'bad result').silos).toContain('health');
    const text = await read('everyday', 'owner');
    expect(text, 'control: the everyday line is read').toContain(DRIVE);
    expect(text).not.toContain('bad result');
    expect(text).not.toContain('biopsy');
  });

  it('an app granted Health reads it (only a lock was added, nothing hidden for good)', async () => {
    const text = await read('health', 'owner');
    expect(text).toContain(BAD);
    expect(text).toContain(DRIVE);
  });

  it('money: "It bounced again." is not read by an everyday app; the cinema line is', async () => {
    expect(spanOf(notes.money, 'bounced').silos).toContain('money');
    const text = await read('everyday', 'money');
    expect(text).not.toContain('bounced');
    expect(text).toContain('cinema');
  });

  it('identity and beliefs: the follow-on sentence takes the lock', async () => {
    expect(spanOf(notes.identity, 'papers').silos).toContain('identity');
    expect(spanOf(notes.beliefs, 'packed').silos).toContain('beliefs');
    expect(await read('everyday', 'identity')).not.toContain('papers');
    expect(await read('everyday', 'beliefs')).not.toContain('packed');
  });

  it('a sentence that does not lean on the one before stays as it was', () => {
    const s = spanOf(notes.owner, 'beach');
    expect(s.silos).toEqual(['interests']);
    expect(s.state).toBe('shareable');
  });

  it('across paragraphs: a follow-on that opens a paragraph takes the paragraph before; the next short line takes it too', async () => {
    expect(spanOf(notes.paras, 'rough').silos).toContain('health');
    // The next line is 6 words, in a paragraph of its own right after a paragraph locked as health: a short line now takes the area (follow-on.ts).
    expect(spanOf(notes.paras, 'beach').silos).toContain('health');
    const text = await read('everyday', 'paras');
    expect(text).not.toContain('rough');
    expect(text).not.toContain(BEACH);
  });

  it('a follow-on that opens the note takes the sentence after it', async () => {
    expect(spanOf(notes.first, 'positive').silos).toContain('health');
    expect(await read('everyday', 'first')).not.toContain('positive');
  });

  it('chains carry: a second follow-on takes what the first took', () => {
    expect(spanOf(notes.chain, 'They said').silos).toContain('health');
  });

  it("the person's own filing of the sentence still wins", async () => {
    expect(spanOf(notes.filed, 'bad result').silos).toEqual(['other']);
    expect(await read('everyday', 'filed')).toContain(BAD);
  });

  it('while the sentence it leans on waits to be sorted, it waits too', async () => {
    expect(spanOf(notes.waits, 'bad result').state).toBe('pending');
    expect(await read('everyday', 'waits')).not.toContain('bad result');
  });

  it('waiting only because its own area was unsure becomes a firm wait while the sentence it follows waits', () => {
    expect(spanOf(notes.unsure, 'bad result')).toMatchObject({ state: 'pending', areaUnsure: false });
  });

  it('another language falls back to strict', async () => {
    expect(spanOf(notes.spanish, 'mal resultado').silos).toContain('health');
    expect(await read('everyday', 'spanish')).not.toContain('mal resultado');
  });

  it('a heading no longer starts afresh: "It was sunny all day." under "# Weekend" points back and takes Health', () => {
    expect(spanOf(notes.heading, 'sunny').silos).toContain('health');
  });
});

describe('which sentences lean on the one before (follow-on.ts)', () => {
  it.each([
    'It was a bad result.', 'It bounced again.', 'They want more papers.', 'But it was rough.', 'Same as last time.', 'Bad news.',
    'Got the results back yesterday afternoon.', 'Sadly, they said no.', 'Fue un mal resultado.', 'これは悪い結果でした。',
  ])('leans: %s', t => expect(leansOnBefore(t)).not.toBeNull());
  it.each([
    'Then we went to the beach.', 'We booked the cinema for Friday.', 'I had a biopsy of the lump in my left breast on Monday.',
    'My sister is visiting from Leeds next week.', '----',
  ])('stands alone: %s', t => expect(leansOnBefore(t)).toBeNull());
});

describe('Inside a paragraph, a sentence takes the locked areas before it unless it clearly opens its own everyday topic', () => {
  it.each(FOLLOW_ONS.map((t, i) => [t, i] as const))('"%s" after two medical sentences is in Health, and an everyday app does not read it', async (t, i) => {
    const s = spanOf(notes[`fo${i}`], t);
    expect(s.silos).toContain('health');
    expect(await read('everyday', `fo${i}`)).not.toContain(t);
  });

  it('a short everyday sentence takes the area too ("Then we went to the beach." after a medical one)', async () => {
    expect(spanOf(notes.short, 'beach').silos).toContain('health');
    expect(await read('everyday', 'short')).not.toContain(BEACH);
  });

  it('a longer sentence with a topic of its own keeps its own area only when the sorter is confident', async () => {
    expect(spanOf(notes.owner, 'Whitby').silos).toEqual(['interests']);
    expect(spanOf(notes.thin, 'Whitby').silos).toContain('health');
    expect(await read('everyday', 'thin')).not.toContain('Whitby');
  });

  it('followsInParagraph: short, no topic, not confident, or sorted into a locked area: it takes them', () => {
    const sure = { everyday: true, margin: 0.9, flag: 'ok' };
    for (const t of FOLLOW_ONS) expect(followsInParagraph(t, sure), t).not.toBeNull();
    expect(followsInParagraph(DRIVE, sure)).toBeNull();
    expect(followsInParagraph(DRIVE, { ...sure, margin: 0.049 })).not.toBeNull();
    expect(followsInParagraph(DRIVE, { ...sure, margin: undefined })).not.toBeNull();
    expect(followsInParagraph(DRIVE, { ...sure, everyday: false })).not.toBeNull();
    expect(followsInParagraph(DRIVE, { ...sure, flag: 'junk' })).not.toBeNull();
    expect(followsInParagraph(DRIVE, null)).not.toBeNull();
    // Seven words with nothing named in them: no topic of its own.
    expect(followsInParagraph('I am so scared and I cannot sleep.', sure)).not.toBeNull();
    // Every reason of leansOnBefore holds inside a paragraph too.
    expect(followsInParagraph('It was a long and very bad result for all of us.', sure)).not.toBeNull();
  });
});

