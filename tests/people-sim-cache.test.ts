// Two findings of the people simulator (2026-10-28) about what Shrugbit keeps in memory between reads, one test each, written
// to fail on the code before the fix. Sample data only; temporary folders.
import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// The title rules, counted: every call from the policy goes through this wrapper (vi.mock reaches src/sentinel/policy.ts).
const counted = vi.hoisted(() => ({ ruleSilos: 0 }));
vi.mock('../src/context/silo.js', async importOriginal => {
  const real = await importOriginal<typeof import('../src/context/silo.js')>();
  return { ...real, ruleSilos: (text: string) => { counted.ruleSilos++; return real.ruleSilos(text); } };
});

import { addItem } from '../src/context/vault.js';
import { analyzeVault, analysisCacheStats } from '../src/sentinel/analyze.js';
import { recordUser, recordUserMany } from '../src/sentinel/state.js';
import { viewFor } from '../src/sentinel/policy.js';
import { encryptVault, lock, unlock } from '../src/secure/vault-fs.js';

const tmp = (t: string) => fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-psc-${t}-`));

describe('F2 (P1, memory hygiene): locking the vault drops the note text kept between reads', () => {
  // SECURITY section 4 (2026-09-28): "a cache could have kept note text after locking; locking clears the cache". The
  // analyses kept between reads (src/sentinel/analyze.ts, since 2026-10-02) hold every note's whole text and its
  // sentences, and nothing cleared them: after "Lock" or "Lock everything" the open Shrugbit process still held the text of
  // every note it had analysed.
  it('after the person locks the vault, no analysis is left in memory', () => {
    const root = tmp('lock');
    for (let i = 0; i < 5; i++) addItem({ kind: 'note', text: `Planted F2 line ${i}: the spare key is under the green pot.`, share: 'personal' }, root);
    encryptVault(root, { keychain: false, passphrase: 'a long enough sample passphrase' });
    const before = analyzeVault(root);
    expect(analysisCacheStats().size).toBeGreaterThanOrEqual(5);
    lock(root);
    expect(analysisCacheStats().size).toBe(0);
    // Unlocked again, the notes are analysed again as before, and nothing kept from before the lock is handed back.
    expect(unlock(root, 'a long enough sample passphrase')).toBe(true);
    const after = analyzeVault(root);
    expect(after.map(a => a.spans.length)).toEqual([1, 1, 1, 1, 1]);
    expect(after.filter(a => before.includes(a))).toEqual([]);
  });
});

describe('S1 (P2, speed): an app\'s read runs the rules on each note\'s title once, not on every read', () => {
  // A read (search, fetch, context) builds each note's view for the app, and the view's title was checked by the rules
  // every time: on 2,000 notes, 250 ms of a 380 ms search (profiled 2026-10-28), and Kai's reads missed the 300 ms budget.
  // The rules depend only on the text, so the answer is kept with the note's analysis (and goes when the analysis goes).
  it('views built again from the same analyses run the title rules once per note', () => {
    const root = tmp('titles');
    for (let i = 0; i < 40; i++) addItem({ kind: 'note', text: `Shared F2 title line ${i} about the Bellwether project timeline.`, share: 'personal' }, root);
    const all = analyzeVault(root);
    recordUserMany(root, all.flatMap(a => a.spans.map(s => ({ fileId: a.file.id, key: s.key, d: { silo: 'work' as const } }))));
    const grant = { scope: { kinds: ['note' as const], shares: ['personal' as const], silos: ['work' as const] }, mode: 'read' as const };
    const first = analyzeVault(root).map(a => viewFor(grant, a));
    expect(first.every(v => v.title.length > 0 && v.delivered.length === 1)).toBe(true);
    counted.ruleSilos = 0;
    for (let k = 0; k < 5; k++) {
      const again = analyzeVault(root).map(a => viewFor(grant, a));
      expect(again.map(v => v.title)).toEqual(first.map(v => v.title));
    }
    expect(counted.ruleSilos).toBe(0);
  });
});

describe('S2 (P2, speed): one saved decision re-analyses only the note it is about', () => {
  // Every cached analysis was keyed on the version of the whole decisions file, so one saved decision (a sort batch, a review
  // answer, a filing) made all of them stale: the next read analysed every note again, 2.1 s for 2,000 notes, with the
  // server stopped meanwhile (Kai's Shrugbit stalled up to 13.5 s, 2026-10-28). A note's analysis depends only on the
  // decisions about its own sentences.
  it('after a decision about one sentence, the other notes\' analyses are reused and that one is new', () => {
    const root = tmp('decide');
    for (let i = 0; i < 120; i++) addItem({ kind: 'note', text: `Line S2-${i}: the Harrowgate weekly meeting moved. Another sentence ${i} about the plan.`, share: 'personal' }, root);
    const first = analyzeVault(root);
    const again = analyzeVault(root);
    expect(again.filter((a, i) => a === first[i]).length).toBe(120);
    const target = first[7];
    recordUser(root, target.file.id, target.spans[0].key, { silo: 'family' });
    const after = analyzeVault(root);
    const reused = after.filter((a, i) => a === first[i]).length;
    expect(reused).toBe(119);
    const changed = after.find(a => a.file.id === target.file.id)!;
    expect(changed).not.toBe(target);
    expect(changed.spans[0].silo).toBe('family');
    expect(changed.spans[0].source).toMatch(/you/);
    // And back: clearing the decision gives the analysis the note had before, decided the same way.
    recordUser(root, target.file.id, target.spans[0].key, null);
    const back = analyzeVault(root).find(a => a.file.id === target.file.id)!;
    expect(back.spans[0].silo).toBe(target.spans[0].silo);
    expect(back.spans[0].state).toBe(target.spans[0].state);
  });

  it('a decision about a sentence of one note never changes what another note\'s analysis says', () => {
    const root = tmp('decide-other');
    const a = addItem({ kind: 'note', text: 'The Quellmark offsite is in May.', share: 'personal' }, root);
    const b = addItem({ kind: 'note', text: 'The Quellmark offsite is in May.', share: 'personal' }, root);
    const [x, y] = analyzeVault(root).sort((p, q) => (p.file.id === a.id ? -1 : 1));
    recordUser(root, x.file.id, x.spans[0].key, { hold: true });
    const [x2, y2] = analyzeVault(root).sort((p, q) => (p.file.id === a.id ? -1 : 1));
    expect(x2.spans[0].state).toBe('pending');
    expect(y2.spans[0].state).toBe(y.spans[0].state);
    expect(y2).toBe(y);
    void b;
  });
});
