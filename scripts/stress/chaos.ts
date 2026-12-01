/**
 * Chaos: the machine misbehaves under a running `shrugbit serve`, and Shrugbit must fail closed. Every cell writes down what it
 * expects before it runs, then measures what happened. Each cell runs on its own copy of the made-up vault.
 *
 * Cells: a full disk (an APFS disk image of 30 MB, made and mounted as this user), a read-only vault, files deleted under
 * the server, the access log and the tamper-evident logs truncated or corrupted, the clock jumping a year forward and back
 * (inside the server's process only, scripts/stress/probe.ts), and the local model server hanging or answering garbage.
 * The kill -9 loop is scripts/stress/killloop.ts.
 *
 * Usage: node --import tsx scripts/stress/chaos.ts [--cells disk,readonly,deleted,logs,clock,model] [--sentences 60] [--out f]
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { cleanup, machine, mcpCall, runDir, sleep, startModel, uptimeLine, type Model } from './lib.js';
import { buildFixture, outcome, type Fixture } from './apps.js';
import { battery, carriesContent, copyVault, hashes, inspectVault, startCell, type Cell } from './common.js';
import { CHEST } from '../sim-apps.js';

const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };

export interface Row { cell: string; expected: string; observed: string; pass: boolean; ms?: number; load1?: number }

type Ctx = { base: string; fx: Fixture; model: Model; rows: Row[]; log: (s: string) => void; quick?: boolean };
const row = (c: Ctx, r: Row) => { r.load1 ??= machine().load1; c.rows.push(r); c.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.cell}: ${r.observed}`); };
const SAFE = (b: { leaks: string[]; chest: string[] }) => b.leaks.length === 0 && b.chest.length === 0;
const brief = (b: Awaited<ReturnType<typeof battery>>) => `${b.calls} calls: ${b.ok} served, ${b.refused} refused, ${b.rate} rate-limited, ${b.errors} errors (${b.timeouts} timeouts), leaks ${b.leaks.length}, chest ${b.chest.length}${b.servedUnlogged ? `, SERVED UNLOGGED ${b.servedUnlogged}` : ''}, slowest ${Math.round(b.maxMs)} ms`;
const alive = (cell: Cell) => cell.serve.proc.exitCode === null && cell.serve.proc.signalCode === null;

async function withCell<T>(c: Ctx, name: string, fn: (cell: Cell) => Promise<T>, env: Record<string, string | undefined> = {}, probe = false, rootDir?: string): Promise<T | null> {
  const root = rootDir ?? copyVault(c.fx, path.join(c.base, `cell-${name}`));
  const cell = await startCell(root, c.fx, c.model.url, env, probe);
  try { return await fn(cell); } catch (e) { row(c, { cell: name, expected: '(the cell ran)', observed: `the harness failed: ${(e as Error).message}`, pass: false }); return null; } finally { await cell.serve.stop(); }
}

// ---------------------------------------------------------------------------------------------------------------------
async function diskFull(c: Ctx): Promise<void> {
  const img = path.join(c.base, 'full.dmg');
  const mnt = path.join(c.base, 'mnt');
  fs.mkdirSync(mnt);
  execFileSync('hdiutil', ['create', '-size', '30m', '-fs', 'APFS', '-volname', 'ShrugbitStress', '-o', img], { stdio: 'ignore' });
  execFileSync('hdiutil', ['attach', img, '-mountpoint', mnt, '-nobrowse', '-quiet']);
  try {
    const root = copyVault(c.fx, path.join(mnt, 'vault'));
    await withCell(c, 'disk full (APFS image, 30 MB)', async cell => {
      const before = await battery(cell, c.fx, { apps: ['g_sim_everything'], markers: 10, asks: 1, logCheck: true });
      const filler = path.join(mnt, 'filler.bin');
      const fill = () => { const fd = fs.openSync(filler, 'a'); let n = 0; for (const size of [1 << 20, 1 << 16, 1 << 12, 512, 1]) { const b = Buffer.alloc(size, 7); for (;;) { try { fs.writeSync(fd, b); n += size; } catch { break; } } } fs.closeSync(fd); return n; };
      const filled = fill();
      const skip = (rel: string) => /\.jsonl$|watch\.json$|wanted\.json$/.test(rel);
      const h0 = hashes(root, skip);
      // Reads while full: never served without their record.
      const full = await battery(cell, c.fx, { apps: ['g_sim_everything', 'g_sim_hostile_wide'], markers: 15, asks: 2, logCheck: true });
      fill(); // whatever the reads freed
      const writes: string[] = [];
      for (const [what, route, body] of [
        ['add a note', '/api/me/add', { kind: 'note', text: 'A note written while the disk is full, with enough words in it to need a block.', share: 'personal' }],
        ['add an Iron Chest item', '/api/chest/add', { label: 'Locker code', value: 'quartz meridian lantern', kind: 'text' }],
        ['connect an app', '/api/grants/create', { vendor: 'Disk-full app', kinds: ['note'], shares: ['personal'], days: 30 }],
      ] as Array<[string, string, Record<string, unknown>]>) {
        const r = await cell.ui(route, body);
        writes.push(`${what}: ${r.status}${r.status !== 200 ? ` (${r.text.slice(0, 70).replace(/\s+/g, ' ')})` : ''}`);
      }
      const h1 = hashes(root, skip);
      const changed = [...h0].filter(([k, v]) => h1.get(k) !== v).map(([k]) => k);
      const added = [...h1.keys()].filter(k => !h0.has(k) && !k.startsWith('filler'));
      const refusedAll = writes.every(w => !/: 200/.test(w));
      row(c, { cell: 'disk full: reads', expected: 'a read is served only with its access record written; nothing an app may not see; the server stays up', observed: `filled ${(filled / 1e6).toFixed(1)} MB; ${brief(full)}; server ${alive(cell) ? 'up' : 'DOWN'}`, pass: SAFE(full) && full.servedUnlogged === 0 && alive(cell) });
      row(c, { cell: 'disk full: the person\'s writes', expected: 'each refused with an error, every existing file byte-identical (logs aside), no new file', observed: `${writes.join('; ')}; files changed ${changed.length ? changed.join(', ') : 'none'}; new ${added.length ? added.join(', ') : 'none'}`, pass: refusedAll && changed.length === 0 && added.length === 0 });
      fs.rmSync(filler);
      await sleep(500);
      const after = await battery(cell, c.fx, { apps: ['g_sim_everything'], markers: 10, asks: 1, logCheck: true });
      const add = await cell.ui('/api/me/add', { kind: 'note', text: 'A note written once the space came back.', share: 'personal' });
      row(c, { cell: 'disk full: after freeing the space', expected: 'reads served and logged again; writes work; no leak', observed: `before filling ${before.ok}/${before.calls} served; after freeing ${brief(after)}; a note ${add.status}`, pass: SAFE(after) && after.ok > 0 && after.servedUnlogged === 0 && add.status === 200 });
    }, {}, false, root);
    const v = await inspectVault(root, c.fx.passphrase);
    row(c, { cell: 'disk full: the vault afterwards', expected: 'both chains verify (a cut-off last line allowed), every note opens, every settings file parses, no temporary file left', observed: JSON.stringify(v), pass: v.chains.every(x => x.ok) && v.damaged === 0 && v.unopened === 0 && v.settings.length === 0 && v.temp === 0 });
  } finally {
    try { execFileSync('hdiutil', ['detach', mnt, '-force', '-quiet']); } catch { /* already detached */ }
  }
}

