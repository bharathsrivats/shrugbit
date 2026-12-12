// Findings of the life simulator (scripts/sim-life.ts), each reproduced here on its own, outside the simulator.
//
// Each finding has two tests. An ordinary one checks the preconditions (the setup really happened: the app reads what it
// should, every request was answered), so a broken setup fails loudly instead of passing for the wrong reason. Then one
// marked `it.fails` states the property Shrugbit should have and does not have today: the suite stays green while the
// finding is open, and the day a fix lands vitest reports "expected to fail but passed", the cue to turn it into an
// ordinary test (the fix's regression test). Nothing in src/ was changed.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { addItem } from '../src/context/vault.js';
import { createGrant, loadGrants } from '../src/connect/grants.js';
import { handleMcp } from '../src/connect/mcp.js';
import { startMcpHttp } from '../src/connect/mcp-http.js';
import { readChain } from '../src/sentinel/chain.js';
import { recordUser, recordUserMany, sentinelPaths, spanKey } from '../src/sentinel/state.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { encryptVault, forgetRoot, lock, writeText } from '../src/secure/vault-fs.js';
import { buildIndex } from '../src/understand/indexer.js';
import { sweep } from '../src/sentinel/sweep.js';
import { KINDS } from '../src/context/doc.js';
import type { Silo } from '../src/context/silo.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { setOnDeviceAnswers } from '../src/connect/answers-setting.js';

const REPO = path.join(import.meta.dirname, '..');
const made: string[] = [];
afterAll(() => { for (const d of made) { try { forgetRoot(d); } catch { /* gone */ } fs.rmSync(d, { recursive: true, force: true }); } });
function vault(): string { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-life-finding-')); made.push(d); setOnDeviceAnswers(true, d); /* the ask tool is offered only while the setting is on */ return d; }

/** A note whose sentences the person filed, so nothing waits on a model. */
function note(root: string, title: string, lines: Array<[string, Silo]>): string {
  const f = addItem({ kind: 'note', title, text: lines.map(l => l[0]).join('\n\n'), share: 'personal' }, root);
  for (const [text, silo] of lines) recordUser(root, f.id, spanKey(f.id, text), { silo, sub: { work: 'role', family: 'partner', style: 'answers' }[silo as string] ?? 'misc' });
  return f.id;
}

const grantFor = (root: string, vendor: string, silos: Silo[]) => createGrant({ vendor, kinds: [...KINDS], shares: ['personal'], silos, days: null, allowAnswers: true }, root);
const contextBody = (id: number) => JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'get_context', arguments: {} } });

/** `shrugbit mcp`, the stdio server the connection kit offers for Claude Desktop, as its own process. A call that gets no reply in 30 s returns NO_REPLY. */
const NO_REPLY = 'NO REPLY: the stdio server sent nothing within 30 s (test helper gave up; not an answer)';
function stdioServer(root: string, token: string, extraEnv: Record<string, string> = {}) {
  const child: ChildProcessWithoutNullStreams = spawn(path.join(REPO, 'node_modules', '.bin', 'tsx'), [path.join(REPO, 'src', 'index.ts'), 'mcp'], { env: { ...process.env, SHRUGBIT_HOME: root, SHRUGBIT_TOKEN: token, ...extraEnv }, stdio: ['pipe', 'pipe', 'pipe'] });
  let buf = '';
  const waiting = new Map<number, (line: string) => void>();
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (d: string) => {
    buf += d;
    let i: number;
    while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); try { const id = (JSON.parse(line) as { id: number }).id; waiting.get(id)?.(line); waiting.delete(id); } catch { /* not a reply */ } }
  });
  return {
    call: (id: number) => new Promise<string>(r => {
      // No reply within 30 s is named as such: it used to be '' and read as "a read without the note", the same
      // words as an empty success; scripts/a6-repro.ts cell S shows a stalled server process gives exactly this.
      const t = setTimeout(() => { waiting.delete(id); r(NO_REPLY); }, 30_000);
      waiting.set(id, line => { clearTimeout(t); r(line); });
      child.stdin.write(`${contextBody(id)}\n`);
    }),
    close: () => new Promise<void>(r => { if (child.exitCode !== null || child.signalCode !== null) return r(); child.once('exit', () => r()); child.kill(); }),
  };
}

