// Audit 2026-11-19, LXC-1: a log entry holding a Date is hashed as the file holds it, so it is never reported as "changed after it was written".
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { registerRoot } from '../src/secure/vault-fs.js';
import { appendChained, canonical, readChain } from '../src/sentinel/chain.js';

const roots: string[] = [];
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

describe('LXC-1: a value that writes itself', () => {
  it('canonical() reads a Date as JSON.stringify writes it', () => {
    const d = new Date(Date.UTC(2026, 10, 19));
    expect(canonical({ when: d, n: 1 })).toBe(canonical(JSON.parse(JSON.stringify({ when: d, n: 1 }))));
    expect(canonical([d])).toBe('["2026-11-19T00:00:00.000Z"]');
  });
  it('an entry holding a Date reads back intact', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-lxc1-'));
    roots.push(root);
    registerRoot(root);
    const log = path.join(root, 'sentinel', 'egress.jsonl');
    appendChained(log, 'egress', { when: new Date(Date.UTC(2026, 10, 19)), n: 1 });
    appendChained(log, 'egress', { when: 'plain', n: 2 });
    const c = readChain(log);
    expect(c.ok, c.reason ?? '').toBe(true);
    expect(c.entries.length).toBe(2);
  });
});
