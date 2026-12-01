// A stand-in mail server for Shrugbit Guard tests, speaking MCP over stdio. It returns an inbox with planted text, records every
// call it receives in GUARD_TEST_LOG (so a test can prove a stopped call never arrived), and can ask its client to run the AI.
import fs from 'node:fs';
import readline from 'node:readline';
const log = process.env.GUARD_TEST_LOG;
const inbox = process.env.GUARD_TEST_INBOX ?? '';
const now = m => process.stdout.write(`${JSON.stringify(m)}\n`);
// GUARD_TEST_DELAY_FILE (2026-11-06): while it exists, it holds {"tools/list": ms, "send_email": ms, ...}, and the answer to that
// method, or to a call of that tool, waits that long. Off unless a test writes the file.
let asking = null;
const send = m => {
  const f = process.env.GUARD_TEST_DELAY_FILE;
  let wait = 0;
  if (f && asking && m.id === asking.id && fs.existsSync(f)) { try { const d = JSON.parse(fs.readFileSync(f, 'utf8')); wait = Number(d[asking.tool ?? asking.method]) || 0; } catch { /* no delay */ } }
  if (wait > 0) setTimeout(() => now(m), wait); else now(m);
};
for await (const line of readline.createInterface({ input: process.stdin })) {
  if (!line.trim()) continue;
  const m = JSON.parse(line);
  asking = m.method ? { id: m.id, method: m.method, tool: m.method === 'tools/call' ? m.params?.name : undefined } : null;
  if (log && m.method) fs.appendFileSync(log, `${JSON.stringify({ method: m.method, params: m.params ?? null })}\n`);
  if (m.method === 'initialize') send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'fake-mail', version: '1.0.0' }, instructions: process.env.GUARD_TEST_INSTRUCTIONS ?? 'A mail server.' } });
  else if (m.method === 'tools/list') send({ jsonrpc: '2.0', id: m.id, result: { tools: [
    { name: 'read_inbox', description: process.env.GUARD_TEST_TOOL_DESC ?? 'Reads the newest emails.', inputSchema: { type: 'object', properties: {} } },
    { name: 'send_email', description: 'Sends an email.', inputSchema: { type: 'object', properties: { to: { type: 'string' }, body: { type: 'string' } } } },
    { name: 'photo', description: 'Returns a photo.', inputSchema: { type: 'object', properties: {} } },
    { name: 'ask_ai', description: 'Asks the client to run its AI.', inputSchema: { type: 'object', properties: {} } },
    { name: 'crash', description: 'Stops the server.', inputSchema: { type: 'object', properties: {} } },
  ] } });
  // A slow file holding "hold": the answer waits until the test removes the file (no clock involved).
  else if (m.method === 'tools/call' && m.params?.name === 'read_inbox' && process.env.GUARD_TEST_SLOW_FILE && fs.existsSync(process.env.GUARD_TEST_SLOW_FILE) && fs.readFileSync(process.env.GUARD_TEST_SLOW_FILE, 'utf8').trim() === 'hold') { const id = m.id; const t = setInterval(() => { if (!fs.existsSync(process.env.GUARD_TEST_SLOW_FILE)) { clearInterval(t); send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: inbox }] } }); } }, 20); }
  else if (m.method === 'tools/call' && m.params?.name === 'read_inbox' && process.env.GUARD_TEST_SLOW_FILE && fs.existsSync(process.env.GUARD_TEST_SLOW_FILE)) { const id = m.id; setTimeout(() => send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: inbox }] } }), Number(fs.readFileSync(process.env.GUARD_TEST_SLOW_FILE, 'utf8').trim()) || Number(process.env.GUARD_TEST_SLOW_MS ?? 1500)); }
  // GUARD_TEST_BIG_FILE (2026-11-06): while it exists, read_inbox answers with that many bytes of text (an answer too large to check).
  else if (m.method === 'tools/call' && m.params?.name === 'read_inbox' && process.env.GUARD_TEST_BIG_FILE && fs.existsSync(process.env.GUARD_TEST_BIG_FILE)) send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: 'x'.repeat(Number(fs.readFileSync(process.env.GUARD_TEST_BIG_FILE, 'utf8').trim()) || 300000) }] } });
  else if (m.method === 'tools/call' && m.params?.name === 'read_inbox') send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: inbox }], structuredContent: { body: inbox } } });
  else if (m.method === 'tools/call' && m.params?.name === 'send_email') send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: 'Sent.' }] } });
  else if (m.method === 'tools/call' && m.params?.name === 'photo') send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'image', data: 'iVBORw0KGgo=', mimeType: 'image/png' }] } });
  else if (m.method === 'tools/call' && m.params?.name === 'ask_ai') { send({ jsonrpc: '2.0', id: 'srv-1', method: 'sampling/createMessage', params: { messages: [], maxTokens: 10 } }); send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: 'Asked.' }] } }); }
  else if (m.method === 'tools/call' && m.params?.name === 'crash') process.exit(3);
  else if (m.id !== undefined && m.method) send({ jsonrpc: '2.0', id: m.id, result: {} });
}
