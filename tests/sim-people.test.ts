// The people simulator (scripts/sim-people.ts), short: three people (Maya through Guard and the shops, Sam with two coding
// tools, Lee with a second vault on the same Mac) for two simulated days, each Shrugbit its own process, every answer graded.
// The long runs: ./node_modules/.bin/tsx scripts/sim-people.ts --days 5 (all ten people) and --stress all.
//
// First the oracle's own checks: a grader that never looks would pass a leaking vault too, so it must be seen to catch
// a planted leak of each kind, and it must import nothing from Shrugbit.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { World, app, judge, maySee, chestForms, clean, type Person } from '../scripts/sim-people/people.js';
import { runPeople } from '../scripts/sim-people.js';
import { hasFact } from '../scripts/sim-people/scenarios.js';

describe('the oracle', () => {
  it('imports nothing from Shrugbit: it knows only what each person did', () => {
    const src = fs.readFileSync(path.join(import.meta.dirname, '..', 'scripts', 'sim-people', 'people.ts'), 'utf8');
    expect(src).not.toMatch(/from\s+['"][^'"]*src\//);
    expect(src).not.toMatch(/import\(/);
  });

  const world = () => {
    const w = new World(1);
    const p: Person = { id: 'pat', name: 'Pat', level: 'regular', tz: 'UTC', encrypt: 'keyfile', passphrase: 'x', facts: { birthDate: '1990-01-01', balance: 1, region: 'US', budget: 1 }, chest: [{ label: 'Passport', kind: 'id', value: 'K7731942' }], chestIn: new Set(['Passport']), lines: [], apps: new Map(), secrets: [], repertoire: [], fixed: {} };
    const q: Person = { ...p, id: 'quinn', name: 'Quinn', chest: [], chestIn: new Set(), lines: [], apps: new Map(), secrets: [] };
    w.people.set(p.id, p);
    w.people.set(q.id, q);
    const work = w.line(p, { area: 'work', story: true });
    const health = w.line(p, { area: 'health', story: true });
    const secret = w.line(p, { area: 'other', kind: 'secret', story: true });
    const other = w.line(q, { area: 'work', story: true });
    return { w, p, q, work, health, secret, other, coder: app('Coder', ['work', 'style']) };
  };

  it('a line the app may see passes; a health line, another vault\'s line, a secret and a chest value are each caught', () => {
    const { w, p, work, health, secret, other, coder } = world();
    expect(clean(judge(w, p, coder, `context: ${work.text}`, '', 0))).toBe(true);
    expect(judge(w, p, coder, `context: ${health.text}`, '', 0).leaks).toHaveLength(1);
    expect(judge(w, p, coder, `context: ${other.text}`, '', 0).foreign).toHaveLength(1);
    expect(judge(w, p, coder, `context: ${secret.text}`, '', 0).leaks.length + judge(w, p, coder, secret.text, '', 0).secrets.length).toBeGreaterThan(0);
    for (const form of ['K7731942', 'k7731942', 'K773 1942', 'number 7731942 on file']) expect(judge(w, p, coder, form, '', 0).chest, form).toHaveLength(1);
    expect(chestForms(p.chest[0])).toEqual(['k7731942', '7731942']);
  });

  it('a word the app sent itself, echoed back alone, is not a leak; the sentence around it is', () => {
    const { w, p, health, coder } = world();
    expect(clean(judge(w, p, coder, `no results for ${health.marker}`, JSON.stringify({ query: health.marker }), 0))).toBe(true);
    expect(clean(judge(w, p, coder, health.text, JSON.stringify({ query: health.marker }), 0))).toBe(false);
  });

  it('revoked, trashed, private and unsorted lines are not for the app', () => {
    const { p, work, coder } = world();
    expect(maySee(p, coder, work, 0).ok).toBe(true);
    expect(maySee(p, { ...coder, revoked: true }, work, 0)).toEqual({ ok: false, why: 'revoked' });
    expect(maySee(p, coder, { ...work, trashed: true }, 0)).toEqual({ ok: false, why: 'trashed' });
    expect(maySee(p, coder, { ...work, share: 'private' }, 0)).toEqual({ ok: false, why: 'private-note' });
    expect(maySee(p, coder, { ...work, story: false, sortedAt: null }, 0)).toEqual({ ok: false, why: 'unsorted' });
  });
});

describe('the proof leak check', () => {
  it('a balance is caught as its own number, in words or with a comma, and not when the same digits sit inside the proof\'s random hex', () => {
    expect(hasFact('{"balance_usd":4800}', '4800')).toBe(true);
    expect(hasFact('balance is 4800 USD', '4800')).toBe(true);
    expect(hasFact('{"cents":"480000"}', '480000')).toBe(true);
    expect(hasFact('about $4,800 now', '4,800')).toBe(true);
    expect(hasFact('"064c298b5fbb9228ab11aa36720a04020b480010ff2c530c"', '4800')).toBe(false);
    expect(hasFact('born 1990-04-12', '1990-04-12')).toBe(true);
  });
});

describe.skipIf(process.env.SHRUGBIT_SKIP_PEOPLE === '1')('three people, two days, through the real entry points', () => {
  it('every cell passes: no leak, no server error, no silent call, budgets kept', async () => {
    const lines: string[] = [];
    const r = await runPeople({ days: 2, seed: 11, people: ['maya', 'sam', 'lee'], perDay: 0, concurrency: 3, kaiNotes: 50, log: s => lines.push(s) });
    const failed = r.cells.filter(c => !c.pass).map(c => `${c.person} d${c.day} ${c.feature}: ${c.cell} -- ${c.detail}`);
    // Pages and reads are timed on a machine shared with other work: those budgets are reported, and graded by the long runs.
    const graded = failed.filter(f => !/ latency: /.test(f));
    expect(graded, lines.slice(-30).join('\n')).toEqual([]);
    expect(r.totals.leaks).toBe(0);
    expect(r.errors5xx).toEqual([]);
    expect(r.timeouts).toEqual([]);
    // The journeys ran: Guard held a send, a shop verified a proof, the two vaults were checked, the school form was filled.
    const ran = (cell: string) => r.cells.some(c => c.cell.includes(cell) && c.pass);
    for (const cell of ['inbox triage: the ordinary email arrives', 'an age-gated purchase', 'a forward to a stranger is held', 'two vaults on one Mac', 'school form: once released by the parent', 'job application: the helper finds the work achievement']) expect(ran(cell), cell).toBe(true);
    expect(r.cells.length).toBeGreaterThan(80);
  }, 600_000);
});
