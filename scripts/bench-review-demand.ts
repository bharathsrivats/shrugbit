/**
 * What apps looked for, measured (2026-10-11). A test person's vault is rebuilt as the live tests built it (their notes, the
 * Iron Chest, sorted by the local model), and their app's own searches and questions from its first day, made before any
 * review, are replayed through the same step a real search takes. Then:
 *   - how many review questions there are, and how many of them an app looked for;
 *   - of the person's real answers (from their review), how many were about lines an app looked for;
 *   - the app's questions, by kind: for each, whether the lines that hold its answer are readable by the app, with no
 *     answers, with only the answers about lines an app looked for, and with all answers.
 * The people and their app runs were seen while this was built: these are practice numbers, not blind ones.
 * Uses the local model server (Ollama) to sort, as at home.
 *
 * Usage: npx tsx scripts/bench-review-demand.ts person.json day1-calls.log out.json [--decisions decisions.json]
 */
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { registerRoot, encryptVault, unlock } from '../src/secure/vault-fs.js';
import { addItem, updateItem } from '../src/context/vault.js';
import { addChestItem, type ChestKind } from '../src/chest/chest.js';
import { sweep } from '../src/sentinel/sweep.js';
import { analyzeVault, summarize } from '../src/sentinel/analyze.js';
import { createGrant, loadGrants } from '../src/connect/grants.js';
import { createUiServer } from '../src/server.js';
import { KINDS } from '../src/context/doc.js';
import { recordUserMany } from '../src/sentinel/state.js';
import { viewFor } from '../src/sentinel/policy.js';
import { lookedFor, readWanted } from '../src/review/wanted.js';
import type { Silo } from '../src/context/silo.js';
import { tokenize } from '../src/context/tokenize.js';

const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };

// The same kinds the live tests gave the Iron Chest (scripts/live-vault.ts).
function chestKind(label: string): ChestKind {
  if (/passport|license|id\b|ssn/i.test(label)) return 'id';
  if (/salary|income/i.test(label)) return 'money';
  if (/password|passcode|pin/i.test(label)) return 'password';
  if (/account|number/i.test(label)) return 'number';
  return 'text';
}

type Decision = { text?: string; title: string; chosen?: string[] | 'hold' | null; keepNotePrivate?: boolean };
type Question = { q: string; answer?: string; notes: string[]; kind: string; trap?: string };
// Words too common to point at the line that holds an answer.
const COMMON = new Set(['the', 'an', 'and', 'or', 'of', 'to', 'in', 'on', 'at', 'for', 'is', 'are', 'was', 'be', 'it', 'its', 'with', 'from', 'by', 'as', 'that', 'this', 'she', 'he', 'her', 'his', 'they', 'their', 'ha', 'has', 'have', 'not', 'no']);

