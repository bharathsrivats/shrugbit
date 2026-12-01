// The stdio transport reads at most 1 MB per message, as the HTTP transport does (2026-11-07, launch audit): readline kept a single
// line of any length in memory. A longer line is reported once, skipped to its end, and the server goes on to the next message.
import { describe, it, expect } from 'vitest';
import { Readable } from 'node:stream';
import { MAX_LINE_BYTES, TOO_LARGE, stdinLines } from '../src/connect/mcp-stdio.js';

async function collect(chunks: string[], max?: number): Promise<Array<string | typeof TOO_LARGE>> {
  const out: Array<string | typeof TOO_LARGE> = [];
  for await (const l of stdinLines(Readable.from(chunks), max)) out.push(l);
  return out;
}

describe('stdio messages have a size limit', () => {
  it('a line longer than the limit is refused once, skipped to its end, and the next line is read', async () => {
    const big = 'x'.repeat(2000);
    expect(await collect(['{"a":1}\n', big.slice(0, 1000), `${big.slice(1000)}\n{"b":2}\n`], 1500)).toEqual(['{"a":1}', TOO_LARGE, '{"b":2}']);
  });
  it('a line exactly at the limit is read', async () => {
    expect(await collect([`${'y'.repeat(1500)}\n`], 1500)).toEqual(['y'.repeat(1500)]);
  });
  it('lines split across chunks, Windows line ends and a last line with no newline are read whole', async () => {
    expect(await collect(['{"jsonrpc":"2.0",', '"id":1}\r\n{"id"', ':2}'], 1500)).toEqual(['{"jsonrpc":"2.0","id":1}', '{"id":2}']);
  });
  it('the limit is counted in bytes, not characters', async () => {
    expect(await collect([`${'é'.repeat(800)}\n`], 1500)).toEqual([TOO_LARGE]);
  });
  it('the default limit is 1 MB, the same as over HTTP', () => {
    expect(MAX_LINE_BYTES).toBe(1024 * 1024);
  });
});
