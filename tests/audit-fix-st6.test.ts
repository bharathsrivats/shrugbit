// Audit 2026-11-19, ST-6: a note on its way in when the vault closes (the lock button on another device, the panic code, the lease running out)
// was refused in words and not stored, but answered 400 "bad request" instead of 423 "locked" (SECURITY.md control 9). A client that asks the
// person to unlock on 423 did not. Made-up note in a temporary vault.
import { describe, it, expect, afterAll } from 'vitest';
import http from 'node:http';
import { vaultStatus } from '../src/secure/vault-fs.js';
import { cleanup, hosted, HOST, ORIGIN, req, signIn, sleep } from './helpers/fix-hosted.js';

afterAll(cleanup);

/** A JSON POST whose headers and first bytes go now and the rest on finish(): the server has decided who the caller is while the body is on its way. */
function slowPost(port: number, p: string, cookie: string, body: string, first: number) {
  let r!: http.ClientRequest;
  const done = new Promise<{ status: number; text: string }>((resolve, reject) => {
    r = http.request({ host: '127.0.0.1', port, method: 'POST', path: p, headers: { Host: HOST, Origin: ORIGIN, 'X-Forwarded-Proto': 'https', Cookie: cookie, 'Content-Type': 'application/json', 'Content-Length': String(body.length) } }, res => {
      let t = ''; res.setEncoding('utf8'); res.on('data', c => { t += c; }); res.on('end', () => resolve({ status: res.statusCode ?? 0, text: t }));
    });
    r.on('error', reject);
  });
  r.write(body.slice(0, first));
  return { finish: () => { r.end(body.slice(first)); return done; } };
}

describe('ST-6: a request in flight when the vault closes', () => {
  it('is answered 423 in words, and the note is not stored', async () => {
    const { root, port } = await hosted('st6');
    const owner = await signIn(port);
    const other = await signIn(port);
    const sent = 'Ferry to Aldous leaves at nine from pier four.';
    const slow = slowPost(port, '/api/me/add', owner.cookie, JSON.stringify({ kind: 'note', text: sent, share: 'personal' }), 25);
    await sleep(200);
    expect((await req(port, 'POST', '/api/vault/lock', { cookie: other.cookie, body: {} })).status).toBe(200);
    expect(vaultStatus(root).unlocked).toBe(false);
    const answer = await slow.finish();
    expect(answer.status, answer.text).toBe(423);
    expect(answer.text).toMatch(/locked/);
    const back = await signIn(port);
    expect(back.status).toBe(200);
    const me = await req(port, 'GET', '/me', { cookie: back.cookie });
    expect(me.text).toContain('Friday at four');
    expect(me.text).not.toContain('Ferry to Aldous');
  }, 60_000);
});
