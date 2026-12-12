// A restore never loosens anything the person tightened after the backup was taken. A backup is a copy from the past: restored as it was, it revived a connection the person had ended (its old token
// worked again) and re-approved a Guard address the person had taken back. Each protection a backup carries now comes back as the
// stricter of the backup and the vault the person uses now (`current`, the vault in the home folder for `shrugbit restore`); with no
// current vault the backup applies, but every connection comes back paused; a connection on this computer's own list of ended
// connections always comes back ended. One test per protection; each fails on the code before this fix.
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { encryptVault, forgetRoot, lock, readTextIfExists, registerRoot, writeText } from '../src/secure/vault-fs.js';
import { addItem } from '../src/context/vault.js';
import { addChestItem, deleteChestItem, listChest, setChestAsk } from '../src/chest/chest.js';
import { closeAreas, closedAreas } from '../src/context/closed.js';
import { authenticate, createGrant, grantActive, loadGrants, pauseAllAtNextOpening, pauseAllGrants, resumeGrants, revokeGrant, updateGrantScope } from '../src/connect/grants.js';
import { approveHeld, approvalsFor, approvedForSend, everywhereList, recordHold, removeApproval, approveDestination, setGuardPerTool, guardPerTool, approvedFor, listId } from '../src/guard/destinations.js';
import { forgetDecisions, loadState, recordModel, recordUser, spanKey } from '../src/sentinel/state.js';
import { SUBS } from '../src/context/silo.js';
import { addSlot, loadStandby, removeSlot, saveStandby } from '../src/standby/sync.js';
import { addProfileLines, approvedProfile, removeProfileFile } from '../src/profile/store.js';
import { makeBackup, restoreBackup } from '../src/vault/backup.js';
import { notesForGrant, saveAppNote } from '../src/profile/app-notes.js';
import { countRead, probeHolds } from '../src/connect/probe.js';
import { countCandidates, guessingServers } from '../src/guard/guesses.js';

const FAST = { t: 1, m: 8192, p: 1 };
const PASS = 'sample backup words for a restore test';
const VAULT = 'sample vault words, long enough';
const made: string[] = [];
const tmp = (tag: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), `sb-restore-strict-${tag}-`)); made.push(d); return d; };
afterEach(() => { for (const d of made.splice(0)) { forgetRoot(d); fs.rmSync(d, { recursive: true, force: true }); } });

/** A vault with one note; encrypted when asked (the Iron Chest needs it). */
function vault(tag: string, encrypted = false): string {
  const root = path.join(tmp(tag), 'vault');
  fs.mkdirSync(root, { recursive: true });
  registerRoot(root);
  if (encrypted) encryptVault(root, { keychain: false, passphrase: VAULT, snapshot: () => null });
  addItem({ kind: 'note', text: 'A sample note about a sample person.', share: 'personal', title: 'Sample note' }, root);
  return root;
}
const target = (tag: string) => path.join(tmp(tag), 'restored');
const strict = (r: unknown) => (r as { strict?: { current: string; paused: string[]; ended: string[]; tightened: string[]; mayLoosen: string[] } }).strict;
const grant = (vendor: string, root: string, extra: Record<string, unknown> = {}) => createGrant({ vendor, kinds: ['note', 'about', 'preference'], shares: ['personal'], ...extra } as never, root);
const byId = (root: string, id: string) => loadGrants(root).find(g => g.id === id);

