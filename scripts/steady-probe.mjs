/**
 * The steady-state harness's probe, loaded with `--import` into each Shrugbit process the harness starts (scripts/steady-week.ts).
 * It is test equipment inside the product process, and it does only these things, each on a message from the harness:
 *  - clock: the simulated date (Date and Date.now follow it; the monotonic clock is untouched, as on a real Mac);
 *  - mem: memory after a forced garbage collection, open file handles, the pid;
 *  - observe: read only, which sentences Shrugbit still holds back waiting for the local model, and whether its two logs verify;
 *  - edit: a person's edit of a note's text through Shrugbit's own storage layer (the UI has no edit route; a person edits the file).
 * It sends nothing anywhere but back to the harness over the process's own channel.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const RealDate = Date;
let base = Number(process.env.STEADY_CLOCK_MS) > 0 ? Number(process.env.STEADY_CLOCK_MS) : null;
let realAt = RealDate.now();
const now = () => (base === null ? RealDate.now() : base + (RealDate.now() - realAt));
class SimDate extends RealDate {
  constructor(...a) { if (a.length === 0) super(now()); else super(...a); }
  static now() { return now(); }
}
globalThis.Date = SimDate;

const SRC = process.env.STEADY_SRC;
const imp = (p) => import(pathToFileURL(path.join(SRC, p)).href);
const AWAITS_MODEL = /^waiting for the local AI/;

async function observe(root, texts) {
  const { vaultStatus } = await imp('secure/vault-fs.js');
  if (!vaultStatus(root).unlocked) return { locked: true };
  const { analyzeVault } = await imp('sentinel/analyze.js');
  const { readChain } = await imp('sentinel/chain.js');
  const { sentinelPaths } = await imp('sentinel/state.js');
  const want = new Set(texts ?? []);
  const waiting = [];
  const seen = [];
  let awaiting = 0;
  const files = [];
  for (const a of analyzeVault(root)) {
    files.push({ id: a.file.id, title: a.file.title, share: a.file.share, body: texts === null ? a.file.body : undefined });
    for (const sp of a.spans) {
      const why = String(sp.why ?? '');
      const w = sp.state === 'pending' && AWAITS_MODEL.test(why);
      if (w) awaiting++;
      if (want.has(sp.text)) { seen.push(sp.text); if (w) waiting.push(sp.text); }
    }
  }
  const sp = sentinelPaths(root);
  const chains = {};
  for (const w of ['decisions', 'egress']) { const c = readChain(sp[w]); chains[w] = { ok: c.ok && !c.torn && c.skipped === 0, n: c.entries.length }; }
  return { locked: false, awaiting, waiting, seen, chains, files };
}

async function edit(root, fileId, body) {
  const { getContext } = await imp('context/vault.js');
  const { parseDoc, serializeDoc } = await imp('context/doc.js');
  const { homePaths } = await imp('home.js');
  const { readText, writeText } = await imp('secure/vault-fs.js');
  const cf = getContext(fileId, root);
  if (!cf) throw new Error(`note ${fileId} not found`);
  const full = path.join(homePaths(root).context, cf.file);
  const doc = parseDoc(readText(full));
  writeText(full, serializeDoc(doc.meta, body));
  return { ok: true };
}

/** Linux only: resident memory split into anonymous (the heap, native buffers, the allocator) and file-backed (code and mapped files). */
function smaps() {
  try {
    const t = fs.readFileSync('/proc/self/smaps_rollup', 'utf8');
    const kb = (k) => Number(new RegExp(`^${k}:\\s+(\\d+) kB`, 'm').exec(t)?.[1] ?? NaN);
    return { rssAnonMb: +(kb('Anonymous') / 1024).toFixed(1), rssFileMb: +((kb('Rss') - kb('Anonymous')) / 1024).toFixed(1) };
  } catch { return {}; }
}

function fdCount() {
  for (const d of ['/proc/self/fd', '/dev/fd']) { try { return fs.readdirSync(d).length; } catch { /* next */ } }
  return -1;
}

if (process.send) {
  process.on('message', async (m) => {
    if (!m || typeof m !== 'object' || typeof m.id !== 'number') return;
    try {
      let out;
      if (m.t === 'clock') { base = m.ms; realAt = RealDate.now(); out = { ms: now() }; }
      else if (m.t === 'mem') {
        if (globalThis.gc) { globalThis.gc(); globalThis.gc(); }
        const u = process.memoryUsage();
        const mb = (x) => +(x / 1048576).toFixed(1);
        out = { rssMb: mb(u.rss), heapMb: mb(u.heapUsed), heapTotalMb: mb(u.heapTotal), externalMb: mb(u.external), arrayBuffersMb: mb(u.arrayBuffers), ...smaps(), fds: fdCount(), pid: process.pid, uptimeS: Math.round(process.uptime()), gc: !!globalThis.gc };
      } else if (m.t === 'observe') out = await observe(m.root, m.texts === undefined ? [] : m.texts);
      else if (m.t === 'edit') out = await edit(m.root, m.fileId, m.body);
      else throw new Error(`unknown probe message ${m.t}`);
      process.send({ id: m.id, ok: true, out });
    } catch (e) {
      process.send({ id: m.id, ok: false, error: String((e && e.message) || e).slice(0, 400) });
    }
  });
}
