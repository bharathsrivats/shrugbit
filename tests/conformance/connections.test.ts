// Conformance, docs/SPEC.md section 4 (connections): tokens compared in constant time. The comparison is watched through
// node:crypto itself, so a change to a plain comparison (or one that stops at the first match) fails here.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const calls = vi.hoisted(() => ({ n: 0 }));
vi.mock('node:crypto', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:crypto')>();
  const timingSafeEqual = (a: NodeJS.ArrayBufferView, b: NodeJS.ArrayBufferView): boolean => { calls.n++; return real.timingSafeEqual(a, b); };
  return { ...real, default: { ...real, timingSafeEqual }, timingSafeEqual };
});

const { createGrant, authenticate } = await import('../../src/connect/grants.js');

const tmpRoot = (name: string): string => fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-conf-${name}-`));

describe('S4-2: tokens are compared in constant time', () => {
  beforeEach(() => { calls.n = 0; });

  it('every stored token hash is compared with timingSafeEqual, for a right token and a wrong one, and the scan does not stop at the match', () => {
    const root = tmpRoot('ct');
    const made = ['First app', 'Second app', 'Third app'].map(vendor => createGrant({ vendor, kinds: ['about'], shares: ['personal'] }, root));
    calls.n = 0;
    expect(authenticate(made[0].token, root)?.id).toBe(made[0].grant.id);
    // The first grant matched, and the other two were still compared: the time does not say which grant (or whether any) matched.
    expect(calls.n).toBe(3);
    calls.n = 0;
    expect(authenticate(`sbt_${'A'.repeat(43)}`, root)).toBeNull();
    expect(calls.n).toBe(3);
  });
});
