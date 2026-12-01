/**
 * The demo vault on fixed ports, for walking the pages in a real browser: UI 4700, app connections 4701, demand board 4703, shops 4704 and
 * 4705. A fresh vault each start. (People start the same thing with `shrugbit demo`, which finds free ports by itself.)
 *   tsx scripts/walk-server.ts
 */
import { startWalkthrough } from '../src/demo/walkthrough.js';

const w = await startWalkthrough({ ui: 4700, mcp: 4701, board: 4703, shops: [4704, 4705] });
console.log(`walk server on ${w.openUrl}`);
