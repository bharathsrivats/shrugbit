// Approvals written by several Shrugbit processes at the same moment (the Guard page in the server, `shrugbit guard allow` in
// Terminal, a scheduled script). Until 2026-10-27 each read the list, changed it and wrote it whole with no lock, so an
// approval written beside another was lost (3 of 10 in scripts/stress/concurrency.ts), and one written beside a removal
// could bring back the address the person had just taken back. Now every change holds the lock every Shrugbit process
// honours. Both cells fail on the code before (run with the old src/guard/destinations.ts: 2026-10-27).
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { approvedFor, listId } from '../src/guard/destinations.js';

const REPO = path.resolve(__dirname, '..');
const roots: string[] = [];
const tmp = (tag: string) => { const r = fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-approvals-race-${tag}-`)); roots.push(r); return r; };
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

/** One Shrugbit process running `script` (TypeScript, with the repo's own code) against the vault at `root`. */
function run(root: string, name: string, script: string, env: Record<string, string>): Promise<string> {
  const file = path.join(root, `${name}.mts`);
  fs.writeFileSync(file, `import { approveDestination, removeApproval, listId } from ${JSON.stringify(path.join(REPO, 'src', 'guard', 'destinations.ts'))};
const root = process.env.ROOT;
// A writer that finds the list busy for 5 s (a loaded Mac) tries again, as a person would.
const again = f => { for (;;) { try { return f(); } catch (e) { if (!/busy/.test(e.message)) throw e; } } };
${script}
process.stdout.write('done');`);
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, ['--import', 'tsx', file], { env: { ...process.env, ...env, ROOT: root }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    p.stdout.on('data', d => { out += d; });
    p.stderr.on('data', d => { err += d; });
    p.on('exit', code => (code === 0 ? resolve(out) : reject(new Error(`${name} exited ${code}: ${err.slice(-400)}`))));
  });
}

describe('approvals written at the same moment', () => {
  it('ten processes, five of them for one tool server: every approval is kept', async () => {
    const root = tmp('keep');
    const EACH = 20;
    const names = ['Mail one', 'Mail two', 'Mail three', 'Mail four', 'Mail five'];
    // Writers 0 to 4 all approve for "Mail one"; writers 5 to 9 for their own server. Every writer starts at the same moment.
    const go = String(Date.now() + 2500);
    const writers = Array.from({ length: 10 }, (_, w) => run(root, `writer-${w}`,
      `const server = process.env.SERVER; const w = process.env.W;
       while (Date.now() < Number(process.env.GO)) {}
       for (let i = 0; i < ${EACH}; i++) again(() => approveDestination(root, server, 'w' + w + '-' + i + '@example.net'));`,
      { SERVER: w < 5 ? names[0] : names[w - 5], W: String(w), GO: go }));
    await Promise.all(writers);
    const want = (server: string, ws: number[]) => ws.flatMap(w => Array.from({ length: EACH }, (_, i) => `email:w${w}-${i}@example.net`)).sort();
    const got = (server: string) => approvedFor(root, server).destinations.slice().sort();
    expect(got(names[0])).toEqual(want(names[0], [0, 1, 2, 3, 4, 5]));
    for (let w = 6; w < 10; w++) expect(got(names[w - 5])).toEqual(want(names[w - 5], [w]));
    // No lock or draft left behind.
    expect(fs.readdirSync(path.join(root, 'guard')).filter(n => n.endsWith('.lock') || n.includes('.tmp-'))).toEqual([]);
  }, 120_000);

  it('an approval the person took back is never brought back by another written at the same moment', async () => {
    const root = tmp('remove');
    const server = 'Mail race';
    const id = listId(server);
    const TRIALS = 40;
    const go = String(Date.now() + 2500);
    // The person approves an address and takes it back at once, forty times, while two other processes approve others.
    const remover = run(root, 'remover',
      `while (Date.now() < Number(process.env.GO)) {}
       for (let t = 0; t < ${TRIALS}; t++) {
         again(() => approveDestination(root, ${JSON.stringify(server)}, 'old' + t + '@example.org'));
         again(() => removeApproval(root, listId(${JSON.stringify(server)}), 'email:old' + t + '@example.org'));
       }`, { GO: go });
    const others = [1, 2].map(w => run(root, `approver-${w}`,
      `while (Date.now() < Number(process.env.GO)) {}
       for (let t = 0; t < ${TRIALS}; t++) again(() => approveDestination(root, ${JSON.stringify(server)}, 'new' + process.env.W + '-' + t + '@example.org'));`,
      { W: String(w), GO: go }));
    await Promise.all([remover, ...others]);
    const list = approvedFor(root, server).destinations;
    expect(list.filter(d => d.startsWith('email:old')), 'taken back, then brought back by another write').toEqual([]);
    expect(list.filter(d => d.startsWith('email:new')).length).toBe(2 * TRIALS);
    expect(fs.existsSync(path.join(root, 'guard', `approved-${id}.json.lock`))).toBe(false);
  }, 120_000);
});
