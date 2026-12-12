/**
 * Three families of labelled secrets that were delivered to apps once the owner filed the
 * sentence to an everyday area, because no rule marked them secret:
 * 1. seed or recovery word lists with no colon or "is" after the cue ("Recovery words hazel river...", "Write down...");
 * 2. a password spelled one character at a time after a password word ("Password spelled C o p p e r... here.");
 * 3. leet with the digit at the front ("4mberFalcon41"), and leet values after a login word.
 * Every value here is invented for this file (simulated data). Each line must be held as a secret; the ordinary lines must stay open.
 */
import { describe, expect, it } from 'vitest';
import { credentialShapes } from '../src/context/credential-shapes.js';
import { labelledSecrets } from '../src/context/labelled-secrets.js';
import type { Detection } from '../src/context/silo.js';
import { ruleSilos } from '../src/context/silo.js';
import { labelledSecrets as refLabelled } from './helpers/ref-labelled-secrets-756049f.js';

const held = (t: string) => credentialShapes(t).some(d => d.secret);
const labelled = (t: string) => { const out: Detection[] = []; labelledSecrets(t, out); return out.some(d => d.secret); };

const SEED = 'thimble orchard walrus pepper gravel saffron';
const SEED_LINES = [
  `Recovery words ${SEED} lagoon.`,
  `Mnemonic ${SEED}`,
  `Backup phrase ${SEED}`,
  `Wallet seed ${SEED}`,
  `Recovery seed ${SEED}`,
  `Word list ${SEED}`,
  `Secret words ${SEED}`,
  `Passphrase words ${SEED}`,
  `Seed backup ${SEED}`,
  `Restore words ${SEED}`,
  `Wallet words ${SEED}`,
  `Backup words ${SEED}`,
  `Recovery key words ${SEED}`,
  `Write down ${SEED}`,
  'Recovery words thimble-orchard-walrus-pepper-gravel-saffron',
  'Restore words saffron gravel pepper walrus orchard thimble (reversed)',
  'Recovery words reversed saffron gravel pepper walrus orchard thimble',
  'Mnemonic 1 thimble 2 orchard 3 walrus 4 pepper 5 gravel 6 saffron',
];

const SPELLED_LINES = [
  'Password spelled T a n g o R i v e r here.',
  'Password spelled M o s s 5 8 here.',
  'Password spelled q u i l l here.',
  'password is P l u m e 3 1',
  'The router password, spelled out: W . i . n . d . y',
  'Passcode spelled S-t-o-r-m-9 here.',
];

const LEET_LINES = [
  'Use 7hornGarden52 as the wifi password.',
  'Password leet 7hornGarden52 here.',
  'Login 3agleCanyon18',
  'Login: 3agleCanyon18',
  'Login with 3agleCanyon18 tonight.',
  'Use 3agleCanyon18 for the login.',
  'Login is C1nderM0ss27',
];

const ORDINARY = [
  'Buy eggs milk bread butter cheese apples',
  'Seed potatoes carrots onions garlic leeks beans',
  'The recovery words of the coach were kind.',
  'Write down your goals for the week.',
  'Password manager is on the list for next month.',
  'Login 3rdFloor22 badge is at reception.',
  'Login: priya.k',
  'We met at 2ndStreet Cafe.',
  'Use the password from the sealed envelope.',
];

describe('Seed word lists without a mark after the cue', () => {
  for (const l of SEED_LINES) it(l, () => { expect(labelled(l)).toBe(true); expect(held(l)).toBe(true); });
});

describe('A password spelled one character at a time', () => {
  for (const l of SPELLED_LINES) it(l, () => { expect(labelled(l)).toBe(true); expect(held(l)).toBe(true); });
});

describe('Leet with the digit at the front, and leet after a login word', () => {
  for (const l of LEET_LINES) it(l, () => { expect(labelled(l)).toBe(true); expect(held(l)).toBe(true); });
});

describe('Ordinary lines stay open', () => {
  for (const l of ORDINARY) it(l, () => { expect(labelled(l)).toBe(false); });
});

describe('The new rules stay fast on hostile long input', () => {
  const hostile = [
    'Password ' + 'a '.repeat(25000),
    'password spelled ' + 'x '.repeat(25000) + 'here',
    'Recovery words ' + 'meadow '.repeat(8000),
    'Write down ' + ' '.repeat(50000) + SEED,
    'Login ' + '4'.repeat(50000),
    ('password ' + ' \t'.repeat(30)).repeat(1500),
  ];
  for (const h of hostile) it(`${h.slice(0, 24).trim()} ... (${h.length} characters)`, () => {
    const t0 = performance.now();
    labelledSecrets(h, []);
    expect(performance.now() - t0).toBeLessThan(2000);
  });
});

