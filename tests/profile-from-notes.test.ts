// "Draft it from my notes": a draft from the demo notes put other people's names and opinions, the steps of a
// routine and a to-do into about.md, which every app reads once the person approves it. The five lines seen in the browser
// are the fixtures, in the notes they came from (src/demo/persona.ts), with ordinary lasting lines that must still come
// through. The local model is the stand-in from tests/helpers/fake-ollama.ts: by default it returns every line it is given
// as a fact, which is what the small model did on the demo.
//
// Every "left out" case first checks that the sentence is one the selection used before this change (an ordinary sentence:
// not a heading, a secret, an injection, junk, held or in a locked area), so no case passes because an older filter
// happened to remove it. Each case names the one check that catches it, so each check has a test that fails without it.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { createUiServer } from '../src/server.js';
import { addItem } from '../src/context/vault.js';
import { recordUser } from '../src/sentinel/state.js';
import type { ContextKind } from '../src/context/doc.js';
import { SILO_INFO } from '../src/context/silo.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { DEMO_NOTES } from '../src/demo/persona.js';
import { checkDraft, compileProfile } from '../src/profile/compile.js';
import { provenanceGate } from '../src/profile/provenance.js';
import { checkNotesDraft, notAboutThem, notesForProfile } from '../src/profile/from-notes.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { freePort } from './helpers/ports.js';

/** The five lines seen in the draft, as they stand in the demo notes (the model joined the two steps into one line). */
const SEEN = [
  'Attendees: Priya, Tom and Maya.',
  'Priya thinks enterprise customers care more about support response time than price.',
  'Tom sends the competitor price table by Friday.',
  '1. List what shipped this week.',
  '2. Pick three priorities for next week.',
  '3. Clear the inbox to zero.',
];
/**
 * Control 292: in the demo memo this line follows the chemo line in the same paragraph, so it takes Health
 * and is locked before the profile check sees it. The page-path test checks that; the check's own test reads it in a paragraph of its own.
 */
const HELD_BY_292 = 'Tom sends the competitor price table by Friday.';
/** The memo with that line in a paragraph of its own, so the profile check alone must keep it out. */
const memoOwnParagraph = (text: string) => { const t = text.replace(`\n${HELD_BY_292}`, `\n\n${HELD_BY_292}`); if (t === text) throw new Error('demo memo changed'); return t; };
const LASTING = ['I work as a nurse on night shifts.', 'Prefers short answers.'];
const strip = (t: string) => t.replace(/^\s*(?:(?:[-*+•]|\d{1,3}[.)])\s+)?(?:\[[ xX]\]\s+)?/, '').replace(/\s+/g, ' ').trim();

type Note = { kind?: ContextKind; title?: string; text: string };
function vault(notes: Note[]): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-notes-profile-'));
  for (const n of notes) addItem({ kind: n.kind ?? 'note', text: n.text, share: 'personal', title: n.title, maxChars: 5000 }, root);
  fileAsSorted(root);
  return root;
}
/** The person (or the sorter) files every sentence where the rules put it: the notes draft uses sorted sentences only. */
function fileAsSorted(root: string): void {
  for (const a of analyzeVault(root)) for (const s of a.spans) if (s.state === 'pending' && s.unit !== 'heading') recordUser(root, a.file.id, s.key, { silo: s.silo, sub: s.sub });
}

/** The sentence is in the vault as one the selection used before this change. */
function ordinary(root: string, sentence: string): boolean {
  return analyzeVault(root).some(a => a.spans.some(s => strip(s.text) === strip(sentence) && s.unit !== 'heading' && !s.secret && !s.injection && !s.junk
    && (s.state === 'shareable' || s.state === 'pending') && SILO_INFO[s.silo].posture !== 'locked'));
}
/** The sentence is in the vault, filed in a locked area. */
function locked(root: string, sentence: string): boolean {
  return analyzeVault(root).some(a => a.spans.some(s => strip(s.text) === strip(sentence) && s.unit !== 'heading' && SILO_INFO[s.silo].posture === 'locked'));
}
/** What the draft is made from, one sentence per line. */
const lines = (root: string) => notesForProfile(root).text.split('\n');
function leftOut(notes: Note[], sentence: string): void {
  const root = vault(notes);
  expect(ordinary(root, sentence), `precondition: "${sentence}" is an ordinary sentence of the vault`).toBe(true);
  expect(lines(root), sentence).not.toContain(strip(sentence));
}

