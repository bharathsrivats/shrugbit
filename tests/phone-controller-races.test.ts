// Phone access turning off while something else happens at the same moment. Each test holds the Tailscale command's end
// open with a promise the test resolves itself, does the other thing in between, then lets the close finish: the same
// order every run, no timers, no real Tailscale.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PhoneMode, markerFile } from '../src/phone/controller.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-phone-races-'));
afterAll(() => { fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(markerFile(root), { force: true }); });

/** A stand-in for the helper that runs the Tailscale command: its end waits until the test says so. */
function heldHelper(alive = true) {
  let release!: () => void;
  const ended = new Promise<void>(r => { release = r; });
  return { helper: { end: () => ended, endNow() { /* held */ }, alive: () => alive, output: () => '', exited: ended }, release };
}

/** A PhoneMode with its inside reachable, as if it had come up Ready on `port`; ensureOff records the port it was asked to close. */
function readyOn(port: number, alive = true) {
  const pm = new PhoneMode(root, { tailscale: null, caffeinate: null }) as any;
  const held = heldHelper(alive);
  const closed: number[] = [];
  pm.ensureOff = async (_bin: string, p: number) => { closed.push(p); };
  pm.state = 'ready';
  pm.gen = 7;
  pm.bin = '/stand-in/tailscale';
  pm.url = 'https://shrugbit-k3f9q2.tail1234.ts.net';
  pm.port = port;
  pm.helper = held.helper;
  fs.writeFileSync(markerFile(root), JSON.stringify({ pid: process.pid, port }));
  return { pm, release: held.release, closed };
}

describe('Stop while the Tailscale command is still ending, and a new Start in between', () => {
  it('the close turns off only its own port and leaves the new start its port and its note', async () => {
    const { pm, release, closed } = readyOn(1111);
    const stopping = pm.stop();
    // The new start comes up on another port while the old command has not ended yet.
    const next = heldHelper();
    pm.gen++;
    pm.state = 'starting';
    pm.port = 2222;
    pm.helper = next.helper;
    fs.writeFileSync(markerFile(root), JSON.stringify({ pid: process.pid, port: 2222 }));
    release();
    await stopping;
    expect(closed).toEqual([1111]);
    expect(pm.port).toBe(2222);
    expect(JSON.parse(fs.readFileSync(markerFile(root), 'utf8')).port).toBe(2222);
    expect(pm.helper).toBe(next.helper);
  });
});

describe('the Tailscale command ends by itself, and the person acts while the door closes', () => {
  it('not ready at once: no address shown, and Start is not answered with "already on"', async () => {
    const { pm, release } = readyOn(3333, false);
    const closing = pm.helperEnded(7);
    expect(pm.status().state).toBe('not-ready');
    expect(pm.status().url).toBeNull();
    expect(pm.status().problem?.code).toBe('funnel-ended');
    release();
    await closing;
    expect(pm.status().state).toBe('not-ready');
  });

  it('a Stop during the close stays off: the close does not put "not ready" and its problem back', async () => {
    const { pm, release } = readyOn(4444, false);
    const closing = pm.helperEnded(7);
    const stopped = await pm.stop();
    expect(stopped.state).toBe('off');
    release();
    await closing;
    expect(pm.status().state).toBe('off');
    expect(pm.status().problem).toBeNull();
  });

  it('a new Start during the close keeps its state: the close does not overwrite it', async () => {
    const { pm, release } = readyOn(5555, false);
    const closing = pm.helperEnded(7);
    // What start() does first: a new generation, and "starting".
    pm.gen++;
    pm.state = 'starting';
    pm.problem = null;
    release();
    await closing;
    expect(pm.status().state).toBe('starting');
    expect(pm.status().problem).toBeNull();
  });
});