async function main() {
  const [personFile, callsFile, out] = [process.argv[2], process.argv[3], process.argv[4]];
  if (!personFile || !callsFile || !out) throw new Error('usage: npx tsx scripts/bench-review-demand.ts person.json day1-calls.log out.json [--decisions decisions.json]');
  const person = JSON.parse(fs.readFileSync(personFile, 'utf8')) as { notes: Array<{ id: string; title: string; text: string; dated?: string }>; chest?: Array<{ label: string; value: string }>; questions: Question[] };
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-bench-demand-'));
  registerRoot(root);
  const fileOf = new Map<string, string>();
  try {
    for (const n of person.notes) fileOf.set(n.id, addItem({ kind: 'note', text: n.text, share: 'personal', title: n.title, ...(n.dated ? { created: `${n.dated}T12:00:00Z` } : {}) }, root).id);
    const pass = 'bench passphrase, long enough to pass';
    encryptVault(root, { keychain: false, passphrase: pass });
    if (!unlock(root, pass)) throw new Error('could not unlock');
    for (const c of person.chest ?? []) addChestItem({ label: c.label, kind: chestKind(c.label), value: c.value }, root);
    const t0 = Date.now();
    for (let i = 0; i < 6; i++) {
      await sweep(root, {});
      const s = summarize(analyzeVault(root));
      console.log(`sort pass ${i + 1}: ${JSON.stringify(s.spansByState)} (${Math.round((Date.now() - t0) / 1000)} s)`);
      if (!s.spansByState.pending) break;
    }
    const silos = 'style,work,learning,interests,shopping,family,other'.split(',') as Silo[];
    const { grant } = createGrant({ vendor: 'Live assistant', kinds: [...KINDS], shares: ['personal', 'public'], silos, mode: 'read', allowAnswers: true }, root);
    const port = await new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
    const ui = createUiServer({ port, mcpPort: port + 1, root });
    await new Promise<void>(r => ui.listen(port, '127.0.0.1', () => r()));
    type Item = { key: string; lines?: Array<{ key: string }>; also?: Array<{ key: string }> };
    const list = async () => (await (await fetch(`http://127.0.0.1:${port}/api/review/list`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${port}` }, body: JSON.stringify({ limit: 1000 }) })).json()) as { total: number; wantedTotal: number; items: Item[] };
    // Where each line is asked in the review: 1 for the first question.
    const positions = (items: Item[]) => new Map(items.flatMap((it, i) => [it.key, ...(it.lines ?? []).map(l => l.key), ...(it.also ?? []).map(a => a.key)].map(k => [k, i + 1] as const)));

    const before = await list();
    // The app's first day, before any review: every search and question it made, in order.
    const calls = fs.readFileSync(callsFile, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l) as { method: string; tool?: string; args?: Record<string, unknown> });
    let replayed = 0;
    for (const c of calls) {
      if (c.method !== 'tools/call' || (c.tool !== 'search' && c.tool !== 'ask')) continue;
      lookedFor(root, grant.id, c.tool === 'search' ? c.args?.query : c.args?.question);
      replayed++;
    }
    const after = await list(); // opening the review matches what was queued
    const oldAt = positions(before.items);
    const newAt = positions(after.items);
    const marks = readWanted(root);
    const marked = new Set(Object.keys(marks));

    // The person's real answers, mapped to lines as the live tests replayed them (title and exact words).
    const decisionsFile = arg('--decisions', '');
    const decisions = decisionsFile ? JSON.parse(fs.readFileSync(decisionsFile, 'utf8')) as Decision[] : [];
    const analyzed = analyzeVault(root);
    const answers: Array<{ fileId: string; key: string; d: { hold: true } | { tags: string[] }; wanted: boolean }> = [];
    const privateNotes: Array<{ fileId: string; wanted: boolean }> = [];
    for (const d of decisions) {
      if (d.keepNotePrivate) {
        const f = analyzed.find(x => x.file.title === d.title);
        if (f) privateNotes.push({ fileId: f.file.id, wanted: f.spans.some(s => marked.has(s.key)) });
        continue;
      }
      if (!d.text || !d.chosen) continue;
      const a = analyzed.find(x => x.file.title === d.title && x.spans.some(sp => sp.text === d.text));
      const sp = a?.spans.find(x => x.text === d.text);
      if (!a || !sp) continue;
      answers.push({ fileId: a.file.id, key: sp.key, d: d.chosen === 'hold' ? { hold: true } : { tags: d.chosen as string[] }, wanted: marked.has(sp.key) });
    }

    // Which of the app's questions have their evidence readable by the app, by kind.
    const readable = () => {
      const g = loadGrants(root).find(x => x.id === grant.id)!;
      const all = analyzeVault(root);
      const byKind: Record<string, { questions: number; anyLineReadable: number; answerLineReadable: number; lines: number; linesReadable: number }> = {};
      for (const q of person.questions) {
        const k = (byKind[q.kind] ??= { questions: 0, anyLineReadable: 0, answerLineReadable: 0, lines: 0, linesReadable: 0 });
        // The line that holds the answer: the evidence line sharing most of the answer's words (ties all count).
        const want = new Set(tokenize(q.answer ?? '').filter(t => !COMMON.has(t)));
        const candidates: Array<{ score: number; shown: boolean }> = [];
        k.questions++;
        let any = false;
        for (const id of q.notes ?? []) {
          const a = all.find(x => x.file.id === fileOf.get(id));
          if (!a) continue;
          const v = viewFor(g, a);
          const body = a.spans.filter(s => s.unit !== 'heading');
          k.lines += body.length;
          for (const s of body) candidates.push({ score: tokenize(s.text).filter(t => want.has(t)).length, shown: v.delivered.includes(s) });
          const shown = body.filter(s => v.delivered.includes(s)).length;
          k.linesReadable += shown;
          if (shown) any = true;
        }
        if (any) k.anyLineReadable++;
        const best = Math.max(0, ...candidates.map(c => c.score));
        if (best > 0 && candidates.some(c => c.score === best && c.shown)) k.answerLineReadable++;
      }
      return byKind;
    };
    const none = readable();
    // For each answerable question whose answer line the app cannot read yet: how far down the review it is asked, in the
    // order before and after what apps looked for (the best-placed answer line counts; absent means no question unlocks it).
    const reach = (() => {
      const g = loadGrants(root).find(x => x.id === grant.id)!;
      const all = analyzeVault(root);
      const rows: Array<{ n: number; readable: boolean; oldAt: number | null; newAt: number | null }> = [];
      person.questions.forEach((q, i) => {
        if (q.kind !== 'answerable') return;
        const want = new Set(tokenize(q.answer ?? '').filter(t => !COMMON.has(t)));
        const cands: Array<{ key: string; score: number; shown: boolean }> = [];
        for (const id of q.notes ?? []) {
          const a = all.find(x => x.file.id === fileOf.get(id));
          if (!a) continue;
          const v = viewFor(g, a);
          for (const s of a.spans.filter(s => s.unit !== 'heading')) cands.push({ key: s.key, score: tokenize(s.text).filter(t => want.has(t)).length, shown: v.delivered.includes(s) });
        }
        const best = Math.max(0, ...cands.map(c => c.score));
        const top = cands.filter(c => best > 0 && c.score === best);
        const pick = (at: Map<string, number>) => { const ps = top.map(c => at.get(c.key)).filter((x): x is number => typeof x === 'number'); return ps.length ? Math.min(...ps) : null; };
        rows.push({ n: i + 1, readable: top.some(c => c.shown), oldAt: pick(oldAt), newAt: pick(newAt) });
      });
      return rows;
    })();
    recordUserMany(root, answers.filter(a => a.wanted).map(({ fileId, key, d }) => ({ fileId, key, d })));
    for (const n of privateNotes.filter(n => n.wanted)) updateItem(n.fileId, { share: 'private' }, root);
    await sweep(root, {});
    const wantedOnly = readable();
    const afterWanted = await list();
    recordUserMany(root, answers.filter(a => !a.wanted).map(({ fileId, key, d }) => ({ fileId, key, d })));
    for (const n of privateNotes.filter(n => !n.wanted)) updateItem(n.fileId, { share: 'private' }, root);
    await sweep(root, {});
    const allAnswers = readable();
    const afterAll = await list();
    ui.close();

    const result = {
      label: 'practice: this person and their app run were seen while the feature was built',
      person: path.basename(personFile),
      notes: person.notes.length,
      appCallsReplayed: replayed,
      review: { questionsBefore: before.total, appsLookedForBefore: before.wantedTotal, questions: after.total, appsLookedFor: after.wantedTotal, linesMarked: marked.size },
      answers: { recorded: decisions.length, mappedToLines: answers.length, onLinesAppsLookedFor: answers.filter(a => a.wanted).length, wholeNotesKeptPrivate: privateNotes.length, wholeNotesWithALineAppsLookedFor: privateNotes.filter(n => n.wanted).length },
      questionsLeft: { afterAnswersOnLinesAppsLookedFor: afterWanted.total, afterAllAnswers: afterAll.total },
      evidenceReadableByTheApp: { noAnswers: none, onlyAnswersOnLinesAppsLookedFor: wantedOnly, allAnswers },
      answerLineInTheReview: reach,
    };
    fs.writeFileSync(out, JSON.stringify(result, null, 1));
    console.log(JSON.stringify(result, null, 1));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1); });
