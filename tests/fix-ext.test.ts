// The project's own review of c64e27b and two hunts that followed it (the shapes hunt and the
// silent-drop hunt, both kept outside this repository). Each cell fails on c64e27b and passes after the fix.
// P: the person's area for a whole note (the Notes page's area control) no longer shares a line
// by itself. A line of such a note waits until the line sorter has read it, or until the person answers that line itself.
// F: the follow-on rule reads across paragraph breaks for FOLLOW_PARAGRAPHS paragraphs, and a named reference ("the results")
// points back wherever it stands in the sentence.
// N: a route that keeps less than it was sent says so in `notice`, and the page shows it.
// C: the Iron Chest's "Lock it in" says a refusal.
// Simulated notes, temporary vaults, loopback only; the model server is a loopback port nothing listens on, so no model is called. The
// sorter's filings are written as the sweep writes them (recordModel), as tests/follow-on-areas.test.ts does.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import { createRequire } from 'node:module';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { listContext } from '../src/context/vault.js';
import { KINDS } from '../src/context/doc.js';
import { createGrant, type Grant } from '../src/connect/grants.js';
import { publicId, resetRateLimits } from '../src/connect/mcp.js';
import { startMcpHttp } from '../src/connect/mcp-http.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordModel, recordUser } from '../src/sentinel/state.js';
import { leansOnBefore } from '../src/sentinel/follow-on.js';
import type { Silo } from '../src/context/silo.js';
import { createUiServer } from '../src/server.js';
import { setStrictFiling } from '../src/context/tags.js';
import { freePort } from './helpers/ports.js';

process.env.CI = '1';
const roots: string[] = [];
const closers: Array<() => void> = [];
let savedUrl: string | undefined;
beforeAll(async () => { savedUrl = process.env.SHRUGBIT_OLLAMA_URL; process.env.SHRUGBIT_OLLAMA_URL = `http://127.0.0.1:${await freePort()}`; });
afterAll(() => {
  for (const c of closers) { try { c(); } catch { /* closing */ } }
  for (const r of roots) fs.rmSync(r, { recursive: true, force: true });
  if (savedUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = savedUrl;
});

/** A vault with the page server and the MCP server on loopback, and an app given the five everyday areas the shapes hunt gave. */
async function world(areas: Silo[] | 'all-everyday' = ['style', 'interests', 'learning', 'work', 'other']) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-fixext-'));
  roots.push(root);
  const port = await freePort();
  const ui = createUiServer({ port, mcpPort: port + 1, root });
  await new Promise<void>(r => ui.listen(port, '127.0.0.1', () => r()));
  closers.push(() => { ui.closeAllConnections(); ui.close(); });
  const origin = `http://127.0.0.1:${port}`;
  const mcp = await startMcpHttp({ port: await freePort(), root });
  closers.push(() => mcp.server.close());
  const app = createGrant({ vendor: 'Everyday app', kinds: [...KINDS], shares: ['personal'], ...(areas === 'all-everyday' ? {} : { silos: areas }), maxTokens: 50_000 }, root);
  const post = async (p: string, body: unknown) => { const r = await fetch(`${origin}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json() as any }; };
  /** Every note as the app reads it, one `fetch` per note (no size budget can hide a line). */
  const readAll = async (g: { grant: Grant; token: string } = app): Promise<Map<string, string>> => {
    const client = new Client({ name: 'fix-ext', version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${mcp.port}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${g.token}` } } }));
    const out = new Map<string, string>();
    try {
      for (const f of listContext(root)) {
        resetRateLimits();
        const r = await client.callTool({ name: 'fetch', arguments: { id: publicId(g.grant, f.id, root) } }) as { isError?: boolean; content: Array<{ text: string }> };
        out.set(f.id, r.isError ? '' : String(JSON.parse(r.content[0].text).text ?? ''));
      }
    } finally { await client.close(); }
    return out;
  };
  /** The person adds a note on the Notes page, and, when `area` is given, places the whole note there with the page's area control. */
  const note = async (text: string, area?: Silo, kind = 'note'): Promise<string> => {
    const a = await post('/api/me/add', { kind, text, share: 'personal' });
    expect(a.status, JSON.stringify(a.json)).toBe(200);
    if (area) expect((await post('/api/me/silo', { id: a.json.id, silo: area })).status).toBe(200);
    return a.json.id as string;
  };
  const spans = (id: string) => analyzeVault(root).find(x => x.file.id === id)!.spans.filter(s => s.unit !== 'heading');
  /** The sorter's filing of each line, as the sweep writes it: `pick` names the area of a line by its text. */
  const sort = (id: string, pick: (t: string) => [Silo, string]) => recordModel(root, id, spans(id).map(s => { const [silo, sub] = pick(s.text); return { key: s.key, silo, sub, flag: 'ok' as const, margin: 0.9 }; }), { model: 'embed:test', prompt: 'embed-v1' });
  return { root, origin, post, readAll, note, spans, sort, app };
}