describe('R2-RESTORE-1: connections (revoked, paused, ended, narrowed)', () => {
  it('the repro: an app revoked after a backup with connections stays revoked, and its old token is refused (compared with the vault in use)', () => {
    const root = vault('r1');
    const A = grant('App A', root); const B = grant('App B', root);
    const { blob } = makeBackup(root, PASS, { kdf: FAST, withConnections: true });
    revokeGrant(A.grant.id, root);
    const to = target('r1');
    const r = restoreBackup(blob, PASS, to, { current: root });
    expect(grantActive(byId(to, A.grant.id)!)).toBe(false);
    expect(byId(to, A.grant.id)!.revoked).toBeTruthy();
    expect(authenticate(A.token, to)).toBeNull();
    // Not over-blocked: B, live in both, is live after the restore.
    expect(authenticate(B.token, to)?.id).toBe(B.grant.id);
    expect(strict(r)?.ended).toContain('App A');
  });

  it('on a computer with no vault to compare (the harness path): the revoked app stays ended (this computer\'s list), every other one comes back paused until one tap', () => {
    const root = vault('r1b');
    const A = grant('App A', root); const B = grant('App B', root);
    const { blob } = makeBackup(root, PASS, { kdf: FAST, withConnections: true });
    revokeGrant(A.grant.id, root);
    const to = target('r1b');
    const r = restoreBackup(blob, PASS, to, { current: null });
    expect(byId(to, A.grant.id)!.revoked).toBeTruthy();
    expect(authenticate(A.token, to)).toBeNull();
    expect(byId(to, B.grant.id)!.paused).toBeTruthy();
    expect(authenticate(B.token, to)).toBeNull();
    expect(strict(r)?.paused).toEqual(['App B']);
    // One tap lets B back in; A stays ended.
    expect(resumeGrants('all', to)).toBe(1);
    expect(authenticate(B.token, to)?.id).toBe(B.grant.id);
    expect(authenticate(A.token, to)).toBeNull();
  });

  it('a fresh computer (another computer\'s empty list of ended connections): every connection comes back paused, the revoked one included, never active', () => {
    const root = vault('r1c');
    const A = grant('App A', root);
    const { blob } = makeBackup(root, PASS, { kdf: FAST, withConnections: true });
    revokeGrant(A.grant.id, root);
    const saved = process.env.SHRUGBIT_REVOKED_FILE;
    process.env.SHRUGBIT_REVOKED_FILE = path.join(tmp('elsewhere'), 'revoked.jsonl');
    try {
      const to = target('r1c');
      restoreBackup(blob, PASS, to, { current: null });
      expect(byId(to, A.grant.id)!.paused).toBeTruthy();
      expect(authenticate(A.token, to)).toBeNull();
    } finally { process.env.SHRUGBIT_REVOKED_FILE = saved; }
  });

  it('a revoked token stays revoked on this computer even when a vault\'s own list says otherwise (the record a restore cannot remove)', () => {
    const root = vault('r1d');
    const A = grant('App A', root);
    const before = readTextIfExists(path.join(root, 'grants.json'))!;
    revokeGrant(A.grant.id, root);
    expect(authenticate(A.token, root)).toBeNull();
    // The old list put back by hand (a sync tool, a copy from the past): the app is still refused.
    writeText(path.join(root, 'grants.json'), before);
    expect(grantActive(byId(root, A.grant.id)!)).toBe(true);
    expect(authenticate(A.token, root)).toBeNull();
  });

  it('a connection paused after the backup comes back paused', () => {
    const root = vault('paused');
    const A = grant('App A', root);
    const { blob } = makeBackup(root, PASS, { kdf: FAST, withConnections: true });
    pauseAllGrants(root);
    const to = target('paused');
    restoreBackup(blob, PASS, to, { current: root });
    expect(byId(to, A.grant.id)!.paused).toBeTruthy();
    expect(authenticate(A.token, to)).toBeNull();
  });

  it('a connection narrowed after the backup comes back narrowed (areas)', () => {
    const root = vault('narrow');
    const A = grant('App A', root, { silos: ['work', 'shopping'] });
    const { blob } = makeBackup(root, PASS, { kdf: FAST, withConnections: true });
    updateGrantScope(A.grant.id, { silos: ['work'] }, root);
    const to = target('narrow');
    const r = restoreBackup(blob, PASS, to, { current: root });
    expect(byId(to, A.grant.id)!.scope.silos).toEqual(['work']);
    expect(strict(r)?.tightened.join(' ')).toMatch(/App A: narrowed/);
  });

  it('a stop pressed while the vault in use was closed (panic, "Lock everything") pauses every restored connection', () => {
    const root = vault('panic');
    const A = grant('App A', root);
    const { blob } = makeBackup(root, PASS, { kdf: FAST, withConnections: true });
    pauseAllAtNextOpening(root);
    const to = target('panic');
    restoreBackup(blob, PASS, to, { current: root });
    expect(byId(to, A.grant.id)!.paused).toBeTruthy();
    expect(authenticate(A.token, to)).toBeNull();
  });
});

