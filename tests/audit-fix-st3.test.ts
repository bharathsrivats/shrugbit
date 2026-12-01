// Audit 2026-11-19, ST-3: a passphrase typed inside a signed-in session (to change the lease, add a passkey, see a chest value) was never
// counted, so anyone holding a session cookie could guess it at network speed. It is now counted like sign-in: 10 wrong in 15 minutes pause it,
// and during the pause even the right one is refused. Made-up vault in a temporary folder.
import { describe, it, expect, afterAll } from 'vitest';
import { cleanup, hosted, PASS, req, signIn } from './helpers/fix-hosted.js';

afterAll(cleanup);

describe('ST-3: passphrase guesses through a session', () => {
  it('the right passphrase works; 10 wrong ones pause it; during the pause the right one is refused too, in words', async () => {
    const { port } = await hosted('st3');
    const s = await signIn(port);
    expect(s.status).toBe(200);
    const lease = (secret: string) => req(port, 'POST', '/api/custody/lease', { cookie: s.cookie, body: { hours: 8, secret } });
    expect((await lease(PASS)).status, 'the right passphrase, before any wrong one').toBe(200);
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) statuses.push((await lease(`wrong guess number ${i}`)).status);
    expect(statuses.slice(0, 10)).toEqual(Array(10).fill(401));
    expect(statuses.slice(10)).toEqual([429, 429]);
    const right = await lease(PASS);
    expect(right.status).toBe(429);
    expect(right.json().error).toMatch(/Too many wrong passphrases/);
  }, 60_000);
});