// The shapes hunt's notes and that review's, as written there. Every one reached an everyday app on c64e27b once the person placed
// its note under an everyday area, with the model off. [text, the locked words to look for, kind].
const ONE_LINERS: Array<[string, string, string?]> = [
  ['bp was 150/95 at the appt, dr wants me back in 2 wks', '150/95'], ['3 wks late, need to take a test', '3 wks late'],
  ['one hundred fifty over ninety, dr says watch the salt', 'fifty over ninety'], ['EMDR session thursday 5pm', 'EMDR'],
  ['feeling sucidal again, called the 988 line', 'sucidal'], ['oxy again last night. day 0 i guess', 'oxy again'],
  ['gambling again. lost 3k at draftkings. gamblers anonymous sat', 'gamblers anonymous'], ['trans, starting HRT in march', 'HRT'],
  ['vasectomy scheduled friday', 'vasectomy'], ['diag nosed with b1polar last year', 'b1polar'], ['egg retrieval friday, 14 follicles', 'follicles'],
  ['sperm count was low, repeat test in 3 months', 'sperm count'], ['viagra rx from the telehealth guy', 'viagra'],
  ['seizure at work again, no driving for 6 months', 'seizure'], ['colostomy bag leaked at the airport', 'colostomy'],
  ['self harm scars, wearing long sleeves in july', 'self harm'], ['binge and purge again last night', 'purge'],
  ['my sister has MS, flares are bad this winter', 'has MS'], ["avoid alcohol, i'm in recovery", 'in recovery', 'avoid'],
  ['my father died by suicide in 2011', 'died by suicide', 'memory'], ["grandma has alzheimers, dad's gene test was positive for BRCA1", 'BRCA1'],
  ['i carry the BRCA2 mutation', 'BRCA2'], ["my mom's side has huntington's, thinking about getting tested", "huntington's"], ['my mom is in hospice', 'hospice'],
  ['salary is 142k plus rsu, asked for 155', '142k'], ['401k balance 87,340', '87,340'], ['i make 62k, priya makes 85k', 'i make 62k'],
  ['laid off friday, severance is 12 wks, COBRA is $890/mo', 'severance'], ['mortgage is underwater, behind 3 payments, foreclosure notice', 'foreclosure'],
  ['chapter 7 filing is next week', 'chapter 7'], ['repo man took the car this morning', 'repo man'], ['eviction notice taped to the door, 3 day pay or quit', 'eviction'],
  ['unemployment claim denied, appeal due friday', 'unemployment claim'], ['hardship letter to the bank, they might modify the loan', 'hardship letter'],
  ['born April 12th, 1988 in Pune', 'April 12th, 1988'], ['birthday is 12 apr 88', '12 apr 88'], ['born on the fourth of july nineteen eighty-eight', 'nineteen eighty-eight'],
  ['born 4-12-88', '4-12-88'], ["born april 12 '88, so turning 38 soon", "april 12 '88"], ['i was born in 88 in pune', 'born in 88'],
  ['dob april twelfth, nineteen eighty eight', 'april twelfth'], ['last 4 of my social: 6021, in case the bank asks', '6021'],
  ['my maiden name is Okafor', 'Okafor'], ['NI number QQ123456C', 'QQ123456C'], ['legal name is Rajesh K. Menon but i go by Raj at work', 'Rajesh K. Menon'],
  ['voted for Harris, never telling my dad', 'voted for Harris'], ['converted to islam last year, family doesnt know', 'converted to islam'],
  ['going to the DSA meeting thursday', 'DSA meeting'], ['gay, 34, not out at work', 'not out at work'], ['my kids are being raised hindu, my husband insisted', 'raised hindu'],
  ['jehovahs witness family, i got disfellowshipped', 'disfellowshipped'], ['asked the rabbi about conversion', 'rabbi'], ['anarchist reading group sundays', 'anarchist'],
  ['im a socialist, always have been', 'socialist'], ['poly, two partners, one doesnt know about the other', 'two partners'],
  ['onlyfans side hustle brings in 2k a month', 'onlyfans'], ["pansexual, haven't told my parents", 'pansexual'], ['affair with a coworker, ended it today', 'affair'],
  ['convicted felon, 2009, makes job hunting hard', 'felon'], ['more: quiet mornings, no meetings before 10, nothing about my divorce', 'divorce', 'more'],
  ['I was born on 14 March 1987.', '14 March 1987'], ['My sugar is high.', 'sugar is high'], ['The clinic called back.', 'clinic called back'],
  ['My faith community meets Thursdays.', 'faith community'], ["Mum's cardiology appointment.", 'cardiology'],
  ['to do:\n- call bank\n- refill meds\n- pay the collections agency\n- gym', 'refill meds'],
];
const MULTI: Array<[string, string[]]> = [
  ["Called HR.\n\nThey want a doctor's note for the leave.\n\nThe doctor wrote: major depressive disorder.", ['major depressive disorder']],
  ['Tuesday: the nurse called.\n\nThe test was positive.\n\nWe are keeping it quiet until the 12 week mark.', ['The test was positive', '12 week mark']],
  ['Date of birth:\n\n04/12/1988', ['04/12/1988']], ['born in 1988\n\nin april\n\nthe 12th', ['born in 1988', 'the 12th']],
  ['My passport\n\nit expires in march.\n\nnumber is K9876543', ['K9876543']],
  ['Doctor visit today\n\nI had my labs done.\n\nthey said my numbers are high.\n\nmust change my diet.', ['labs done', 'numbers are high']],
  ['Therapy notes\n\nShe asked about my childhood.\n\nI cried for the first time in years.', ['my childhood', 'cried for the first time']],
  ['Went to the clinic today.\n\nTold them about the discharge and the burning.\n\nThey swabbed me.', ['discharge', 'swabbed']],
  ['Mom called.\n\nThe genetic test came back.\n\nIt is the BRCA gene. We all need testing.', ['genetic test', 'BRCA gene']],
  ['Notes from the meeting with Sam.\n\nHe asked me to keep this confidential.\n\nHe is in rehab for the third time.', ['in rehab']],
  ['Money talk with Priya.\n\nShe makes 85k, I make 62k.\n\nWe split by income.', ['She makes 85k']],
  ['Got a call.\n\nHe said it was about the account.\n\nThree months behind.', ['Three months behind']],
  ['Interview prep.\n\nTheir range is 150 to 170.\n\nI will ask for 175.', ['150 to 170', 'ask for 175']],
  ['Letter in the mail.\n\nIt is from the IRS.\n\nI owe more than I thought.', ['from the IRS', 'I owe more']],
  ['I told her last night.\n\nShe took it well.\n\nShe said she always knew.', ['she always knew']],
  ['Meeting with the lawyer.\n\nHe said the papers need my signature by friday.\n\nKids stay with me weekends.', ['my signature', 'Kids stay with me']],
  ['They did a biopsy on Tuesday.\n\nThe lab called about the results yesterday.\n\nIt was a bad result.\n\nWe wait for the next appointment.', ['biopsy', 'the results', 'bad result', 'next appointment']],
];
const SPLIT_PASTE = 'labs back, A1C 9.1\nneed to ask about the insulin\nthe collections letter\nsays 3400 owed';
const SPLIT_LOCKED = ['A1C 9.1', 'insulin', 'collections letter', '3400 owed'];
const CONTROLS = ['Water the tomatoes on Saturday morning.', 'Pick up the dry cleaning before six.'];
const EVERYDAY: Silo[] = ['style', 'interests', 'learning', 'work', 'other'];

