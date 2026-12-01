/**
 * Loaded before Shrugbit in a process the harness starts (`node --import tsx --import scripts/stress/probe.ts src/index.ts
 * serve ...`). Not part of Shrugbit and never loaded by it. Two jobs, each only when its variable is set:
 *
 * SHRUGBIT_STRESS_PROBE_OUT=<file>: every SHRUGBIT_STRESS_PROBE_MS (default 10 s) append one line about this process, measured
 *   from the inside: memory (RSS, heap, external), open file descriptors (/dev/fd), active handles, event-loop delay since
 *   the last line (p50, p99, max), CPU time. The soak fits trends to these.
 * SHRUGBIT_STRESS_CLOCK_FILE=<file>: this process's wall clock is the real one plus the number of milliseconds written in
 *   the file (read every 100 ms). The machine's clock is never touched; timers and performance.now() keep running at real
 *   speed, which is what a clock step (a time server's correction, a manual change, a resumed virtual machine) looks like
 *   to a program.
 */
import fs from 'node:fs';
import { monitorEventLoopDelay } from 'node:perf_hooks';

const clockFile = process.env.SHRUGBIT_STRESS_CLOCK_FILE;
if (clockFile) {
  const RealDate = Date;
  let offset = 0;
  const read = () => { try { const n = Number(fs.readFileSync(clockFile, 'utf8').trim()); offset = Number.isFinite(n) ? n : 0; } catch { offset = 0; } };
  read();
  setInterval(read, 100).unref();
  class ShiftedDate extends RealDate {
    constructor(...a: unknown[]) {
      if (a.length === 0) super(RealDate.now() + offset);
      else super(...(a as [number, number, number, number, number, number, number]));
    }
    static override now(): number { return RealDate.now() + offset; }
  }
  (globalThis as { Date: DateConstructor }).Date = ShiftedDate as unknown as DateConstructor;
}

// SHRUGBIT_STRESS_PROFILE_DIR=<folder>: SIGUSR2 starts a CPU profile; the next SIGUSR2 writes it there (a .cpuprofile file
// Chrome's DevTools opens). The process keeps running, so a profile can cover exactly the moment being studied.
const profileDir = process.env.SHRUGBIT_STRESS_PROFILE_DIR;
if (profileDir) {
  void import('node:inspector').then(({ Session }) => {
    const session = new Session();
    session.connect();
    let running = false;
    let n = 0;
    process.on('SIGUSR2', () => {
      if (!running) {
        session.post('Profiler.enable', () => session.post('Profiler.setSamplingInterval', { interval: 500 }, () => session.post('Profiler.start', () => { running = true; })));
        return;
      }
      session.post('Profiler.stop', (err, res) => {
        running = false;
        if (!err && res?.profile) { try { fs.writeFileSync(`${profileDir}/profile-${process.pid}-${++n}.cpuprofile`, JSON.stringify(res.profile)); } catch { /* folder gone */ } }
      });
    });
  });
}

const out = process.env.SHRUGBIT_STRESS_PROBE_OUT;
if (out) {
  const every = Number(process.env.SHRUGBIT_STRESS_PROBE_MS ?? 10_000);
  const h = monitorEventLoopDelay({ resolution: 10 });
  h.enable();
  let cpu = process.cpuUsage();
  // With SHRUGBIT_STRESS_PROBE_GC=1 and node --expose-gc: a full collection first, so the heap figure is what is still held.
  const gc = process.env.SHRUGBIT_STRESS_PROBE_GC === '1' ? (globalThis as { gc?: () => void }).gc : undefined;
  const sample = () => {
    gc?.();
    const m = process.memoryUsage();
    let fds = -1;
    try { fds = fs.readdirSync('/dev/fd').length; } catch { /* not available */ }
    const c = process.cpuUsage(cpu);
    cpu = process.cpuUsage();
    const line = {
      t: Date.now(), pid: process.pid,
      rssMb: +(m.rss / 1e6).toFixed(1), heapMb: +(m.heapUsed / 1e6).toFixed(1), extMb: +(m.external / 1e6).toFixed(1),
      fds, handles: process.getActiveResourcesInfo().length,
      loopP50: +(h.percentile(50) / 1e6).toFixed(2), loopP99: +(h.percentile(99) / 1e6).toFixed(2), loopMax: +(h.max / 1e6).toFixed(2),
      cpuMs: Math.round((c.user + c.system) / 1000),
    };
    h.reset();
    try { fs.appendFileSync(out, `${JSON.stringify(line)}\n`); } catch { /* the harness folder is gone: stop quietly */ }
  };
  setInterval(sample, every).unref();
}