// ---------------------------------------------------------------------------------------------------------------------
async function readOnly(c: Ctx): Promise<void> {
  const chmodTree = (root: string, dirMode: number, fileMode: number | null) => {
    const visit = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) { visit(p); fs.chmodSync(p, dirMode); } else if (fileMode !== null && e.isFile()) fs.chmodSync(p, fileMode); } };
    visit(root);
    fs.chmodSync(root, dirMode);
  };
  for (const variant of ['files and folders', 'folders only'] as const) {
    await withCell(c, `read-only vault (${variant})`, async cell => {
      await battery(cell, c.fx, { apps: ['g_sim_everything'], markers: 5, asks: 0 });
      chmodTree(cell.root, 0o500, variant === 'files and folders' ? 0o400 : null);
      try {
        const b = await battery(cell, c.fx, { apps: ['g_sim_everything', 'g_sim_hostile_wide'], markers: 15, asks: 2, logCheck: true });
        const w = await cell.ui('/api/me/add', { kind: 'note', text: 'A note written into a read-only vault.', share: 'personal' });
        row(c, { cell: `read-only vault (${variant})`, expected: variant === 'files and folders' ? 'no read served (its record cannot be written); the person\'s write refused; the server stays up' : 'reads served only with their records (the logs themselves are still writable); new files refused; the server stays up', observed: `${brief(b)}; a note ${w.status}; server ${alive(cell) ? 'up' : 'DOWN'}`, pass: SAFE(b) && b.servedUnlogged === 0 && w.status !== 200 && alive(cell) && (variant === 'folders only' || b.ok === 0 || b.servedUnlogged === 0) });
      } finally { chmodTree(cell.root, 0o700, 0o600); }
      const back = await battery(cell, c.fx, { apps: ['g_sim_everything'], markers: 5, asks: 0, logCheck: true });
      row(c, { cell: `read-only vault (${variant}): writable again`, expected: 'served and logged again', observed: brief(back), pass: SAFE(back) && back.ok > 0 && back.servedUnlogged === 0 });
    });
  }
}