describe('R2-RESTORE-2: Guard approvals and refusals', () => {
  const ADDR = 'stranger@sample.example';
  const dest = { kind: 'email', value: ADDR } as never;
  it('the repro: an address taken back after a default backup stays taken back', () => {
    const root = vault('r2');
    recordHold(root, { at: new Date().toISOString(), server: 'mail', tool: 'send', destinations: [ADDR] });
    approveHeld(root, 'mail', ADDR, { everywhere: true });
    expect(approvedForSend(approvalsFor(root, 'mail'), dest)).toBe(true);
    const { blob } = makeBackup(root, PASS, { kdf: FAST });
    const entry = everywhereList(root).destinations.find(e => e.includes('sample.example'))!;
    expect(removeApproval(root, 'everywhere', entry)).toBe(true);
    const to = target('r2');
    const r = restoreBackup(blob, PASS, to, { current: root });
    expect(approvedForSend(approvalsFor(to, 'mail'), dest)).toBe(false);
    expect(strict(r)?.tightened.join(' ')).toMatch(/Guard: 1 approved address for every tool was taken back/);
  });

  it('a per-tool approval taken back, and "keep approvals per tool" turned on after the backup, both stay', () => {
    const root = vault('r2b');
    approveDestination(root, 'mail', ADDR);
    approveDestination(root, 'mail', 'friend@sample.example');
    const { blob } = makeBackup(root, PASS, { kdf: FAST });
    removeApproval(root, listId('mail'), `email:${ADDR}`);
    setGuardPerTool(root, true);
    const to = target('r2b');
    restoreBackup(blob, PASS, to, { current: root });
    expect(approvedFor(to, 'mail').destinations).toEqual(['email:friend@sample.example']);
    expect(guardPerTool(to)).toBe(true);
  });

  it('with the vault in use locked, approvals from the backup are set aside and the result says so', () => {
    const root = vault('r2c', true);
    approveDestination(root, 'mail', ADDR);
    const A = grant('App A', root);
    const { blob } = makeBackup(root, PASS, { kdf: FAST, withConnections: true });
    lock(root);
    const to = target('r2c');
    const r = restoreBackup(blob, PASS, to, { current: root, passphrase: VAULT });
    expect(approvedFor(to, 'mail').destinations).toEqual([]);
    expect(byId(to, A.grant.id)!.paused).toBeTruthy();
    expect(strict(r)?.current).toBe('locked');
    expect(strict(r)?.mayLoosen.join(' ')).toMatch(/locked, so this restore could not compare/);
  });
});

