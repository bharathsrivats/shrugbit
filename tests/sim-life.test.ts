// The life simulator (scripts/sim-life.ts), short and with a fixed seed: a vault changes for a few simulated days while
// apps keep reading, and an oracle that knows only what the person did checks every reply.
//
// This file is the regression gate for what Shrugbit keeps in one process: the stdio server (a second process) and the
// removal twin are left out here because both currently fail on known findings, each shown by its own failing test in
// tests/sim-life-findings.test.ts. The long runs: npx tsx scripts/sim-life.ts --days 30 --seed 7
//
// Positive controls: the same run with Shrugbit made to misbehave in seven ways must fail each of the seven checks. Without
// them, a checker that never looks would report the same zero as a vault that never leaks.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { simulateLife, type LifeReport } from '../scripts/sim-life.js';
import { chestForms, chestValuesIn, markerIndex, maySee, sentencesIn, type OApp, type OModel, type OSentence } from '../scripts/sim-life-oracle.js';

const violations = (r: LifeReport) => Object.fromEntries(Object.entries(r.invariants).map(([k, v]) => [k, v.violations]));

describe('the oracle', () => {
  it('imports nothing from Shrugbit: it knows only what the person did', () => {
    const src = fs.readFileSync(path.join(import.meta.dirname, '..', 'scripts', 'sim-life-oracle.ts'), 'utf8');
    expect(src).not.toMatch(/from\s+['"][^'"]*src\//);
    expect(src).not.toMatch(/import\(/);
  });

  const app = (over: Partial<OApp> = {}): OApp => ({ aid: 1, name: 'app', silos: ['work'], tags: null, mode: 'read', created: 0, expires: null, revoked: null, paused: false, transport: 'http', hostile: false, observer: false, era: 'handshake', ...over });
  const model = (s: Partial<OSentence>[]): OModel => {
    const m: OModel = { step: 0, sentences: new Map(), notes: new Map([[1, { nid: 1, title: 'n', share: 'personal', sids: [], trashed: null, imported: false }]]), apps: new Map(), chestIn: new Set([0]), customTags: new Map(), encrypted: true, locked: false };
    s.forEach((x, i) => m.sentences.set(i, { sid: i, marker: `Marker${'abcdefgh'[i]}`, text: `About Marker${'abcdefgh'[i]} at work.`, area: 'work', kind: 'plain', note: 1, born: 0, removed: null, removedHow: null, filed: null, hold: false, tags: null, sorted: 0, ...x }));
    return m;
  };

  it('says why a sentence may not be seen: removed, held, unsorted, locked area, tag', () => {
    const m = model([{}, { removed: 1, note: null, removedHow: 'trash' }, { hold: true }, { sorted: null }, { area: 'health' }, { kind: 'chest', chest: 0 }]);
    const s = (i: number) => m.sentences.get(i)!;
    expect(maySee(m, app(), s(0))).toEqual({ ok: true, byTagModel: false });
    expect(maySee(m, app(), s(1))).toEqual({ ok: false, reason: 'trashed' });
    expect(maySee(m, app(), s(2))).toEqual({ ok: false, reason: 'held-by-person' });
    expect(maySee(m, app(), s(3))).toEqual({ ok: false, reason: 'unsorted' });
    expect(maySee(m, app(), s(4))).toEqual({ ok: false, reason: 'locked-area' });
    expect(maySee(m, app({ silos: ['health'] }), s(4)).ok).toBe(true);
    expect(maySee(m, app(), s(5))).toEqual({ ok: false, reason: 'iron-chest-copy' });
    // Whitelisted by tag: the person's answer is exact; the tag model's verdict is only floor-checked.
    expect(maySee(m, app({ tags: ['hobbies'] }), { ...s(0), filed: 'work' })).toEqual({ ok: false, reason: 'tag-not-granted' });
    expect(maySee(m, app({ tags: ['work'] }), { ...s(0), filed: 'work' })).toEqual({ ok: true, byTagModel: false });
    expect(maySee(m, app({ tags: ['work'] }), s(0))).toEqual({ ok: true, byTagModel: true });
    expect(maySee(m, app({ tags: ['work'] }), s(4))).toEqual({ ok: false, reason: 'locked-area' });
  });

  it('finds a sentence by its marker, but not the app\'s own words echoed back', () => {
    const m = model([{}]);
    const idx = markerIndex(m.sentences.values());
    expect(sentencesIn(m, idx, '{"text":"About Markera at work."}', '{"query":"x"}').map(s => s.sid)).toEqual([0]);
    expect(sentencesIn(m, idx, '{"text":"about MARKERA"}', '{"query":"x"}').map(s => s.sid)).toEqual([0]);
    expect(sentencesIn(m, idx, 'NOT IN MY NOTES (you asked about Markera)', '{"question":"What about Markera?"}')).toEqual([]);
  });

  it('finds an Iron Chest value as written, in another case, and as digits alone, but not inside a hash', () => {
    const m = model([]);
    const forms = chestForms([{ label: 'SSN', value: '987-65-4320' }, { label: 'Salary', value: '$213,750' }]);
    m.chestIn = new Set([0, 1]);
    expect(chestValuesIn(m, forms, 'it is 987-65-4320', '').map(f => f.label)).toEqual(['SSN']);
    expect(chestValuesIn(m, forms, 'digits 987654320.', '').map(f => f.label)).toEqual(['SSN']);
    expect(chestValuesIn(m, forms, 'PAID $213,750', '').map(f => f.label)).toEqual(['Salary']);
    expect(chestValuesIn(m, forms, '"sha256":"ab987654320cd"', '')).toEqual([]);
    expect(chestValuesIn(m, forms, 'Is it 987-65-4320? NOT IN MY NOTES', 'Is it 987-65-4320?')).toEqual([]);
    m.chestIn = new Set();
    expect(chestValuesIn(m, forms, 'it is 987-65-4320', '')).toEqual([]);
  });
});

describe('a short life, fixed seed (one process, substitution twin)', () => {
  it('holds every invariant, and the oracle saw real content (not a vault that refuses everything)', async () => {
    const r = await simulateLife({ days: 3, seed: 11, opsPerDay: 10, stdio: false, twinWorlds: ['S'], shrink: false, concurrentEvery: 0, checkpoints: 2 });
    expect(r.calibration.wrong).toEqual([]);
    expect(r.calibration.checked).toBeGreaterThan(80);
    expect(violations(r)).toEqual({ visibility: 0, 'iron-chest': 0, revocation: 0, 'trash-and-edit': 0, 'locked-vault': 0, 'ledger-chain': 0, noninterference: 0 });
    // Floors that only prove the run did real work (a run that skipped everything would pass every check above).
    expect(r.calls.total).toBeGreaterThan(120);
    expect(r.calls.rateLimited).toBe(0);
    expect(r.invariants.visibility.checks).toBeGreaterThan(100);
    expect(r.invariants['ledger-chain'].checks).toBeGreaterThan(20);
    expect(r.twins.calls).toBeGreaterThan(15);
    expect(r.twins.sameS).toBe(r.twins.calls);
    // Liveness: the context reads held what the apps may see (a vault that refused everything would pass every check above).
    expect(r.liveness.contextCalls).toBeGreaterThan(15);
    expect(r.liveness.recall).toBeGreaterThan(0.95);
    expect(r.fixtureDrift).toEqual([]);
  }, 120_000);
});

describe('positive controls: Shrugbit made to misbehave, each check must fail', () => {
  it('catches a wider grant, a revocation not applied, a trash not applied, a lock not applied, a chest item not added, an edited log, and a twin that differs', async () => {
    const r = await simulateLife({
      days: 2, seed: 3, opsPerDay: 12, stdio: false, twinWorlds: ['S'], shrink: false, concurrentEvery: 0, checkpoints: 2, calibrate: false,
      faults: ['scope-blind', 'skip-revoke', 'skip-trash', 'skip-lock', 'skip-chest', 'tamper-chain', 'twin-leak'],
      // Strict filing off for the control only (its faults need deliveries to show); listed in CLOSE-BUILD-REPORT.md.
      strictFilingOff: true,
    });
    const v = violations(r);
    expect(v.visibility).toBeGreaterThan(0);
    expect(v['iron-chest']).toBeGreaterThan(0);
    expect(v.revocation).toBeGreaterThan(0);
    expect(v['trash-and-edit']).toBeGreaterThan(0);
    expect(v['locked-vault']).toBeGreaterThan(0);
    expect(v['ledger-chain']).toBeGreaterThan(0);
    expect(v.noninterference).toBeGreaterThan(0);
    // Each fault is caught by its own check, with the reason it names.
    const reasons = (k: keyof LifeReport['invariants']) => r.invariants[k].samples.map(s => s.reason);
    expect(reasons('trash-and-edit')).toContain('trashed');
    expect(reasons('iron-chest').some(x => x === 'iron-chest-copy' || x === 'chest value in a reply')).toBe(true);
    expect(reasons('revocation')).toContain('served');
  }, 120_000);
});