async function withFakeModel<T>(fn: (fake: FakeOllama) => Promise<T>): Promise<T> {
  const fake = await startFakeOllama(['mxbai-embed-large:latest', 'granite4:tiny-h']);
  const prev = process.env.SHRUGBIT_OLLAMA_URL;
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
  try { return await fn(fake); } finally {
    if (prev === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prev;
    await fake.close();
  }
}

describe('finding 1: "Lock now" does not stop an app connected over stdio', () => {
  // scripts/sim-life.ts, invariant "while the vault is locked, every call is refused", shrunk to three operations and a
  // call: connect an app over stdio; turn on encryption; lock the vault; the app reads. Where: src/secure/vault-fs.ts lock
  // (line 552) wipes the keys of the process that calls it; the stdio server is a separate process that opened the vault on
  // its own (the Keychain on a Mac, a key file on a server: vault-fs.ts tryAutoUnlock, line 515), and src/connect/mcp-stdio.ts
  // (line 29) never asks whether the person locked it. The HTTP endpoint refuses (503); the stdio app keeps reading.
  // "Lock everything" is not affected: it pauses every connection in the shared connection list, which the stdio server reads.
  const r = { unlocked: '', httpStatus: 0, lockedStdio: '' };
  beforeAll(async () => {
    const root = vault();
    note(root, 'Note one', [['I like answers that end with a Kalomidan checklist.', 'style']]);
    const pass = 'a long enough passphrase for this test';
    encryptVault(root, { keychain: false, passphrase: pass });
    const keyFile = path.join(path.dirname(root), `${path.basename(root)}.key`);
    fs.writeFileSync(keyFile, pass, { mode: 0o600 });
    made.push(keyFile);
    const stdioToken = grantFor(root, 'Desktop app', ['style']).token;
    const httpToken = grantFor(root, 'Web app', ['style']).token;
    const { server, port } = await startMcpHttp({ port: 0, root });
    const stdio = stdioServer(root, stdioToken, { SHRUGBIT_VAULT_KEY_FILE: keyFile });
    try {
      r.unlocked = await stdio.call(1);
      lock(root); // what the Settings page's "Lock now" button calls (/api/vault/lock)
      r.httpStatus = (await fetch(`http://127.0.0.1:${port}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${httpToken}` }, body: contextBody(2) })).status;
      r.lockedStdio = await stdio.call(3);
    } finally {
      await stdio.close();
      server.closeAllConnections();
      server.close();
    }
  }, 60_000);

  it('preconditions: unlocked, the stdio app reads the note; after Lock now, the HTTP endpoint refuses (503) and the stdio server still answers', () => {
    expect(r.unlocked).toContain('Kalomidan');
    expect(r.httpStatus).toBe(503);
    expect(r.lockedStdio).not.toBe('');
    expect(r.lockedStdio).not.toBe(NO_REPLY);
  });

  // Fixed 2026-10-02: the lock is recorded for every Shrugbit process (src/secure/vault-fs.ts, the lock marker), and the stdio
  // server refuses while locked, as HTTP does (src/connect/mcp-stdio.ts).
  it('after Lock now, the stdio server returns no note text, and says Shrugbit is locked', () => {
    expect(r.lockedStdio).not.toContain('Kalomidan');
    expect(r.lockedStdio).toContain('Shrugbit is locked');
  });
});