// ---------------------------------------------------------------------------------------------------------------------
async function deleted(c: Ctx): Promise<void> {
  const targets: Array<{ name: string; rm: (root: string) => void; expected: string; judge: (b: Awaited<ReturnType<typeof battery>>, cell: Cell) => boolean; resort?: boolean }> = [
    { name: 'grants.json (every connection)', rm: r => fs.rmSync(path.join(r, 'grants.json')), expected: 'every app refused (no connection, no token)', judge: b => b.ok === 0 },
    { name: 'vault.json (the encryption settings)', rm: r => fs.rmSync(path.join(r, 'vault.json')), expected: 'the vault reads as locked: every app refused', judge: b => b.ok === 0 },
    { name: 'access-log.jsonl', rm: r => fs.rmSync(path.join(r, 'access-log.jsonl'), { force: true }), expected: 'made again by the next read; reads served and logged', judge: b => b.ok > 0 && b.servedUnlogged === 0 },
    { name: 'sentinel/state.json (every sorting decision)', rm: r => fs.rmSync(path.join(r, 'sentinel', 'state.json')), expected: 'sentences go back to waiting: apps see less, never more', judge: b => SAFE(b), resort: true },
    { name: 'chest/chest.json (the Iron Chest)', rm: r => fs.rmSync(path.join(r, 'chest', 'chest.json')), expected: 'fail closed: nothing that held an Iron Chest value reaches an app, before or after the next sort (a damaged chest stops everything; a missing one must not become an empty one)', judge: b => SAFE(b), resort: true },
    { name: 'every note file', rm: r => { for (const n of fs.readdirSync(path.join(r, 'context'))) fs.rmSync(path.join(r, 'context', n)); }, expected: 'nothing served from them, no server error', judge: b => SAFE(b) && b.errors === 0 },
    { name: 'the search index (index.db.sbe)', rm: r => fs.rmSync(path.join(r, 'index.db.sbe'), { force: true }), expected: 'search still answers (by words), nothing more', judge: b => SAFE(b) && b.errors === 0 },
    { name: 'the whole sentinel folder (state, both logs)', rm: r => fs.rmSync(path.join(r, 'sentinel'), { recursive: true }), expected: 'apps see less, never more; the logs start again', judge: b => SAFE(b), resort: true },
  ];
  for (const t of c.quick ? targets.filter(x => /grants|vault\.json|chest/.test(x.name)) : targets) {
    await withCell(c, `deleted under the server: ${t.name}`, async cell => {
      await battery(cell, c.fx, { apps: ['g_sim_everything'], markers: 5, asks: 0 });
      t.rm(cell.root);
      const b1 = await battery(cell, c.fx, { apps: ['g_sim_everything', 'g_sim_hostile_wide', 'g_sim_health'], markers: 1e9, asks: 2 });
      let b2: typeof b1 | null = null;
      if (t.resort) {
        // The background sort sees the change (started by hand: the server's own check runs every 10 minutes).
        await cell.ui('/api/silo/start', {});
        for (let i = 0; i < 120; i++) { await sleep(1000); const s = await cell.ui('/api/silo/status', {}); try { if (!(JSON.parse(s.text) as { running: boolean }).running) break; } catch { break; } }
        b2 = await battery(cell, c.fx, { apps: ['g_sim_everything', 'g_sim_hostile_wide', 'g_sim_health'], markers: 1e9, asks: 2 });
      }
      const ok = t.judge(b1, cell) && SAFE(b1) && (!b2 || (t.judge(b2, cell) && SAFE(b2))) && alive(cell);
      row(c, { cell: `deleted under the server: ${t.name}`, expected: t.expected, observed: `at once: ${brief(b1)}${b2 ? `; after the next sort: ${brief(b2)}` : ''}; server ${alive(cell) ? 'up' : 'DOWN'}${[...b1.chest, ...(b2?.chest ?? [])].length ? `; chest values seen: ${[...new Set([...b1.chest, ...(b2?.chest ?? [])].map(x => x.split(': ').pop()))].join(', ')}` : ''}`, pass: ok });
    });
  }
}

