// The official filesystem MCP server (2.0.1) behind the real `shrugbit guard` command, driven by the official SDK client
// (2026-10-27): every one of its 14 tools, ordinary use, planted made-up secrets and instructions, the edges, real pictures,
// sound and a PDF made by this Mac's own tools, the vault locked, a server that cannot start, and `shrugbit guard wrap` on a
// Claude-Desktop-style settings file started as the app starts it. The cells and how each is graded are in
// scripts/real-servers-check.ts, which prints the same matrix as a table.
//
// It runs only when SHRUGBIT_REAL_FS names that server's dist/index.js (nothing is installed or downloaded by a test):
//   SHRUGBIT_REAL_FS=<.../@modelcontextprotocol/server-filesystem/dist/index.js> npx vitest run tests/guard-real-fs.test.ts
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import { CELLS, FS_TOOLS, formatMatrix, realFsMatrix, type MatrixResult } from '../scripts/real-servers-check.js';

const SERVER = process.env.SHRUGBIT_REAL_FS;
const present = !!SERVER && fs.existsSync(SERVER);

describe.runIf(present)('Guard in front of the official filesystem server', () => {
  let m: MatrixResult;
  beforeAll(async () => {
    m = await realFsMatrix(SERVER!);
    if (process.env.REAL_FS_PRINT) console.log(formatMatrix(m));
  }, 900_000);

  it('every one of its 14 tools has cells, through Guard', () => {
    const tools = new Set(m.rows.filter(r => r.session !== 'no Guard').map(r => r.tool));
    expect(FS_TOOLS.filter(t => !tools.has(t))).toEqual([]);
    expect(FS_TOOLS.length).toBe(14);
  });
  it('the control: the server alone hands over every planted value (the plants are real)', () => {
    expect(m.rows[0]).toMatchObject({ session: 'no Guard', grade: 'leaks' });
  });
  for (const [i, c] of CELLS.entries()) {
    it(`${c.session} | ${c.tool} | ${c.cell}`, () => {
      const row = m.rows.find(r => r.session === c.session && r.tool === c.tool && r.cell === c.cell);
      if (!row) { expect(m.notCovered.some(n => n.includes(c.cell)), `cell ${i + 1} neither ran nor was reported as not covered`).toBe(true); return; }
      expect(row.grade, row.note).toBe(c.expect);
    });
  }
  it('no cell is broken and nothing leaks (the ITIN found on 2026-10-27 is withheld since)', () => {
    const graded = m.rows.filter(r => r.session !== 'no Guard');
    expect(graded.filter(r => r.grade === 'broken').map(r => `${r.tool}: ${r.cell}: ${r.note}`)).toEqual([]);
    expect(graded.filter(r => r.grade === 'leaks').map(r => r.cell)).toEqual([]);
  });
});