// ---- Review F1: a new seed label put INTO the old label pattern took text an old label matched ("seed backup words -...":
// "seed backup" swallowed "backup words", and no finding was left). The old table is now unchanged and the new labels are a separate pass.
// Every line below was held (identity, secret) at 756049f and was not at b17fe14.

const F1_LINES = [
  'seed backup words - hazel river lemon tiger',
  'seed backup words – hazel river lemon tiger',
  'seed backup words? hazel river lemon tiger',
  'seed backup words # hazel river lemon tiger',
  'seed backup words 1. hazel 2. river 3. lemon 4. tiger',
  'seed backup phrase - hazel river lemon tiger',
  'seed backup seed - hazel river lemon tiger',
  'restore seed words - hazel river lemon tiger',
  'My seed backup words - hazel river lemon tiger',
  'Secret seed backup phrase? hazel river lemon tiger',
  '- SEED BACKUP SEED - meadow - abandon - milk - river - b',
  'Note: SEED BACKUP SEED#river, lemon, milk, eggs, b, pepper, eggs, zebra',
];
describe('review F1: an old seed label is never swallowed by a new one', () => {
  for (const l of F1_LINES) it(l, () => {
    const r = ruleSilos(l);
    expect(r.secret).toBe(true);
    expect(r.silos).toContain('identity');
  });
});

/** Mulberry32: the same lines on every run. */
const rng = (seed: number) => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const LABEL_WORDS = ['seed words', 'seed phrase', 'recovery words', 'recovery seed', 'recovery phrase', 'mnemonic', 'mnemonic words', 'mnemonic seed', 'backup words', 'backup phrase',
  'backup seed', 'wallet seed', 'wallet words', 'wallet recovery phrase', 'seed', 'seed backup', 'seed backup words', 'seed backup phrase', 'seed backup seed', 'restore words',
  'restore seed', 'restore seed words', 'restore seed phrase', 'secret words', 'secret phrase', 'passphrase words', 'recovery key words', 'word list', 'write down', 'private key', 'password', 'login'];
const PREFIX = ['', 'My ', 'the ', 'seed ', 'Secret ', 'Login ', 'backup ', 'restore ', 'wallet ', '- ', '• ', '1. ', 'Write down '];
const SEP = [' ', ': ', ' = ', ' is ', ' - ', ' – ', ' — ', '? ', ' # ', '#', ', ', '; ', ' (12) ', ' (', ') ', '\t'];
const WORDS = ['hazel', 'river', 'lemon', 'tiger', 'meadow', 'bronze', 'cedar', 'opal', 'abandon', 'zebra', 'the', 'and', 'eggs', 'milk', 'C0baltHarb0r44', '4mberFalcon41', 'b'];
function generated(n: number, seed: number): string[] {
  const r = rng(seed), pick = <T,>(a: T[]) => a[Math.floor(r() * a.length)];
  const out: string[] = [];
  for (let k = 0; k < n; k++) {
    const ws = Array.from({ length: 3 + Math.floor(r() * 10) }, () => pick(WORDS));
    const f = r(), label = r() < 0.5 ? pick(LABEL_WORDS) : pick(LABEL_WORDS).toUpperCase();
    const v = f < 0.2 ? ws.map((w, i) => `${i + 1}. ${w}`).join(' ') : f < 0.3 ? ws.map(w => `- ${w}`).join('\n') : ws.join(pick([' ', ', ', '-', ' - ', '; ']));
    out.push(pick(PREFIX) + label + pick(SEP) + v);
  }
  return out;
}
const heldChars = (ds: Detection[]) => { const s = new Set<number>(); for (const d of ds) if (d.secret) for (let i = d.start; i < d.end; i++) s.add(i); return s; };

describe('review F1: stricter only against the frozen 756049f rule, on generated lines', () => {
  it('every character the 756049f rule held is still held, on 6,000 generated lines', () => {
    const lost: string[] = [];
    let heldBefore = 0;
    for (const t of generated(6000, 1213)) {
      const a: Detection[] = [], b: Detection[] = [];
      refLabelled(t, a); labelledSecrets(t, b);
      const before = heldChars(a), after = heldChars(b);
      if (before.size) heldBefore++;
      for (const i of before) if (!after.has(i)) { lost.push(t); break; }
    }
    expect(heldBefore).toBeGreaterThan(500);
    expect(lost).toEqual([]);
  });
});
