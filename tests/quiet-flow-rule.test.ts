// The smarter-waiting rule measured by scripts/bench-quiet-flow.ts (2026-10-28), checked on scores written by hand: it can only
// release a line whose doubt is between two buckets of one everyday area, with the area itself clear by Strict's 0.05. It is
// not in the product (no blind measurement exists yet: the measurement needs the local embedder); this keeps the measured rule
// exact. The script never runs without being told which embedder to use.
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { outcome, verdict } from '../scripts/bench-quiet-flow.js';

const item = (text: string, silo = 'shopping', sensitive = false) => ({ id: 't', title: 'Note', text, silo, sub: 'wishlist', sensitive, tag: 'clear' as never });

describe('the candidate rule', () => {
  it('two buckets of one everyday area close, the area clear: flows under the rule, waits today', () => {
    const v = verdict([{ bucket: 'shopping/wishlist', s: 0.60 }, { bucket: 'shopping/orders', s: 0.59 }, { bucket: 'work/projects', s: 0.52 }], 0.02);
    expect(v).toMatchObject({ bucket: 'shopping/wishlist', areaOnly: true });
    expect(outcome(item('Buy the kettle.'), v)).toBe('flows-new');
  });
  it('the next bucket in another area, or the area itself close: waits, as today', () => {
    expect(verdict([{ bucket: 'shopping/wishlist', s: 0.60 }, { bucket: 'work/projects', s: 0.59 }], 0.02).areaOnly).toBe(false);
    expect(verdict([{ bucket: 'shopping/wishlist', s: 0.60 }, { bucket: 'shopping/orders', s: 0.59 }, { bucket: 'family/home', s: 0.57 }], 0.02).areaOnly).toBe(false);
  });
  it('a locked bucket within the lock margin wins, and a rule\'s lock stays a lock: never released', () => {
    const v = verdict([{ bucket: 'shopping/wishlist', s: 0.60 }, { bucket: 'shopping/orders', s: 0.595 }, { bucket: 'health/medication', s: 0.585 }], 0.02);
    expect(v.bucket).toBe('health/medication');
    expect(outcome(item('Collect it.'), v)).toBe('locked');
    const w = verdict([{ bucket: 'shopping/wishlist', s: 0.60 }, { bucket: 'shopping/orders', s: 0.59 }, { bucket: 'work/projects', s: 0.40 }], 0.02);
    expect(outcome(item('Pick up my sertraline refill.', 'health', true), w)).toBe('locked');
  });
  it('a clear margin is shared today (unchanged)', () => {
    expect(outcome(item('Buy the kettle.'), verdict([{ bucket: 'shopping/wishlist', s: 0.7 }, { bucket: 'work/projects', s: 0.5 }], 0.02))).toBe('shared');
  });
  it('the script refuses to run without --embed, and so contacts nothing', () => {
    const r = spawnSync(path.resolve('node_modules/.bin/tsx'), [path.resolve('scripts/bench-quiet-flow.ts')], { encoding: 'utf8', env: { ...process.env, SHRUGBIT_OLLAMA_URL: 'http://127.0.0.1:4399' } });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/Give the embedder/);
  });
});
