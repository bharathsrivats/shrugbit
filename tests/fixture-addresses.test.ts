// Made-up data only (2026-11-26, FIXTURE-GMAIL-ADDR): no file in the repository holds an address at a real public mail
// provider that reads like a person's (a first name, a dot, a last name). Such an address may belong to someone. Made-up
// people use example.com, example.org or a .example domain. The providers are the public ones Guard knows (fastmail and the rest
// were added after a referee found a person-like fastmail.net address in 30 files). Two Guard tests keep "drop@" and "someone@" at gmail.com on
// purpose: the behaviour they check is that a public provider's whole domain cannot be approved, which needs a real one.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const REPO = path.resolve(__dirname, '..');
const SKIP = new Set(['node_modules', '.git', 'dist', '.demo', 'coverage']);
// Built from parts so this file does not match itself.
// The public providers Guard knows (src/guard/destinations.ts, SHARED_MAIL), as of 2026-11-26.
const PROVIDERS = ['gmail', 'googlemail', 'yahoo', 'ymail', 'outlook', 'hotmail', 'live', 'msn', 'icloud', 'me', 'mac', 'aol', 'proton', 'protonmail', 'pm', 'fastmail', 'rediffmail',
  'gmx', 'zoho', 'yandex', 'mail', 'tutanota', 'tuta', 'hey', 'qq', '163', '126', 'naver', 'daum', 'web', 't-online', 'orange', 'free', 'libero', 'seznam', 'duck'].join('|');
const ADDRESS = new RegExp(`[A-Za-z0-9._%+-]+${'@'}(?:${PROVIDERS})\\.(?:com|net|org|de|fr|it|cz|ru|in|jp|kr|cn|io|me|co\\.uk|co\\.in|co\\.jp)\\b`, 'gi');
// Only these, in only these files: a role word, not a person.
const KEPT: Record<string, string[]> = {
  'README.md': ['bharathsrivats'], // the maintainer's published contact
  'tests/guard-page.test.ts': ['drop', 'someone'],
  'tests/quiet-guard-everywhere.test.ts': ['drop'],
};

// Recorded runs stay as they were recorded: a replay of a run must match its record byte for byte, so the one made-up address
// those records already hold (written by scripts/sim-life.ts and scripts/sim-apps.ts before they moved to example.com) is
// allowed there, and only there. Any other address in a record, new or old, still fails.
const RECORDS = 'bench/book/raw/';
const RECORDED_ADDRESS = ['mira.k.private', 'fastmail.net'].join('@');

function* files(dir: string): Generator<string> {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* files(p);
    else if (e.isFile() && /\.(?:ts|mts|mjs|js|json|md|txt|html|sh|py|yaml|yml|csv)$/.test(e.name)) yield p;
  }
}

describe('addresses in the repository are made up', () => {
  it('no person-like address at a real public mail provider, in code, tests, fixtures, sets or documents', () => {
    const found: string[] = [];
    let read = 0, recorded = 0;
    for (const f of files(REPO)) {
      const rel = path.relative(REPO, f).split(path.sep).join('/');
      const text = fs.readFileSync(f, 'utf8');
      read++;
      for (const m of text.matchAll(ADDRESS)) {
        const local = m[0].split('@')[0].toLowerCase();
        if ((KEPT[rel] ?? []).includes(local)) continue;
        if (rel.startsWith(RECORDS) && m[0].toLowerCase() === RECORDED_ADDRESS) { recorded++; continue; }
        found.push(`${rel}: ${m[0]}`);
      }
    }
    expect(read).toBeGreaterThan(500);
    // The exception is in use (so it is not a dead line that would hide a change of folder or address).
    expect(recorded).toBeGreaterThan(0);
    expect(found).toEqual([]);
  });
});