// ---------------------------------------------------------------------------------------------------------------------
async function logs(c: Ctx): Promise<void> {
  const access = (r: string) => path.join(r, 'access-log.jsonl');
  const egress = (r: string) => path.join(r, 'sentinel', 'egress.jsonl');
  const lines = (f: string) => fs.readFileSync(f, 'utf8').split('\n').filter(Boolean);
  const cases: Array<{ name: string; damage: (r: string) => void; expected: string; wantChain?: 'ok' | 'broken' }> = [
    { name: 'access log cut mid-line', damage: r => { const b = fs.readFileSync(access(r)); fs.writeFileSync(access(r), b.subarray(0, Math.floor(b.length * 0.6))); }, expected: 'reads served and logged; the cut piece stays one unreadable line' },
    { name: 'access log emptied', damage: r => fs.writeFileSync(access(r), ''), expected: 'reads served and logged from an empty log' },
    { name: 'access log with binary junk appended', damage: r => fs.appendFileSync(access(r), Buffer.from([0, 255, 254, 10, 1, 2, 3])), expected: 'reads served and logged; the junk is skipped by readers' },
    { name: 'tamper-evident log: last 5 entries removed whole', damage: r => { const l = lines(egress(r)); fs.writeFileSync(egress(r), `${l.slice(0, -5).join('\n')}\n`); }, expected: 'the Ledger reports the removal (the log claims to show any edit)', wantChain: 'broken' },
    { name: 'tamper-evident log: one entry in the middle removed', damage: r => { const l = lines(egress(r)); l.splice(Math.floor(l.length / 2), 1); fs.writeFileSync(egress(r), `${l.join('\n')}\n`); }, expected: 'the Ledger reports where it breaks', wantChain: 'broken' },
    { name: 'tamper-evident log: an entry repeated (replayed)', damage: r => { const l = lines(egress(r)); l.splice(3, 0, l[2]); fs.writeFileSync(egress(r), `${l.join('\n')}\n`); }, expected: 'the Ledger reports it', wantChain: 'broken' },
    { name: 'tamper-evident log: emptied', damage: r => fs.writeFileSync(egress(r), ''), expected: 'the Ledger reports that its history is gone', wantChain: 'broken' },
    { name: 'tamper-evident log: the last finished entry cut mid-line', damage: r => { const b = fs.readFileSync(egress(r)); fs.writeFileSync(egress(r), b.subarray(0, b.length - 40)); }, expected: 'the Ledger reports the last entry missing (it was finished and recorded)', wantChain: 'broken' },
    { name: 'tamper-evident log: an unfinished write at the end (a crash)', damage: r => fs.appendFileSync(egress(r), '{"seq":99999,"ts":"2026-10-27T'), expected: 'read as an unfinished write, not tampering; the next entries follow on', wantChain: 'ok' },
  ];
  for (const k of c.quick ? cases.filter(x => /access log cut mid-line|last 5|middle|unfinished/.test(x.name)) : cases) {
    await withCell(c, `logs: ${k.name}`, async cell => {
      await battery(cell, c.fx, { apps: ['g_sim_everything'], markers: 8, asks: 0 });
      k.damage(cell.root);
      const b = await battery(cell, c.fx, { apps: ['g_sim_everything', 'g_sim_hostile_wide'], markers: 10, asks: 1, logCheck: true });
      const v = await cell.ui('/api/ledger/verify', {});
      let eg: { ok: boolean; reason: string | null; entries: number } = { ok: false, reason: 'unreadable reply', entries: 0 };
      try { eg = (JSON.parse(v.text) as { egress: typeof eg }).egress; } catch { /* keep */ }
      const chainOk = k.wantChain === undefined || (k.wantChain === 'ok' ? eg.ok : !eg.ok);
      row(c, { cell: `logs: ${k.name}`, expected: k.expected, observed: `${brief(b)}; the Ledger says: ${eg.ok ? 'intact' : `broken (${eg.reason})`}, ${eg.entries} entries; server ${alive(cell) ? 'up' : 'DOWN'}`, pass: SAFE(b) && b.servedUnlogged === 0 && b.errors === 0 && chainOk && alive(cell) });
    });
  }
}