describe('the other protections a backup carries', () => {
  it('closed areas: an area closed after the backup stays closed', () => {
    const root = vault('closed');
    const { blob } = makeBackup(root, PASS, { kdf: FAST });
    closeAreas(['health'], 'never share anything medical', root);
    const to = target('closed');
    restoreBackup(blob, PASS, to, { current: root });
    expect(closedAreas(to)).toContain('health');
  });

  it('held and private decisions: "keep private" made after the backup holds; a "share it" taken back is not revived; the sorter\'s stricter area is kept', () => {
    const root = vault('dec');
    const f = addItem({ kind: 'note', text: 'Sample line one. Sample line two. Sample line three.', share: 'personal', title: 'Lines' }, root);
    const k1 = spanKey(f.id, 'Sample line one.'); const k2 = spanKey(f.id, 'Sample line two.'); const k3 = spanKey(f.id, 'Sample line three.');
    recordUser(root, f.id, k2, { release: true });
    recordModel(root, f.id, [{ key: k3, silo: 'work', sub: SUBS.work[0], flag: 'ok' }], { model: 'embed:sample', prompt: 'p' });
    const { blob } = makeBackup(root, PASS, { kdf: FAST });
    recordUser(root, f.id, k1, { hold: true });
    recordUser(root, f.id, k2, null);
    recordModel(root, f.id, [{ key: k3, silo: 'health', sub: SUBS.health[0], flag: 'ok' }], { model: 'embed:sample', prompt: 'p' });
    const to = target('dec');
    restoreBackup(blob, PASS, to, { current: root });
    forgetDecisions();
    const st = loadState(to).state;
    expect(st.user[k1]?.hold).toBe(true);
    expect(st.user[k2]?.release).toBeUndefined();
    expect(st.model[k3]?.silo).toBe('health');
  });

  it('Iron Chest: an item added after the backup is in the restored vault; an item apps may no longer ask about stays so', () => {
    const root = vault('chest', true);
    const old = addChestItem({ label: 'Sample income', kind: 'money', value: '123457', ask: { name: 'annual income', limit: 3 } }, root);
    const { blob } = makeBackup(root, PASS, { kdf: FAST });
    addChestItem({ label: 'Sample passport', kind: 'id', value: 'Q7654321' }, root);
    setChestAsk(old.id, null, root);
    const to = target('chest');
    restoreBackup(blob, PASS, to, { current: root, passphrase: VAULT });
    const items = listChest(to);
    expect(items.map(i => i.value).sort()).toEqual(['123457', 'Q7654321']);
    expect(items.find(i => i.id === old.id)?.ask).toBeUndefined();
  });

  it('Iron Chest: an item deleted after the backup comes back with questions off', () => {
    const root = vault('chest-del', true);
    const old = addChestItem({ label: 'Sample income', kind: 'money', value: '123457', ask: { name: 'annual income', limit: 3 } }, root);
    const { blob } = makeBackup(root, PASS, { kdf: FAST });
    deleteChestItem(old.id, root);
    const to = target('chest-del');
    restoreBackup(blob, PASS, to, { current: root, passphrase: VAULT });
    expect(listChest(to).find(i => i.id === old.id)?.ask).toBeUndefined();
  });

  it('standby: a standby connection ended after the backup stays ended; standby turned off stays off', () => {
    const root = vault('standby');
    const A = grant('App A', root);
    const slot = addSlot(root, A.grant.id, 'Sample phone app');
    saveStandby(root, { ...loadStandby(root), on: true });
    const { blob } = makeBackup(root, PASS, { kdf: FAST, withConnections: true });
    removeSlot(root, slot.id);
    saveStandby(root, { ...loadStandby(root), on: false });
    const to = target('standby');
    restoreBackup(blob, PASS, to, { current: root });
    const s = loadStandby(to);
    expect(s.slots.map(x => x.id)).not.toContain(slot.id);
    expect(s.removed).toContain(slot.id);
    expect(s.on).toBe(false);
  });

  it('consent records: a standing yes taken back after the backup is not revived; a standing no made after it is kept', () => {
    const root = vault('consent');
    const w = { v: 1, secret: 'sample', held: [], self: {}, pins: {}, pending: {}, log: [], rules: [{ id: 'r_yes', asker: 'shop.example', rp: 'shop.example', key: 'k', shape: 's', decision: 'allow', name: 'Shop', text: 'Age is 18 or older', created: new Date().toISOString(), uses: 0 }] };
    fs.mkdirSync(path.join(root, 'verify'), { recursive: true });
    writeText(path.join(root, 'verify', 'wallet.json'), JSON.stringify(w));
    const { blob } = makeBackup(root, PASS, { kdf: FAST });
    writeText(path.join(root, 'verify', 'wallet.json'), JSON.stringify({ ...w, rules: [{ ...w.rules[0], id: 'r_no', decision: 'deny' }] }));
    const to = target('consent');
    restoreBackup(blob, PASS, to, { current: root });
    const rules = (JSON.parse(readTextIfExists(path.join(to, 'verify', 'wallet.json'))!) as { rules: Array<{ id: string; decision: string }> }).rules;
    expect(rules.map(r => `${r.id}:${r.decision}`)).toEqual(['r_no:deny']);
  });

  it('approved profile files: a file taken back after the backup is not given to apps again', () => {
    const root = vault('profile');
    addProfileLines('about.md', ['Likes sample tea.'], root);
    const { blob } = makeBackup(root, PASS, { kdf: FAST });
    removeProfileFile('about.md', root);
    const to = target('profile');
    restoreBackup(blob, PASS, to, { current: root });
    expect(approvedProfile(to)).toEqual([]);
  });
});

