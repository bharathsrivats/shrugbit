/**
 * Long work in the process that answers the person and their apps (the background sort, an import) calls this after each
 * note or batch: after about 20 ms of work, or 8 calls, whichever comes first, it lets whatever is waiting run first.
 * Work that never waits on anything held everything else up: up to 5 s without an answer while the sort recorded a batch,
 * about 10 s while an import of 1,000 notes was saved (measured 2026-10-02 and 2026-10-03).
 */
let sliceStart = performance.now();
let sliceCalls = 0;
export async function letOthersRun(): Promise<void> {
  if (++sliceCalls < 8 && performance.now() - sliceStart < 20) return;
  await new Promise<void>(r => setImmediate(r));
  sliceStart = performance.now();
  sliceCalls = 0;
}