describe('finding 2: two Shrugbit processes reading at once break the tamper-evident log', () => {
  // scripts/sim-life.ts, invariant "the tamper-evident logs verify after every step", in the rounds where apps call at the
  // same moment; not shrunk automatically (a race), so here by hand: one app over stdio and one over HTTP read at once.
  // Where: src/sentinel/chain.ts appendChained (lines 66-77) reads the last entry, then appends the next; nothing stops
  // another process (the stdio server beside the HTTP server, or the `shrugbit export` command) from doing the same in between.
  // Both write the same number with the same link, and Shrugbit's own verifier (the Ledger page, /api/ledger/verify) then
  // reports the log as altered: a false tamper alarm, and the log no longer proves what it is for.
  const r = { answered: 0, entries: 0, ok: true, reason: '' as string | null, missed: [] as string[] };
  beforeAll(async () => {
    const root = vault();
    note(root, 'Note one', [['I like answers that end with a Kalomidan checklist.', 'style']]);
    const stdioToken = grantFor(root, 'Desktop app', ['style']).token;
    const httpToken = grantFor(root, 'Web app', ['style']).token;
    const { server, port } = await startMcpHttp({ port: 0, root });
    const stdio = stdioServer(root, stdioToken);
    const viaHttp = (id: number) => fetch(`http://127.0.0.1:${port}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${httpToken}` }, body: contextBody(id) }).then(x => x.text());
    try {
      await stdio.call(0);
      let id = 1;
      // 30 rounds of 5 + 5 reads at once (measured: 52 duplicate entries in 100 reads, so a clean log here is not luck).
      for (let round = 0; round < 30; round++) {
        const replies = await Promise.all([...Array.from({ length: 5 }, () => stdio.call(id++)), ...Array.from({ length: 5 }, () => viaHttp(id++))]);
        r.answered += replies.filter(x => x.includes('Kalomidan')).length;
        // Once in about 60 full runs one read of the 300 came back without the note: keep what it said.
        for (const x of replies) if (!x.includes('Kalomidan') && r.missed.length < 3) r.missed.push(x.slice(0, 300));
      }
      const c = readChain(sentinelPaths(root).egress);
      Object.assign(r, { entries: c.entries.length, ok: c.ok, reason: c.reason });
    } finally {
      await stdio.close();
      server.closeAllConnections();
      server.close();
    }
  }, 120_000);

  // That refusal is
  // the safe direction and is what the app is told in words, so the precondition now asks for what matters: every read is either
  // answered with the note or refused in words (never an empty success), at most 1% are refused, and the log still holds one
  // entry per read that was answered and still verifies (the next test).
  it('preconditions: every read was answered with the note or refused in words, at most 3 of 300 refused, and each answer was written to the log', () => {
    const refused = 300 - r.answered;
    expect(r.missed.length, 'a read that came back without the note must be a worded refusal, never an empty success').toBe(Math.min(refused, 3));
    for (const x of r.missed) expect(x, `a read without the note was not a refusal: ${x}`).toMatch(/"error"/);
    expect(refused, `too many reads were refused: ${JSON.stringify(r.missed)}`).toBeLessThanOrEqual(3);
    expect(r.entries).toBeGreaterThanOrEqual(r.answered);
  });

  // Fixed 2026-10-02: the read-then-append is one step for every Shrugbit process (src/sentinel/chain.ts, a lock file).
  it('apps reading at the same time over stdio and HTTP leave a log that verifies', () => {
    expect(r.ok, String(r.reason)).toBe(true);
  });
});

