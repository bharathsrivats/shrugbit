// North-star criterion C4: every proof page keeps its preview label. Verify, Market and Wishlist are the pages built on the proofs
// and the private shopping, which are a preview: made-up issuers and merchants, and nobody outside has reviewed the cryptography.
// A page that stops saying so makes a claim the project does not hold. What must hold, on the real server:
//   1. Each of the three pages carries one preview note (role="note"), once, with the word Preview and "made up".
//   2. The note never claims an audit or review by outsiders, and no other page carries it (it is not wallpaper).
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const roots: string[] = [];
const servers: http.Server[] = [];
afterAll(async () => { for (const s of servers) { (s as { closeAllConnections?: () => void }).closeAllConnections?.(); await new Promise<void>(r => s.close(() => r())); } for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
const freePort = () => new Promise<number>((res, rej) => { const s = net.createServer(); s.once('error', rej); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
const get = (port: number, p: string) => new Promise<{ status: number; text: string }>((res, rej) => {
  http.get({ host: '127.0.0.1', port, path: p, headers: { Host: `127.0.0.1:${port}` } }, r => { let t = ''; r.setEncoding('utf8'); r.on('data', c => { t += c; }); r.on('end', () => res({ status: r.statusCode ?? 0, text: t })); }).on('error', rej);
});
const NOTE = /<p class="preview-note" role="note">[\s\S]*?<\/p>/g;

describe('the proof pages say they are a preview', () => {
  it('Verify, Market and Wishlist carry the note once; other pages do not', async () => {
    const { createUiServer } = await import('../src/server.js');
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-preview-label-')); roots.push(root);
    const port = await freePort();
    const server = createUiServer({ port, mcpPort: port + 1, root }); servers.push(server);
    await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
    for (const p of ['/verify', '/market', '/wishlist']) {
      const page = await get(port, p);
      expect(page.status, p).toBe(200);
      const notes = page.text.match(NOTE) ?? [];
      expect(notes.length, `${p} carries the preview note once`).toBe(1);
      expect(notes[0]).toMatch(/Preview\./);
      expect(notes[0]).toMatch(/made up/);
      expect(notes[0]).not.toMatch(/audited|reviewed by|certified|independent/i);
    }
    for (const p of ['/', '/me', '/guard', '/vault', '/share']) {
      const page = await get(port, p);
      expect(page.status, p).toBe(200);
      expect((page.text.match(NOTE) ?? []).length, `${p} must not carry it`).toBe(0);
    }
  }, 60_000);
});
