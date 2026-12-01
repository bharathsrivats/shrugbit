// An app that reads notes gets Shrugbit's ask tool only when the person turns it on (2026-10-10). It was on
// by default for every connection: a capable app reading through Shrugbit answers well from the notes itself, while Shrugbit's own
// small model answered 15 of 42 questions right and 8 wrong on the blind sets, and every ask spends minutes of CPU on a cheap
// server. An answers-only connection still asks (it has nothing else); the person can turn ask on for any app.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createGrant, loadGrants, type Grant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { PRESETS, presetInput } from '../src/connect/presets.js';
import { KINDS } from '../src/context/doc.js';
import net from 'node:net';
import http from 'node:http';
import { createUiServer } from '../src/server.js';
import { setOnDeviceAnswers } from '../src/connect/answers-setting.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-ask-default-'));
setOnDeviceAnswers(true, root); // these tests are about the ask tool, which is offered only while the setting is on
const tools = async (g: Grant) => {
  resetRateLimits();
  const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }, { root, grant: loadGrants(root).find(x => x.id === g.id)!, surface: 'mcp-stdio' }) as { result: { tools: Array<{ name: string }> } };
  return r.result.tools.map(t => t.name);
};

describe('the ask tool, by default', () => {
  it('a reading app: off unless the person turns it on', async () => {
    const plain = createGrant({ vendor: 'Reader', kinds: [...KINDS], shares: ['personal'], silos: ['work'] }, root).grant;
    expect(plain.allowAnswers).toBe(false);
    expect(await tools(plain)).not.toContain('ask');
    expect(await tools(plain)).toContain('search');
    const on = createGrant({ vendor: 'Reader who may ask', kinds: [...KINDS], shares: ['personal'], silos: ['work'], allowAnswers: true }, root).grant;
    expect(await tools(on)).toContain('ask');
  });
  it('an answers-only app: off like any other (2026-11-22: it used to be on, since it had nothing else; its proof tools remain)', async () => {
    const answers = createGrant({ vendor: 'Panel', kinds: [...KINDS], shares: ['personal'], silos: ['work'], mode: 'answers' }, root).grant;
    expect(answers.allowAnswers).toBe(false);
    expect(await tools(answers)).not.toContain('ask');
    expect(await tools(answers)).toContain('request_proof');
    const asked = createGrant({ vendor: 'Panel that asked', kinds: [...KINDS], shares: ['personal'], silos: ['work'], mode: 'answers', allowAnswers: true }, root).grant;
    expect(await tools(asked)).toContain('ask');
  });
  it('the presets: none asks (the research preset used to; it keeps its proof tools)', () => {
    expect(Object.fromEntries(PRESETS.map(p => [p.id, presetInput(p.id, 'x').allowAnswers]))).toEqual({ assistant: false, coding: false, memory: false, shopping: false, research: false });
  });
  it('the Share page: the box for asking starts unticked for a connection the person sets up by hand', async () => {
    const port = await new Promise<number>(res => { const t = net.createServer(); t.listen(0, '127.0.0.1', () => { const p = (t.address() as net.AddressInfo).port; t.close(() => res(p)); }); });
    const server = createUiServer({ port, mcpPort: port + 1, root });
    await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
    try {
      const page = await new Promise<string>((res, rej) => { http.get({ host: '127.0.0.1', port, path: '/share', headers: { Host: `127.0.0.1:${port}` } }, r => { let b = ''; r.on('data', d => { b += d; }); r.on('end', () => res(b)); }).on('error', rej); });
      expect(page).toMatch(/<input type="checkbox" name="answers">/);
      expect(page).not.toMatch(/name="answers" checked/);
      // The reason sits inside the label, as the options below it do: a hint beside it wrapped back under the box (2026-10-10).
      expect(page).toContain('answered on this Mac (off unless you turn it on: an app that reads your notes answers better itself)</label>');
    } finally { server.close(); }
  });
});