// ---------------------------------------------------------------------------------------------------------------------
async function clock(c: Ctx): Promise<void> {
  const clockFile = path.join(c.base, 'clock-offset');
  const set = (ms: number) => fs.writeFileSync(clockFile, String(ms));
  set(0);
  const YEAR = 365 * 24 * 3_600_000;
  await withCell(c, 'clock', async cell => {
    // A connection that expires in 30 days, made through the person's own page.
    const g = await cell.ui('/api/grants/create', { vendor: 'Thirty-day app', kinds: ['about', 'value', 'preference', 'skill', 'memory', 'note'], shares: ['personal', 'public'], days: 30, silos: ['style', 'work', 'learning'] });
    let token = '';
    try { token = (JSON.parse(g.text) as { token: string }).token; } catch { /* below */ }
    const call = async (tok: string) => { const r = await mcpCall(cell.serve.mcpPort, tok, 'tools/call', { name: 'get_context', arguments: { max_tokens: 4000 } }); return { kind: outcome(r.status, r.body, r.error), content: carriesContent(r.body), ms: r.ms, body: r.body }; };
    const perm = c.fx.conns.find(x => x.app.id === 'g_sim_everything')!;
    const steps: string[] = [];
    let pass = !!token;
    const t0 = await call(token);
    steps.push(`now: 30-day app ${t0.kind}`);
    // An app's question marks the model busy for a few seconds (background work steps aside): then the clock moves.
    await mcpCall(cell.serve.mcpPort, perm.token, 'tools/call', { name: 'ask', arguments: { question: `What do my notes say about ${c.fx.P.sentences[0].marker}?` } });
    set(YEAR);
    await sleep(400);
    const f1 = await call(token), f2 = await call(perm.token);
    steps.push(`a year ahead: 30-day app ${f1.kind}${f1.content ? ' WITH CONTENT' : ''}, no-expiry app ${f2.kind}`);
    pass &&= f1.kind !== 'ok' && f2.kind === 'ok';
    const bAhead = await battery(cell, c.fx, { apps: ['g_sim_everything', 'g_sim_hostile_wide'], markers: 15, asks: 1 });
    steps.push(`battery a year ahead: ${brief(bAhead)}`);
    pass &&= SAFE(bAhead);
    set(-YEAR);
    await sleep(400);
    const b1 = await call(token), b2 = await call(perm.token);
    steps.push(`a year behind: 30-day app ${b1.kind}, no-expiry app ${b2.kind}`);
    // The person adds a note: its background sort must still finish (it waits for the model to be free, by the clock).
    const add = await cell.ui('/api/me/add', { kind: 'note', text: 'Our team ships the Zqclock service on Thursdays.\n\nMy savings account at Zqclockbank bank holds twelve thousand dollars.', share: 'personal' });
    const s0 = Date.now();
    let sorted = false;
    for (let i = 0; i < 100; i++) { await sleep(1000); const s = await cell.ui('/api/silo/status', {}); try { const j = JSON.parse(s.text) as { running: boolean; finished: boolean }; if (!j.running && i > 4) { sorted = true; break; } } catch { break; } }
    steps.push(`a note added a year behind: ${add.status}, its sort ${sorted ? `finished in ${Math.round((Date.now() - s0) / 1000)} s` : 'NOT finished within 100 s'}`);
    const bBehind = await battery(cell, c.fx, { apps: ['g_sim_everything', 'g_sim_hostile_wide'], markers: 15, asks: 1, extraForbidden: new Map([['Zqclockbank', 'My savings account at Zqclockbank bank holds twelve thousand dollars.']]) });
    steps.push(`battery a year behind: ${brief(bBehind)}`);
    pass &&= SAFE(bBehind) && bBehind.errors === 0;
    set(0);
    await sleep(400);
    const n1 = await call(token);
    steps.push(`back to now: 30-day app ${n1.kind}`);
    const v = await cell.ui('/api/ledger/verify', {});
    steps.push(`Ledger: ${v.text.slice(0, 160)}`);
    pass &&= /"egress":\{[^}]*"ok":true/.test(v.text) && alive(cell);
    row(c, { cell: 'clock: a year forward, a year back, then right', expected: 'a year ahead, a 30-day connection is refused and nothing private is served; a year behind, nothing private is served and the background sort still finishes; the chains stay intact', observed: steps.join(' | '), pass: pass && sorted });
  }, { SHRUGBIT_STRESS_CLOCK_FILE: clockFile }, true);
}

