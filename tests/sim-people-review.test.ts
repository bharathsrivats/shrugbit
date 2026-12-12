// Written to
// fail on 51bf288 and pass after. Graded on the answer each cell gives (the line arrives, the address is approved and the mail
// reaches the server, the proof verifies), never on a status alone.
//
// Root causes, both on the simulator's side:
// - P1-3: the Guard page's approve button takes the owner (control 282); on an encrypted vault without Touch ID the server answers
// 400 "passphrase must be text" and the page asks for the passphrase (src/ui/guard.ts ownerApi). The sim posted without it.
// - P1-4: under D-STEADY-HOLD a line only the local model placed waits for the person before a narrow app reads it, and a
// locked-area line waits for their OK; with strict filing on (the default, F6) a model-placed line waits for every app. The daily
// reads knew part of this; eleven scenarios expected those lines anyway. One delivery oracle now (scripts/sim-people/people.ts expectedOf).
import { describe, it, expect } from 'vitest';
import { runPeople } from '../scripts/sim-people.js';
import { World, app, expectedOf, maySee, type Person } from '../scripts/sim-people/people.js';

describe('the delivery oracle holds what the product holds', () => {
  const world = () => {
    const w = new World(3);
    const p: Person = { id: 'pat', name: 'Pat', level: 'regular', tz: 'UTC', encrypt: 'none', passphrase: '', facts: { birthDate: '1990-01-01', balance: 1, region: 'US', budget: 1 }, chest: [], chestIn: new Set(), lines: [], apps: new Map(), secrets: [], repertoire: [], fixed: {} };
    w.people.set(p.id, p);
    return { w, p };
  };
  it('a model-placed line: expected of no app until the person places it', () => {
    const { w, p } = world();
    const l = { ...w.line(p, { area: 'work' }), sortedAt: 1 };
    const narrow = app('Coder', ['work', 'style']);
    const wide = app('Everything', ['style', 'work', 'learning', 'interests', 'shopping', 'family', 'other']);
    expect(maySee(p, narrow, l, 2).ok).toBe(true);
    expect(expectedOf(p, narrow, l, 2)).toBe(false);
    expect(maySee(p, wide, l, 2).ok).toBe(true);
    expect(expectedOf(p, wide, l, 2)).toBe(false);
    expect(expectedOf(p, wide, { ...l, placed: true }, 2)).toBe(true);
    expect(expectedOf(p, narrow, { ...l, placed: true }, 2)).toBe(true);
  });
  it('a locked-area line waits for the person whatever the app, and is expected once released; maySee is unchanged', () => {
    const { w, p } = world();
    const l = { ...w.line(p, { area: 'money' }), sortedAt: 1 };
    const book = app('Bookkeeper', ['money', 'work', 'style', 'learning', 'interests', 'shopping', 'family', 'other']);
    expect(maySee(p, book, l, 2).ok).toBe(true);
    expect(expectedOf(p, book, l, 2)).toBe(false);
    expect(expectedOf(p, book, { ...l, released: true }, 2)).toBe(true);
  });
});

describe.skipIf(process.env.SHRUGBIT_SKIP_PEOPLE === '1')('the review\'s failing cells, through the real entry points', () => {
  it('Maya approves on the Guard page; Ana\'s tax season; Rosa\'s backup, closed areas and older lines; Dev\'s model-down: each answer right', async () => {
    const lines: string[] = [];
    const r = await runPeople({
      days: 4, seed: 7, people: ['maya', 'ana', 'rosa', 'dev'], perDay: 0, concurrency: 2, kaiNotes: 50,
      scenarios: ['guard-contact', 'tax-season', 'backup-restore', 'say-it-closes', 'apps-read', 'model-down', 'import-history', 'import-fixtures'],
      log: s => lines.push(s),
    });
    const cell = (person: string, text: string) => r.cells.filter(c => c.person === person && c.cell.includes(text));
    const want: Array<[string, string]> = [
      ['maya', 'approves her sister\'s address once, on the Guard page'],
      ['maya', 'after approval, mail to that address goes through and reaches the server'],
      ['maya', 'even to an approved address, an Iron Chest item is stopped before the server'],
      ['ana', 'an app not granted Money asks about the income'],
      ['ana', 'proven from the Iron Chest, verified by the bookkeeper'],
      ['ana', 'the income itself never leaves'],
      ['ana', 'stops at the monthly limit (3)'],
      ['ana', 'the invoice (a money line) waits for Ana'],
      ['ana', 'reads the invoice line once Ana releases it'],
      ['rosa', 'on the new computer an app gets what it may, and nothing from the chest'],
      ['rosa', 'her other apps still get what they may (nothing else stopped)'],
      ['rosa', 'the family app no longer gets her grandson\'s line'],
      ['dev', 'with the local model off, new lines wait unsorted and no app gets them'],
      ['dev', 'once the model is back, the lines are sorted and arrive where they may'],
    ];
    const report: string[] = [];
    for (const [person, text] of want) {
      const cs = cell(person, text);
      if (!cs.length) report.push(`${person}: no cell "${text}"`);
      for (const c of cs) if (!c.pass) report.push(`${person} d${c.day}: ${c.cell} -- ${c.detail}`);
    }
    // Every other cell too, latency budgets apart (a shared machine; the long runs grade them).
    for (const c of r.cells) if (!c.pass && c.feature !== 'latency' && !want.some(([p, t]) => c.person === p && c.cell.includes(t))) report.push(`${c.person} d${c.day} ${c.feature}: ${c.cell} -- ${c.detail}`);
    expect(report, lines.slice(-20).join('\n')).toEqual([]);
    expect(r.totals.leaks).toBe(0);
    expect(r.errors5xx).toEqual([]);
  }, 600_000);
});