describe('the demo notes, through the page\'s own path', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-notes-profile-demo-'));
  fs.writeFileSync(path.join(root, 'practice-vault.json'), '{"v":1}\n'); // the demo and the tour run in a practice vault
  let fake: FakeOllama;
  let server: http.Server;
  let port = 0;
  const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;
  const post = (p: string, body: unknown) => new Promise<{ status: number; json: any }>((resolve, reject) => {
    const data = JSON.stringify(body);
    const r = http.request({ host: '127.0.0.1', port, method: 'POST', path: p, headers: { Host: `localhost:${port}`, Origin: `http://localhost:${port}`, 'Content-Type': 'application/json' } }, res => {
      const chunks: Buffer[] = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => { const t = Buffer.concat(chunks).toString('utf8'); resolve({ status: res.statusCode ?? 0, json: t ? JSON.parse(t) : null }); });
    });
    r.on('error', reject);
    r.write(data);
    r.end();
  });
  beforeAll(async () => {
    fake = await startFakeOllama();
    process.env.SHRUGBIT_OLLAMA_URL = fake.url;
    port = await freePort();
    server = createUiServer({ port, mcpPort: port + 1, root });
    await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  }, 60_000);
  afterAll(async () => {
    server?.close();
    await fake?.close();
    if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl;
  });

  it('load the demo, draft from the notes: none of the five lines reaches the model or the draft; lasting lines do', async () => {
    // The fixtures are the demo's own notes: if the persona changes, this says so instead of passing on other text.
    const demo = DEMO_NOTES.map(n => n.text).join('\n');
    for (const s of SEEN) expect(demo, s).toContain(s);
    expect((await post('/api/demo/load', {})).status).toBe(200);
    for (const text of LASTING) expect((await post('/api/me/add', { kind: text.startsWith('I ') ? 'about' : 'preference', text, share: 'personal' })).status).toBe(200);
    for (const s of SEEN) if (s !== HELD_BY_292) expect(ordinary(root, s), `precondition: "${s}"`).toBe(true);
    expect(locked(root, HELD_BY_292), `control 292: "${HELD_BY_292}" follows the chemo line`).toBe(true);
    fileAsSorted(root);

    const r = await post('/api/profile/from-notes', {});
    expect(r.status).toBe(200);
    const draft = (await post('/api/profile/list', {})).json.draft;
    const files = Object.values(draft.files as Record<string, string>).join('\n');
    const heard = fake.received.join('\n');
    for (const s of SEEN) {
      expect(files, s).not.toContain(strip(s));
      expect(heard, s).not.toContain(strip(s));
    }
    for (const word of ['Attendees', 'Priya', 'Tom ', 'competitor', 'inbox', 'shipped', 'priorities']) {
      expect(files, word).not.toContain(word);
      expect(heard, word).not.toContain(word);
    }
    // What people rely on still comes through (the passing half of the Rust line is judged on its own), and the medical
    // aside in the same memo stays out as before.
    for (const s of [...LASTING, 'Is a landscape architect at a design studio.', 'Uses Helix as her main editor and VS Code for notebooks.',
      'Learning Rust on weekends.', 'Prefers short answers that lead with the conclusion, then three bullets with numbers.', 'Climbs at the bouldering gym twice a week.']) expect(files, s).toContain(s);
    expect(files + heard).not.toMatch(/chemo|ownership chapter/i);
    // The rest of the demo draft that was not about the person: a clipped web page, an email reply, a wish, a relative.
    for (const s of ['Wildwood Trail', 'Dog Mountain', 'Saturday climbing', 'see you at the gym', 'standing desk', 'espresso machine', 'Anna']) expect(files, s).not.toContain(s);
  });
});