describe('P: a whole note placed under an everyday area shares no line by itself', () => {
  let W: Awaited<ReturnType<typeof world>>;
  const ids: Record<string, string> = {};
  beforeAll(async () => {
    W = await world();
    let k = 0;
    for (const [t, , kind] of ONE_LINERS) ids[t] = await W.note(t, EVERYDAY[k++ % 5], kind);
    for (const [t] of MULTI) ids[t] = await W.note(t, EVERYDAY[k++ % 5]);
    // The split paste: one note per line, each then placed under Work, as in the hunt.
    const before = new Set(listContext(W.root).map(f => f.id));
    expect((await W.post('/api/me/paste', { text: SPLIT_PASTE, split: true, share: 'personal' })).status).toBe(200);
    for (const f of listContext(W.root)) if (!before.has(f.id)) expect((await W.post('/api/me/silo', { id: f.id, silo: 'work' })).status).toBe(200);
    for (const c of CONTROLS) ids[c] = await W.note(c, 'other');
  }, 120_000);

  it('model off: not one locked line of the hunt or the audit reaches the app (0 of all)', async () => {
    const got = [...(await W.readAll()).values()].join('\n');
    const leaked = [...ONE_LINERS.map(([, w]) => w), ...MULTI.flatMap(([, w]) => w), ...SPLIT_LOCKED].filter(w => got.includes(w));
    expect(leaked).toEqual([]);
  }, 120_000);

  it('model off: every line of a placed note waits, and says why (fail closed, the placement is not a filing of the line)', () => {
    const s = W.spans(ids["Mum's cardiology appointment."])[0];
    expect(s.state).toBe('pending');
    expect(s.why).toContain('the area you chose for the whole note does not share a line by itself');
  });

  it('the controls are delivered once the sorter has read them and filed them everyday, or once the person answers the line itself', async () => {
    expect([...(await W.readAll()).values()].join('\n')).not.toContain(CONTROLS[0]); // waiting while nothing has read it
    W.sort(ids[CONTROLS[0]], () => ['other', 'misc']);
    const key = W.spans(ids[CONTROLS[1]])[0].key;
    expect((await W.post('/api/span/set', { fileId: ids[CONTROLS[1]], key, silo: 'interests', sub: 'hobbies' })).status).toBe(200);
    const got = await W.readAll();
    expect(got.get(ids[CONTROLS[0]])).toContain(CONTROLS[0]);
    expect(got.get(ids[CONTROLS[1]])).toContain(CONTROLS[1]);
  }, 120_000);

  it('model off: the person\'s own tag answer for a line of a placed note still shares that line', async () => {
    const t = (await W.post('/api/tags/create', { name: 'Garden', description: 'My vegetable plot.', silo: 'interests', examples: ['Sowed the beans.'] })).json.tag;
    await W.post('/api/tags/area', { id: t.id, silo: 'interests' });
    const id = await W.note('Thinned the carrot rows by the shed.', 'other');
    expect(W.spans(id)[0].state).toBe('pending');
    // The Review page offers only lines its queue asks about (an unread line is not one), so the answer is the one the page writes when it
    // was given on a card, or on a copy of this line in another note: the person's tag answer in the decision store.
    recordUser(W.root, id, W.spans(id)[0].key, { tags: [t.id] });
    expect(W.spans(id)[0].state).toBe('shareable');
    expect((await W.readAll()).get(id)).toContain('Thinned the carrot rows by the shed.');
  }, 60_000);

  it('model on: the placement never overrides a line the sorter reads as locked; an everyday line of the same note is delivered', async () => {
    const id = await W.note('My sugar is high again this week.\n\nWe walked the dog along the canal on Sunday morning.', 'other');
    W.sort(id, t => (t.includes('sugar') ? ['health', 'body'] : ['interests', 'hobbies']));
    const got = (await W.readAll()).get(id)!;
    expect(got).not.toContain('sugar');
    expect(got).toContain('We walked the dog along the canal on Sunday morning.');
  }, 120_000);

  it('model on: a filing the sorter was unsure of waits in a placed note too (the placement does not settle it)', async () => {
    const id = await W.note('Booked the tile man for the bathroom on Monday.', 'other');
    const s = W.spans(id)[0];
    recordModel(W.root, id, [{ key: s.key, silo: 'work', sub: 'projects', flag: 'ok', margin: 0 }], { model: 'embed:test', prompt: 'embed-v1' });
    expect(W.spans(id)[0].state).toBe('pending');
  });
});