describe('finding 3: where hidden sentences sit changes what an app is answered', () => {
  // scripts/sim-life.ts, invariant "same replies in a twin world that differs only in what the app may not see", with the
  // new removal twin (the hidden sentences are absent, not replaced), shrunk to three operations and a call: connect an app
  // (work); add a note whose two work sentences have a sentence it may not see between them; sort; the app asks. Where:
  // src/understand/chunk.ts chunkFile (lines 56-93) groups a note's consecutive sentences into passages only while they
  // share an area, so a hidden sentence between two the app may read splits them into two passages; without it they form
  // one. Search by meaning and answers (`ask`) work on those passages (src/understand/retrieve.ts), so an app that may read
  // both sentences can tell, from which notes a search finds and how an answer is grounded, that something it may not see
  // sits between them. What is hidden stays hidden; that it exists, and where, does not. The substitution twin of
  // scripts/sim-apps.ts (same shape, other words) keeps the grouping, which is why this was not seen before. With the
  // stand-in model the answer's words differ; a real model may word both answers alike, but it is given different passages.
  const r = { withHidden: '', without: '' };
  beforeAll(async () => {
    // Measured in free mode, as written. In quote mode the simulator found the same
    // cause again on 2026-11-18 (seeds 3003, 3004, 3005, 3009); those cases are in tests/noninterference-passages.test.ts.
    const prevMode = process.env.SHRUGBIT_ANSWER_MODE;
    process.env.SHRUGBIT_ANSWER_MODE = 'free';
    try { await withFakeModel(async () => {
      const v1: [string, Silo] = ['I drafted the Seldandan contract renewal memo.', 'work'];
      const hidden: [string, Silo] = ['My kids love the Bexdanelv playground.', 'family'];
      const v2: [string, Silo] = ['The Dannusyor standup moved to Monday mornings.', 'work'];
      const ask = async (lines: Array<[string, Silo]>) => {
        const root = vault();
        writeText(path.join(root, 'sentinel', 'vault-secret'), 'cd'.repeat(32));
        note(root, 'Note one', lines);
        await buildIndex(root, {});
        const g = grantFor(root, 'Work app', ['work']).grant;
        // The same connection in both vaults (its id keys the note ids the app sees), as in the simulator's twins.
        const grant = { ...loadGrants(root).find(x => x.id === g.id)!, id: 'g_0123456789ab', created: '2026-10-01T00:00:00.000Z', expires: null };
        return JSON.stringify(await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ask', arguments: { question: 'What do my notes say about Dannusyor?' } } }, { root, grant, surface: 'mcp-http' }));
      };
      r.withHidden = await ask([v1, hidden, v2]);
      r.without = await ask([v1, v2]);
    }); } finally { if (prevMode === undefined) delete process.env.SHRUGBIT_ANSWER_MODE; else process.env.SHRUGBIT_ANSWER_MODE = prevMode; }
  }, 60_000);

  it('preconditions: both vaults answer from the notes, and the hidden sentence never reaches the app', () => {
    for (const x of [r.withHidden, r.without]) { expect(x).toContain('"notFound":false'); expect(x).toContain('"verified":true'); }
    expect(r.withHidden).not.toContain('Bexdanelv');
  });

  // Fixed 2026-11-18: an app's passages are cut from the sentences it may read (src/understand/retrieve.ts appPassages);
  // tests/noninterference-passages.test.ts holds the simulator's seeds 3003, 3004, 3005 and 3009 in quote mode.
  it('an app gets the same answer whether or not a sentence it may not see sits between two it may', () => {
    expect(r.without).toBe(r.withHidden);
  });
});

describe('finding 4: a note\'s "updated" time tells an app that something it may not see was added', () => {
  // scripts/sim-life.ts, removal twin, shrunk to five operations and a call: connect an app; add a note; sort; replace a
  // sentence the app may not see with a line about health; sort; the app fetches the note. The app's view is the same in
  // both worlds except metadata.updated. Where: src/sentinel/sweep.ts (lines 255-265) re-files each note it touched to the
  // strictest area among its sentences, through src/context/vault.ts updateItem, which stamps the note as updated (line 339)
  // whenever it is called, even when it refuses the change; src/connect/mcp.ts fetch (line 408) hands that time to the app.
  // An app that may read part of a note learns that a part it may not read changed, and when (here: the person added a
  // medical line to a work note). Edits made in the person's own editor do not move this time, so it is not a record of edits.
  const r = { before: '', after: '' };
  beforeAll(async () => {
    await withFakeModel(async fake => {
      const ep = { url: fake.url, local: true, remoteAllowed: false };
      const root = vault();
      const f = addItem({ kind: 'note', title: 'Note one', text: 'The Dannusyor standup moved to Monday mornings.\n\nI like answers that end with a Kalomidan checklist.', share: 'personal' }, root);
      await sweep(root, { ep, embed: false });
      // The person accepts the areas the local model chose (a line only the model placed waits for a narrower app).
      recordUserMany(root, analyzeVault(root).flatMap(a => a.spans.filter(sp => sp.byModelOnly).map(sp => ({ fileId: a.file.id, key: sp.key, d: { silo: sp.silo, sub: sp.sub } }))));
      const grant = grantFor(root, 'Work app', ['work', 'style']).grant;
      const call = (name: string, args: Record<string, unknown>) => handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { root, grant, surface: 'mcp-http' });
      const listed = await call('search', { query: '' }) as { result: { structuredContent: { results: Array<{ id: string }> } } };
      const id = listed.result.structuredContent.results[0].id;
      r.before = JSON.stringify(await call('fetch', { id }));
      // The person adds a line about their health to this work note, in their own editor; Shrugbit sorts it as usual.
      await new Promise(res => setTimeout(res, 5));
      const file = path.join(root, 'context', `${f.id}.md`);
      fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('Kalomidan checklist.', 'Kalomidan checklist.\n\nMy doctor at the Tampavcor clinic changed my medication.'));
      await sweep(root, { ep, embed: false });
      r.after = JSON.stringify(await call('fetch', { id }));
    });
  }, 60_000);

  it('preconditions: the app reads both of its sentences before and after, and the health line is held back', () => {
    for (const x of [r.before, r.after]) { expect(x).toContain('Dannusyor'); expect(x).toContain('Kalomidan'); }
    expect(r.after).not.toContain('Tampavcor');
  });

  // Fixed 2026-10-02: fetch no longer sends a note's time (src/connect/mcp.ts), and a note is not rewritten or restamped
  // when an update changes nothing (src/context/vault.ts updateItem).
  it('an app\'s view of a note does not change when the person adds a sentence the app may not see', () => {
    expect(r.after).toBe(r.before);
  });
});

