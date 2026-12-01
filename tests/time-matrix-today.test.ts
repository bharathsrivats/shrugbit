// Time matrix, part 8: "today" on the Start page and the daily seal. The day starts at the person's own midnight (setHours(0,0,0,0)), so a
// read one minute before local midnight belongs to yesterday and one a minute after to today, in every zone, on the days a clock change
// moves the hours around, and at a year end and 29 February. Run through the real server and the real home page.
import { describe, it, expect, afterAll, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createUiServer } from '../src/server.js';
import { appendAccess } from '../src/connect/ledger.js';
import { createGrant } from '../src/connect/grants.js';
import { addItem } from '../src/context/vault.js';

const roots: string[] = []; const servers: http.Server[] = [];
const savedTz = process.env.TZ;
afterEach(() => { vi.useRealTimers(); if (savedTz === undefined) delete process.env.TZ; else process.env.TZ = savedTz; });
afterAll(() => { for (const s of servers) s.close(); for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
const get = (port: number, p: string) => new Promise<string>((res, rej) => { http.get({ host: '127.0.0.1', port, path: p, headers: { Host: `127.0.0.1:${port}` } }, r => { let t = ''; r.setEncoding('utf8'); r.on('data', c => { t += c; }); r.on('end', () => res(t)); }).on('error', rej); });

/** Seeds one read a minute before the person's midnight and one a minute after it, then reads what the page calls today. */
async function todayReads(tz: string, nowUtc: number | null): Promise<string> {
  process.env.TZ = tz;
  if (nowUtc !== null) vi.useFakeTimers({ toFake: ['Date'] }), vi.setSystemTime(nowUtc);
  const mid = new Date(); mid.setHours(0, 0, 0, 0);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-timeseal-')); roots.push(root);
  addItem({ kind: 'note', text: 'An ordinary line for the clock.', share: 'personal' }, root);
  const { grant } = createGrant({ vendor: 'Clock tester', kinds: ['note'], shares: ['personal'] }, root);
  const read = (ts: number) => appendAccess({ grantId: grant.id, vendor: grant.vendor, surface: 'mcp-http', action: 'search', ids: [], bytes: 10, outcome: 'ok', ts: new Date(ts).toISOString() }, root);
  read(mid.getTime() - 60_000);
  read(mid.getTime() + 60_000);
  const port = await freePort();
  const server = createUiServer({ port, mcpPort: port + 1, root }); servers.push(server);
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  const home = await get(port, '/');
  return /Today: ([^<]*?)\./.exec(home)?.[1] ?? home.slice(0, 300);
}

describe('"today" starts at the person\'s own midnight', () => {
  for (const tz of ['UTC', 'America/New_York', 'Pacific/Auckland', 'Pacific/Kiritimati', 'Pacific/Pago_Pago', 'Asia/Kolkata']) {
    it(`${tz}, now`, async () => { expect(await todayReads(tz, null)).toMatch(/^1 read by/); }, 60_000);
  }
  const edges: Array<[string, string, number]> = [
    ['New York, the day clocks go forward', 'America/New_York', Date.UTC(2026, 2, 8, 20)],
    ['New York, the day clocks go back', 'America/New_York', Date.UTC(2026, 10, 1, 20)],
    ['Auckland, the day clocks go forward', 'Pacific/Auckland', Date.UTC(2026, 8, 27, 3)],
    ['Auckland, the day clocks go back', 'Pacific/Auckland', Date.UTC(2027, 3, 4, 3)],
    ['Kiritimati (UTC+14), a year end', 'Pacific/Kiritimati', Date.UTC(2026, 11, 31, 11)],
    ['Pago Pago (UTC-11), the first day of a year', 'Pacific/Pago_Pago', Date.UTC(2027, 0, 1, 15)],
    ['UTC, 29 February', 'UTC', Date.UTC(2028, 1, 29, 12)],
    ['UTC, the 2038 rollover', 'UTC', Date.UTC(2038, 0, 19, 3, 14, 8)],
  ];
  for (const [name, tz, now] of edges) it(name, async () => { expect(await todayReads(tz, now)).toMatch(/^1 read by/); }, 60_000);
});