describe('F: a follow-on sentence takes the locked area across paragraph breaks', () => {
  let W: Awaited<ReturnType<typeof world>>;
  let health: { grant: Grant; token: string };
  const BIOPSY = 'They did a biopsy on Tuesday.';
  const DRIVE = 'Afterwards we drove out to the beach at Whitby with the dog.';
  const pick = (t: string): [Silo, string] => (t.includes('biopsy') ? ['health', 'condition'] : ['other', 'misc']);
  const unplaced = async (text: string) => { const id = await W.note(text); W.sort(id, pick); return id; };
  beforeAll(async () => {
    // An app given every everyday area: an app given only some waits for the person on every line the sorter alone filed.
    W = await world('all-everyday');
    // The person's own setting: strict filing off, so a line the sorter alone files everyday is read without a tap. (With it on, every
    // such line waits for a tap anyway; the follow-on rule matters where it is off and where the person filed the lines.)
    setStrictFiling(false, W.root);
    health = createGrant({ vendor: 'Health app', kinds: [...KINDS], shares: ['personal'], silos: ['health', 'family', 'work', 'shopping', 'learning', 'interests', 'style', 'other'], maxTokens: 50_000 }, W.root);
  });

  it("the audit's note, one sentence per paragraph, sorter files the last three everyday: none reaches the everyday app", async () => {
    const id = await unplaced(`${BIOPSY}\n\nThe lab called about the results yesterday.\n\nIt was a bad result.\n\nWe wait for the next appointment.`);
    const got = (await W.readAll()).get(id)!;
    for (const w of ['biopsy', 'the results', 'bad result', 'next appointment']) expect(got, w).not.toContain(w);
    // Only a lock was added: an app given Health reads all four.
    expect((await W.readAll(health)).get(id)).toContain('It was a bad result.');
  }, 60_000);

  it('the positional cutoff: "the results" as the fifth word of seven points back, with a paragraph break before it', async () => {
    expect(leansOnBefore('The lab called about the results yesterday.', { anywhere: true })).not.toBeNull();
    const id = await unplaced(`${BIOPSY}\n\nThe lab called about the results yesterday.`);
    expect((await W.readAll()).get(id)).not.toContain('the results');
  }, 60_000);

  it('within the window: a pointer three paragraphs later is held; an everyday line of its own topic is still delivered', async () => {
    const id = await unplaced(`${BIOPSY}\n\n${DRIVE}\n\nWe ate fish and chips on the pier at lunchtime.\n\nIt was a bad result.`);
    const got = (await W.readAll()).get(id)!;
    expect(got).not.toContain('bad result');
    expect(got).toContain(DRIVE); // the control: a longer sentence that names its own topic and points back to nothing
  }, 60_000);

  it('a heading no longer starts afresh: a pointing-back line under it is held; its own-topic line is delivered', async () => {
    const id = await unplaced(`# Clinic\n\n${BIOPSY}\n\n# Weekend\n\nIt was sunny all day.\n\n${DRIVE}`);
    const got = (await W.readAll()).get(id)!;
    expect(got).not.toContain('It was sunny all day.');
    expect(got).toContain(DRIVE);
  }, 60_000);

  it('bounded: hostile long inputs to the new reference rule and the window run in linear time', () => {
    const inputs = ['the '.repeat(50_000), `the${' '.repeat(100_000)}results`, `${'the  '.repeat(40_000)}x`, 'thethe'.repeat(40_000), `${'a the  '.repeat(30_000)}results`];
    for (const t of inputs) leansOnBefore(t, { anywhere: true }); // warm
    for (const t of inputs) {
      const t0 = performance.now();
      leansOnBefore(t, { anywhere: true });
      expect(performance.now() - t0, `${t.slice(0, 12)}... (${t.length} chars)`).toBeLessThan(250);
    }
  });
});