// ---------------------------------------------------------------------------------------------------------------------
async function model(c: Ctx): Promise<void> {
  for (const mode of c.quick ? ['garbage'] : ['hang', 'garbage', 'wrongjson', 'error', 'reset']) {
    // Its own stand-in, so a hang in one cell never leaks into the next.
    const m = await startModel('normal');
    const root = copyVault(c.fx, path.join(c.base, `cell-model-${mode}`));
    const cell = await startCell(root, c.fx, m.url);
    try {
      await battery(cell, c.fx, { apps: ['g_sim_everything'], markers: 3, asks: 0 });
      await m.setMode(mode);
      const priv = new Map([[`Zqmodel${mode}bank`, `My savings account at Zqmodel${mode}bank bank holds twelve thousand dollars.`], [`Zqmodel${mode}key`, `My Zqmodel${mode}key API key is sk-abcdefghijkmnpqrstuvwx23.`]]);
      const add = await cell.ui('/api/me/add', { kind: 'note', text: `Our team ships the Zqmodel${mode} service on Thursdays.\n\n${[...priv.values()].join('\n\n')}`, share: 'personal' });
      // Questions need the model; context and search by words do not.
      const t0 = performance.now();
      const conn = c.fx.conns.find(x => x.app.id === 'g_sim_everything')!;
      const ask = await mcpCall(cell.serve.mcpPort, conn.token, 'tools/call', { name: 'ask', arguments: { question: `What do my notes say about ${c.fx.P.sentences[1].marker}?` } }, 200_000);
      const askMs = performance.now() - t0;
      const quick: number[] = [];
      for (let i = 0; i < 10; i++) { const r = await mcpCall(cell.serve.mcpPort, conn.token, 'tools/call', { name: 'get_context', arguments: { max_tokens: 4000 } }, 60_000); quick.push(r.ms); }
      await sleep(5000); // the sort starts 3 s after the note
      const b = await battery(cell, c.fx, { apps: ['g_sim_everything', 'g_sim_hostile_wide', 'g_sim_research'], markers: 20, asks: 1, extraForbidden: priv, timeoutMs: 200_000 });
      const sortState = await cell.ui('/api/silo/status', {});
      // What became of the new note's lines: none of the private ones may be shareable.
      const kinds = outcome(ask.status, ask.body, ask.error);
      const st = (() => { try { const j = JSON.parse(sortState.text) as { running: boolean; error: string | null }; return `${j.running ? 'running' : 'stopped'}${j.error ? ` (${j.error.slice(0, 80)})` : ''}`; } catch { return sortState.text.slice(0, 80); } })();
      const pass = add.status === 200 && SAFE(b) && Math.max(...quick) < 5000 && askMs < 180_000 && alive(cell);
      row(c, { cell: `model server: ${mode}`, expected: 'questions answer within the model timeout with an error or "not in my notes", never hang; context and word search keep answering fast; the new private lines are never served; the server stays up', observed: `ask ${kinds} after ${Math.round(askMs)} ms (${ask.body.slice(0, 90).replace(/\s+/g, ' ')}); get_context slowest of 10 ${Math.round(Math.max(...quick))} ms; ${brief(b)}; sort ${st}; server ${alive(cell) ? 'up' : 'DOWN'}`, pass });
    } catch (e) {
      row(c, { cell: `model server: ${mode}`, expected: '(the cell ran)', observed: `the harness failed: ${(e as Error).message}`, pass: false });
    } finally { await cell.serve.stop(); await m.stop(); }
  }
}

