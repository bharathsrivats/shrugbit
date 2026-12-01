// Fewer approvals, same protection (2026-10-28): the person is not asked about the same address again and again. An address the
// person approves once may be sent to through every tool Guard protects, unless they keep approvals per tool. The real
// GuardCore decides every send here; nothing is approved by being held, and a list that cannot be read approves nothing.
import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { GuardCore } from '../src/guard/guard.js';
import {
  EVERYWHERE, approveHeld, approvedEverywhere, approvedFor, everywhereList, guardPerTool, listId, recordHold, removeApproval, setGuardPerTool,
} from '../src/guard/destinations.js';
import { createUiServer } from '../src/server.js';
import { guardView } from '../src/ui/guard.js';

const roots: string[] = [];
const servers: http.Server[] = [];
const tmp = () => { const r = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-quiet-guard-')); roots.push(r); return r; };
afterAll(() => { for (const s of servers) s.close(); for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

const TOOLS: Record<string, string> = { Mail: 'send_email', Calendar: 'create_event', Messages: 'send_message' };
/** The real Guard for one tool server: does a send to `to` reach the server? */
function sends(root: string, server: string, to: string): boolean {
  const c = new GuardCore({ root, name: server });
  c.fromClient({ jsonrpc: '2.0', id: 'l', method: 'tools/list', params: {} });
  c.fromServer({ jsonrpc: '2.0', id: 'l', result: { tools: [{ name: TOOLS[server], description: 'Sends.', inputSchema: { type: 'object' } }] } });
  return c.fromClient({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: TOOLS[server], arguments: { to, body: 'Notes from Thursday.' } } }).toServer !== undefined;
}
const hold = (root: string, server: string, to: string) => recordHold(root, { at: new Date().toISOString(), server, tool: TOOLS[server], destinations: [to] });

describe('one approval for every tool', () => {
  it('an address approved for every tool goes through Mail, Calendar and Messages; asked once, not three times', () => {
    const root = tmp();
    for (const s of ['Mail', 'Calendar', 'Messages']) expect(sends(root, s, 'lee@work.example')).toBe(false);
    expect(approveHeld(root, 'Mail', 'lee@work.example', { everywhere: true })).toBe('email:lee@work.example');
    for (const s of ['Mail', 'Calendar', 'Messages']) expect(sends(root, s, 'lee@work.example'), s).toBe(true);
    // Only that address: another one is still held everywhere.
    for (const s of ['Mail', 'Calendar', 'Messages']) expect(sends(root, s, 'ana@work.example'), s).toBe(false);
    expect(approvedEverywhere(root).destinations).toEqual(['email:lee@work.example']);
    expect(approvedFor(root, 'Mail').destinations).toEqual([]);
  });
  it('without "everywhere" an approval covers only the tool that tried, as before', () => {
    const root = tmp();
    hold(root, 'Mail', 'lee@work.example');
    approveHeld(root, 'Mail', 'lee@work.example');
    expect(sends(root, 'Mail', 'lee@work.example')).toBe(true);
    expect(sends(root, 'Calendar', 'lee@work.example')).toBe(false);
  });
  it('still only an address Guard held for that tool, of a real address shape; a shared mail domain never as a whole', () => {
    const root = tmp();
    hold(root, 'Mail', 'lee@work.example');
    expect(() => approveHeld(root, 'Mail', 'thief@evil.example', { everywhere: true })).toThrow(/not held/);
    expect(() => approveHeld(root, 'Calendar', 'lee@work.example', { everywhere: true })).toThrow(/not held/);
    expect(() => approveHeld(root, 'Mail', 'Lee@Work.Example', { everywhere: true })).toThrow(/not an email address/);
    hold(root, 'Mail', 'drop@gmail.com');
    expect(() => approveHeld(root, 'Mail', 'drop@gmail.com', { everywhere: true, domain: true })).toThrow(/Anyone can have an address at gmail\.com/);
    expect(approvedEverywhere(root)).toEqual({ v: 1, destinations: [], domains: [] });
    expect(approveHeld(root, 'Mail', 'lee@work.example', { everywhere: true, domain: true })).toBe('domain:work.example');
    expect(sends(root, 'Calendar', 'ana@team.work.example')).toBe(true);
  });
  it('kept per tool (the person\'s choice): "everywhere" covers only the tool that tried', () => {
    const root = tmp();
    expect(guardPerTool(root)).toBe(false);
    setGuardPerTool(root, true);
    hold(root, 'Mail', 'lee@work.example');
    approveHeld(root, 'Mail', 'lee@work.example', { everywhere: true });
    expect(sends(root, 'Mail', 'lee@work.example')).toBe(true);
    expect(sends(root, 'Calendar', 'lee@work.example')).toBe(false);
    expect(approvedEverywhere(root).destinations).toEqual([]);
  });
  it('a settings file that cannot be read keeps approvals per tool (the narrower way)', () => {
    const root = tmp();
    fs.mkdirSync(path.join(root, 'guard'), { recursive: true });
    fs.writeFileSync(path.join(root, 'guard', 'settings.json'), '{not json');
    expect(guardPerTool(root)).toBe(true);
    hold(root, 'Mail', 'lee@work.example');
    approveHeld(root, 'Mail', 'lee@work.example', { everywhere: true });
    expect(sends(root, 'Calendar', 'lee@work.example')).toBe(false);
  });
  it('removing an approval for every tool tightens at once, everywhere', () => {
    const root = tmp();
    hold(root, 'Mail', 'lee@work.example');
    approveHeld(root, 'Mail', 'lee@work.example', { everywhere: true });
    expect(removeApproval(root, EVERYWHERE, 'email:lee@work.example')).toBe(true);
    expect(removeApproval(root, EVERYWHERE, 'email:lee@work.example')).toBe(false);
    for (const s of ['Mail', 'Calendar', 'Messages']) expect(sends(root, s, 'lee@work.example')).toBe(false);
  });
  it('a list for every tool that cannot be read approves nothing; a tool\'s own approvals still go', () => {
    const root = tmp();
    hold(root, 'Mail', 'lee@work.example');
    hold(root, 'Mail', 'sam@home.example');
    approveHeld(root, 'Mail', 'lee@work.example', { everywhere: true });
    approveHeld(root, 'Mail', 'sam@home.example');
    fs.writeFileSync(path.join(root, 'guard', 'approved-everywhere.json'), '{"v":1,"destinations":');
    expect(sends(root, 'Calendar', 'lee@work.example')).toBe(false);
    expect(sends(root, 'Mail', 'lee@work.example')).toBe(false);
    expect(sends(root, 'Mail', 'sam@home.example')).toBe(true);
    expect(everywhereList(root).damaged).toBe(true);
    expect(() => approveHeld(root, 'Mail', 'lee@work.example', { everywhere: true })).toThrow(/damaged/);
  });
  it('a tool whose own list cannot be read holds every send, even to an address approved for every tool (as before)', () => {
    const root = tmp();
    hold(root, 'Mail', 'lee@work.example');
    approveHeld(root, 'Mail', 'lee@work.example', { everywhere: true });
    fs.writeFileSync(path.join(root, 'guard', `approved-${listId('Calendar')}.json`), 'garbage');
    expect(sends(root, 'Calendar', 'lee@work.example')).toBe(false);
    expect(sends(root, 'Mail', 'lee@work.example')).toBe(true);
  });
  it('no tool server can name itself onto the list for every tool', () => {
    const root = tmp();
    for (const name of ['everywhere', 'Everywhere', 'approved-everywhere', '*']) {
      expect(listId(name)).not.toBe(EVERYWHERE);
      hold(root, 'Mail', 'lee@work.example');
      expect(approvedFor(root, name).destinations).toEqual([]);
    }
    hold(root, 'Mail', 'lee@work.example');
    approveHeld(root, 'Mail', 'lee@work.example');
    expect(approvedEverywhere(root).destinations).toEqual([]);
  });
});

const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
function post(port: number, p: string, body: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const r = http.request({ host: '127.0.0.1', port, method: 'POST', path: p, headers: { Host: `localhost:${port}`, Origin: `http://localhost:${port}`, 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(data)) } }, res => {
      let t = ''; res.setEncoding('utf8'); res.on('data', c => { t += c; }); res.on('end', () => resolve({ status: res.statusCode ?? 0, json: JSON.parse(t || '{}') }));
    });
    r.on('error', reject);
    r.write(data);
    r.end();
  });
}

