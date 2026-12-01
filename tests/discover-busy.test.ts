// A busy model server is not a missing one (2026-10-04). With 13 apps asking the real local models at once, one search
// found the server too busy to list its models within 10 s, took that for "no local AI" and used keywords only, missing a
// passage it found when alone. Now the list it gave in the last two minutes is used while it is busy; a server that is not
// running still means keywords only, and so does a busy one that never answered.
import { describe, it, expect, afterAll } from 'vitest';
import net from 'node:net';
import { discover } from '../src/understand/ollama.js';
import { startFakeOllama } from './helpers/fake-ollama.js';

const env = { ...process.env, SHRUGBIT_DISCOVER_TIMEOUT_MS: '300' };
const closed: Array<() => Promise<void>> = [];
afterAll(async () => { for (const c of closed) await c(); });

describe('finding the local models', () => {
  it('while the server is busy, uses the list it gave a moment ago', async () => {
    const fake = await startFakeOllama(['embeddinggemma:300m-qat-q8_0', 'granite4:tiny-h']);
    closed.push(() => fake.close());
    const ep = { url: fake.url, local: true, remoteAllowed: false };
    // The first answer gets time to arrive on a busy test machine (300 ms was missed once while the suite shared the computer
    // with a running model, 2026-10-04); what is tested is the next call, with the short wait.
    expect((await discover(ep, { ...env, SHRUGBIT_DISCOVER_TIMEOUT_MS: '5000' })).reachable).toBe(true);
    // Slower than the old fixed 10 s, so the old code took the busy server for a missing one.
    fake.delay.tags = 15_000;
    const busy = await discover(ep, env);
    expect(busy.reachable).toBe(true);
    expect(busy.embed).toBe('embeddinggemma:300m-qat-q8_0');
  });
  it('a busy server it never heard from, or one not running, means keywords only', async () => {
    const fake = await startFakeOllama(['embeddinggemma:300m-qat-q8_0']);
    closed.push(() => fake.close());
    fake.delay.tags = 15_000;
    const fresh = await discover({ url: fake.url, local: true, remoteAllowed: false }, env);
    expect(fresh.reachable).toBe(false);
    const port = await new Promise<number>(r => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => r(p)); }); });
    const off = await discover({ url: `http://127.0.0.1:${port}`, local: true, remoteAllowed: false }, env);
    expect(off.reachable).toBe(false);
    expect(off.error).toMatch(/not running/);
  });
});
