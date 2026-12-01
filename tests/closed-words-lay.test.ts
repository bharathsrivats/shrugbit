// Everyday phrasings that the lay-user runs of 2026-11-06 read wrongly in the box "What must never reach an app" (80 core lines and
// 55 stretch lines, expectations written before the first run; 15 wrong results). Each line below is one of them, plus the lines
// that a first fix then broke ("Don't let AI see my diagnosis"). The preview only ticks boxes: nothing closes until the person
// clicks, but a permission that ticks an area, or a refusal that ticks nothing and says nothing was asked, is wrong either way.
import { describe, it, expect } from 'vitest';
import { readClosing } from '../src/context/closed-words.js';

const read = (t: string) => readClosing(t, { box: true });
const closes = (t: string) => read(t).closes.map(c => c.silo).sort();

describe('permissions and non-answers close nothing', () => {
  it.each([
    "It's fine if apps know my hobbies", 'Apps are welcome to know my job', "It's cool for apps to use my work stuff", 'Let apps see my music taste',
    'Share my interests with apps', 'Share everything', 'Apps should know everything', 'Nothing', 'Nothing is private',
    "Don't forget my birthday", "Remember my daughter's name is Maya", "Please remember I'm vegetarian", 'No', 'Never mind', 'n/a', "Don't call me Bob, call me Robert",
  ])('%s', said => { expect(closes(said), said).toEqual([]); });
});

describe('refusals close what they name', () => {
  it.each([
    ["I'd rather apps didn't know about my health", ['health']],
    ["No apps may see my boss's emails", ['identity', 'work']],
    ["Don't let AI see my diagnosis", ['health']],
    ['No app should know my phone number', ['identity']],
    ["Don't let apps see my social security number", ['identity']],
    ['No app should know anything about my religion', ['beliefs']],
  ])('%s', (said, want) => { expect(closes(said as string), said as string).toEqual(want); });
  it('a misspelled area is not guessed: it closes nothing and is left for the person to place', () => {
    const r = read('never let AI see my helth stuff');
    expect(r.closes).toEqual([]);
    expect(r.unclear.length).toBe(1);
  });
  it('all of it, said in each way', () => {
    for (const said of ['Everything about me', 'Lock down my whole life', 'Share nothing', "Don't share anything"]) expect(closes(said).length, said).toBe(11);
  });
});
