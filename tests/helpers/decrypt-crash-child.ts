// Child process for tests/decrypt-crash-every-step.test.ts: made-up data only, a vault under the test's temporary folder.
// Modes: seed <root>, decrypt <root>, encrypt <root>, check <root>. Prints one JSON line for the test to read.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { encryptVault, decryptVault, registerRoot, unlock, lock, vaultStatus, writeFileAtomic } from '../../src/secure/vault-fs.js';
import { sqliteSnapshot } from '../../src/understand/store.js';
import { addItem, listContext } from '../../src/context/vault.js';
import { addChestItem, listChest } from '../../src/chest/chest.js';
import { createGrant, authenticate } from '../../src/connect/grants.js';
import { appendAccess, readAccess } from '../../src/connect/ledger.js';
import { appendChained, readChain } from '../../src/sentinel/chain.js';
import { loadState, recordUser, sentinelPaths, spanKey } from '../../src/sentinel/state.js';

const PP = 'correct horse battery staple';
const MARK = 'Quokkaberry';
const CHEST = 'QZ55443322';
const [mode, root] = process.argv.slice(2);
const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
// Files on disk holding the made-up secrets in plain form (vault.json and the test's token file are outside the question).
const plainOnDisk = () => walk(root).filter(f => path.basename(f) !== 'vault.json').filter(f => { const b = fs.readFileSync(f).toString('latin1'); return b.includes(MARK) || b.includes(CHEST); }).map(f => path.relative(root, f));
const sbeOnDisk = () => walk(root).filter(f => f.endsWith('.sbe')).map(f => path.relative(root, f));
const restoreDb = (f: string, d: Buffer) => writeFileAtomic(f, d);
const out = (o: unknown) => console.log(`RESULT ${JSON.stringify(o)}`);

// Pid reuse made genuine (2026-11-28): the process records SHRUGBIT_TEST_FAKE_PID as its pid in the signed step record, as if a later,
// different process held the pid of the writer that died. Its own start time stays real, so the recorded start never matches the
// live process that owns the pid. kill is mapped back to the real pid so a crash point still ends this child and nothing else.
if (process.env.SHRUGBIT_TEST_FAKE_PID && mode === 'decrypt') {
  const fake = Number(process.env.SHRUGBIT_TEST_FAKE_PID), real = process.pid, realKill = process.kill.bind(process);
  Object.defineProperty(process, 'pid', { value: fake, configurable: true });
  process.kill = ((pid: number, sig?: string | number) => realKill(pid === fake ? real : pid, sig)) as typeof process.kill;
}

function snapshot() {
  const st = loadState(root);
  return {
    notes: listContext(root).length,
    access: readAccess(root).length,
    egress: readChain(sentinelPaths(root).egress).entries.length,
    decisions: createHash('sha256').update(JSON.stringify(st.state)).digest('hex'),
    damaged: st.damaged,
    chest: listChest(root).map(i => i.value).includes(CHEST),
    auth: !!authenticate(fs.readFileSync(`${root}.token`, 'utf8'), root),
  };
}

if (mode === 'seed') {
  registerRoot(root);
  encryptVault(root, { keychain: false, passphrase: PP, snapshot: sqliteSnapshot });
  const ids: string[] = [];
  for (let i = 0; i < 4; i++) ids.push(addItem({ kind: 'note', text: `${MARK} note ${i} meets on Tuesdays.`, share: 'personal', title: `Club ${i}` }, root).id);
  for (let i = 0; i < 4; i++) recordUser(root, ids[i], spanKey(ids[i], `${MARK} note ${i} meets on Tuesdays.`), { hold: true });
  addChestItem({ label: 'Passport', kind: 'id', value: CHEST }, root);
  const { token } = createGrant({ vendor: 'Notes App', kinds: ['note'], shares: ['personal'] }, root);
  fs.writeFileSync(`${root}.token`, token);
  for (let i = 0; i < 5; i++) appendAccess({ grantId: null, vendor: 'Notes App', surface: 'mcp-http', action: 'fetch', ids: [`${MARK}-${i}`], bytes: 1, outcome: 'ok' }, root);
  for (let i = 0; i < 3; i++) appendChained(sentinelPaths(root).egress, 'test', { i, w: MARK });
  out({ snap: snapshot(), plain: plainOnDisk() });
}
if (mode === 'decrypt') { registerRoot(root); unlock(root, PP); out({ r: decryptVault(root, { restoreDb }) }); }
if (mode === 'encrypt') { registerRoot(root); out({ r: encryptVault(root, { keychain: false, passphrase: PP, snapshot: sqliteSnapshot }).files }); }
// A second window (2026-11-26 presence test): opens the vault and saves Iron Chest values back to back for HOLD_MS, then reports.
if (mode === 'hold') {
  registerRoot(root); unlock(root, PP);
  console.log('READY');
  const until = Date.now() + Number(process.env.HOLD_MS ?? 4000);
  let saved = 0; let refused = 0; const values: string[] = [];
  while (Date.now() < until) {
    // The chest holds 200 items (chest.ts): a fast machine fills it inside the hold. Stay open, stop adding.
    if (saved + refused >= 150) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25); continue; }
    const value = `QH${String(100000 + saved + refused)}`;
    try { addChestItem({ label: `held ${value}`, kind: 'account', value }, root); saved++; values.push(value); } catch { refused++; }
  }
  out({ saved, refused, values });
}
// One change to vault.json by another window (an Iron Chest save), then exit (2026-12-03, the unlock-during-a-write test).
if (mode === 'add-one') { registerRoot(root); unlock(root, PP); addChestItem({ label: 'between', kind: 'account', value: `QB${process.env.ADD_N ?? '700001'}` }, root); out({ ok: true }); }
if (mode === 'check') {
  registerRoot(root);
  const s0 = vaultStatus(root);
  const atStart = { encrypted: s0.encrypted, state: s0.state, plain: plainOnDisk(), sbe: sbeOnDisk() };
  let unlocked: unknown = null;
  try { unlocked = unlock(root, PP); } catch (e) { unlocked = `throws ${(e as Error).message.slice(0, 200)}`; }
  const s1 = vaultStatus(root);
  const afterUnlock = { encrypted: s1.encrypted, state: s1.state, plain: plainOnDisk(), sbe: sbeOnDisk(), snap: snapshot() };
  lock(root);
  const s2 = vaultStatus(root);
  const afterLock = { encrypted: s2.encrypted, state: s2.state, plain: plainOnDisk() };
  registerRoot(root); unlock(root, PP);
  let retry: unknown = 'already plain';
  if (vaultStatus(root).encrypted) { try { retry = decryptVault(root, { restoreDb }); } catch (e) { retry = `throws ${(e as Error).message.slice(0, 200)}`; } }
  const s3 = vaultStatus(root);
  const afterRetry = { encrypted: s3.encrypted, state: s3.state, sbe: sbeOnDisk(), snap: snapshot(), retry };
  out({ atStart, unlocked, afterUnlock, afterLock, afterRetry });
}
