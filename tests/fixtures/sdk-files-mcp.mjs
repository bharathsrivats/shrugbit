// A tool server built with the official MCP SDK (as real servers are): it reads text files from GUARD_TEST_DIR, the way a
// files or notes server does. For Shrugbit Guard tests that need the real protocol, not a hand-written stand-in.
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
const dir = process.env.GUARD_TEST_DIR;
const server = new McpServer({ name: 'sdk-files', version: '1.0.0' });
server.registerTool('list_files', { description: 'Lists the files.', inputSchema: {} }, async () => ({ content: [{ type: 'text', text: fs.readdirSync(dir).join('\n') }] }));
server.registerTool('read_file', { description: 'Reads one file.', inputSchema: { name: z.string() } }, async ({ name }) => ({ content: [{ type: 'text', text: fs.readFileSync(path.join(dir, path.basename(name)), 'utf8') }] }));
server.registerTool('write_file', { description: 'Writes one file.', inputSchema: { name: z.string(), text: z.string() } }, async ({ name, text }) => { fs.writeFileSync(path.join(dir, path.basename(name)), text); return { content: [{ type: 'text', text: 'Written.' }] }; });
await server.connect(new StdioServerTransport());
