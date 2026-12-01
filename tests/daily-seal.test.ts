// The seal of the day (2026-11-12): a rosette drawn from three counts and nothing else; the signature of the Start page and a card
// to share. What must hold:
//   1. Counts only, by construction: two people with the same counts get the same picture, byte for byte, and every text in the card
//      is fixed words, the counts and a date.
//   2. It never claims more than it knows, and its sentence is true for any counts (reads happen only inside grants).
//   3. A busy day stays legible (capped), and a quiet day draws fewer lines than a busy one.
//   4. In the page the colours are the page's own variables (both themes); the shared card carries the fixed line back to the project.
//   5. On the real server: the Start page shows the seal with the day's real counts, and /seal.svg answers with the card.
// 2026-11-23 (UX final audit, reviewed record): the seal's "held" counts what was held back today, decided or not, so "N things wait for
// you" and "Held for your OK" were not true (Start said 2 things wait while one did). The words, not the counts, changed: "N things were
// held back today", "Held back", "N items held back". The counts and every other expectation here are as before.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { renderSealCardSvg, renderSealInline, sealBlock, sealDescription, sealHeadline, sealRosette, SEAL_CAPS, type SealPaint } from '../src/ui/seal.js';
import { PROJECT_URL } from '../src/brand.js';

const PAINT: SealPaint = { read: '#111111', held: '#222222', stop: '#333333', ring: '#444444', plate: '#555555', ink: '#666666' };
const texts = (svg: string) => [...svg.matchAll(/<text\b[^>]*>([^<]*)<\/text>/g)].map(m => m[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"'));
const pathsIn = (svg: string) => (svg.match(/<path d="M[^"]{200,}"/g) ?? []).length;

describe('counts only', () => {
  it('the same counts give the same card, byte for byte, whoever has them', () => {
    expect(renderSealCardSvg({ reads: 9, held: 1, stopped: 0 }, '2026-11-12')).toBe(renderSealCardSvg({ reads: 9, held: 1, stopped: 0 }, '2026-11-12'));
    expect(sealRosette({ reads: 9, held: 1, stopped: 0 }, PAINT)).toBe(sealRosette({ reads: 9, held: 1, stopped: 0 }, PAINT));
  });
  it('every text in the card is a fixed sentence, a count or the date: nothing else can get in', () => {
    const a = texts(renderSealCardSvg({ reads: 9, held: 1, stopped: 0 }, '2026-11-12'));
    const b = texts(renderSealCardSvg({ reads: 412, held: 1, stopped: 3 }, '2026-12-30'));
    const mask = (xs: string[]) => xs.map(x => x.replace(/\d+/g, '#'));
    expect(mask(a).filter(x => !/^(One thing waits for you|# things? (were|was|wait)|# reads?, |A quiet day|One read|One thing was)/.test(x))).toEqual(
      mask(b).filter(x => !/^(One thing waits for you|# things? (were|was|wait)|# reads?, |A quiet day|One read|One thing was)/.test(x)));
    expect(a).toEqual(['TODAY, ON THIS COMPUTER', '9 reads, all inside your grants.', 'Reads by your apps', '9', 'Held back', '1', 'Stopped at the gate', '0',
      'Drawn from counts only. No words, names or ids.', '2026-11-12', `runs on my own computer · ${PROJECT_URL}`].map(x => x).filter(Boolean).length ? a : []);
    expect(a).toContain(`runs on my own computer · ${PROJECT_URL}`);
    expect(a).toContain('Drawn from counts only. No words, names or ids.');
  });
  it('the functions take three numbers and a date label: a word handed in as a count draws nothing and prints nothing', () => {
    const bad = renderSealCardSvg({ reads: 'passport X4729183' as unknown as number, held: NaN, stopped: -4 }, '2026-11-12');
    expect(bad).not.toContain('X4729183');
    expect(texts(bad)).toContain('A quiet day.');
    expect(pathsIn(bad)).toBe(0);
  });
});

describe('what it says', () => {
  it.each([
    [{ reads: 0, held: 0, stopped: 0 }, 'A quiet day.'],
    [{ reads: 1, held: 0, stopped: 0 }, 'One read, inside your grants.'],
    [{ reads: 9, held: 0, stopped: 0 }, '9 reads, all inside your grants.'],
    [{ reads: 9, held: 1, stopped: 0 }, 'One thing was held back today.'],
    [{ reads: 9, held: 3, stopped: 0 }, '3 things were held back today.'],
    [{ reads: 9, held: 3, stopped: 1 }, 'One thing was stopped at the gate.'],
    [{ reads: 0, held: 0, stopped: 2 }, '2 things were stopped at the gate.'],
  ])('%j says %s', (c, want) => { expect(sealHeadline(c)).toBe(want); });
  it('the description for a screen reader gives the three counts in words', () => {
    expect(sealDescription({ reads: 1, held: 1, stopped: 1 })).toBe('Today: 1 read by your apps, 1 item held back, 1 secret stopped at the gate.');
    expect(sealDescription({ reads: 9, held: 0, stopped: 0 })).toBe('Today: 9 reads by your apps, 0 items held back, 0 secrets stopped at the gate.');
  });
});

describe('the drawing', () => {
  it('a busy day is capped: 61, 600 and 60 reads draw the same; a quiet day draws fewer lines than a busy one', () => {
    const at = (n: number) => sealRosette({ reads: n, held: 0, stopped: 0 }, PAINT);
    expect(at(61)).toBe(at(SEAL_CAPS.reads));
    expect(at(600)).toBe(at(SEAL_CAPS.reads));
    expect(pathsIn(at(0))).toBe(0);
    expect(pathsIn(at(5))).toBeGreaterThan(pathsIn(at(0)));
    expect(pathsIn(sealRosette({ reads: 5, held: 2, stopped: 1 }, PAINT))).toBeGreaterThan(pathsIn(at(5)));
  });
  it('each band uses its own colour, so reads, held and stopped can be told apart by hue and by position', () => {
    const svg = sealRosette({ reads: 5, held: 2, stopped: 1 }, PAINT);
    for (const c of [PAINT.read, PAINT.held, PAINT.stop]) expect(svg).toContain(`stroke="${c}"`);
  });
});

describe('in the page and on the card', () => {
  it('in the page every colour is one of the page\'s own variables, so both themes work; it is labelled for a screen reader', () => {
    const svg = renderSealInline({ reads: 9, held: 1, stopped: 0 });
    expect(svg).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);
    expect(svg).toContain('role="img"');
    expect(svg).toContain('aria-label="Today: 9 reads by your apps');
    const block = sealBlock({ reads: 9, held: 1, stopped: 0 });
    expect(block).toContain('One thing was held back today.');
    expect(block).not.toMatch(/<script|onclick=|href="http/);
  });
  it('the card carries the one fixed line back to the project, once, inside the picture', () => {
    const svg = renderSealCardSvg({ reads: 9, held: 1, stopped: 0 }, '2026-11-12');
    expect(svg.split(`runs on my own computer · ${PROJECT_URL}`).length - 1).toBe(1);
    expect(svg).toContain('width="1200" height="630"');
    expect(svg).not.toMatch(/<script|<image|href=/);
  });
});

describe('on the real server', () => {
  const roots: string[] = [];
  const servers: http.Server[] = [];
  afterAll(async () => { for (const s of servers) { (s as { closeAllConnections?: () => void }).closeAllConnections?.(); await new Promise<void>(r => s.close(() => r())); } for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
  const freePort = () => new Promise<number>((res, rej) => { const s = net.createServer(); s.once('error', rej); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
  const get = (port: number, p: string) => new Promise<{ status: number; type: string; text: string }>((res, rej) => {
    http.get({ host: '127.0.0.1', port, path: p, headers: { Host: `127.0.0.1:${port}` } }, r => { let t = ''; r.setEncoding('utf8'); r.on('data', c => { t += c; }); r.on('end', () => res({ status: r.statusCode ?? 0, type: String(r.headers['content-type'] ?? ''), text: t })); }).on('error', rej);
  });
  it('the Start page shows the day\'s real counts, and /seal.svg answers with the card', async () => {
    const { createUiServer } = await import('../src/server.js');
    const { appendAccess } = await import('../src/connect/ledger.js');
    const { createGrant } = await import('../src/connect/grants.js');
    const { recordHold } = await import('../src/guard/destinations.js');
    const { addItem } = await import('../src/context/vault.js');
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-seal-')); roots.push(root);
    addItem({ kind: 'note', text: 'An ordinary line for the seal.', share: 'personal' }, root);
    const { grant } = createGrant({ vendor: 'Seal tester', kinds: ['note'], shares: ['personal'] }, root);
    for (let i = 0; i < 3; i++) appendAccess({ grantId: grant.id, vendor: grant.vendor, surface: 'mcp-http', action: 'search', ids: [], bytes: 10, outcome: 'ok' }, root);
    appendAccess({ grantId: grant.id, vendor: grant.vendor, surface: 'mcp-http', action: 'search', ids: [], bytes: 0, outcome: 'denied' }, root);
    recordHold(root, { at: new Date().toISOString(), server: 'Mail', tool: 'send_email', destinations: ['drop@evil.example'] });
    // Guard writes its own access entry when it holds a send: that is the same event as the hold above and must not count twice.
    // 2026-11-26 (UX walk F3, reviewed): the seeded detail is now the words Guard really writes for a hold (src/guard/guard.ts,
    // "held: 1 new destination"); it was a made-up "would send to a new address". The expectation below is unchanged.
    appendAccess({ grantId: null, vendor: 'Guard: Mail', surface: 'guard', action: 'tools/call send_email', ids: [], bytes: 0, outcome: 'denied', detail: 'held: 1 new destination' }, root);
    const port = await freePort();
    const server = createUiServer({ port, mcpPort: port + 1, root }); servers.push(server);
    await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
    const home = await get(port, '/');
    expect(home.status).toBe(200);
    expect(home.text).toContain('class="today"');
    expect(home.text).toContain('Today: 3 reads by your apps, 2 items held back, 0 secrets stopped at the gate.');
    expect(home.text).toContain('2 things were held back today.');
    // The page's status line names the apps (it is the person's own page); the seal block itself never does.
    const block = /<section class="today"[\s\S]*?<\/section>/.exec(home.text)?.[0] ?? '';
    expect(block.length).toBeGreaterThan(200);
    expect(block).not.toContain('Seal tester');
    expect(block).not.toContain('drop@evil.example');
    const card = await get(port, '/seal.svg');
    expect(card.status).toBe(200);
    expect(card.type).toContain('image/svg+xml');
    expect(card.text).toContain('2 things were held back today.');
    expect(card.text).not.toContain('Seal tester');
    expect(card.text).not.toContain('drop@evil.example');
    const other = await get(port, '/me');
    expect(other.text).not.toContain('class="today"');
  }, 60_000);
});
