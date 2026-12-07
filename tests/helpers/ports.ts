/**
 * The one way a test gets a port. The old helper bound port 0, read the port and closed it, so in a parallel
 * suite another test file could be handed the same port before the first server bound it, and a different server answered
 * (CI run 47191687294, tests/no-money.test.ts: "expected 404 to be 200"). Here every vitest worker owns a block of ports no
 * other worker is ever handed, and each port is checked free on 127.0.0.1 before it is returned.
 *
 * The range stops below 32768 so it never meets the ports Linux gives to outgoing connections. Ports the person's own
 * Shrugbit, its demo and other work use (3456, 3470 to 3472, 4800, 4801, 8771, 47xxx) all lie outside it.
 */
import net from 'node:net';

export const PORT_RANGE_START = 20000;
export const BLOCK_SIZE = 192;
export const BLOCK_COUNT = 64;
/** A port is handed out only at a multiple of STRIDE from its block's start, so port + 1 to port + 3 stay with whoever holds the port (tests start a second server at port + 1). */
export const STRIDE = 4;

/** The first and last port of the block that belongs to worker `workerId` (1 to BLOCK_COUNT). */
export function blockFor(workerId: number): { first: number; last: number } {
  if (!Number.isInteger(workerId) || workerId < 1 || workerId > BLOCK_COUNT) throw new Error(`worker ${workerId} has no port block (1 to ${BLOCK_COUNT})`);
  const first = PORT_RANGE_START + (workerId - 1) * BLOCK_SIZE;
  return { first, last: first + BLOCK_SIZE - 1 };
}

/** This process's worker number: vitest's pool id, else its worker id, else (a run outside vitest) the process id folded into the blocks. */
export function currentWorkerId(env: NodeJS.ProcessEnv = process.env, pid: number = process.pid): number {
  for (const raw of [env.VITEST_POOL_ID, env.VITEST_WORKER_ID]) {
    const n = Number(raw);
    if (raw !== undefined && raw !== '' && Number.isInteger(n) && n >= 1) return n;
  }
  return (pid % BLOCK_COUNT) + 1;
}

let cursor = -1;
const handed = new Set<number>();
const SLOTS = BLOCK_SIZE / STRIDE;

function isFree(port: number): Promise<boolean> {
  return new Promise(resolve => {
    const probe = net.createServer();
    probe.once('error', () => resolve(false));
    probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(true)));
  });
}

/** A port from this worker's own block that is free right now and has not been handed out earlier in this process. */
export async function freePort(): Promise<number> {
  const { first } = blockFor(currentWorkerId());
  if (cursor < 0) cursor = Math.floor(Math.random() * SLOTS);
  for (let i = 0; i < SLOTS; i++) {
    const port = first + ((cursor + i) % SLOTS) * STRIDE;
    if (handed.has(port)) continue;
    if (await isFree(port) && await isFree(port + 1)) {
      cursor = (cursor + i + 1) % SLOTS;
      handed.add(port);
      return port;
    }
  }
  // Every port of the block was handed out or is taken: start the count again rather than hand out a port from another block.
  handed.clear();
  for (let i = 0; i < SLOTS; i++) {
    const port = first + ((cursor + i) % SLOTS) * STRIDE;
    if (await isFree(port) && await isFree(port + 1)) { cursor = (cursor + i + 1) % SLOTS; handed.add(port); return port; }
  }
  throw new Error(`no free port in this worker's block ${first} to ${first + BLOCK_SIZE - 1}`);
}