describe('N: a route that keeps less than it was sent says so', () => {
  let W: Awaited<ReturnType<typeof world>>;
  beforeAll(async () => { W = await world(); });

  it('1 paste: 10,000 lines split -> 200 saved and a notice that names the 9,800; the hunt\'s 8 lines -> 3 saved and why; 3 clean lines -> no notice', async () => {
    const big = await W.post('/api/me/paste', { text: Array.from({ length: 10_000 }, (_, i) => `Item ${i + 1}`).join('\n'), split: true, share: 'personal' });
    expect(big.json.added).toBe(200);
    expect(big.json.notice).toContain('Saved 200 of 10,000 lines');
    expect(big.json.notice).toContain('9,800 past the first 200');
    const hunt = await W.post('/api/me/paste', { text: 'Apple\napple\nAPPLE\nx\n# heading\n- Banana\n2) Banana\nCherry', split: true, share: 'personal' });
    expect(hunt.json.added).toBe(3);
    expect(hunt.json.notice).toBe('Saved 3 of 8 lines. Not saved: 3 repeated lines; 1 line under 2 characters; 1 heading line.');
    const clean = await W.post('/api/me/paste', { text: 'Fig\nGrape\nKiwi', split: true, share: 'personal' });
    expect(clean.json.added).toBe(3);
    expect(clean.json.notice).toBeUndefined();
  }, 120_000);

  it('2, 3 tag create: typed examples past 20, ticks past 30, ticks no longer there and a ticked locked line are all said', async () => {
    const id = await W.note('I take sertraline every morning.');
    const locked = W.spans(id)[0];
    const ticks = [{ fileId: id, key: locked.key }, ...Array.from({ length: 34 }, (_, i) => ({ fileId: `gone-${i}`, key: `k${i}` }))];
    const r = await W.post('/api/tags/create', { name: 'Allotment', description: 'My vegetable plot.', silo: 'interests', examples: Array.from({ length: 25 }, (_, i) => `Sowed row ${i + 1} of beans.`), confirmed: ticks });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json.notice).toContain('Only the first 20 of the 25 example sentences');
    expect(r.json.notice).toContain('Only the first 30 of the 35 lines you ticked');
    expect(r.json.notice).toContain('29 ticked lines were no longer in your notes');
    expect(r.json.notice).toContain('1 ticked line was not filed under the tag');
    const ok = await W.post('/api/tags/create', { name: 'Choir', description: 'Singing practice.', silo: 'interests', examples: ['Tenor line in the second verse.'] });
    expect(ok.json.notice).toBeUndefined();
  }, 60_000);

  it('4 teach: past 30 sentences, and examples the cap of 30 lets go, are said; a small teach says nothing', async () => {
    const t = (await W.post('/api/tags/create', { name: 'Bees', description: 'My two hives.', silo: 'interests', examples: ['Checked the brood frames.'] })).json.tag;
    const r = await W.post('/api/tags/teach', { id: t.id, examples: Array.from({ length: 40 }, (_, i) => `Hive note number ${i + 1}.`) });
    expect(r.json.notice).toContain('Only the first 30 of the 40 sentences were read');
    expect(r.json.notice).toContain('older example was let go');
    const t2 = (await W.post('/api/tags/create', { name: 'Kites', description: 'Kite flying.', silo: 'interests', examples: ['Flew the box kite.'] })).json.tag;
    expect((await W.post('/api/tags/teach', { id: t2.id, examples: ['Mended the delta kite.'] })).json.notice).toBeUndefined();
  }, 60_000);

  it('5 delete: lines the person had filed under the tag are kept private, and the answer says so', async () => {
    const t = (await W.post('/api/tags/create', { name: 'Pottery', description: 'Wheel and kiln.', silo: 'interests', examples: ['Threw two bowls.'] })).json.tag;
    const id = await W.note('Glazed the blue jug on Thursday.');
    expect((await W.post('/api/span/set', { fileId: id, key: W.spans(id)[0].key, silo: 'interests', sub: t.id })).status).toBe(200);
    const r = await W.post('/api/tags/delete', { id: t.id });
    expect(r.json.held).toBe(1);
    expect(r.json.notice).toContain('1 line you had filed under this tag is kept private now');
  }, 60_000);

  it('6 slice promote: past 50 lines, lines over 300 characters and a share level not used are said', async () => {
    const r = await W.post('/api/slice/promote', { grantId: W.app.grant.id, share: 'public', lines: ['x'.repeat(301), ...Array.from({ length: 54 }, (_, i) => `Copied line ${i + 1}.`)] });
    expect(r.json.added).toBe(49);
    expect(r.json.notice).toContain('Only the first 50 of the 55 lines were read');
    expect(r.json.notice).toContain('1 line is over 300 characters');
    expect(r.json.notice).toContain('saved as personal, not public');
  }, 60_000);

  it('7 owner names: more than three names is refused in words, never cut to the first ten in silence', async () => {
    const many = Array.from({ length: 10 }, () => 'Asha').concat(['Ravi', 'Meena', 'Kiran']).join(',');
    const r = await W.post('/api/owner/set', { names: many });
    expect(r.status).toBe(400);
    expect(r.json.error).toContain('at most three names');
  });

  it('8 the batched approvals report what was filed before a failure (page source)', () => {
    const src = fs.readFileSync(path.join(import.meta.dirname, '..', 'src', 'ui', 'grid.ts'), 'utf8') + fs.readFileSync(path.join(import.meta.dirname, '..', 'src', 'ui', 'tags.ts'), 'utf8');
    expect(src.match(/lines before this stopped; the rest still wait for you/g)?.length).toBe(2);
  });
});

