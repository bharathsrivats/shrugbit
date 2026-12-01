// `shrugbit guard` starts once per tool server every time an AI app starts (2026-10-29). The command-line entry loaded the whole
// app at the top (the server, every page, both MCP transports, the doctor), which made every Guard start about 130 ms slower
// (median of 15 starts: 349 ms before, 217 ms after, with a tool server that exits at once). Those load only for the commands
// that use them.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

describe('the command-line entry stays light', () => {
  it('loads the server, the MCP transports and the doctor only inside the commands that need them', () => {
    const src = fs.readFileSync(path.resolve(import.meta.dirname, '../src/index.ts'), 'utf8');
    const top = src.split('\n').filter(l => /^import\b/.test(l)).join('\n');
    for (const heavy of ['./server.js', './connect/mcp-http.js', './connect/mcp-stdio.js', './doctor.js', './connect/mcp.js', './guard/guard.js']) {
      expect(top, heavy).not.toContain(`'${heavy}'`);
    }
  });
});