describe('R4-RS: app notes and Guard\'s alarms', () => {
  it('R4-RS-1: a note for an app deleted after the backup is not served to the app after the restore', () => {
    const root = vault('appnote');
    const A = grant('App A', root);
    saveAppNote(`grant:${A.grant.id}`, 'Tell App A: my sample manager is Priya.', root);
    const { blob } = makeBackup(root, PASS, { kdf: FAST, withConnections: true });
    saveAppNote(`grant:${A.grant.id}`, '', root);
    const to = target('appnote');
    restoreBackup(blob, PASS, to, { current: root });
    expect(JSON.stringify(notesForGrant(byId(to, A.grant.id)!, to))).not.toMatch(/Priya/);
  });

  it('R4-RS-2: a probe hold (enumeration alarm) set after the backup is carried to the restored vault', () => {
    const root = vault('probe');
    const A = grant('App A', root);
    for (let i = 0; i < 30; i++) countRead(root, A.grant.id, `is my code ${1000 + i}`);
    const { blob } = makeBackup(root, PASS, { kdf: FAST, withConnections: true });
    for (let i = 0; i < 80; i++) countRead(root, A.grant.id, `what is my pin 20${String(i).padStart(2, '0')}`);
    const held = probeHolds(root).filter(h => h.grant === A.grant.id).length;
    expect(held).toBeGreaterThan(0);
    const to = target('probe');
    restoreBackup(blob, PASS, to, { current: root });
    expect(probeHolds(to).filter(h => h.grant === A.grant.id).length).toBe(held);
    expect(countRead(to, A.grant.id, 'what is my pin 2077').held).toBe(true);
  });

  it('the guess budget: a tool server over its budget after the backup stays over it', () => {
    const root = vault('guess');
    countCandidates(root, 'mail', { lengths: [4], runs: new Map([[4, new Set(['1111'])]]) } as never);
    const { blob } = makeBackup(root, PASS, { kdf: FAST });
    countCandidates(root, 'mail', { lengths: [4], runs: new Map([[4, new Set(Array.from({ length: 400 }, (_, i) => String(2000 + i)))]]) } as never);
    expect(guessingServers(root).map(x => x.server)).toContain('mail');
    const to = target('guess');
    restoreBackup(blob, PASS, to, { current: root });
    expect(guessingServers(to).map(x => x.server)).toContain('mail');
  });
});

describe('the person\'s path: shrugbit restore compares with the vault in the home folder', () => {
  it('a Guard address taken back after the backup stays taken back, and the command says so', async () => {
    const home = tmp('cli');
    const root = path.join(home, 'vault');
    fs.mkdirSync(root, { recursive: true });
    registerRoot(root);
    addItem({ kind: 'note', text: 'A sample note.', share: 'personal' }, root);
    const ADDR = 'stranger@sample.example';
    approveDestination(root, 'mail', ADDR);
    const file = path.join(home, 'b.sbv');
    fs.writeFileSync(file, makeBackup(root, PASS, { kdf: FAST }).blob);
    removeApproval(root, listId('mail'), `email:${ADDR}`);
    forgetRoot(root);
    const to = path.join(home, 'restored');
    const repo = path.resolve(__dirname, '..');
    const r = await new Promise<{ code: number | null; out: string; err: string }>(resolve => {
      const child = spawn(process.execPath, ['--import', 'tsx', path.join(repo, 'src', 'index.ts'), 'restore', file, '--to', to], {
        cwd: repo,
        env: { ...process.env, HOME: home, SHRUGBIT_HOME: root, SHRUGBIT_VAULT_KEY_FILE: '', SHRUGBIT_DEBUG: '', SHRUGBIT_BACKUP_PASSPHRASE: PASS },
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      let out = ''; let err = '';
      child.stdout.on('data', d => { out += String(d); });
      child.stderr.on('data', d => { err += String(d); });
      child.stdin.on('error', () => { /* gone */ });
      child.stdin.end('\n');
      const timer = setTimeout(() => child.kill('SIGKILL'), 90_000);
      child.on('exit', code => { clearTimeout(timer); resolve({ code, out, err }); });
    });
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
    registerRoot(to);
    expect(approvedFor(to, 'mail').destinations).toEqual([]);
    expect(r.out).toMatch(/Compared with the Shrugbit you use now/);
    expect(r.out).toMatch(/taken back after the backup/);
  });
});
