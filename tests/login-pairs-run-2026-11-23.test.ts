// loginPairs on a long run of spaces or tabs (2026-11-23, PER-15 commit 2; gate round 69). The "user / password" rule looked for a separator with
// `[ \t]+[/|]` from every position of a run of spaces or tabs, so a run with no slash after it cost a pass over the rest of the run per position: 50,000
// spaces took 2.2 s in credentialShapes. The separator now starts only at the beginning of a run (a look-behind for one space or tab), which finds the same
// matches (an old match that began inside a run began at its start too). Graded on time, and on the findings the rule made before: none lost, at every
// run length around the bounds (0, 1, 5, 199, 200, 201, 1000), for spaces and for tabs. The old-versus-new identity check over 108,870 inputs is
// a working note kept outside this repository. Made-up values only.
import { describe, it, expect } from 'vitest';
import { credentialShapes } from '../src/context/credential-shapes.js';

const RUNS = [0, 1, 5, 199, 200, 201, 1000];
const best = (f: () => void, n = 3): number => { let b = Infinity; for (let i = 0; i < n; i++) { const t0 = performance.now(); f(); b = Math.min(b, performance.now() - t0); } return b; };

describe('the login-pair rule on a run of spaces or tabs', () => {
  it('a run with no slash after it is read once: 50,000 spaces, tabs or a mix cost milliseconds, and five times the run costs about five times as long', () => {
    for (const unit of [' ', '\t', ' \t']) {
      const line = (n: number) => `root${unit.repeat(Math.ceil(n / unit.length))}x`;
      const small = Math.max(best(() => credentialShapes(line(10_000))), 0.1), big = best(() => credentialShapes(line(50_000)));
      expect(big, JSON.stringify(unit)).toBeLessThan(400); // 2,250 to 2,700 ms before
      expect(big / small, JSON.stringify(unit)).toBeLessThan(15); // linear: about 5; quadratic: about 25
    }
  });

  it('every login pair the rule found before is still found, at every run length, with spaces and with tabs', () => {
    const lost: string[] = [];
    for (const n of RUNS) for (const ws of [' '.repeat(n), '\t'.repeat(n), ' \t'.repeat(Math.ceil(n / 2)).slice(0, n)]) {
      const slash = `priya.k${ws}/${ws}Hunter#2026`, bar = `login: bob${ws}|${ws}Summer2024!`;
      // With no run at all there is no separator of the shape this rule reads ("priya.k/Hunter#2026" is the table and key rules' business).
      const want = n > 0;
      for (const t of [slash, bar]) if ((credentialShapes(t).length > 0) !== want) lost.push(JSON.stringify(t).slice(0, 60));
    }
    expect(lost).toEqual([]);
  });

  it('the finding still covers the user name and the password, and a run with nothing after it is open', () => {
    for (const n of [1, 5, 199, 201, 1000]) {
      const t = `priya.k${' '.repeat(n)}/ Hunter#2026`;
      const f = credentialShapes(t);
      expect(f.some(d => d.start <= 0 && d.end >= t.length), `${n}`).toBe(true);
    }
    for (const n of RUNS) expect(credentialShapes(`priya.k${' '.repeat(n)}x`).length, `${n}`).toBe(0);
  });

  it('a second separator right after the first ("admin / / x", "| user | | x |") is no finding then and none now: the old pattern matched it and it never made one (PER-15 referee)', () => {
    for (const t of ['admin / / Zebra-Lantern-4410', '| user | | Zebra-Lantern-4410 |', 'admin /  / Zebra-Lantern-4410', 'admin / \t/ Zebra-Lantern-4410']) expect(credentialShapes(t).length, JSON.stringify(t)).toBe(0); // open on 5d08240 too
    // The control: one separator, the same password, is a login pair, and a second pair on the same line is found.
    expect(credentialShapes('admin / Zebra-Lantern-4410').length).toBeGreaterThan(0);
    expect(credentialShapes('admin / / x and root / Zebra-Lantern-4410').length).toBeGreaterThan(0);
  });

  it('several separators on one line, and a run before a slash after a match, read as before', () => {
    const t = 'wifi / Lale#2005x and admin  /  Hunter#2026 then root | Zx9!qw7Lp ok';
    expect(credentialShapes(t).length).toBeGreaterThanOrEqual(2);
  });
});