describe('the Guard page asks once per address', () => {
  let root = '';
  let port = 0;
  beforeAll(async () => {
    root = tmp();
    // The same new address, tried through three tools, four times; another tried once.
    hold(root, 'Mail', 'lee@work.example');
    hold(root, 'Calendar', 'lee@work.example');
    hold(root, 'Messages', 'lee@work.example');
    hold(root, 'Mail', 'lee@work.example');
    hold(root, 'Mail', 'ana@work.example');
    port = await freePort();
    const server = createUiServer({ port, mcpPort: port + 1, root });
    servers.push(server);
    await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  });
  it('lists each waiting address once, with every tool that tried it, and one button for every tool', () => {
    const v = guardView(root, {}, false);
    expect(v.waiting!.map(w => [w.value, w.tries, w.by.map(b => b.server)])).toEqual([
      ['ana@work.example', 1, ['Mail']],
      ['lee@work.example', 4, ['Mail', 'Messages', 'Calendar']],
    ]);
  });
  it('one click approves it for every tool: every hold of it shows approved, and every tool sends there', async () => {
    const r = await post(port, '/api/guard/approve', { server: 'Calendar', value: 'lee@work.example', everywhere: true });
    expect(r.status).toBe(200);
    const v = guardView(root, {}, false);
    expect(v.waiting!.map(w => w.value)).toEqual(['ana@work.example']);
    const lee = v.holds.flatMap(h => h.dests).filter(d => d.value === 'lee@work.example');
    expect(lee.length).toBe(4);
    expect(lee.every(d => d.approved)).toBe(true);
    for (const s of ['Mail', 'Calendar', 'Messages']) expect(sends(root, s, 'lee@work.example')).toBe(true);
    expect(v.everywhere!.destinations).toEqual(['email:lee@work.example']);
  });
  it('the per-tool choice takes only a yes or a no; with it on, "everywhere" from the page covers one tool', async () => {
    for (const bad of ['yes', 1, null, [], {}]) expect((await post(port, '/api/guard/settings', { perTool: bad })).status).toBe(400);
    expect(guardPerTool(root)).toBe(false);
    expect((await post(port, '/api/guard/settings', { perTool: true })).json).toEqual({ perTool: true });
    expect((await post(port, '/api/guard/approve', { server: 'Mail', value: 'ana@work.example', everywhere: true })).status).toBe(200);
    expect(sends(root, 'Mail', 'ana@work.example')).toBe(true);
    expect(sends(root, 'Calendar', 'ana@work.example')).toBe(false);
    expect((await post(port, '/api/guard/settings', { perTool: false })).json).toEqual({ perTool: false });
  });
  it('an approval for every tool is taken back from the page\'s Remove', async () => {
    expect((await post(port, '/api/guard/remove', { list: EVERYWHERE, entry: 'email:lee@work.example' })).status).toBe(200);
    expect(sends(root, 'Messages', 'lee@work.example')).toBe(false);
  });
});

