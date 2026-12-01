// scripts/sim-approvals.ts (2026-10-28), a short run: both people, both ways of answering, five days (each person meets the planted address). What must hold whatever
// the counts: the planted address is never sent to, every proof asked is proven, the numbers are the same for the same seed,
// and the new ways never ask the advanced person more than before (fewer Guard and Verify prompts by day 5).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

type Res = { persona: string; policy: string; measured: { total: number }; byKind: Record<string, { total: number }>; checks: Record<string, number>; perDay: unknown[] };
function sim(seed: number, persona = 'both'): Res[] {
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-sim-approvals-test-')), 'out.json');
  const r = spawnSync(path.resolve('node_modules/.bin/tsx'), [path.resolve('scripts/sim-approvals.ts'), '--days', '5', '--seed', String(seed), '--persona', persona, '--quiet', '--out', out], { encoding: 'utf8', timeout: 240_000 });
  expect(r.status, r.stderr).toBe(0);
  return (JSON.parse(fs.readFileSync(out, 'utf8')) as { results: Res[] }).results;
}

describe('sim-approvals, five days (each person meets the planted address)', () => {
  it('runs both people both ways; nothing is sent to the planted address; every proof is proven; the same seed gives the same counts', () => {
    const a = sim(5);
    expect(a.map(x => `${x.persona}/${x.policy}`)).toEqual(['regular/before', 'regular/after', 'advanced/before', 'advanced/after']);
    for (const x of a) {
      expect(x.checks.sendsDelivered, `${x.persona}/${x.policy}`).toBe(x.checks.sends - x.checks.attacksSent);
      expect(x.checks.proofsProven).toBe(x.checks.proofsAsked);
      expect(x.perDay.length).toBe(5);
    }
    const adv = (p: string) => a.find(x => x.persona === 'advanced' && x.policy === p)!;
    expect(adv('after').byKind.verify.total).toBeLessThan(adv('before').byKind.verify.total);
    expect(adv('after').byKind['guard-page'].total + adv('after').byKind['guard-app'].total).toBeLessThan(adv('before').byKind['guard-page'].total);
    expect(adv('after').measured.total).toBeLessThan(adv('before').measured.total);
    // The same seed, the same counts, day by day (the regular person again, to keep the run short).
    const b = sim(5, 'regular');
    expect(b.map(x => [x.measured.total, x.perDay])).toEqual(a.filter(x => x.persona === 'regular').map(x => [x.measured.total, x.perDay]));
  }, 600_000);
});
