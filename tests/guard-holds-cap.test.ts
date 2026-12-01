// The list of holds grew forever (found 2026-10-27): every send Guard held added a line to holds.jsonl, and the Guard page,
// `shrugbit guard holds` and every approval read the whole file. It now keeps the newest holds and moves older ones, in order,
// to holds-<date>.jsonl beside it, losing none, and the page can still approve every hold it shows.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { approveHeld, approvedFor, HOLDS_KEEP, listHolds, recordHold, wasHeld } from '../src/guard/destinations.js';
import { encryptVault, readLines } from '../src/secure/vault-fs.js';

const roots: string[] = [];
const tmp = () => { const r = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-holdcap-')); roots.push(r); return r; };
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

const hold = (i: number) => ({ at: new Date(Date.UTC(2026, 9, 27, 0, 0, i)).toISOString(), server: 'Mail', tool: 'send_email', destinations: [`person${i}@new.example`] });
const files = (root: string) => fs.readdirSync(path.join(root, 'guard')).filter(f => /^holds.*\.jsonl$/.test(f)).sort();
const all = (root: string) => {
  const archived = files(root).filter(f => f !== 'holds.jsonl').flatMap(f => readLines(path.join(root, 'guard', f)));
  return [...archived, ...readLines(path.join(root, 'guard', 'holds.jsonl'))].map(l => JSON.parse(l).destinations[0] as string);
};

describe('the list of holds keeps the newest', () => {
  it('keeps 10,000 by default', () => { expect(HOLDS_KEEP).toBe(10_000); });
  for (const [label, encrypted] of [['a plain vault', false], ['an encrypted vault (every line sealed)', true]] as const) {
    it(`${label}: past the cap, older holds move to holds-<date>.jsonl, in order, none lost`, () => {
      const root = tmp();
      if (encrypted) encryptVault(root, { keychain: false, passphrase: 'holds cap test passphrase' });
      // Keep 20: the move happens once there are more than 22 (a tenth more), leaving the newest 20.
      for (let i = 1; i <= 23; i++) recordHold(root, hold(i), 20);
      expect(files(root)).toEqual([expect.stringMatching(/^holds-\d{4}-\d{2}-\d{2}\.jsonl$/), 'holds.jsonl']);
      expect(readLines(path.join(root, 'guard', 'holds.jsonl')).length).toBe(20);
      expect(all(root)).toEqual(Array.from({ length: 23 }, (_, i) => `person${i + 1}@new.example`));
      if (encrypted) for (const f of files(root)) expect(fs.readFileSync(path.join(root, 'guard', f), 'utf8')).not.toContain('new.example');
      // The newest come first on the page and in Terminal, as before.
      expect(listHolds(root, 3).map(h => h.destinations[0])).toEqual(['person23@new.example', 'person22@new.example', 'person21@new.example']);
      // A second move adds to the same day's file.
      for (let i = 24; i <= 46; i++) recordHold(root, hold(i), 20);
      expect(readLines(path.join(root, 'guard', 'holds.jsonl')).length).toBeLessThanOrEqual(22);
      expect(all(root)).toEqual(Array.from({ length: 46 }, (_, i) => `person${i + 1}@new.example`));
    });
  }
  it('every hold the page shows can still be approved there; a moved one only in Terminal', () => {
    const root = tmp();
    for (let i = 1; i <= 23; i++) recordHold(root, hold(i), 20);
    expect(wasHeld(root, 'Mail', 'person23@new.example')).toBe(true);
    expect(approveHeld(root, 'Mail', 'person23@new.example')).toBe('email:person23@new.example');
    expect(approvedFor(root, 'Mail').destinations).toEqual(['email:person23@new.example']);
    // The oldest moved out: the page cannot approve it (it is not among those shown), which only tightens.
    expect(wasHeld(root, 'Mail', 'person1@new.example')).toBe(false);
    expect(() => approveHeld(root, 'Mail', 'person1@new.example')).toThrow(/has not held/);
  });
  it('below the cap nothing moves', () => {
    const root = tmp();
    for (let i = 1; i <= 22; i++) recordHold(root, hold(i), 20);
    expect(files(root)).toEqual(['holds.jsonl']);
    expect(all(root).length).toBe(22);
  });
});

describe('four Guards recording at once', () => {
  it('lose no hold while the list is moved', async () => {
    const root = tmp();
    const script = `import { recordHold } from ${JSON.stringify(path.resolve('src/guard/destinations.ts'))};
      const w = Number(process.argv[2]);
      for (let i = 0; i < 30; i++) recordHold(process.env.ROOT, { at: new Date().toISOString(), server: 'Mail', tool: 'send_email', destinations: ['w' + w + '-' + i + '@new.example'] }, 20);`;
    const file = path.join(root, 'writer.mts');
    fs.writeFileSync(file, script);
    await Promise.all([1, 2, 3, 4].map(w => new Promise<void>((resolve, reject) => {
      const p = spawn(process.execPath, ['--import', 'tsx', file, String(w)], { env: { ...process.env, ROOT: root }, stdio: 'inherit' });
      p.on('exit', code => (code === 0 ? resolve() : reject(new Error(`writer ${w} exited ${code}`))));
    })));
    const got = all(root);
    expect(got.length).toBe(120);
    expect(new Set(got).size).toBe(120);
    expect(readLines(path.join(root, 'guard', 'holds.jsonl')).length).toBeLessThanOrEqual(22);
  }, 120_000);
});