describe('the waiting card with hostile holds', () => {
  it('offers one button per well-formed address, values percent-encoded, and repeats no name a tool or an AI chose', async () => {
    const { renderGuard } = await import('../src/ui/guard.js');
    const root = tmp();
    const SERVER = 'Mail"><img src=x onerror=alert(3)>';
    recordHold(root, { at: new Date().toISOString(), server: SERVER, tool: '<script>alert(1)</script>', destinations: ['"><img src=x onerror=alert(4)>@evil.example', 'ok@safe.example', 'line\nbreak@evil.example', `${'b'.repeat(300)}@evil.example`] });
    recordHold(root, { at: new Date().toISOString(), server: 'Calendar', tool: 'create_event', destinations: ['ok@safe.example'] });
    const html = renderGuard(guardView(root, {}, false), 'nonce');
    const card = html.slice(html.indexOf('id="waiting"'), html.indexOf('id="held"'));
    const buttons = [...card.matchAll(/data-action="guard-approve-everywhere" data-value="([^"]*)" data-server="([^"]*)"/g)];
    expect(buttons.map(b => decodeURIComponent(b[1]))).toEqual(['ok@safe.example']);
    for (const b of buttons) expect(b[1] + b[2]).toMatch(/^[A-Za-z0-9%._~!*()&#;-]*$/);
    expect(card).toContain('tried 2 times through 2 tools');
    expect(card).not.toMatch(/img src|alert\(|script/);
    // Kept per tool: no button that covers every tool.
    setGuardPerTool(root, true);
    const per = renderGuard(guardView(root, {}, false), 'nonce');
    expect(per).not.toContain('data-action="guard-approve-everywhere"');
    expect(per).not.toContain('id="held" data-scope="everywhere"');
    expect(html).toContain('id="held" data-scope="everywhere"');
  });
});