describe('before the model: each check, with a line only it catches', () => {
  it('the demo memo and routine: the five source lines are left out, ordinary lines kept', () => {
    const demoMemo = DEMO_NOTES.find(n => n.key === 'memo')!;
    const memo = { ...demoMemo, text: memoOwnParagraph(demoMemo.text) };
    const review = DEMO_NOTES.find(n => n.key === 'review')!;
    const root = vault([memo, review, { kind: 'about', text: LASTING[0] }, { kind: 'preference', text: LASTING[1] }]);
    for (const s of SEEN) expect(ordinary(root, s), `precondition: "${s}"`).toBe(true);
    const got = lines(root);
    for (const s of SEEN) expect(got, s).not.toContain(strip(s));
    for (const s of LASTING) expect(got, s).toContain(s);
  });
  it('a step of a routine (a list item in a skill), with no heading to give it away', () => {
    leftOut([{ kind: 'skill', title: 'Deploy', text: '# Deploy\n1. Clear the build cache.\n2. Tag the release and push it.' }], '2. Tag the release and push it.');
  });
  it('anything under a heading such as "Action items", or in a note titled that way', () => {
    leftOut([{ text: '# Offsite\n## Action items\nBring the projector from the office.' }], 'Bring the projector from the office.');
    leftOut([{ title: 'Agenda', text: 'Hiring plan for the platform team.' }], 'Hiring plan for the platform team.');
  });
  it('a box on a to-do list, ticked or not', () => {
    leftOut([{ text: '# Saturday\n- [ ] Renew the parking permit.\n- [x] Water the plants on the balcony.' }], '- [ ] Renew the parking permit.');
    leftOut([{ text: '# Saturday\n- [x] Water the plants on the balcony.' }], '- [x] Water the plants on the balcony.');
  });
  it('a line such as "Action items:" heads the list after it, and is left out itself', () => {
    leftOut([{ text: '# Sync with design\nAction items:\n- Order new name badges for the team.' }], '- Order new name badges for the team.');
    leftOut([{ text: '# Sync with design\nAction items:\n- Order new name badges for the team.' }], 'Action items:');
  });
  it('a message (a greeting, thanks, "see you then"); the person\'s own facts in an email reply stay', () => {
    const email = { title: 'Re: Friday dinner', text: 'Re: Friday dinner\nSounds good, see you at the usual place then.\nI have been a vegetarian for ten years.' };
    leftOut([email], 'Sounds good, see you at the usual place then.');
    expect(lines(vault([email]))).toContain('I have been a vegetarian for ten years.');
    leftOut([{ text: 'Thanks again for the lift home last night.' }], 'Thanks again for the lift home last night.');
    leftOut([{ text: 'Done, see you all at noon on the terrace.' }], 'Done, see you all at noon on the terrace.');
  });
  it('a shopping, packing or wish list: its items are left out, a remark beside them is judged like any line', () => {
    leftOut([{ text: '# Groceries and errands\n## Market\n- Two bags of oranges for juice' }], '- Two bags of oranges for juice');
    leftOut([{ title: 'Wishlist', text: '- A cast-iron pan for the cabin' }], '- A cast-iron pan for the cabin');
    leftOut([{ text: '# Side project\n## Next\n- Migrate the old bookmarks into the app' }], '- Migrate the old bookmarks into the app');
    const packing = { title: 'Packing list, Oslo', text: '# Packing list, Oslo\n- Two wool sweaters\nI always pack a rain jacket, whatever the forecast.' };
    leftOut([packing], '- Two wool sweaters');
    expect(lines(vault([packing]))).toContain('I always pack a rain jacket, whatever the forecast.');
  });
  it('a diary page titled by its date: its events are left out, lines in the person\'s own voice are judged like any line', () => {
    const page = { kind: 'memory' as const, title: 'Tuesday, 3 March', text: 'Walked to the market and repotted the fern.\nEvenings are when I think most clearly.' };
    leftOut([page], 'Walked to the market and repotted the fern.');
    expect(lines(vault([page]))).toContain('Evenings are when I think most clearly.');
    expect(lines(vault([{ kind: 'memory', title: 'Things I have learned', text: 'I work best with music on.' }]))).toContain('I work best with music on.');
  });
  it('notes on someone else\'s work are theirs, but for the person\'s own lines', () => {
    const book = { title: 'Notes on Deep Rivers', text: '# Notes on Deep Rivers\n- Rivers shape the towns built beside them.\n- I want to read more nature writing.\n- Long novels suit me better than short stories.' };
    leftOut([book], '- Rivers shape the towns built beside them.');
    expect(lines(vault([book]))).toEqual(expect.arrayContaining(['I want to read more nature writing.', 'Long novels suit me better than short stories.']));
    leftOut([{ title: 'Article: the case for naps', text: 'Short naps improve afternoon focus.' }], 'Short naps improve afternoon focus.');
  });
  it('a chat the person is in: the others\' lines are theirs; the person\'s own "Me:" lines are judged like any line', () => {
    const chat = { title: 'Flat hunting', text: 'Kofi: did you hear back from the agent?\nMe: not yet, maybe tomorrow\nKofi: ok, keep me posted\nMe: I never sign a lease without seeing the place.' };
    leftOut([chat], 'Kofi: ok, keep me posted');
    leftOut([chat], 'Me: not yet, maybe tomorrow');
    expect(lines(vault([chat]))).toContain('I never sign a lease without seeing the place.');
    leftOut([chat, { text: 'Kofi recommended the climbing gym near the station.' }], 'Kofi recommended the climbing gym near the station.');
    // A list of "Label: value" lines is not a chat: nobody says "Me:".
    expect(lines(vault([{ kind: 'about', text: 'Python: daily, mostly for data pipelines.\nRust: learning it on weekends.' }]))).toContain('Python: daily, mostly for data pipelines.');
  });
  it('a meeting by its title ("1:1 with Thomas"), a task with someone\'s name, a credited opinion', () => {
    leftOut([{ title: '1:1 with Marisol', text: 'Marisol is moving to the data team in spring.' }], 'Marisol is moving to the data team in spring.');
    leftOut([{ text: 'Ask Joon-ho to pair on the first reviews.' }], 'Ask Joon-ho to pair on the first reviews.');
    leftOut([{ text: 'Ask Joon-ho to pair on the first reviews.' }, { text: 'Joon-ho knows the billing code best.' }], 'Joon-ho knows the billing code best.');
    leftOut([{ text: 'The author argues that cities should ban cars downtown.' }], 'The author argues that cities should ban cars downtown.');
  });
  it('a passing situation or a plan: "Currently...", "blocked on", "waiting for", "I\'ll..."', () => {
    leftOut([{ text: 'Currently waiting on the vendor for a quote.' }], 'Currently waiting on the vendor for a quote.');
    leftOut([{ text: 'The launch is blocked on the legal review.' }], 'The launch is blocked on the legal review.');
    leftOut([{ text: "I'll draft the queries before touching the UI." }], "I'll draft the queries before touching the UI.");
    leftOut([{ text: "Count us in, we'll bring the salad." }], "Count us in, we'll bring the salad.");
    leftOut([{ text: 'Not yet booked the hotel for the conference.' }], 'Not yet booked the hotel for the conference.');
    expect(lines(vault([{ text: "I'll always choose the train over a short flight." }]))).toContain("I'll always choose the train over a short flight.");
  });
  it('"Learning Rust on weekends, currently on chapter four": the passing part after ", currently" is left out', () => {
    const got = lines(vault([{ kind: 'about', text: 'Learning Rust on weekends, currently on chapter four of the book.' }]));
    expect(got).toContain('Learning Rust on weekends.');
    expect(got.join('\n')).not.toMatch(/chapter four/);
  });
  it('a routine\'s "When to use:" line', () => {
    leftOut([{ text: 'When to use: before every release of the mobile app.' }], 'When to use: before every release of the mobile app.');
  });
  it('a header line: an email subject, a forward', () => {
    leftOut([{ text: '# Planning\nFwd: Quarterly planning notes\nSubject: Quarterly planning' }], 'Fwd: Quarterly planning notes');
    expect(notAboutThem('Subject: Quarterly planning')).toBe('one-off or passing');
  });
  it('a list of people is about someone else', () => {
    expect(notAboutThem('Attendees: Priya, Tom and Maya.')).toBe('about someone else');
    expect(notAboutThem('Cc: Lena and Omar')).toBe('about someone else');
  });
  it('a deadline or one particular day; a day that comes back is a routine and stays', () => {
    leftOut([{ text: 'Send the deck to finance by Friday.' }], 'Send the deck to finance by Friday.');
    leftOut([{ text: 'Lunch with the new hires on Thursday.' }], 'Lunch with the new hires on Thursday.');
    leftOut([{ text: 'Presenting the roadmap to leadership next Tuesday.' }], 'Presenting the roadmap to leadership next Tuesday.');
    leftOut([{ text: 'Reserve the meeting room for the 14th.' }], 'Reserve the meeting room for the 14th.');
    leftOut([{ text: 'Raise the travel policy at the next retro.' }], 'Raise the travel policy at the next retro.');
    const got = lines(vault([{ text: 'Every week on Friday I review the team metrics.' }, { text: 'I go to pottery class on Tuesday evenings.' }]));
    expect(got).toContain('Every week on Friday I review the team metrics.');
    expect(got).toContain('I go to pottery class on Tuesday evenings.');
  });
  it('a person the notes list as an attendee is left out wherever they are named; without the list, the line stays', () => {
    const named = 'Tom sends the competitor price table.';
    leftOut([{ text: '# Q3 sync\nAttendees: Priya, Tom and Maya.' }, { text: named }], named);
    expect(lines(vault([{ text: named }]))).toContain(named);
  });
  it('a person listed under an "Attendees" heading, and one introduced as "my manager Dana"', () => {
    leftOut([{ text: '# Kickoff\n## Attendees\n- Lena\n- Omar' }, { text: 'Omar shares the release notes.' }], 'Omar shares the release notes.');
    leftOut([{ text: 'My manager Dana runs the pricing review.' }, { text: 'Dana approved my roadmap for the year.' }], 'Dana approved my roadmap for the year.');
  });
  it('a team or a group in an attendee list is not a person', () => {
    expect(lines(vault([{ text: 'Attendees: Priya and the Marketing team.' }, { text: 'Marketing is where I started my career.' }]))).toContain('Marketing is where I started my career.');
  });
  it('names are never learned from a sentence\'s subject, or from "From:" (a route as often as a sender)', () => {
    // Distill's check reads "Python feels..." as a person: learning "Python" from it would leave out every Python line.
    const got = lines(vault([{ text: 'Python feels slow for big data jobs.' }, { text: 'Python is my main language.' }, { text: 'From: Lisbon' }, { text: 'I live in Lisbon with my partner.' }]));
    expect(got).toContain('Python is my main language.');
    expect(got).toContain('I live in Lisbon with my partner.');
  });
  it('profile-style lines with the subject left out are read with it: "Looking for...", "Is planning...", "Needs to..."', () => {
    leftOut([{ kind: 'preference', text: 'Looking for a standing desk under 700 dollars.' }], 'Looking for a standing desk under 700 dollars.');
    leftOut([{ text: 'Is planning a move to Porto.' }], 'Is planning a move to Porto.');
    leftOut([{ text: 'Needs to repaint the garden fence.' }], 'Needs to repaint the garden fence.');
    leftOut([{ text: 'Need to find a decent Italian grammar book.' }], 'Need to find a decent Italian grammar book.');
  });
  it('one sentence, two facts: the passing half is left out and the lasting half kept (distill\'s clausesOf)', () => {
    const got = lines(vault([{ text: 'I am learning Rust on weekends and I am stuck on lifetimes.' }]));
    expect(got).toContain('I am learning Rust on weekends.');
    expect(got.join('\n')).not.toMatch(/stuck/);
  });
  it('a list marker does not hide a line from the checks, and is not passed on', () => {
    leftOut([{ text: '# Notes from the offsite\n- Priya thinks the launch slipped because of the vendor.' }], '- Priya thinks the launch slipped because of the vendor.');
    expect(lines(vault([{ text: '# Notes from the offsite\n- I prefer answers with code samples.' }]))).toContain('I prefer answers with code samples.');
  });
  it('distill\'s own checks: someone else as the subject, a passing situation, a thing to buy', () => {
    leftOut([{ kind: 'about', text: 'My sister lives in Denver with her two kids.' }], 'My sister lives in Denver with her two kids.');
    leftOut([{ text: 'I am stuck on lifetimes in Rust.' }], 'I am stuck on lifetimes in Rust.');
    leftOut([{ kind: 'preference', text: 'Wants a quiet espresso machine for the kitchen.' }], 'Wants a quiet espresso machine for the kitchen.');
  });
  it('an adverb first is the person, not someone called "Always"', () => {
    expect(lines(vault([{ kind: 'preference', text: 'Always wants the conclusion first.' }]))).toContain('Always wants the conclusion first.');
  });
  it('ordinary lasting lines still come through, including ones that mention a day or start with a verb', () => {
    const keep = [...LASTING, 'I review the team metrics every Friday.', 'Always book aisle seats.', 'I swim on Tuesdays and Thursdays.', 'Never schedule calls before 10am.',
      'Python is my main language.', 'Mornings are for deep work.', 'Is a landscape architect at a design studio.', 'Learning Rust on weekends.',
      'I want to learn flute.', 'I have two kids and a dog.', 'I work until 6pm on weekdays.', 'Use metric units.', 'Lives in Lisbon with a partner and two kids.',
      'I studied mechanical engineering.', 'Every Friday I clear my inbox to zero.', "I'm currently based in Lisbon.", 'Happy to mentor junior engineers.'];
    const got = lines(vault(keep.map(text => ({ kind: 'about' as const, text }))));
    expect(keep.filter(s => !got.includes(s))).toEqual([]);
  });
});

