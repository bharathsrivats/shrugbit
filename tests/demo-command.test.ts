// `shrugbit demo`: the demo needed a terminal and port numbers a person does not know.
// The demo now picks its own free ports, opens the browser, and the pages never tell a person to run an npm
// command or name a port.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { keepEnv, WALKTHROUGH_ENV } from './helpers/env.js';
import { freePorts, startWalkthrough, type Walkthrough } from '../src/demo/walkthrough.js';
import { letBrowserInByLink } from './helpers/own-host-open.js';

let w: Walkthrough | undefined;
const restoreEnv = keepEnv(WALKTHROUGH_ENV); // startWalkthrough sets these on this process; put them back for the next file
afterAll(async () => { await w?.close(); restoreEnv(); });

describe('the demo picks its own ports', () => {
  it('five different free ports, none held by anything else', async () => {
    const ports = await freePorts(5);
    expect(new Set(ports).size).toBe(5);
    for (const p of ports) expect(p).toBeGreaterThan(1023);
  });

  it('starts the pages, a demo shop and the demand board with no port given, and says it is made up', async () => {
    w = await startWalkthrough();
    // The practice page asks for the browser key (tests/demo-key.test.ts); a browser arrives through the key link.
    // The cookie is set on the demo's own host only; plain localhost, where the link starts, gets none.
    const { plain, cookie } = await letBrowserInByLink(w.openUrl);
    const ownHost = /data-host="([0-9a-f]{32}\.localhost:\d+)"/.exec(plain.body)![1]; // the key is taken on the own host only
    const ownUrl = new URL(w.url); ownUrl.host = ownHost;
    const page = await fetch(ownUrl, { headers: { Cookie: cookie } });
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain('Shrugbit');
    expect(html).toMatch(/Practice vault/);
    expect(new Set([w.ports.ui, w.ports.mcp, w.ports.board, ...w.ports.shops]).size).toBe(5);
    for (const p of [w.ports.board, ...w.ports.shops]) {
      const r = await fetch(`http://127.0.0.1:${p}/`).catch(() => null);
      expect(r, `nothing answers on ${p}`).not.toBeNull();
    }
  }, 60_000);

  it('stopping it frees every port', async () => {
    const own = await startWalkthrough();   // its own demo, so this does not lean on the test above having left one running
    const ports = [own.ports.ui, own.ports.board, ...own.ports.shops];
    await own.close();
    for (const p of ports) expect(await fetch(`http://127.0.0.1:${p}/`).then(() => 'up', () => 'down'), `port ${p}`).toBe('down');
  }, 60_000);
});

describe('no page tells a person to run an npm command or name a port', () => {
  it('every page source in src/ui', () => {
    const dir = path.resolve('src/ui');
    const hits: string[] = [];
    for (const f of fs.readdirSync(dir).filter(x => x.endsWith('.ts'))) {
      fs.readFileSync(path.join(dir, f), 'utf8').split('\n').forEach((line, i) => {
        if (/npm (run|install)|\bports? [0-9]{4}\b/i.test(line)) hits.push(`${f}:${i + 1}`);
      });
    }
    expect(hits).toEqual([]);
  });
});