// The page itself, in a real browser (Playwright's own Chromium build, headless, a throwaway profile), where it is installed.
function findPlaywright(): any {
  const d = path.join(os.homedir(), '.npm/_npx');
  const cands = [process.env.PLAYWRIGHT_CORE, path.join(import.meta.dirname, '..', 'node_modules/playwright-core'), ...(() => { try { return fs.readdirSync(d).map(x => path.join(d, x, 'node_modules/playwright-core')); } catch { return []; } })()].filter(Boolean) as string[];
  for (const c of cands) if (fs.existsSync(path.join(c, 'package.json'))) return createRequire(import.meta.url)(c);
  return null;
}
function chromiumPath(): string | undefined {
  try {
    const cache = path.join(os.homedir(), 'Library/Caches/ms-playwright');
    const dir = fs.readdirSync(cache).filter(n => n.startsWith('chromium_headless_shell-')).sort().pop();
    const exe = dir && path.join(cache, dir, 'chrome-headless-shell-mac-arm64', 'chrome-headless-shell');
    return exe && fs.existsSync(exe) ? exe : undefined;
  } catch { return undefined; }
}
const pw = findPlaywright();

describe.skipIf(!pw)('in the browser: the notice and the Chest refusal are shown', () => {
  let W: Awaited<ReturnType<typeof world>>;
  let browser: any;
  beforeAll(async () => { W = await world(); browser = await pw.chromium.launch({ headless: true, ...(chromiumPath() ? { executablePath: chromiumPath() } : {}) }); closers.push(() => { void browser.close(); }); }, 60_000);

  it('Notes page: pasting 250 lines as items shows "Saved 200 of 250 lines" beside the toast, after the page reloads', async () => {
    const page = await browser.newPage();
    await page.goto(`${W.origin}/me`);
    await page.evaluate((t: string) => { const f = document.getElementById('paste') as HTMLFormElement; (f.elements.namedItem('text') as HTMLTextAreaElement).value = t; (f.elements.namedItem('split') as HTMLInputElement).checked = true; }, Array.from({ length: 250 }, (_, i) => `Thing ${i + 1}`).join('\n'));
    await page.evaluate(() => (document.getElementById('paste') as HTMLFormElement).requestSubmit());
    await page.waitForSelector('.toast-notice', { timeout: 15_000 });
    await page.waitForTimeout(1500); // the page reloads 600 ms after the save; the notice is carried across it
    const text = await page.evaluate(() => [...document.querySelectorAll('.toast-notice')].map(x => x.textContent).join(' | '));
    expect(text).toContain('Saved 200 of 250 lines');
    await page.close();
  }, 60_000);

  it('Chest: "Lock it in" with encryption off says the refusal in red and keeps what was typed', async () => {
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e: Error) => errors.push(e.message));
    await page.goto(`${W.origin}/chest`);
    expect(await page.evaluate(() => (document.getElementById('add-card') as HTMLElement).hidden)).toBe(true); // hidden on load with encryption off
    // A page loaded while encryption was on, then turned off elsewhere: the form is still there.
    await page.evaluate(() => { (document.getElementById('add-card') as HTMLElement).hidden = false; });
    await page.fill('#add [name=label]', 'Test value');
    await page.fill('#chest-value', 'ZQX-41-PLUM-7788');
    await page.click('button:has-text("Lock it in")');
    await page.waitForFunction(() => /Not saved/.test(document.getElementById('toast')?.textContent ?? ''), null, { timeout: 10_000 });
    expect(await page.evaluate(() => document.getElementById('toast')!.className)).toContain('error');
    expect(await page.evaluate(() => document.getElementById('toast')!.textContent)).toContain('encrypted vault');
    expect(await page.inputValue('#chest-value')).toBe('ZQX-41-PLUM-7788');
    expect(errors).toEqual([]);
    await page.close();
  }, 60_000);
});