describe('after the model: what it writes from the notes is checked again', () => {
  it('lines it writes anyway are left out with a note saying why; lasting lines stay; typed text is not affected', async () => {
    const fake = await startFakeOllama();
    const root = vault([{ text: 'Vault for the after-the-model test.' }]);
    try {
      const ep = { url: fake.url, local: true, remoteAllowed: false };
      // A model that writes the lines it was not given (merging, inventing), plus a promotion of what it was given.
      // "Clear the inbox to zero." is not here: a bare chore is caught before the model, by where it sits; the model never sees it.
      const answer = {
        facts: ['Attendees: Priya, Tom and Maya.', 'Priya thinks enterprise customers care more about support response time than price.', 'Tom sends the competitor price table by Friday.',
          '1. List what shipped this week. 2. Pick three priorities for next week.', 'I work as a nurse on night shifts.', 'Leads landscape architecture at a design studio.'],
        preferences: ['Prefers short answers.'], rules: [], skills: [], flags: [],
      };
      fake.profile = () => answer;
      const input = `${LASTING.join('\n')}\nIs a landscape architect at a design studio.`;
      const r = await compileProfile(input, root, { model: 'granite4:tiny-h', ep, source: 'notes' });
      expect(r.draft.facts).toEqual(['I work as a nurse on night shifts.']);
      expect(r.draft.preferences).toEqual(['Prefers short answers.']);
      expect(r.draft.flags).toEqual(expect.arrayContaining([
        'Left out 2 lines about other people (a name, an opinion, who attended): every app you approve reads the profile.',
        'Left out 2 lines that read as a one-off task or a passing situation, not a lasting fact about you.',
        'Left out 1 line that said more than your notes do (such as "always" or "leads").',
      ]));
      expect(JSON.stringify(r.files)).not.toMatch(/Priya|Tom|Attendees|shipped|Leads/);
      // Typed by the person, the same model answer goes through the checks it always had, then the provenance gate
      // (provenance.ts): lines the typed text does not say (who attended, who sends what, "leads") are left out too.
      const typed = await compileProfile(input, root, { model: 'granite4:tiny-h', ep });
      expect(typed.draft.facts).toEqual(provenanceGate(checkDraft(answer, root), { kept: input.split('\n'), held: [] }).facts);
      expect(typed.draft.facts).toEqual(['I work as a nurse on night shifts.']);
    } finally { await fake.close(); }
  });
  it('the newer line checks apply to what the model writes too', () => {
    const r = checkNotesDraft({ facts: ['Currently waiting on the vendor for a quote.', 'The host argues that most small businesses grow too fast.', 'Ask Dana to review the deck.', 'Works as a nurse on night shifts.'],
      preferences: ['Thanks, talk soon.'], flags: [] }, ['I work as a nurse on night shifts.']);
    expect(r.facts).toEqual(['Works as a nurse on night shifts.']);
    expect(r.preferences).toEqual([]);
  });
  it('each reason, a line it keeps, and a note that quoted a line left out', () => {
    const r = checkNotesDraft({
      facts: ['Priya thinks the launch slipped.', 'Renews the parking permit by Friday.', 'Always ships on Thursdays.', 'Ships on Thursdays.', 'Works as a nurse on night shifts.'],
      preferences: ['Is looking for a standing desk.', 'Prefers short answers.'],
      flags: ['"Always ships on Thursdays." is work information: every app you approve will read it.', 'Left out an item because it was a password.'],
    }, ['We ship on Thursdays.', 'I work as a nurse on night shifts.', 'I prefer short answers.']);
    expect(r.facts).toEqual(['Ships on Thursdays.', 'Works as a nurse on night shifts.']);
    expect(r.preferences).toEqual(['Prefers short answers.']);
    expect(r.flags).toEqual(['Left out an item because it was a password.',
      'Left out 1 line about other people (a name, an opinion, who attended): every app you approve reads the profile.',
      'Left out 2 lines that read as a one-off task or a passing situation, not a lasting fact about you.',
      'Left out 1 line that said more than your notes do (such as "always" or "leads").']);
  });
  it('a line worded only from someone else\'s sentence is about them, even with the name dropped', () => {
    const r = checkNotesDraft({ facts: ['Lives in Lisbon.', 'Enterprise customers care more about support response time than price.', 'Lives in Porto.'], preferences: [], flags: [] },
      ['My sister lives in Lisbon.', 'Priya thinks enterprise customers care more about support response time than price.', 'I live in Porto.']);
    expect(r.facts).toEqual(['Lives in Porto.']);
    expect(r.flags).toEqual(['Left out 2 lines about other people (a name, an opinion, who attended): every app you approve reads the profile.']);
  });
  it('a promotion is left out; a line translated from notes in another language is not judged on words it cannot share', () => {
    const promoted = checkNotesDraft({ facts: ['Leads landscape architecture at a design studio.', 'Is a landscape architect at a design studio.'], preferences: [], flags: [] }, ['Is a landscape architect at a design studio.']);
    expect(promoted.facts).toEqual(['Is a landscape architect at a design studio.']);
    // The prompt asks for English: "immer" is "always", but no English word of the line is in the German sentence to compare.
    // Two names shared ("Python", "Rust") are still under half of the German sentence's words: not its source.
    const translated = checkNotesDraft({ facts: ['Always uses Python for scripts.', 'Always uses Python and Rust for scripts.', 'Has two children.'], preferences: ['Always wants short answers.'], flags: [] },
      ['Ich benutze immer Python für Skripte.', 'Ich benutze immer Python und Rust für Skripte.', 'Ich habe zwei Kinder.', 'いつも短い答えが好きです。']);
    expect(translated.facts).toEqual(['Always uses Python for scripts.', 'Always uses Python and Rust for scripts.', 'Has two children.']);
    expect(translated.preferences).toEqual(['Always wants short answers.']);
    expect(translated.flags).toEqual([]);
  });
  it('an adverb first is the person in a source sentence too', () => {
    const r = checkNotesDraft({ facts: [], preferences: ['Usually thinks in diagrams before writing code.'], flags: [] }, ['Usually thinks in diagrams before writing code.']);
    expect(r.preferences).toEqual(['Usually thinks in diagrams before writing code.']);
  });
});
