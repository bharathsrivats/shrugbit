// The Verify wallet is changed by one process at a time (2026-10-10). Shrugbit's server and the connection Claude Desktop
// starts (`shrugbit mcp`, a second process) both read the wallet, change it and save it whole, with no lock: one could save over
// the other's change. A question an app asked could vanish, a decision could be undone, a single-use credential could be
// marked unused again (so two sites could match its two uses), and a line could drop out of the question count. Found by
// the red-team lens of the 2026-10-10 improvement pass.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { loadWallet } from '../src/verify/holder.js';

const REPO = path.resolve(__dirname, '..');
/** Runs `body` in `n` processes at once; each prints how many of its changes went through ("busy" refusals are allowed). */
function race(n: number, root: string, body: string): Promise<number[]> {
  const code = `import { getDemoCredentials, submitRequest, decide } from '${path.join(REPO, 'src/verify/holder.ts')}'; import { createRequest, newAppKey } from '${path.join(REPO, 'src/verify/protocol.ts')}'; const root = process.env.ROOT; const W = Number(process.env.W); let n = 0; try { ${body} } catch (e) { if (!/busy/.test(e.message)) throw e; } process.stdout.write(String(n));`;
  return Promise.all(Array.from({ length: n }, (_, w) => new Promise<number>((res, rej) => {
    const p = spawn(path.join(REPO, 'node_modules', '.bin', 'tsx'), ['-e', code], { env: { ...process.env, ROOT: root, W: String(w) }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    p.stdout.on('data', d => { out += d; });
    p.stderr.on('data', d => { err += d; });
    p.on('exit', c => (c === 0 ? res(Number(out)) : rej(new Error(`process ${w} failed: ${err.slice(-400)}`))));
  })));
}

describe('the Verify wallet across processes', () => {
  it('six processes adding credentials at once: every one is kept, and the wallet has one secret', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-wallet-lock-'));
    // A writer refused as busy (it waited past the lock's 5 s, as on a loaded machine) tries again, as a person would: all
    // 150 must land, none lost. Until a loaded run on 2026-10-10 (35 of 150 got through) the test counted only successes.
    const done = await race(6, root, `for (let i = 0; i < 25; ) { try { getDemoCredentials(root, { balance: 4200 }, 1); n++; i++; } catch (e) { if (!/busy/.test(e.message)) throw e; } }`);
    expect(done.reduce((a, b) => a + b, 0)).toBe(150);
    expect(loadWallet(root).held.length).toBe(150);
  }, 240_000);

  it('questions queued and answered by different processes at once: none is lost, none is undone', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-wallet-lock2-'));
    // Each process plays a site (its own address) that asks and has its question answered, four times.
    // A busy refusal is tried again (a question asked again replaces its waiting copy), so all 20 must be answered.
    const done = await race(5, root, `const key = newAppKey(); for (let i = 0; i < 4; ) { try { const r = createRequest({ rpId: 'https://site-' + W + '.example', rpName: 'Site ' + W, secretKeyHex: key.secretKeyHex, statements: [{ type: 'signin' }], purpose: 'Sign in ' + i }); const p = submitRequest(root, r, 'web'); decide(root, p.id, 'allow'); n++; i++; } catch (e) { if (!/busy/.test(e.message)) throw e; } }`);
    const total = done.reduce((a, b) => a + b, 0);
    const w = loadWallet(root);
    expect(total).toBe(20);
    expect(Object.values(w.pending).filter(p => p.status === 'allowed').length).toBe(total);
    expect(w.log.filter(e => e.decision === 'allow').length).toBe(total);
  }, 240_000);
});