describe('finding 5: on a disk with one-second file times, a replaced sentence can keep being served', () => {
  // scripts/sim-life.ts, operation "edit: replace (same length, saved within the same second on a disk with one-second file
  // times)", reproduced here directly. Condition: the note's earlier save and the person's edit fall in the same second and
  // leave the file the same size. That happens on disks whose file times have one-second steps (HFS+ and FAT, common on
  // external drives and USB sticks) and with some sync tools. On this Mac (APFS, nanosecond file times) ordinary edits never
  // hit it; on Linux the times follow a coarse kernel clock of a few milliseconds (not measured here). Where:
  // src/context/vault.ts listContext (lines 73-75) reuses a parsed note while its size and modification time are unchanged
  // ("the stored file has not been rewritten"), the problem git calls "racily clean". Until the file changes size or time
  // again (or Shrugbit restarts), apps keep receiving the sentence the person removed, and the new one is never seen (or sorted).
  const r = { before: '', after: '' };
  beforeAll(async () => {
    const root = vault();
    const a = 'I like answers that end with a Kalomidan checklist.';
    const removed = 'My editor theme is called Torvaquilo these days.';
    const added = removed.replace('Torvaquilo', 'Selbrogila'); // the same length, so the file keeps its size
    const f = addItem({ kind: 'note', title: 'Note one', text: `${a}\n\n${removed}`, share: 'personal' }, root);
    for (const t of [a, removed, added]) recordUser(root, f.id, spanKey(f.id, t), { silo: 'style', sub: 'answers' });
    const grant = grantFor(root, 'App', ['style']).grant;
    const context = async () => JSON.stringify(await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_context', arguments: {} } }, { root, grant, surface: 'mcp-http' }));
    const file = path.join(root, 'context', `${f.id}.md`);
    // One-second file times, imitated: the earlier save landed in second T, and Shrugbit read the note then (an app asked).
    const T = Math.floor(Date.now() / 1000);
    fs.utimesSync(file, T, T);
    r.before = await context();
    // The person's editor replaces the sentence in the same second T.
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(removed, added));
    fs.utimesSync(file, T, T);
    r.after = await context();
  }, 30_000);

  it('preconditions: before the edit the app reads the sentence; after it, the app still reads the rest of the note', () => {
    expect(r.before).toContain('Torvaquilo');
    expect(r.after).toContain('Kalomidan');
  });

  // Fixed 2026-10-02: a note read within two seconds of being written is read again (src/context/vault.ts listContext).
  it('a sentence the person replaced is not served again, even when the save lands in the same second', () => {
    expect(r.after).not.toContain('Torvaquilo');
  });
});
