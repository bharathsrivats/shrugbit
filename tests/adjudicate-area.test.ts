// The area adjudicator: sentences held only because the area sorter was unsure. Same area: released. A locked area:
// locked. Another ordinary area: still waiting. Never asked: locked filings, secrets, the person's own decisions.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordModel, recordUser } from '../src/sentinel/state.js';
import { adjudicateAreas, areaTodo, settleArea } from '../src/sentinel/adjudicate.js';
import { createGrant, loadGrants } from '../src/connect/grants.js';
import { viewFor } from '../src/sentinel/policy.js';
import { SUBS, type Silo } from '../src/context/silo.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { strictOff } from './helpers/strict-off.js';

const root = strictOff(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-adj-area-')));
let fake: FakeOllama;
const ep = () => ({ url: fake.url, local: true, remoteAllowed: false });
const S = {
  ships: 'Our team ships on Thursdays after code review.',
  seats: 'I prefer window seats and morning flights.',
  // Not caught by the fixed rules (checked): the sorter's mistake is the adjudicator's to lock.
  therapy: 'Back to the clinic on the 14th for the follow-up scan.',
  marathon: 'I am training for a half marathon in March.',
  secret: 'The wifi password is copper-meadow-ninety for guests.',
  mine: 'Team lunch is every other Friday.',
};
const find = (text: string) => { for (const a of analyzeVault(root)) for (const s of a.spans) if (s.text === text) return { a, s }; throw new Error(text); };
const file = (text: string, silo: Silo, margin: number, replaceEmbed = false) => { const { a, s } = find(text); recordModel(root, a.file.id, [{ key: s.key, silo, sub: SUBS[silo][0], flag: 'ok', margin }], { model: 'embed:test', prompt: 'test', replaceEmbed }); };

beforeAll(async () => {
  fake = await startFakeOllama(['granite4:tiny-h', 'mxbai-embed-large:latest']);
  for (const t of Object.values(S)) addItem({ kind: 'note', text: t, share: 'personal' }, root);
  file(S.ships, 'work', 0.02);        // unsure, ordinary: asked
  file(S.seats, 'other', 0.02);       // unsure, ordinary: asked
  file(S.therapy, 'work', 0.01);      // the sorter's mistake: asked, and the model says Health
  file(S.marathon, 'beliefs', 0.004); // filed in a locked area, however unsure: never asked, stays locked
  file(S.mine, 'work', 0.01);
  const m = find(S.mine);
  recordUser(root, m.a.file.id, m.s.key, { silo: 'work', sub: SUBS.work[0] });
  fake.adjudicateArea = (sentence) => (sentence.startsWith('Our team') ? 'Work' : sentence.startsWith('I prefer window') ? 'Interests' : sentence.startsWith('Back to the clinic') ? 'Health' : 'Other');
});

afterAll(async () => { await fake.close(); });

describe('the area rule', () => {
  it('releases on agreement, locks on a locked answer, otherwise waits', () => {
    expect(settleArea('work', 'work')).toBe('release');
    expect(settleArea('health', 'work')).toBe('lock');
    expect(settleArea('money', 'money')).toBe('lock');
    expect(settleArea('interests', 'other')).toBe('wait');
  });
});

describe('the area adjudicator', () => {
  it('asks only about sentences held because the sorter was unsure in an ordinary area', () => {
    const asked = areaTodo(root, ep()).map(t => t.s.text).sort();
    expect(asked).toEqual([S.seats, S.ships, S.therapy].sort());
  });
  it('releases, locks and keeps as the rule says, and a work app sees exactly the released sentence', async () => {
    const before = fake.received.length;
    const r = await adjudicateAreas(root, 'granite4:tiny-h', { ep: ep() });
    expect(r).toMatchObject({ asked: 3, released: 1, locked: 1, kept: 1, failed: 0 });
    const sent = fake.received.slice(before).join('\n');
    for (const t of [S.marathon, S.secret, S.mine]) expect(sent).not.toContain(t);
    expect(find(S.ships).s.state).toBe('shareable');
    expect(find(S.seats).s.state).toBe('pending');
    expect(find(S.therapy).s.silo).toBe('health');
    expect(find(S.marathon).s.silo).toBe('beliefs');
    // Granted everything shared: a line only the local model placed (here, released by its second look) reaches no narrower app
    // until the person reviews it.
    const g = createGrant({ vendor: 'Work app', kinds: ['note'], shares: ['personal'] }, root).grant;
    const got = analyzeVault(root).flatMap(a => viewFor(loadGrants(root).find(x => x.id === g.id)!, a).delivered.map(s => s.text));
    expect(got).toContain(S.ships);
    expect(got).toContain(S.mine);
    for (const t of [S.seats, S.therapy, S.marathon, S.secret]) expect(got).not.toContain(t);
    expect(areaTodo(root, ep())).toEqual([]);
  });
  it('the release holds only while the sorter still names that area; nothing runs against a model server elsewhere', async () => {
    file(S.ships, 'work', 0.03);
    expect(find(S.ships).s.state).toBe('shareable');
    // A re-sort (after tags change) that files it in another area of the same strictness: the old answer no longer applies.
    file(S.ships, 'other', 0.03, true);
    expect(find(S.ships).s.state).toBe('pending');
    // A lock never lifts on its own: a re-sort filing it somewhere ordinary keeps it locked.
    file(S.therapy, 'interests', 0.01, true);
    expect(find(S.therapy).s.silo).toBe('health');
    // Nor a re-sort to an area as strict as the one it was filed in (work to other): the lock is the sentence's, not the filing's.
    file(S.therapy, 'other', 0.01, true);
    expect(find(S.therapy).s.silo).toBe('health');
    file(S.therapy, 'other', 0.2);
    expect(find(S.therapy).s.silo).toBe('health');
    expect((await adjudicateAreas(root, 'granite4:tiny-h', { ep: { url: fake.url, local: false, remoteAllowed: true } })).asked).toBe(0);
  });
});
