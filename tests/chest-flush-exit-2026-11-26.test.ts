// Referee of 6569c26 (2026-11-26): a process that ended during the padded after-reply batch, or during the 20 s wait before it, lost every
// finding. Every queued question is now checked at once and recorded on exit, a signal, stdin closing and the vault locking. Real child
// processes on made-up vaults; SIGKILL and power loss are the stated limit.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { readChain } from '../src/sentinel/chain.js';
import { sentinelPaths } from '../src/sentinel/state.js';
import { unlockForChanges } from '../src/secure/vault-fs.js';

const roots: string[] = [];
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
const tsx = path.resolve('node_modules/.bin/tsx');
const child = path.resolve('tests/helpers/chest-exit-child.ts');

function run(how: string): Promise<{ root: string; id: string; ms: number }> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-flush-'));
  roots.push(root);
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    const p = spawn(tsx, [child, root, how], { env: { ...process.env }, stdio: ['pipe', 'pipe', 'inherit'] });
    let out = '';
    p.stdout.on('data', d => {
      out += d;
      if (out.includes('ready\n')) { out = out.replace('ready\n', ''); if (how === 'signal') p.kill('SIGTERM'); if (how === 'stdin') p.stdin.end(); }
    });
    const kill = setTimeout(() => { p.kill('SIGKILL'); reject(new Error('child hung')); }, 20_000);
    p.on('exit', () => { clearTimeout(kill); resolve({ root, id: out.split('\n')[0].trim(), ms: Date.now() - t0 }); });
  });
}
const found = (root: string) => readChain(sentinelPaths(root).egress).entries.filter(e => e.type === 'chest-question')
  .flatMap(e => (e.data as { found: Array<{ items: string[] }> }).found.flatMap(f => f.items));
const checked = (root: string) => readChain(sentinelPaths(root).egress).entries.filter(e => e.type === 'chest-question')
  .reduce((n, e) => n + (e.data as { checked: number }).checked, 0);

describe('no app question is lost when the process ends or the vault locks', () => {
  for (const how of ['exit', 'wait', 'signal', 'stdin', 'lock']) {
    it(`${how}: the right guess and all 60 questions are recorded`, async () => {
      const r = await run(how);
      expect(r.id).toMatch(/\S/);
      expect(unlockForChanges(r.root, 'chest flush test passphrase')).toBe(true);
      expect(r.ms).toBeLessThan(10_000);
      expect(found(r.root)).toContain(r.id);
      expect(checked(r.root)).toBe(60);
    }, 30_000);
  }
});
