// Child process for tests/rekey-downgrade-2026-11-28.test.ts: made-up data only, a vault under the test's temporary folder.
// Modes: seed <root> (an encrypted vault made into a genuine vault from before signatures: every file and line sealed without the
// "signed since" mark, the record unsigned, no sealed copy), unlock <root> (the passphrase opening that signs it and seals again),
// check <root> (a fresh start: opens, counts, then tries the referee's strip on a copy). Prints one JSON line for the test to read.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { encryptVault, forgetRoot, registerRoot, unlock, vaultStatus } from '../../src/secure/vault-fs.js';
import { deriveKeys, isSealed, openFileMarked, openLineMarked, sealFileUnmarked, sealLineUnmarked, unwrapDataKey, LINE_PREFIX, type VaultKeys } from '../../src/secure/crypto.js';
import { sqliteSnapshot } from '../../src/understand/store.js';
import { addItem, listContext } from '../../src/context/vault.js';
import { addChestItem, listChest } from '../../src/chest/chest.js';
import { appendAccess, readAccess } from '../../src/connect/ledger.js';
import { loadState, recordUser, spanKey } from '../../src/sentinel/state.js';

const PP = 'correct horse battery staple';
const MARK = 'Quokkaberry';
const CHEST = 'QZ55443322';
const [mode, root] = process.argv.slice(2);
const out = (o: unknown) => console.log(`RESULT ${JSON.stringify(o)}`);
const META = () => path.join(root, 'vault.json');
const COPY = (r = root) => path.join(r, 'sentinel', 'vault-meta.json');
const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
const keysFor = (r: string): { keys: VaultKeys; id: string } => {
  const m = JSON.parse(fs.readFileSync(path.join(r, 'vault.json'), 'utf8'));
  const dk = unwrapDataKey(m.wraps, m.id, PP);
  if (!dk) throw new Error('passphrase does not open the record');
  return { keys: deriveKeys(dk, m.id), id: m.id };
};
/** Sealed files and lines by form: marked (signed since), unmarked (older), and how many open neither way. */
function forms(r: string) {
  const { keys, id } = keysFor(r);
  const c = { marked: 0, unmarked: 0, bad: 0 };
  for (const f of walk(r)) {
    const rel = path.relative(r, f).split(path.sep).join('/');
    if (rel === 'vault.json' || rel === 'sentinel/vault-meta.json' || rel.includes('.tmp-')) continue;
    const raw = fs.readFileSync(f);
    if (f.endsWith('.jsonl')) {
      for (const l of raw.toString('utf8').split('\n')) if (l.startsWith(LINE_PREFIX)) { const o = openLineMarked(keys, id, rel, l); if (!o) c.bad++; else if (o.signed) c.marked++; else c.unmarked++; }
    } else if (isSealed(raw)) { const o = openFileMarked(keys, id, rel, raw); if (!o) c.bad++; else if (o.signed) c.marked++; else c.unmarked++; }
  }
  return c;
}
function snapshot() {
  const st = loadState(root);
  return {
    notes: listContext(root).length,
    access: readAccess(root).length,
    decisions: createHash('sha256').update(JSON.stringify(st.state)).digest('hex'),
    damaged: st.damaged,
    chest: listChest(root).map(i => i.value).includes(CHEST),
  };
}

if (mode === 'seed') {
  registerRoot(root);
  encryptVault(root, { keychain: false, passphrase: PP, snapshot: sqliteSnapshot });
  const ids: string[] = [];
  for (let i = 0; i < 3; i++) ids.push(addItem({ kind: 'note', text: `${MARK} note ${i} meets on Tuesdays.`, share: 'personal', title: `Club ${i}` }, root).id);
  for (let i = 0; i < 3; i++) recordUser(root, ids[i], spanKey(ids[i], `${MARK} note ${i} meets on Tuesdays.`), { hold: true });
  addChestItem({ label: 'Passport', kind: 'id', value: CHEST }, root);
  for (let i = 0; i < 4; i++) appendAccess({ grantId: null, vendor: 'Notes App', surface: 'mcp-http', action: 'fetch', ids: [`${MARK}-${i}`], bytes: 1, outcome: 'ok' }, root);
  const snap = snapshot();
  forgetRoot(root);
  // Into the form of a vault encrypted before 2026-11-28.
  const { keys, id } = keysFor(root);
  for (const f of walk(root)) {
    const rel = path.relative(root, f).split(path.sep).join('/');
    if (rel === 'vault.json' || rel === 'sentinel/vault-meta.json') continue;
    const raw = fs.readFileSync(f);
    if (f.endsWith('.jsonl')) {
      fs.writeFileSync(f, raw.toString('utf8').split('\n').map(l => { if (!l.startsWith(LINE_PREFIX)) return l; const o = openLineMarked(keys, id, rel, l)!; return sealLineUnmarked(keys, id, rel, o.line); }).join('\n'));
    } else if (isSealed(raw)) fs.writeFileSync(f, sealFileUnmarked(keys, id, rel, openFileMarked(keys, id, rel, raw)!.plain));
  }
  const { mac: _m, signedSeals: _s, ...unsigned } = JSON.parse(fs.readFileSync(META(), 'utf8'));
  fs.writeFileSync(META(), JSON.stringify(unsigned, null, 2) + '\n');
  fs.rmSync(COPY());
  out({ snap, forms: forms(root) });
}

if (mode === 'unlock') {
  const ok = unlock(root, PP);
  out({ ok, status: vaultStatus(root) });
}

if (mode === 'check') {
  const m = JSON.parse(fs.readFileSync(META(), 'utf8'));
  const atCrash = { signed: typeof m.mac === 'string', signedSeals: m.signedSeals === true, forms: forms(root) };
  let unlocked: unknown;
  try { unlocked = unlock(root, PP); } catch (e) { unlocked = `threw: ${(e as Error).message.slice(0, 120)}`; }
  const snap = unlocked === true ? snapshot() : null;
  const m2 = JSON.parse(fs.readFileSync(META(), 'utf8'));
  const after = { signed: typeof m2.mac === 'string', signedSeals: m2.signedSeals === true, forms: forms(root) };
  forgetRoot(root);
  // The referee's strip on a copy of the vault as it now is: signature, signedSeals and sealed copy removed.
  const copy = `${root}-strip`;
  fs.cpSync(root, copy, { recursive: true });
  const { mac: _m, signedSeals: _s, ...unsigned } = m2;
  fs.writeFileSync(path.join(copy, 'vault.json'), JSON.stringify(unsigned, null, 2) + '\n');
  fs.rmSync(COPY(copy), { force: true });
  let strip: unknown;
  try { strip = unlock(copy, PP); } catch (e) { strip = `threw: ${(e as Error).message.slice(0, 160)}`; }
  const stripStatus = vaultStatus(copy);
  forgetRoot(copy);
  fs.rmSync(copy, { recursive: true, force: true });
  out({ atCrash, unlocked, snap, after, strip, stripStatus });
}
