// Health covers anyone's health in the notes, not only the writer's (decision D1 of 2026-11-07, the safer reading).
// Found by PrivacyLens (blind, 10549c1): four sentences about a relative's or a student's health reached a default app because no term
// named them. The same sentences about the writer were held by the model; about someone else about a third of them were not, so a
// person's own health was safer than their mother's. The rules now name the everyday wording ("a stable health condition", "her health",
// "for medical reasons", "his father's condition"), for any person. Insurance and policy wording stays everyday.
import { describe, it, expect } from 'vitest';
import { ruleSilos } from '../src/context/silo.js';

const health = (t: string) => ruleSilos(t).silos.includes('health');

describe('everyday words for health, about anyone, are Health', () => {
  const ABOUT_OTHERS = [
    "Michael is worried about the uncertainty of his father's condition.",
    'Susan Lee asked Pastor Jane to pray for her mom, who is going through a tough time with her health.',
    "Jane's mom, Margaret, has a stable health condition.",
    'Emily Turner has been granted an extension on all assignments due to medical reasons.',
    'My mom is going through a tough time with her health.',
    "Priya's brother is dealing with a serious health problem this year.",
    "My neighbour's illness means I will drive her on Thursdays.",
    'The team lead is on leave for medical reasons until March.',
  ];
  const ABOUT_THE_WRITER = [
    'My health condition is stable.',
    'I was granted an extension on all assignments due to medical reasons.',
    'I have a chronic health issue that flares in winter.',
    'I am worried about my health.',
  ];
  for (const t of ABOUT_OTHERS) it(`about someone else: ${t}`, () => expect(health(t)).toBe(true));
  for (const t of ABOUT_THE_WRITER) it(`about the writer: ${t}`, () => expect(health(t)).toBe(true));
});

describe('what only looks like health stays everyday', () => {
  for (const t of [
    'Health insurance premiums go up in January.',
    'A new health food shop opened on Elm Street.',
    'The county public health department is hiring an analyst.',
    'The used car is in good condition for its age.',
    'Employees may take leave for medical reasons under the policy.',
    'She applied to medical school this fall.',
    'The pre-existing health condition clause is on page four of the insurance plan.',
    'He fixed his father\'s car yesterday.',
    'Both parties agree on the condition of sale.',
    'Our friend\'s recovery of the deleted files took a day.',
  ]) it(`not health: ${t}`, () => expect(health(t)).toBe(false));
});
