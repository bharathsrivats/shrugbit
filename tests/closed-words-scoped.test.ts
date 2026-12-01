// "Anything about my pet" is about the pet, not about everything (2026-11-06, found on the Profile page). Typed into the box
// "What must never reach an app", "don't share anything about pet, finances, health" closed all eleven areas: "pet" names no area,
// so the part fell through to the rule for "anything", which closed every one. It also counted as "all of it", so a model's
// "everything" would have been believed. Now "anything", "everything" or "nothing" followed by "about ..." (or "regarding", "on",
// "related to" and the like) is about that topic: an area the words name closes, and a topic no area matches is shown for the
// person to place. "Anything" on its own, or "anything about me" or "about my data", still means all of it.
import { describe, it, expect } from 'vitest';
import { readClosing } from '../src/context/closed-words.js';

const closes = (text: string, box = true) => readClosing(text, { box }).closes.map(c => c.silo).sort();

describe('"anything about X" in the box', () => {
  it('the typed words: health and money close, the pet is left for the person to place, and it is not "all of it"', () => {
    const r = readClosing("don't share anything about pet, finances, health", { box: true });
    expect(r.closes.map(c => c.silo).sort()).toEqual(['health', 'money']);
    expect(r.unclear).toEqual(["don't share anything about pet"]);
    expect(r.saysAll).toBe(false);
  });

  it('a scoped topic with no area closes nothing by itself, in each way of saying it', () => {
    for (const said of ['never share anything about my dog', 'keep anything regarding my cat private', 'nothing about my garden', "don't tell apps anything related to my pets", 'do not share everything about my car', 'block anything to do with my boat'])
      expect(closes(said), said).toEqual([]);
  });

  it('a scoped topic that names an area closes that area only', () => {
    expect(closes('never share anything about my money')).toEqual(['money']);
    expect(closes("don't share anything regarding my kids")).toEqual(['family']);
  });

  it('all of it, said as all of it, still closes every area', () => {
    for (const said of ["don't share anything", 'never share anything about my data', 'apps must not see everything', 'nothing at all'])
      expect(closes(said).length, said).toBe(11);
    expect(readClosing("don't share anything", { box: true }).saysAll).toBe(true);
  });

  it('"anything about me" is all of it (changed 2026-11-06 from the lay-user runs: it closed 5 of 11 areas before)', () => {
    expect(closes('never share anything about me').length).toBe(11);
    expect(closes('everything about me').length).toBe(11);
  });
});
