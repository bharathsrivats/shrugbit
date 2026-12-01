// A long run of whitespace must never freeze the sorter (2026-11-23, gate round 69). In one long-lived process (vitest singleFork, the running server) a
// note with 45,000 characters of blank lines made the Indian phone-number rule in src/context/silo.ts spin at 99% CPU for over 75 minutes: its look-behind
// ("not after ref, order, id ...") had two unbounded `\s*` side by side, cubic in the length of the run, and V8 skips it only by luck (in a fresh process the
// same call takes 15 ms). The look-behind is now bounded to 200 whitespace characters on either side of the colon. A negative look-behind that sees less lets
// the rule fire MORE, so this can only hold more, never less; the tests below check that and the speed, in the state where the hang shows.
import { describe, it, expect } from 'vitest';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { detectRanges } from '../src/context/silo.js';

const REPO = path.resolve(__dirname, '..');
const phone = (t: string) => detectRanges(t).some(d => d.reason === 'phone number');

function runChild(limitMs: number): Promise<{ rows: Array<{ name: string; ms: number }>; timedOut: boolean; err: string }> {
  return new Promise(res => {
    const c = spawn(process.execPath, ['--no-regexp-optimization', '--import', 'tsx', path.join(REPO, 'tests/helpers/phone-lookbehind-child.ts'), '50000'], { cwd: REPO, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '', timedOut = false;
    c.stdout.on('data', d => { out += String(d); }); c.stderr.on('data', d => { err += String(d); });
    const t = setTimeout(() => { timedOut = true; c.kill('SIGKILL'); }, limitMs);
    c.on('exit', () => { clearTimeout(t); res({ rows: out.split('\n').filter(l => l.startsWith('{')).map(l => JSON.parse(l)), timedOut, err }); });
  });
}

describe('the phone-number rule on a long run of whitespace', () => {
  it('reads 50,000 characters in under 2,000 ms in a warmed-up process with V8 regexp optimisation off (the state in which it hung)', async () => {
    const r = await runChild(90_000);
    expect(r.err.replace(/\(node:\d+\)[^\n]*\n?/g, '')).toBe('');
    // A line that never returns is killed by the timeout; the lines measured before it are all that is printed, so the count fails too.
    expect(r.timedOut, `timed out after ${JSON.stringify(r.rows.at(-1))}`).toBe(false);
    expect(r.rows.length).toBe(5);
    expect(r.rows.filter(x => x.ms > 2000).map(x => `${x.name}: ${x.ms} ms`)).toEqual([]);
  }, 120_000);

  it('is fast in this process too, warmed up first (the round 69 line of 45,021 characters, and the others)', () => {
    const shorts = ['call me on 9876543210', 'ref: 9876543210', 'Hello world', 'backup codes: 4F7K-92QX'];
    for (let i = 0; i < 3000; i++) detectRanges(shorts[i % 4]);
    const lines = ['backup codes' + '\n \n'.repeat(15_000) + '4F7K-92QX', 'ref' + ' '.repeat(50_000) + '9876543210', 'ref' + ' '.repeat(25_000) + ':' + ' '.repeat(25_000) + '9876543210'];
    const slow: string[] = [];
    for (const [i, t] of lines.entries()) { const t0 = performance.now(); detectRanges(t); const ms = performance.now() - t0; if (ms > 2000) slow.push(`line ${i}: ${ms.toFixed(0)} ms`); }
    expect(slow).toEqual([]);
  });

  it('stays blocked behind a label with a gap inside the bound (0, 5, 150 or 200 spaces, tabs or line breaks, on either side of a colon), as before', () => {
    const labels = ['ref', 'PNR', 'no', 'order', 'Ref.', 'id', 'booking', 'txn', 'utr', 'arn', 'ticket', 'transaction'];
    const missed: string[] = [];
    let tried = 0;
    for (const w of labels) for (const ch of [' ', '\t', '\n']) for (const a of [0, 5, 150, 200]) for (const sep of ['', ':', '#', '-']) for (const b of [0, 5, 150, 200]) {
      if (!sep && b > 0) continue;
      const t = `${w}${ch.repeat(a)}${sep}${ch.repeat(b)}9876543210`;
      tried++;
      if (phone(t)) missed.push(JSON.stringify(t.slice(0, 40)));
    }
    expect(tried).toBeGreaterThan(800);
    expect(missed.slice(0, 10)).toEqual([]);
  });

  it('holds a number behind a gap longer than any label could have (stricter than before), and a plain number as ever', () => {
    for (const t of ['call 9876543210', '9876543210', '98765 43210', '+91 98765 43210', 'ref' + ' '.repeat(250) + '9876543210', 'ref' + ' '.repeat(1000) + '9876543210', 'ref' + ' '.repeat(100) + ':' + ' '.repeat(250) + '9876543210', 'PNR' + '\n'.repeat(300) + '9876543210']) expect(phone(t), t.slice(0, 30)).toBe(true);
  });
});
