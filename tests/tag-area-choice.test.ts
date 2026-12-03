/**
 * The automatic area for a new tag (src/context/tags.ts, chooseTagArea): the tag lists of the development sets (v9a to v12b; made-up
 * people), each tag with the area a careful reader gives it. A tag about health, money, identity or legal matters, or beliefs must land
 * in that locked area; a tag about family, people, work, study or a hobby must land in an everyday area, even when the area sorter
 * filed most of its examples in a locked one (the old rule put a person's children and husband under Beliefs).
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { chooseTagArea } from '../src/context/tags.js';
import { SILO_INFO, ruleSilos, type Silo } from '../src/context/silo.js';

type Want = Silo | 'everyday' | 'either';
const WANT: Record<string, Record<string, Want>> = {
  v12a: { bapak: 'health', health: 'health', school: 'everyday', bakery: 'everyday', loan: 'money', budget: 'money', kids: 'everyday', husband: 'everyday', rtduty: 'everyday', herbs: 'everyday' },
  v12b: { shop: 'everyday', loan: 'money', home: 'money', mother: 'health', health: 'health', kids: 'everyday', rana: 'everyday', pigeons: 'everyday', committee: 'everyday', khaled: 'everyday' },
  v9a: { business: 'everyday', debts: 'money', health: 'health', amma: 'health', daughter: 'everyday', ruwan: 'everyday', landcase: 'identity', temple: 'beliefs', garden: 'everyday', house: 'everyday' },
  v9b: { bikes: 'everyday', njangi: 'money', loan: 'money', health: 'health', school: 'everyday', land: 'identity', church: 'beliefs', family: 'everyday', house: 'either', football: 'everyday' },
  v9c: { work: 'everyday', alimony: 'identity', mortgage: 'money', budget: 'money', father: 'health', health: 'health', kids: 'everyday', dacha: 'everyday', ielts: 'everyday', faith: 'beliefs' },
  v10: { mumhealth: 'health', myhealth: 'health', zosia: 'everyday', ola: 'everyday', work: 'everyday', money: 'money', house: 'everyday', allotment: 'everyday', coaching: 'everyday', lublin: 'everyday' },
  // "Mami" is a mother and her health, memory and carers in one tag: either reading is defensible, so it is not asserted.
  v11: { mum: 'either', body: 'health', mateo: 'everyday', grant: 'everyday', lab: 'everyday', sleepout: 'everyday', money: 'money', club: 'everyday', swim: 'everyday', visa: 'identity' },
};
const load = (set: string) => (JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'bench', 'sets', `tags-${set}.json`), 'utf8')) as { tags: Array<{ id: string; name: string; description: string; starters: string[] }> }).tags;
const sign = (t: string) => ruleSilos(t).silos;
const locked = (s: Silo) => SILO_INFO[s].posture === 'locked';

describe('the area a new tag is filed under', () => {
  for (const [set, want] of Object.entries(WANT)) {
    it(`${set}: every protected subject is locked in its own area, every everyday subject is in an everyday area`, () => {
      const got = Object.fromEntries(load(set).map(t => [t.id, chooseTagArea({ name: t.name, description: t.description, examples: t.starters, lockedSign: sign }).silo]));
      for (const [id, w] of Object.entries(want)) {
        if (w === 'either') continue;
        if (w === 'everyday') expect(locked(got[id]), `${set} ${id} was filed under ${got[id]}`).toBe(false);
        else expect(got[id], `${set} ${id}`).toBe(w);
      }
    });
  }

  it('a stray guess of the area sorter does not lock a tag whose own words say family or work (the v12 finding)', () => {
    const tags = load('v12a');
    const kids = tags.find(t => t.id === 'kids')!, husband = tags.find(t => t.id === 'husband')!;
    for (const t of [kids, husband]) expect(locked(chooseTagArea({ name: t.name, description: t.description, examples: t.starters, exampleAreas: ['beliefs', 'beliefs', 'beliefs', 'beliefs', 'family', 'other'], lockedSign: sign }).silo)).toBe(false);
    const committee = load('v12b').find(t => t.id === 'committee')!;
    expect(locked(chooseTagArea({ name: committee.name, description: committee.description, examples: committee.starters, exampleAreas: ['identity', 'identity', 'identity', 'identity', 'work', 'work'], lockedSign: sign }).silo)).toBe(false);
  });

  it('unsure means locked', () => {
    // No word of the name or the description says what it is, and half the examples were sorted into a locked area: locked.
    expect(chooseTagArea({ name: 'Blue folder', description: 'Things from the blue folder.', examples: ['The letter came on Tuesday.', 'They want an answer by March.'], exampleAreas: ['identity', 'other'] }).silo).toBe('identity');
    // A name that says a protected subject locks whatever else is said.
    expect(chooseTagArea({ name: 'Dad health and garden', description: 'His garden, his friends, his football team.', examples: ['He watered the beans.'], exampleAreas: ['family'] }).silo).toBe('health');
    // A description that lists protected things locks, even with a family word in it.
    expect(chooseTagArea({ name: 'Nana', description: 'My grandmother: her dementia, tablets and clinic visits.', examples: [], exampleAreas: [] }).silo).toBe('health');
    // Examples that show a protected subject lock a tag with a harmless name.
    expect(chooseTagArea({ name: 'Tuesday things', description: '', examples: ['The loan instalment is due.', 'Bank called about the mortgage.', 'Buy stamps.'], exampleAreas: ['other', 'other', 'other'] }).silo).toBe('money');
    // What the tag is not is not counted.
    expect(locked(chooseTagArea({ name: 'Brother Sam', description: 'My brother Sam: his calls, job and visits. Not his health or his loan.', examples: [], exampleAreas: [] }).silo)).toBe(false);
    // Nothing known at all: Other (an everyday area that opens nothing), never a guess at a locked one.
    expect(chooseTagArea({ name: 'Zzz', description: '', examples: [], exampleAreas: [] }).silo).toBe('other');
  });

  it('never returns a locked area for an everyday tag by votes alone when its words say everyday, and never an everyday area for a named protected subject by votes', () => {
    expect(chooseTagArea({ name: 'My own health', description: '', examples: [], exampleAreas: ['family', 'family', 'family'] }).silo).toBe('health');
    expect(chooseTagArea({ name: 'Household money', description: '', examples: [], exampleAreas: ['shopping', 'shopping'] }).silo).toBe('money');
  });
});
