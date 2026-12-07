/**
 * The per-connection limit (600 calls an hour) after the clock steps back: are calls made before the step counted for
 * longer than an hour of the app's time? In one process, with the clock moved by a test seam (Date replaced), through the
 * real MCP handler. Prints what an app gets two hours (by the new clock) after the step.
 *
 * Usage: node --import tsx scripts/stress/clock-ratelimit.ts
 */
import { cleanup, runDir } from './lib.js';

const RealDate = Date;
let offset = 0;
class Shifted extends RealDate {
  constructor(...a: unknown[]) { if (a.length === 0) super(RealDate.now() + offset); else super(...(a as [number])); }
  static override now(): number { return RealDate.now() + offset; }
}
(globalThis as { Date: DateConstructor }).Date = Shifted as unknown as DateConstructor;

async function main() {
  const base = runDir('clock-ratelimit');
  try {
    const { addItem } = await import('../../src/context/vault.js');
    const { createGrant } = await import('../../src/connect/grants.js');
    const { handleMcp } = await import('../../src/connect/mcp.js');
    const root = `${base}/vault`;
    addItem({ kind: 'note', text: 'I like short answers.', share: 'personal' }, root);
    const { grant } = createGrant({ vendor: 'Busy app', kinds: ['note'], shares: ['personal'], days: null }, root);
    const call = async () => { const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_offer', arguments: {} } }, { root, grant, surface: 'mcp-http' }) as { error?: { message: string } }; return !r.error; };
    let ok = 0;
    for (let i = 0; i < 590; i++) if (await call()) ok++;
    const YEAR = 365 * 24 * 3_600_000;
    offset = -YEAR;
    offset += 2 * 3_600_000; // two hours later, by the app's clock, still a year behind the real time
    let after = 0;
    for (let i = 0; i < 50; i++) if (await call()) after++;
    offset = -YEAR + 26 * 3_600_000; // a day later still
    let dayAfter = 0;
    for (let i = 0; i < 50; i++) if (await call()) dayAfter++;
    console.log(JSON.stringify({ servedBeforeTheStep: ok, servedOf50TwoHoursLater: after, servedOf50ADayLater: dayAfter, expected: 'all 50 served each time: more than an hour has passed on the clock the server uses' }));
  } finally { cleanup(base); }
}

main().catch(e => { console.error(e); process.exit(1); });
