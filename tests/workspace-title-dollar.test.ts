// The workspace's name went into each page's title through String.replace with a string, so "$&", "$`"
// and "$$" in a name were read as replace patterns: "$`" copied the start of the page into the title. Now a function supplies the text,
// and the title shows the name exactly as typed (escaped). In-process page server on loopback, sample name, no vault content needed.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { createUiServer } from '../src/server.js';
import { esc } from '../src/ui/layout.js';
import { freePort } from './helpers/ports.js';

const NAME = "Q$`Z R$&S T$$U";
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-pg1-'));
const prev = process.env.SHRUGBIT_WORKSPACE_NAME;
let port = 0;
let server: http.Server;
beforeAll(async () => {
  process.env.SHRUGBIT_WORKSPACE_NAME = NAME;
  port = await freePort();
  server = createUiServer({ port, mcpPort: port + 1, root });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
});
afterAll(() => {
  server.close();
  if (prev === undefined) delete process.env.SHRUGBIT_WORKSPACE_NAME; else process.env.SHRUGBIT_WORKSPACE_NAME = prev;
  fs.rmSync(root, { recursive: true, force: true });
});
const get = (p: string) => new Promise<{ status: number; text: string }>((resolve, reject) => {
  http.get({ host: '127.0.0.1', port, path: p, headers: { Host: `localhost:${port}` } }, res => { let t = ''; res.setEncoding('utf8'); res.on('data', c => { t += c; }); res.on('end', () => resolve({ status: res.statusCode ?? 0, text: t })); }).on('error', reject);
});

describe('A workspace name with $ patterns shows as typed in the title', () => {
  it('the title holds the escaped name once, and nothing of the page head is copied into it', async () => {
    for (const p of ['/', '/share']) {
      const r = await get(p);
      expect(r.status, p).toBe(200);
      const title = /<title>([\s\S]*?)<\/title>/.exec(r.text)![1];
      expect(title, p).toContain(`${esc(NAME)} · Shrugbit`);
      expect(title, p).not.toContain('<');
      expect(title.length, p).toBeLessThan(200);
    }
  });
});