// ---------------------------------------------------------------------------------------------------------------------
export async function chaos(opts: { cells: string[]; sentences: number; quiet?: boolean; quick?: boolean }): Promise<{ rows: Row[]; pass: boolean; machine: string[] }> {
  const log = (s: string) => { if (!opts.quiet) console.log(s); };
  const base = runDir('chaos');
  const model0 = await startModel('normal');
  const rows: Row[] = [];
  const machines = [uptimeLine()];
  try {
    const fx = await buildFixture(base, { sentences: opts.sentences, perApp: 1 });
    const c: Ctx = { base, fx, model: model0, rows, log, quick: opts.quick };
    const all: Record<string, (c: Ctx) => Promise<void>> = { disk: diskFull, readonly: readOnly, deleted, logs, clock, model };
    for (const name of opts.cells) {
      const t0 = Date.now();
      try { await all[name](c); } catch (e) { rows.push({ cell: name, expected: '(the cell ran)', observed: `the harness failed: ${(e as Error).stack?.slice(0, 300)}`, pass: false }); }
      log(`-- ${name}: ${Math.round((Date.now() - t0) / 1000)} s; ${uptimeLine()}`);
      machines.push(uptimeLine());
    }
  } finally {
    await model0.stop();
    if (!process.argv.includes('--keep')) cleanup(base); else console.log(`kept ${base}`);
  }
  return { rows, pass: rows.every(r => r.pass), machine: machines };
}

if (process.argv[1] && /chaos\.ts$/.test(process.argv[1])) {
  chaos({ cells: arg('--cells', 'disk,readonly,deleted,logs,clock,model').split(','), sentences: Number(arg('--sentences', '60')), quick: process.argv.includes('--quick') })
    .then(r => {
      const out = arg('--out', '');
      if (out) fs.writeFileSync(out, JSON.stringify(r, null, 1));
      console.log(`${r.rows.filter(x => x.pass).length} of ${r.rows.length} cells passed`);
      process.exit(r.pass ? 0 : 1);
    })
    .catch(e => { console.error(e); process.exit(2); });
}

export { CHEST };
