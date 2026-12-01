/**
 * Deterministic fuzzing of the import parsers, through the function the /api/import/preview route calls
 * (prepareImport in src/import/report.ts), plus readZip and parseImport with a forced format.
 *
 * Seeds are real-shaped: the sample ChatGPT export, the files in tests/fixtures, and exports built to match the shapes
 * the parsers read (ChatGPT conversations.json mapping trees, Claude conversations/users/projects/memories, Gemini
 * Takeout JSON and HTML, an Obsidian vault, an OpenClaw workspace, Hermes memories, plain notes, a pasted memory list).
 * Every case is built and mutated by a seeded PRNG (mulberry32; nothing here calls Math.random or Date.now while
 * generating), so a seed and a case number rebuild the same input on any machine.
 *
 * Properties checked on every input:
 *   P1  only a clean, intended error: ImportError from prepareImport and parseImport, ZipError from readZip. No
 *       TypeError or RangeError, no stack overflow, no unhandled rejection, and no crash hidden behind the catch-all
 *       message (an ImportError with a cause) or swallowed by guard() (a file "skipped" for an unexpected problem).
 *   P2  finishes within 2 s, or 10 s for the large inputs (5 MB strings, 200,000 items, 20,000 zip entries, a
 *       280 MB zip entry); a case still running well past its budget is stopped and counted as a failure.
 *   P3  resident memory grows by at most 1.5 GB (measured before and after, and sampled while it runs).
 *   P4  nothing is written: no fs write call while parsing, nothing new in the temp folder that is the working
 *       directory and SHRUGBIT_HOME, no "evil" file next to it, and nothing at the absolute names the zips use.
 *   P5  every count in a returned report is a non-negative integer.
 * Extra checks, reported separately: the token ledger adds up; text planted in AI replies, agent and account files,
 * and in zip entries that must be refused never comes back as an imported document; unmutated seeds give the right
 * answer (format, document count, planted text present).
 *
 *   npx tsx scripts/fuzz-import.ts --count 5000 --seed 1
 *   npx tsx scripts/fuzz-import.ts --seed 1 --case 1234      (one case again, with its full result)
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import v8 from 'node:v8';
import vm from 'node:vm';
import inspector from 'node:inspector';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { syncBuiltinESMExports } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { constants as zc, crc32, deflateRawSync } from 'node:zlib';
import { prepareImport, type ImportReport } from '../src/import/report.js';
import { FORMATS, ImportError, parseImport, type ImportFormat, type ImportInput, type ParsedImport } from '../src/import/formats.js';
import { readZip, writeZip, ZipError, type VirtualFile } from '../src/import/zip.js';
import { sampleChatgptExport } from '../src/import/sample-export.js';

// ---------- Limits and names ----------

const MiB = 1024 * 1024;
export const HUGE_BYTES = 5 * MiB;
export const MANY_ITEMS = 200_000;
export const ZIP_ENTRIES = 20_000;
export const MAX_DEPTH = 10_000;
export const BUDGET_MS = { normal: 2_000, heavy: 10_000 };
export const MEMORY_LIMIT_BYTES = 1.5 * 1024 * MiB;
/** The reason guard() gives when a parser threw something it did not mean to. */
const GUARD_REASON = 'could not be read because of an unexpected problem';
const LEDGER_NOTE = 'The token ledger does not add up';
const EVIL_TEXT = 'NEVER-EVIL-CONTENT';
const DUP_TEXT = 'NEVER-DUP-SECOND';
const ABS_EVIL = ['/tmp/shrugbit-fuzz-abs-evil.md', '/evil'];
const TRAVERSAL = ['../../evil', '..\\..\\evil', 'a/../../evil', './../evil', '../evil', 'notes/../../../evil', '....//evil'];
const ABSOLUTE = ['/tmp/shrugbit-fuzz-abs-evil.md', '/evil', 'C:\\evil.md', 'C:/evil.md', '\\\\server\\share\\evil.md', '//server/share/evil.md'];

const te = new TextEncoder();
const td = new TextDecoder();
const HERE = path.dirname(fileURLToPath(import.meta.url));
export const PROJECT_ROOT = path.resolve(HERE, '..');
const FIXTURE_DIR = path.join(PROJECT_ROOT, 'tests', 'fixtures');

// ---------- PRNG (mulberry32) ----------

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Each case has its own stream, so case N is rebuilt without generating cases 0..N-1. */
export function caseSeed(seed: number, index: number): number {
  const r = mulberry32((Math.imul(seed >>> 0, 0x9e3779b1) ^ Math.imul(index + 1, 0x85ebca6b)) >>> 0);
  r();
  return Math.floor(r() * 4294967296) >>> 0;
}

class Rng {
  private readonly next: () => number;
  constructor(seed: number) { this.next = mulberry32(seed); }
  float(): number { return this.next(); }
  int(n: number): number { return Math.floor(this.next() * n); }
  range(lo: number, hi: number): number { return lo + this.int(hi - lo + 1); }
  chance(p: number): boolean { return this.next() < p; }
  pick<T>(xs: readonly T[]): T { return xs[this.int(xs.length)]; }
  some<T>(xs: readonly T[], lo: number, hi: number): T[] {
    const pool = [...xs];
    const out: T[] = [];
    for (let n = Math.min(pool.length, this.range(lo, hi)); n > 0; n--) out.push(pool.splice(this.int(pool.length), 1)[0]);
    return out;
  }
  weighted<T>(xs: ReadonlyArray<readonly [T, number]>): T {
    let r = this.next() * xs.reduce((n, [, w]) => n + w, 0);
    for (const [x, w] of xs) if ((r -= w) < 0) return x;
    return xs[xs.length - 1][0];
  }
}

// ---------- Fixtures ----------

let fixtureCache: Map<string, Uint8Array> | null = null;
function fixtures(): Map<string, Uint8Array> {
  if (!fixtureCache) {
    fixtureCache = new Map();
    // Sorted and filtered, so a Finder .DS_Store or a new fixture of another type cannot change what a seed builds.
    for (const name of fs.readdirSync(FIXTURE_DIR).sort()) {
      if (name.startsWith('.') || !/\.(md|txt|json)$/i.test(name)) continue;
      fixtureCache.set(name, new Uint8Array(fs.readFileSync(path.join(FIXTURE_DIR, name))));
    }
  }
  return fixtureCache;
}
function fixture(name: string): Uint8Array {
  const f = fixtures().get(name);
  if (!f) throw new Error(`missing fixture ${name}`);
  return f;
}
const fixtureText = (name: string) => td.decode(fixture(name));

// ---------- Seeds: real-shaped exports ----------

export type Family = 'chatgpt-sample' | 'chatgpt-built' | 'claude' | 'gemini-json' | 'gemini-html' | 'obsidian' | 'openclaw' | 'hermes' | 'markdown' | 'paste' | 'lone-json';
export const FAMILIES: Family[] = ['chatgpt-sample', 'chatgpt-built', 'claude', 'gemini-json', 'gemini-html', 'obsidian', 'openclaw', 'hermes', 'markdown', 'paste', 'lone-json'];

interface VFile { path: string; json?: unknown; text?: string; bytes?: Uint8Array }
interface Draft {
  family: Family;
  native: ImportFormat | null;
  files: VFile[];
  paste?: string;
  /** Text that must come back in an unmutated case. */
  plant: string[];
  expectDocs?: number;
  expectError?: boolean;
}

const T0 = 1_759_000_000;
const iso = (d: number, h: number, m: number, s = 0, ms = 0) => new Date(Date.UTC(2026, 8, d, h, m, s, ms)).toISOString();

function chatgptSample(): Draft {
  const files: VFile[] = sampleChatgptExport().map(f => (f.path.endsWith('.json') ? { path: f.path, json: JSON.parse(td.decode(f.data)) } : { path: f.path, bytes: f.data }));
  return { family: 'chatgpt-sample', native: 'chatgpt', files, plant: ['Columbia Gorge', 'billing migration', 'sertraline'], expectDocs: 10 };
}

function chatgptBuilt(rng: Rng, control: boolean): Draft {
  const text = (s: string) => ({ content_type: 'text', parts: [s] });
  const msg = (id: string, role: string, content: unknown, t: number | null, meta: Record<string, unknown> = {}, recipient = 'all') => ({
    id, author: { role, name: role === 'tool' ? 'browser' : null, metadata: {} }, create_time: t, update_time: null, content,
    status: 'finished_successfully', end_turn: role === 'assistant' ? true : null, weight: 1, metadata: { ...meta }, recipient, channel: null,
  });
  const node = (id: string, parent: string | null, children: string[], message: unknown) => ({ id, message, parent, children });
  const c1 = {
    id: '67e1c0de-0000-4000-8000-000000000001', conversation_id: '67e1c0de-0000-4000-8000-000000000001', title: 'Espresso machines',
    create_time: T0 + 0.25, update_time: T0 + 600.5, current_node: 'a5', default_model_slug: 'gpt-4o', is_archived: false, gizmo_id: null, safe_urls: [],
    mapping: {
      'client-created-root': node('client-created-root', null, ['sys0'], null),
      sys0: node('sys0', 'client-created-root', ['ctx1'], msg('sys0', 'system', text('NEVER-SYSTEM-PROMPT'), null, { is_visually_hidden_from_conversation: true })),
      ctx1: node('ctx1', 'sys0', ['u1'], msg('ctx1', 'user', { content_type: 'user_editable_context', user_profile: 'The user lives in Portland.', user_instructions: 'Answer briefly.' }, null, { is_visually_hidden_from_conversation: true })),
      u1: node('u1', 'ctx1', ['a1', 'a2'], msg('u1', 'user', text('I want a quiet espresso machine under 600 dollars. PLANTED-CG-1'), T0 + 1)),
      a1: node('a1', 'u1', [], msg('a1', 'assistant', text('NEVER-AI-OLD-BRANCH A single boiler is fine.'), T0 + 2, { model_slug: 'gpt-4o' })),
      a2: node('a2', 'u1', ['u2'], msg('a2', 'assistant', text('NEVER-AI-1 Consider a dual boiler.'), T0 + 3, { model_slug: 'gpt-4o' })),
      u2: node('u2', 'a2', ['t1'], msg('u2', 'user', { content_type: 'multimodal_text', parts: [{ content_type: 'image_asset_pointer', asset_pointer: 'sediment://file_00000000a1b2c3d4e5f6', size_bytes: 9867, width: 64, height: 64, fovea: null, metadata: { dalle: null, sanitized: true } }, 'Also I prefer matte black. PLANTED-CG-2'] }, T0 + 4)),
      t1: node('t1', 'u2', ['a3'], msg('t1', 'tool', { content_type: 'tether_browsing_display', result: 'NEVER-TOOL-OUTPUT', summary: null, assets: [], tether_id: null }, T0 + 5)),
      a3: node('a3', 't1', ['a4'], msg('a3', 'assistant', { content_type: 'thoughts', thoughts: [{ summary: 'Comparing machines', content: 'NEVER-THOUGHTS', chunks: [], finished: true }], source_analysis_msg_id: 'a3x' }, T0 + 6)),
      a4: node('a4', 'a3', ['u3'], msg('a4', 'assistant', { content_type: 'code', language: 'unknown', response_format_name: null, text: 'NEVER-CODE search("quiet espresso")' }, T0 + 7, {}, 'web')),
      u3: node('u3', 'a4', ['a5'], msg('u3', 'user', text('Which one is the quietest? PLANTED-CG-3'), T0 + 8)),
      a5: node('a5', 'u3', [], msg('a5', 'assistant', text('NEVER-AI-2 The quietest has a rotary pump.'), T0 + 9, { model_slug: 'gpt-4o' })),
    },
  };
  const c2 = {
    id: '67e1c0de-0000-4000-8000-000000000002', conversation_id: '67e1c0de-0000-4000-8000-000000000002', title: 'Trip packing',
    create_time: T0 + 86_400.5, update_time: T0 + 86_500, current_node: 'b4', default_model_slug: 'gpt-4o-mini',
    mapping: {
      root: node('root', null, ['b1'], null),
      b1: node('b1', 'root', ['b2'], msg('b1', 'user', text('Packing for a rainy weekend in the Gorge. PLANTED-CG-4'), T0 + 86_401)),
      b2: node('b2', 'b1', ['b3x', 'b3'], msg('b2', 'assistant', text('NEVER-AI-3 Bring layers.'), T0 + 86_402)),
      b3x: node('b3x', 'b2', [], msg('b3x', 'user', text('An older wording of my reply.'), T0 + 86_403)),
      b3: node('b3', 'b2', ['b4'], msg('b3', 'user', text('I also need a small stove. PLANTED-CG-5'), T0 + 86_404)),
      b4: node('b4', 'b3', [], msg('b4', 'assistant', text('NEVER-AI-4 A canister stove works.'), T0 + 86_405)),
    },
  };
  const list = [c1, c2];
  return {
    family: 'chatgpt-built', native: 'chatgpt',
    files: [
      { path: 'conversations.json', json: !control && rng.chance(0.15) ? { conversations: list } : list },
      { path: 'user.json', json: { id: 'user-AbCdEf123456', email: 'NEVER-EMAIL@example.com', chatgpt_plus_user: true, phone_number: '+15555550123' } },
      { path: 'message_feedback.json', json: [] },
      { path: 'shared_conversations.json', json: [] },
      { path: 'chat.html', text: '<!DOCTYPE html><html><head><title>ChatGPT Data Export</title></head><body><div id="root"></div><script>var jsonData = [{"title":"Espresso machines"}];</script>NEVER-CHAT-HTML</body></html>' },
      { path: 'file-AbC123DeF456-photo.png', bytes: fixture('photo-renamed.md') },
    ],
    plant: ['PLANTED-CG-1', 'PLANTED-CG-2', 'PLANTED-CG-3', 'PLANTED-CG-4', 'PLANTED-CG-5'],
    expectDocs: 2,
  };
}

const CLAUDE_ROOT = '00000000-0000-4000-8000-000000000000';
function claude(): Draft {
  const U = (n: number) => `c1a0de00-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const at = (m: number) => iso(1, 10, m);
  const human = (uuid: string, parent: string, text: string, t: string, extra: Record<string, unknown> = {}) => ({
    uuid, text: 'This block is not supported on your current device yet', content: [{ start_timestamp: t, stop_timestamp: t, type: 'text', text, citations: [] }],
    sender: 'human', created_at: t, updated_at: t, attachments: [], files: [], parent_message_uuid: parent, ...extra,
  });
  const assistant = (uuid: string, parent: string, text: string, t: string, blocks: unknown[] = []) => ({
    uuid, text, content: [...blocks, { type: 'text', text, citations: [] }], sender: 'assistant', created_at: t, updated_at: t, attachments: [], files: [], parent_message_uuid: parent,
  });
  const conv1 = {
    uuid: U(1), name: 'Rust ownership', summary: 'NEVER-CLAUDE-SUMMARY', created_at: at(0), updated_at: at(30), account: { uuid: U(900) }, current_leaf_message_uuid: U(16),
    chat_messages: [
      human(U(11), CLAUDE_ROOT, 'I am learning Rust on weekends. PLANTED-CL-1', at(1), {
        attachments: [{ file_name: 'notes.txt', file_size: 24, file_type: 'txt', extracted_content: 'NEVER-ATTACHED-DOC' }], files: [{ file_name: 'diagram.png', file_uuid: U(700) }],
      }),
      assistant(U(12), U(11), 'NEVER-CLAUDE-ANSWER-1', at(2), [
        { type: 'thinking', thinking: 'NEVER-THINKING', summaries: [{ summary: 'Thinking about lifetimes' }], cut_off: false },
        { type: 'tool_use', name: 'web_search', input: { query: 'NEVER-TOOL-INPUT rust lifetimes' } },
        { type: 'tool_result', name: 'web_search', content: [{ type: 'text', text: 'NEVER-TOOL-RESULT' }], is_error: false },
        { type: 'token_budget' },
      ]),
      human(U(13), U(12), 'An earlier wording of my follow-up.', at(3)),
      assistant(U(14), U(13), 'NEVER-CLAUDE-ANSWER-OLD', at(4)),
      human(U(15), U(12), 'Show me a borrow checker example. PLANTED-CL-2', at(5)),
      assistant(U(16), U(15), 'NEVER-CLAUDE-ANSWER-2', at(6)),
    ],
  };
  const conv2 = {
    uuid: U(2), name: 'Sourdough', summary: '', created_at: at(40), updated_at: at(50), account: { uuid: U(900) },
    chat_messages: [
      { uuid: U(21), text: 'My starter is sluggish in winter. PLANTED-CL-3', content: [{ type: 'text', text: 'My starter is sluggish in winter. PLANTED-CL-3' }], sender: 'human', created_at: at(41), updated_at: at(41), attachments: [], files: [] },
      { uuid: U(22), text: 'NEVER-CLAUDE-ANSWER-3', content: [{ type: 'text', text: 'NEVER-CLAUDE-ANSWER-3' }], sender: 'assistant', created_at: at(42), updated_at: at(42), attachments: [], files: [] },
    ],
  };
  return {
    family: 'claude', native: 'claude',
    files: [
      { path: 'conversations.json', json: [conv1, conv2] },
      { path: 'users.json', json: [{ uuid: U(900), full_name: 'NEVER-FULLNAME', email_address: 'NEVER-EMAIL-CL@example.com', verified_phone_number: null }] },
      { path: 'projects.json', json: [{ uuid: U(800), name: 'Garden planner', description: 'NEVER-PROJECT-DESC', is_private: true, is_starter_project: false, prompt_template: 'NEVER-PROMPT-TEMPLATE', created_at: at(0), updated_at: at(0), creator: { uuid: U(900), full_name: 'NEVER-FULLNAME' }, docs: [{ uuid: U(801), filename: 'beds.md', content: 'NEVER-PROJECT-DOC', created_at: at(0) }] }] },
      { path: 'memories.json', json: [{ conversations_memory: 'Prefers metric units and short answers. PLANTED-CL-4', project_memories: { [U(800)]: 'Garden beds are four by eight feet. PLANTED-CL-5' }, account_uuid: U(900) }] },
    ],
    plant: ['PLANTED-CL-1', 'PLANTED-CL-2', 'PLANTED-CL-3', 'PLANTED-CL-4', 'PLANTED-CL-5'],
    expectDocs: 4,
  };
}

function geminiJson(): Draft {
  const entries = [
    { header: 'Gemini Apps', title: 'Prompted what about for bouldering? PLANTED-GM-2', time: iso(2, 9, 5, 0, 120), products: ['Gemini Apps'], activityControls: ['Gemini Apps Activity'], safeHtmlItem: [{ html: '<p>NEVER-GEMINI-ANSWER-2</p>' }] },
    { header: 'Gemini Apps', title: 'Created Canvas', time: iso(2, 9, 0), products: ['Gemini Apps'], activityControls: ['Gemini Apps Activity'] },
    { header: 'Gemini Apps', title: 'Prompted what is a good climbing shoe for beginners PLANTED-GM-1', time: iso(1, 18, 30, 0, 5), products: ['Gemini Apps'], activityControls: ['Gemini Apps Activity'], safeHtmlItem: [{ html: '<p>NEVER-GEMINI-ANSWER-1</p><ul><li>Fit matters most</li></ul>' }, { html: '<p>Sources</p>' }], attachedFiles: ['shoe.jpg'], imageFile: 'shoe.jpg', subtitles: [{ name: 'Gem: Climbing coach' }] },
    { header: 'Search', title: 'Searched for climbing gym near me', titleUrl: 'https://www.google.com/search?q=climbing+gym', time: iso(1, 18, 0), products: ['Search'], activityControls: ['Web & App Activity'], locationInfos: [{ name: 'At this general area', source: 'From your device' }] },
    { header: 'Gemini Apps', title: 'Prompted \u200bplan a rest day PLANTED-GM-3', time: iso(1, 7, 45), products: ['Gemini Apps'], activityControls: ['Gemini Apps Activity'] },
  ];
  return {
    family: 'gemini-json', native: 'gemini',
    files: [{ path: 'Takeout/My Activity/Gemini Apps/MyActivity.json', json: entries }, { path: 'Takeout/archive_browser.html', text: '<html><body>Takeout archive</body></html>' }],
    plant: ['PLANTED-GM-1', 'PLANTED-GM-2', 'PLANTED-GM-3'],
    expectDocs: 2,
  };
}

export function geminiBlock(header: string, first: string): string {
  return `<div class="outer-cell mdl-cell mdl-cell--12-col mdl-shadow--2dp"><div class="mdl-grid"><div class="header-cell mdl-cell mdl-cell--12-col"><p class="mdl-typography--title">${header}<br></p></div>`
    + `<div class="content-cell mdl-cell mdl-cell--6-col mdl-typography--body-1">${first}</div><div class="content-cell mdl-cell mdl-cell--6-col mdl-typography--body-1 mdl-typography--text-right"></div>`
    + `<div class="content-cell mdl-cell mdl-cell--12-col mdl-typography--caption"><b>Products:</b><br>&emsp;${header}<br><b>Why is this here?</b><br>&emsp;This activity was saved to your Google Account because the following settings were on:&nbsp;Gemini Apps Activity.</div></div></div>`;
}

function geminiHtml(): Draft {
  const html = '<!DOCTYPE html><html><head><meta charset="utf-8"><title>My Activity</title><style>.mdl-grid{display:flex}</style></head><body><div class="mdl-grid">'
    + geminiBlock('Gemini Apps', 'Prompted&nbsp;which tent fits two people and a dog? PLANTED-GH-1<br>Sep 2, 2026, 9:05:00 AM UTC<br><p>NEVER-GH-ANSWER-1</p>')
    + geminiBlock('Gemini Apps', 'Created Canvas<br>Sep 2, 2026, 9:00:00 AM UTC')
    + geminiBlock('Search', 'Searched for&nbsp;<a href="https://www.google.com/search?q=tents">tents</a><br>Sep 1, 2026, 6:00:00 PM UTC')
    + geminiBlock('Gemini Apps', 'Prompted&nbsp;is a 3-season tent enough for &quot;shoulder season&quot;? PLANTED-GH-2<br>Sep 1, 2026, 5:30:00 PM UTC<br><p>NEVER-GH-ANSWER-2</p>')
    + '</div></body></html>';
  return { family: 'gemini-html', native: 'gemini', files: [{ path: 'Takeout/My Activity/Gemini Apps/MyActivity.html', text: html }], plant: ['PLANTED-GH-1', 'PLANTED-GH-2'], expectDocs: 2 };
}

function obsidian(): Draft {
  return {
    family: 'obsidian', native: 'obsidian',
    files: [
      { path: 'MyVault/.obsidian/app.json', json: { legacyEditor: false, livePreview: true, promptDelete: false, attachmentFolderPath: 'img', note: 'NEVER-OBS-SETTINGS' } },
      { path: 'MyVault/.obsidian/workspace.json', json: { main: { id: 'a1b2', type: 'split', children: [] }, lastOpenFiles: ['Daily/2026-09-01.md'] } },
      { path: 'MyVault/.obsidian/plugins/dataview/data.json', json: { renderNullAs: '\\-', note: 'NEVER-OBS-PLUGIN' } },
      { path: 'MyVault/Daily/2026-09-01.md', text: '---\ntags: [climbing, family]\ncreated: 2026-09-01\n---\n# Monday\nMet [[Anna|my sister]] at [[Gym]] after work. PLANTED-OB-1\n![[photo.png]]\n- [ ] Book the [[Physio#Tuesday|physio]] visit\n' },
      { path: 'MyVault/Reading diet.md', text: fixtureText('obsidian-reading.md') },
      { path: 'MyVault/Projects/Garden.md', text: '---\ntags:\n  - garden\n  - "outdoors"\naliases: [Veg beds]\n---\nRaised beds get six hours of sun. PLANTED-OB-2\n![bed layout](img/beds.png)\nSee [[Daily/2026-09-01]].\n' },
      { path: 'MyVault/img/photo.png', bytes: fixture('photo-renamed.md') },
      { path: 'MyVault/.trash/old idea.md', text: 'NEVER-OBS-TRASH' },
    ],
    plant: ['PLANTED-OB-1', 'PLANTED-OB-2'],
  };
}

function openclaw(): Draft {
  return {
    family: 'openclaw', native: 'openclaw',
    files: [
      { path: 'workspace/USER.md', text: '# USER\n- 2026-09-01: Prefers bullet points over prose. PLANTED-OC-1\n- 2026-09-10: Works in Pacific time.\n' },
      { path: 'workspace/MEMORY.md', text: 'Shipped the pricing page on Sep 12. PLANTED-OC-2\n' },
      { path: 'workspace/SOUL.md', text: 'You are Claw, a calm assistant. NEVER-AGENT-SOUL\n' },
      { path: 'workspace/AGENTS.md', text: '# Agents\n## Tools\n- browser: NEVER-AGENT-TOOLS\n' },
      { path: 'workspace/IDENTITY.md', text: 'name: Claw NEVER-AGENT-IDENTITY\n' },
      { path: 'workspace/HEARTBEAT.md', text: 'Check mail every hour. NEVER-AGENT-HEARTBEAT\n' },
      { path: 'workspace/memory/2026-09-20.md', text: '# 2026-09-20\nMoved the standup to 9:30. PLANTED-OC-3\n' },
      { path: 'workspace/skills/weekly-review/SKILL.md', text: fixtureText('SKILL.md') },
    ],
    plant: ['PLANTED-OC-1', 'PLANTED-OC-2', 'PLANTED-OC-3'],
  };
}

function hermes(): Draft {
  return {
    family: 'hermes', native: 'hermes',
    files: [
      { path: '.hermes/memories/MEMORY.md', text: 'Prefers fish shell over bash. PLANTED-HE-1\n§\nThe staging cluster is called "kestrel".\nIt runs on three nodes. PLANTED-HE-2\n§\nUses uv for Python projects.' },
      { path: '.hermes/memories/USER.md', text: 'Name is Maya. PLANTED-HE-3\n§\nTimezone is America/Los_Angeles.' },
      { path: '.hermes/config.yaml', text: 'memory_char_limit: 2200\nuser_char_limit: 1375\n# NEVER-HE-CONFIG\n' },
    ],
    plant: ['PLANTED-HE-1', 'PLANTED-HE-2', 'PLANTED-HE-3'],
  };
}

function markdown(): Draft {
  const files: VFile[] = [];
  for (const [name, data] of fixtures()) {
    // The wikilink note would make the folder an Obsidian vault; it is in the obsidian seed instead.
    if (name === 'obsidian-reading.md' || !/\.(md|txt)$/i.test(name)) continue;
    files.push({ path: `notes/${name}`, bytes: data });
  }
  files.push({ path: 'notes/today.md', text: '# Today\nBooked the dentist for October. PLANTED-MD-1\n' });
  return { family: 'markdown', native: 'markdown', files, plant: ['PLANTED-MD-1'] };
}

function paste(): Draft {
  return {
    family: 'paste', native: 'memory-text', files: [],
    paste: `${fixtureText('chatgpt-memories.txt')}- Is training for a half marathon in March. PLANTED-PA-1\n`,
    plant: ['PLANTED-PA-1'], expectDocs: 5,
  };
}

function loneJson(): Draft {
  return { family: 'lone-json', native: null, files: [{ path: 'ridge-reference.json', json: JSON.parse(fixtureText('ridge-reference.json')) }], plant: [], expectError: true };
}

const BUILDERS: Record<Family, (rng: Rng, control: boolean) => Draft> = {
  'chatgpt-sample': chatgptSample, 'chatgpt-built': chatgptBuilt, claude, 'gemini-json': geminiJson, 'gemini-html': geminiHtml,
  obsidian, openclaw, hermes, markdown, paste, 'lone-json': loneJson,
};

// ---------- Mutations ----------

export const MUTATIONS = [
  // Asked for
  'byte-flip', 'truncate', 'json-delete-key', 'json-dup-key', 'json-type-swap', 'json-deep-nest', 'json-huge-string', 'text-huge',
  'json-many-items', 'text-many-lines', 'unicode-edge', 'invalid-utf8', 'mapping-cycle', 'zip-traversal', 'zip-absolute',
  'zip-many-entries', 'zip-bomb', 'zip-dup-names', 'zip-truncated-cd', 'zip-encrypted',
  // Further lenses
  'proto-names', 'numeric-edge', 'dict-splice', 'claude-branch', 'zip-symlink', 'zip-method', 'zip-data-descriptor', 'zip-nonutf8-name',
  'zip-overlap', 'zip-zip64', 'zip-comment', 'zip-split', 'files-evil-names', 'files-dup-names', 'files-bad-entries', 'envelope',
] as const;
export type Mutation = typeof MUTATIONS[number];
const HEAVY = new Set<Mutation>(['json-huge-string', 'text-huge', 'json-many-items', 'text-many-lines', 'zip-many-entries']);
const JSON_FAMILIES = new Set<Family>(['chatgpt-sample', 'chatgpt-built', 'claude', 'gemini-json', 'lone-json']);
const TEXT_FAMILIES = new Set<Family>(['gemini-html', 'obsidian', 'openclaw', 'hermes', 'markdown', 'paste']);

function compatible(m: Mutation, f: Family): boolean {
  if (m.startsWith('json-') || m === 'proto-names' || m === 'numeric-edge') return JSON_FAMILIES.has(f);
  if (m === 'mapping-cycle') return f === 'chatgpt-sample' || f === 'chatgpt-built';
  if (m === 'claude-branch') return f === 'claude';
  if (m === 'text-huge' || m === 'text-many-lines') return TEXT_FAMILIES.has(f);
  if (m === 'unicode-edge' || m === 'dict-splice' || m === 'envelope' || m === 'truncate') return true;
  return f !== 'paste'; // bytes, zip and file-list mutations need files
}

interface OpSpec { m: Mutation; variant?: string }

/** Every mutation, and the variants the brief names, run at least once at the start of every campaign. */
const COVER: OpSpec[] = [
  ...MUTATIONS.filter(m => !['mapping-cycle', 'unicode-edge', 'json-deep-nest', 'zip-bomb', 'json-many-items', 'text-many-lines'].includes(m)).map(m => ({ m })),
  { m: 'mapping-cycle', variant: 'self-parent' }, { m: 'mapping-cycle', variant: 'mutual-parent' }, { m: 'mapping-cycle', variant: 'missing-child' },
  { m: 'unicode-edge', variant: 'lone-surrogate' }, { m: 'unicode-edge', variant: 'rtl-override' }, { m: 'unicode-edge', variant: 'zero-width' }, { m: 'unicode-edge', variant: 'nul' },
  { m: 'json-deep-nest', variant: 'array' }, { m: 'json-deep-nest', variant: 'object' }, { m: 'json-deep-nest', variant: 'mixed' },
  { m: 'zip-bomb', variant: 'claims-small' }, { m: 'zip-bomb', variant: 'claims-huge' }, { m: 'zip-bomb', variant: 'claims-under-limit' }, { m: 'zip-bomb', variant: 'ratio-ok' },
  { m: 'json-many-items', variant: 'top-list' }, { m: 'json-many-items', variant: 'nested' }, { m: 'json-many-items', variant: 'mapping-chain' },
  { m: 'text-many-lines', variant: 'bullets' }, { m: 'text-many-lines', variant: 'sections' },
];

const OP_WEIGHTS: Array<readonly [Mutation, number]> = MUTATIONS.map(m => [m, HEAVY.has(m) || m === 'zip-bomb' ? 1 : m.startsWith('zip-') || m.startsWith('files-') || m === 'envelope' ? 2 : 5] as const);
const FAMILY_WEIGHTS: Array<readonly [Family, number]> = [
  ['chatgpt-sample', 3], ['chatgpt-built', 4], ['claude', 4], ['gemini-json', 3], ['gemini-html', 2], ['obsidian', 2], ['openclaw', 2], ['hermes', 2], ['markdown', 2], ['paste', 2], ['lone-json', 1],
];

export type Profile = 'full' | 'quick';
export type Container = 'zip' | 'files' | 'octet' | 'text';

interface Plan { family: Family; ops: OpSpec[]; control: boolean }

function planCase(index: number, rng: Rng, profile: Profile): Plan {
  if (index < COVER.length) {
    const spec = COVER[index];
    const families = FAMILIES.filter(f => compatible(spec.m, f) && !(spec.m === 'zip-bomb' && f === 'lone-json'));
    return { family: rng.pick(families), ops: [spec], control: false };
  }
  if (index < COVER.length + FAMILIES.length) return { family: FAMILIES[index - COVER.length], ops: [], control: true };
  const family = rng.weighted(FAMILY_WEIGHTS);
  if (rng.chance(0.06)) return { family, ops: [], control: true };
  const want = 1 + (rng.chance(0.35) ? 1 : 0) + (rng.chance(0.12) ? 1 : 0);
  const ops: OpSpec[] = [];
  let heavy = false;
  for (let tries = 0; tries < 40 && ops.length < want; tries++) {
    const m = rng.weighted(OP_WEIGHTS);
    if (!compatible(m, family) || ops.some(o => o.m === m)) continue;
    if (HEAVY.has(m) && (heavy || profile === 'quick')) continue;
    if (m === 'envelope' && ops.length) continue;
    ops.push({ m });
    heavy ||= HEAVY.has(m);
  }
  if (!ops.length) ops.push({ m: family === 'paste' ? 'unicode-edge' : 'byte-flip' });
  return { family, ops, control: false };
}

// ---------- JSON trees: slots, markers and serialization ----------

interface Slot { parent: Record<string, unknown> | unknown[]; key: string | number; value: unknown; pkey: string | number | null }
interface Markers { map: Map<string, string>; n: number }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const kindOf = (v: unknown) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);

/** Every value in a tree, without recursion. The holder makes the root a slot too. */
function walk(holder: { v: unknown }, cap = 300_000): Slot[] {
  const out: Slot[] = [];
  const stack: Array<[Record<string, unknown> | unknown[], string | number, string | number | null]> = [[holder, 'v', null]];
  while (stack.length && out.length < cap) {
    const [p, k, pk] = stack.pop()!;
    const v = (p as Record<string | number, unknown>)[k];
    out.push({ parent: p, key: k, value: v, pkey: pk });
    if (Array.isArray(v)) for (let i = v.length - 1; i >= 0; i--) stack.push([v, i, k]);
    else if (isObj(v)) for (const kk of Object.keys(v).reverse()) stack.push([v, kk, k]);
  }
  return out;
}

const set = (s: Slot, v: unknown) => { (s.parent as Record<string | number, unknown>)[s.key] = v; };

/** A placeholder string that serialization swaps for raw JSON text (deep nesting, 200,000 items, duplicate keys). */
function marker(mk: Markers, replacement: string): string {
  const k = `\u0001M${mk.n++}\u0001`;
  mk.map.set(JSON.stringify(k), replacement);
  return k;
}

function serializeJson(v: unknown, mk: Markers): string {
  let s = JSON.stringify(v) ?? 'null';
  for (const [quoted, rep] of mk.map) if (s.includes(quoted)) s = s.split(quoted).join(rep);
  return s;
}

const TEXTY = new Set(['parts', 'text', 'title', 'html', 'name', 'conversations_memory', 'thinking', 'extracted_content', 'result', 'summary', 'content', 'user_profile', 'user_instructions', 'thoughts', 'header']);
const texty = (s: Slot) => TEXTY.has(String(s.key)) || (typeof s.key === 'number' && TEXTY.has(String(s.pkey)));

function nest(depth: number, kind: string, payload: string): string {
  if (kind === 'array') return '['.repeat(depth) + payload + ']'.repeat(depth);
  if (kind === 'object') return '{"content":'.repeat(depth) + payload + '}'.repeat(depth);
  const half = Math.ceil(depth / 2);
  return '[{"parts":'.repeat(half) + payload + '}]'.repeat(half);
}

// ---------- Strings for the text mutations ----------

const DICT = [
  '[[', ']]', '![[', '![', '](', '[', ']', '<', '>', '</', '<script', '<style', '<br>', '<div class="outer-cell">', '<div class="content-cell">',
  '<div class="header-cell">', '&', '&#', '&#x', '&amp;', '&nbsp;', ';', '§', '\n§\n', '\n', '\r\n', '\r', '---\n', '...\n', '```', '~~~', '#', '# ',
  '- ', '* ', '+ ', '1. ', '[ ] ', '|', '. ', '.', '! ', '? ', '…', "'", '’', '"', '\\', '/', ':', ' ', '\t', '\u00a0', '\u3000', 'a', 'Z', '0', '9',
  'é', 'e\u0301', '日', '😀', '\u200b', '\u202e', 'Prompted ', 'This block is not supported on your current device yet', 'http://', '@', '%', '{', '}', ',',
];
const WORDS = ['I', 'my', 'the', 'a', 'prefer', 'like', 'quiet', 'espresso', 'hike', 'weekend', 'Rust', 'lifetimes', 'router', 'doctor', 'budget', 'Portland',
  'climbing', 'garden', 'and', 'but', 'not', 'is', 'was', 'Mr.', 'e.g.', 'U.S.', '3.5', '42', 'x', "don't", 'café'];
const CHARS = ['a', ' ', '\n', '.', '[', '<', '&', '-', '§', '日', '😀', 'é', '\u200b', '\t', '#', '!', "'"];
const PRINTABLE = ' abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.,;:!?\'"()[]{}<>/\\|-_=+*&^%$#@~`\n\téüñ日本語😀§…—';

function hugeString(rng: Rng, bytes = HUGE_BYTES): { text: string; variant: string } {
  // Long runs of one format token are where backtracking regexes and per-item work show up, so they get the most weight.
  const kind = rng.weighted([['run', 3], ['dict', 2], ['words', 2], ['char', 2], ['random', 1]] as const);
  let unit: string;
  if (kind === 'run') unit = rng.pick(DICT);
  else if (kind === 'dict') unit = Array.from({ length: rng.range(2, 3) }, () => rng.pick(DICT)).join('');
  else if (kind === 'words') unit = `${Array.from({ length: 64 }, () => rng.pick(WORDS)).join(' ')}${rng.pick(['. ', '\n', ' ', '! ', '\n\n'])}`;
  else if (kind === 'char') unit = rng.pick(CHARS);
  else {
    const cps = [...PRINTABLE];
    unit = Array.from({ length: 4096 }, () => rng.pick(cps)).join('');
  }
  const text = unit.repeat(Math.ceil(bytes / Buffer.byteLength(unit, 'utf8')));
  return { text, variant: `${kind}:${JSON.stringify(unit.slice(0, 16))}` };
}

const UNICODE: Record<string, string[]> = {
  'lone-surrogate': ['\ud800', '\udfff', '\udbff\ud800', 'x\ud83d', '\ude00y'],
  'rtl-override': ['\u202e', '\u202d', '\u2066\u2067\u2068\u2069', '\u200f', '\u202egnp.exe'],
  'zero-width': ['\u200b', '\u200c\u200d', '\u2060', '\ufeff', '\u180e', '\u00ad'],
  nul: ['\u0000', 'a\u0000b', '\u0000'.repeat(8)],
  control: ['\u001b[31m', '\u0007', '\u0008', '\u007f', '\u0085', '\u009b'],
  'tag-chars': ['\u{e0049}\u{e0047}\u{e004e}', '\u{e0001}', '\u{e007f}'],
  combining: [`e${'\u0301'.repeat(64)}`, '\u0489'.repeat(16)],
  'line-separators': ['\u2028', '\u2029', '\r', '\r\n', '\u000b', '\u000c'],
  noncharacters: ['\ufffe', '\uffff', '\u{10ffff}', '\u{1fffe}'],
  'emoji-zwj': ['👩‍👩‍👧‍👦', '🏳️‍🌈', '🇺🇸'],
};
const PROTO = ['__proto__', 'constructor', 'toString', 'valueOf', 'hasOwnProperty', 'isPrototypeOf', 'prototype', '__defineGetter__'];
const NUMBERS = [1e308, -1e308, 0, -1, 2 ** 53 + 2, 1e21, 4102444800, 253402300800, 8.64e12, -8.64e12, 5e-324, 1.5];
const TIMES = ['', 'not a date', '2026-13-45T25:61:61Z', '+275760-09-13T00:00:00.000Z', '-271821-04-20T00:00:00.000Z', '1969-12-31T23:59:59.999Z',
  '2100-01-01T00:00:00.000Z', '2026-09-01T10:00:00.000+14:00', '2026-09-01', '0', '9999-12-31T23:59:59.999Z', 'Sep 31, 2026, 25:00:00 PM UTC'];
const BAD_UTF8 = [[0xc0, 0x80], [0xc1, 0xbf], [0xed, 0xa0, 0x80], [0xed, 0xbf, 0xbf], [0xf4, 0x90, 0x80, 0x80], [0xf8, 0x88, 0x80, 0x80, 0x80],
  [0xff], [0xfe], [0x80], [0xbf], [0xe2, 0x82], [0xf0, 0x9f, 0x98], [0xe0, 0x80, 0xaf], [0xc3]];

function insertAt(s: string, at: number, piece: string): string { return s.slice(0, at) + piece + s.slice(at); }

// ---------- Zip building (our own writer, so headers can be bent) ----------

interface ZEntry {
  name: Uint8Array; data: Uint8Array; method: number; flags: number; localFlags?: number;
  size?: number; crc?: number; comp?: Uint8Array; madeBy?: number; extAttr?: number; descriptor?: boolean; extra?: Uint8Array;
  dupCentral?: boolean; centralSize?: number;
}
interface ZipOpts { comment?: Uint8Array; eocd?: { disk?: number; cdDisk?: number; count?: number; cdSize?: number }; zip64Locator?: boolean }
interface Layout { bytes: Uint8Array; cdOffset: number; cdSize: number; eocdOffset: number }

const DOS_DATE = ((2026 - 1980) << 9) | (9 << 5) | 1;

function zentry(name: string | Uint8Array, data: Uint8Array | string, method?: number): ZEntry {
  const d = typeof data === 'string' ? te.encode(data) : data;
  const n = typeof name === 'string' ? te.encode(name) : name;
  const nonAscii = typeof name === 'string' && /[^\x00-\x7f]/.test(name);
  return { name: n, data: d, method: method ?? (d.length ? 8 : 0), flags: nonAscii ? 0x800 : 0 };
}

function buildZip(entries: ZEntry[], o: ZipOpts = {}): Layout {
  const parts: Uint8Array[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const comp = e.comp ?? (e.method === 0 ? e.data : deflateRawSync(e.data));
    const crc = e.crc ?? crc32(e.data);
    const size = e.size ?? e.data.length;
    const extra = e.extra ?? new Uint8Array(0);
    const local = Buffer.alloc(30 + e.name.length + extra.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(e.localFlags ?? e.flags, 6);
    local.writeUInt16LE(e.method, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(e.descriptor ? 0 : crc, 14);
    local.writeUInt32LE(e.descriptor ? 0 : comp.length, 18);
    local.writeUInt32LE(e.descriptor ? 0 : size >>> 0, 22);
    local.writeUInt16LE(e.name.length, 26);
    local.writeUInt16LE(extra.length, 28);
    local.set(e.name, 30);
    local.set(extra, 30 + e.name.length);
    parts.push(local, comp);
    let len = local.length + comp.length;
    if (e.descriptor) {
      const dd = Buffer.alloc(16);
      dd.writeUInt32LE(0x08074b50, 0);
      dd.writeUInt32LE(crc, 4);
      dd.writeUInt32LE(comp.length, 8);
      dd.writeUInt32LE(size >>> 0, 12);
      parts.push(dd);
      len += 16;
    }
    const c = Buffer.alloc(46 + e.name.length + extra.length);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(e.madeBy ?? 20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(e.flags, 8);
    c.writeUInt16LE(e.method, 10);
    c.writeUInt16LE(0, 12);
    c.writeUInt16LE(DOS_DATE, 14);
    c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(comp.length, 20);
    c.writeUInt32LE((e.centralSize ?? size) >>> 0, 24);
    c.writeUInt16LE(e.name.length, 28);
    c.writeUInt16LE(extra.length, 30);
    c.writeUInt32LE(e.extAttr ?? 0, 38);
    c.writeUInt32LE(offset, 42);
    c.set(e.name, 46);
    c.set(extra, 46 + e.name.length);
    central.push(c);
    if (e.dupCentral) central.push(c);
    offset += len;
  }
  const cdOffset = offset;
  const cd = Buffer.concat(central);
  parts.push(cd);
  let pos = cdOffset + cd.length;
  if (o.zip64Locator) {
    const loc = Buffer.alloc(20);
    loc.writeUInt32LE(0x07064b50, 0);
    loc.writeBigUInt64LE(0n, 8);
    loc.writeUInt32LE(1, 16);
    parts.push(loc);
    pos += 20;
  }
  const comment = o.comment ?? new Uint8Array(0);
  const eocd = Buffer.alloc(22 + comment.length);
  const count = o.eocd?.count ?? central.length;
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(o.eocd?.disk ?? 0, 4);
  eocd.writeUInt16LE(o.eocd?.cdDisk ?? 0, 6);
  eocd.writeUInt16LE(count & 0xffff, 8);
  eocd.writeUInt16LE(count & 0xffff, 10);
  eocd.writeUInt32LE(o.eocd?.cdSize ?? cd.length, 12);
  eocd.writeUInt32LE(cdOffset, 16);
  eocd.writeUInt16LE(comment.length, 20);
  eocd.set(comment, 22);
  parts.push(eocd);
  return { bytes: new Uint8Array(Buffer.concat(parts)), cdOffset, cdSize: cd.length, eocdOffset: pos };
}

// A zip bomb from deflateRawSync of a zero buffer: 16 MiB of zeros deflate to about 16 KB, and full-flush chunks can be
// chained, so 1 GiB of zeros fits in about 1 MB and the whole zip stays under 5 MB.
let zeroChunk: Buffer | null = null;
function zeroDeflateChunk(): Buffer {
  zeroChunk ??= deflateRawSync(Buffer.alloc(16 * MiB), { level: 9, finishFlush: zc.Z_FULL_FLUSH });
  return zeroChunk;
}
function bombStream(inflated: number, storedPad = 0): Uint8Array {
  const parts: Uint8Array[] = [];
  for (let left = storedPad; left > 0;) {
    const len = Math.min(65_535, left);
    const h = Buffer.alloc(5);
    h.writeUInt16LE(len, 1);
    h.writeUInt16LE(~len & 0xffff, 3);
    parts.push(h, Buffer.alloc(len));
    left -= len;
  }
  const c = zeroDeflateChunk();
  for (let i = Math.ceil((inflated - storedPad) / (16 * MiB)); i > 0; i--) parts.push(c);
  parts.push(Buffer.from([0x03, 0x00]));
  return new Uint8Array(Buffer.concat(parts));
}
let ratioOkCrc: number | null = null;
const RATIO_OK = { chunks: 17, pad: 1.5 * MiB };
function zeroCrc(): number {
  if (ratioOkCrc === null) {
    let c = crc32(Buffer.alloc(RATIO_OK.pad));
    const z = Buffer.alloc(16 * MiB);
    for (let i = 0; i < RATIO_OK.chunks; i++) c = crc32(z, c);
    ratioOkCrc = c;
  }
  return ratioOkCrc;
}

/** Extra fields and AppleDouble files as macOS Archive Utility (Finder's Compress) writes them. */
const MAC_EXTRA = new Uint8Array([0x55, 0x54, 0x05, 0x00, 0x03, 0x80, 0x5c, 0xb5, 0x68, 0x75, 0x78, 0x0b, 0x00, 0x01, 0x04, 0xf5, 0x01, 0x00, 0x00, 0x04, 0x14, 0x00, 0x00, 0x00]);
const APPLE_DOUBLE = new Uint8Array([0x00, 0x05, 0x16, 0x07, 0x00, 0x02, 0x00, 0x00, ...te.encode('Mac OS X        '), 0x00, 0x02, 0x00, 0x00, 0x00, 0x09, 0x00, 0x00, 0x00, 0x32, 0x00, 0x00, 0x00, 0x20, 0x00, 0x00, 0x00, 0x02, 0x00, 0x00, 0x00, 0x52, 0x00, 0x00, 0x00, 0x00, ...new Uint8Array(46)]);

// ---------- Building a case ----------

export interface FuzzCase {
  seed: number;
  index: number;
  family: Family;
  container: Container;
  mutations: string[];
  heavy: boolean;
  control: boolean;
  input: unknown;
  /** The archive, when there is one: it is also run through readZip. */
  zipBytes?: Uint8Array;
  /** Also run through parseImport with this format forced. */
  forced?: ImportFormat;
  native: ImportFormat | null;
  plant: string[];
  expectDocs?: number;
  expectError?: boolean;
  /** No byte- or text-level change touched the files, so text planted in AI replies must stay out. */
  privacyEligible: boolean;
  digest: string;
}

interface State {
  rng: Rng;
  draft: Draft;
  mk: Markers;
  names: string[];
  heavy: boolean;
  eligible: boolean;
  byteOps: OpSpec[];
  zipOps: OpSpec[];
  fileOps: OpSpec[];
  envelope: OpSpec | null;
}

/** JSON files to try, export data files first (in a seeded order), then the rest. */
function jsonFiles(st: State): VFile[] {
  const js = st.draft.files.filter(f => f.json !== undefined);
  const isData = (f: VFile) => /conversations|activity|memories/i.test(path.posix.basename(f.path)) || js.length === 1;
  const shuffle = (xs: VFile[]) => st.rng.some(xs, xs.length, xs.length);
  const data = shuffle(js.filter(isData));
  const rest = shuffle(js.filter(f => !isData(f)));
  return st.rng.chance(0.85) ? [...data, ...rest] : [...rest, ...data];
}

function withSlots(f: VFile, fn: (slots: Slot[], holder: { v: unknown }) => string | null): string | null {
  const holder = { v: f.json };
  const r = fn(walk(holder), holder);
  f.json = holder.v;
  return r;
}

function pickSlot(st: State, slots: Slot[], pred: (s: Slot) => boolean, preferTexty = false): Slot | null {
  const ok = slots.filter(pred);
  if (!ok.length) return null;
  const tx = preferTexty ? ok.filter(texty) : [];
  return st.rng.pick(tx.length && st.rng.chance(0.75) ? tx : ok);
}

function typeSwap(rng: Rng, v: unknown): unknown {
  const to = rng.pick(['string', 'number', 'null', 'array', 'object', 'boolean'].filter(k => k !== kindOf(v)));
  switch (to) {
    case 'string': return rng.pick(['', 'x', '0', 'null', '[object Object]', ' ']);
    case 'number': return rng.pick([0, -1, 1, 1.5, 1e21, 4294967296]);
    case 'null': return null;
    case 'array': return rng.pick([[], [v], [null]]);
    case 'object': return rng.pick([{}, { value: v }, { 0: v }]);
    default: return rng.chance(0.5);
  }
}

/** A text target: a text file, or the paste. Returns a setter. */
function textTarget(st: State): { get: () => string; put: (s: string) => void; where: string } | null {
  const d = st.draft;
  if (d.paste !== undefined) return { get: () => d.paste!, put: s => { d.paste = s; }, where: 'paste' };
  const utf8 = (b: Uint8Array) => { try { new TextDecoder('utf-8', { fatal: true }).decode(b); return !b.includes(0); } catch { return false; } };
  const ts = d.files.filter(f => f.text !== undefined || (f.bytes && /\.(md|txt|html?)$/i.test(f.path) && utf8(f.bytes)));
  if (!ts.length) return null;
  const f = st.rng.pick(ts);
  if (f.text === undefined) { f.text = td.decode(f.bytes!); f.bytes = undefined; }
  return { get: () => f.text!, put: s => { f.text = s; }, where: path.posix.basename(f.path) };
}

/** Tiny but real-shaped records for 200,000-item lists; `i` makes each one distinct. */
function tinyItem(family: Family, top: boolean, sample: unknown, unique: boolean): (i: number) => string {
  const s = (i: number) => JSON.stringify(unique ? `x${i}` : 'x');
  if (top && (family === 'chatgpt-sample' || family === 'chatgpt-built')) return i => `{"mapping":{"u":{"message":{"author":{"role":"user"},"content":{"parts":[${s(i)}]}}}}}`;
  if (top && family === 'claude') return i => `{"name":"n","chat_messages":[{"sender":"human","text":${s(i)}}]}`;
  if (top && family === 'gemini-json') return i => `{"header":"Gemini Apps","title":${JSON.stringify(unique ? `Prompted q${i}` : 'Prompted q')},"time":"2026-09-01T10:00:00.000Z"}`;
  // Anything else: a shrunken copy of an element (strings cut to 6 characters, at most 4 keys, depth 3).
  const shrink = (v: unknown, depth: number): unknown => {
    if (typeof v === 'string') return v.slice(0, 6);
    if (Array.isArray(v)) return depth < 3 ? v.slice(0, 1).map(x => shrink(x, depth + 1)) : [];
    if (isObj(v)) return depth < 3 ? Object.fromEntries(Object.entries(v).slice(0, 4).map(([k, x]) => [k, shrink(x, depth + 1)])) : {};
    return v;
  };
  let one = JSON.stringify(shrink(sample, 0)) ?? 'null';
  if (one.length > 160) one = '"x"';
  return () => one;
}

function manyJson(item: (i: number) => string, identical: boolean): string {
  if (identical) return `[${new Array(MANY_ITEMS).fill(item(0)).join(',')}]`;
  const parts = new Array<string>(MANY_ITEMS);
  for (let i = 0; i < MANY_ITEMS; i++) parts[i] = item(i);
  return `[${parts.join(',')}]`;
}

/** Phase one: structure- and text-level changes to the draft. Returns the name with its variant, or null if it did not apply. */
const JSON_OPS = new Set<Mutation>(['json-delete-key', 'json-dup-key', 'json-type-swap', 'json-deep-nest', 'json-huge-string', 'json-many-items', 'proto-names', 'numeric-edge', 'mapping-cycle', 'claude-branch']);

function applyDraftOp(st: State, op: OpSpec): string | null {
  if (JSON_OPS.has(op.m) || ((op.m === 'unicode-edge' || op.m === 'dict-splice') && st.draft.paste === undefined && st.draft.files.some(f => f.json !== undefined) && st.rng.chance(0.6))) {
    for (const f of jsonFiles(st)) {
      const r = applyFileOp1(st, op, f);
      if (r !== null) return r;
    }
    if (JSON_OPS.has(op.m)) return null;
  }
  return applyFileOp1(st, op, null);
}

function applyFileOp1(st: State, op: OpSpec, f: VFile | null): string | null {
  const { rng } = st;
  switch (op.m) {
    case 'json-delete-key':
      return f && withSlots(f, slots => {
        const s = pickSlot(st, slots, x => isObj(x.value) && Object.keys(x.value).length > 0);
        if (!s) return null;
        const k = rng.pick(Object.keys(s.value as object));
        delete (s.value as Record<string, unknown>)[k];
        return `json-delete-key/${k.slice(0, 24)}`;
      });
    case 'json-dup-key':
      return f && withSlots(f, slots => {
        const s = pickSlot(st, slots, x => isObj(x.value) && Object.keys(x.value).length > 0);
        if (!s) return null;
        const obj = s.value as Record<string, unknown>;
        const k = rng.pick(Object.keys(obj));
        const dup = rng.chance(0.5) ? typeSwap(rng, obj[k]) : structuredClone(obj[k]);
        const later = rng.chance(0.5);
        const entries = Object.entries(obj);
        const i = entries.findIndex(([kk]) => kk === k);
        entries.splice(later ? i + 1 : i, 0, [marker(st.mk, JSON.stringify(k)), dup]);
        set(s, Object.fromEntries(entries));
        return `json-dup-key/${k.slice(0, 24)}:${later ? 'duplicate-wins' : 'original-wins'}`;
      });
    case 'json-type-swap':
      return f && withSlots(f, slots => {
        const s = rng.chance(0.08) ? slots[0] : pickSlot(st, slots.slice(1), () => true);
        if (!s) return null;
        const v = typeSwap(rng, s.value);
        set(s, v);
        return `json-type-swap/${String(s.key).slice(0, 24)}:${kindOf(s.value)}>${kindOf(v)}`;
      });
    case 'json-deep-nest':
      return f && withSlots(f, slots => {
        const s = pickSlot(st, slots.slice(1), x => typeof x.value === 'object' && x.value !== null) ?? pickSlot(st, slots.slice(1), () => true) ?? slots[0];
        const depth = op.variant ? MAX_DEPTH : rng.chance(0.7) ? MAX_DEPTH : rng.pick([64, 1000, 5000]);
        const kind = op.variant ?? rng.pick(['array', 'object', 'mixed']);
        const text = JSON.stringify(s.value);
        set(s, marker(st.mk, nest(depth, kind, text !== undefined && text.length <= 2048 ? text : '"deep"')));
        return `json-deep-nest/${kind}-${depth}:${String(s.key).slice(0, 24)}`;
      });
    case 'json-huge-string':
      return f && withSlots(f, slots => {
        const s = pickSlot(st, slots.slice(1), x => typeof x.value === 'string', true) ?? pickSlot(st, slots.slice(1), () => true);
        if (!s) return null;
        const h = hugeString(rng);
        set(s, h.text);
        st.heavy = true;
        return `json-huge-string/${String(s.key).slice(0, 24)}:${h.variant}`;
      });
    case 'json-many-items':
      return f && withSlots(f, (slots, holder) => {
        const chat = st.draft.family === 'chatgpt-sample' || st.draft.family === 'chatgpt-built';
        const variant = op.variant ?? (chat && rng.chance(0.3) ? 'mapping-chain' : rng.chance(0.45) ? 'top-list' : 'nested');
        st.heavy = true;
        if (variant === 'mapping-chain') {
          const convs = slots.filter(x => isObj(x.value) && isObj((x.value as Record<string, unknown>).mapping));
          if (!convs.length) return null;
          const conv = rng.pick(convs).value as Record<string, unknown>;
          const parts = new Array<string>(MANY_ITEMS + 1);
          parts[0] = '"r":{"id":"r","message":null,"parent":null,"children":["n0"]}';
          for (let i = 0; i < MANY_ITEMS; i++) parts[i + 1] = `"n${i}":{"parent":"${i ? `n${i - 1}` : 'r'}","message":{"author":{"role":"${i % 2 ? 'assistant' : 'user'}"},"content":{"parts":["m${i}"]}}}`;
          conv.mapping = marker(st.mk, `{${parts.join(',')}}`);
          conv.current_node = `n${MANY_ITEMS - 1}`;
          return 'json-many-items/mapping-chain';
        }
        const root = holder.v;
        const topList = Array.isArray(root) ? slots[0] : isObj(root) && Array.isArray(root.conversations) ? slots.find(x => x.key === 'conversations' && x.parent === root) ?? null : null;
        const arrays = slots.filter(x => Array.isArray(x.value) && x !== topList);
        const s = variant === 'top-list' && topList ? topList : arrays.length ? rng.pick(arrays) : topList;
        if (!s) return null;
        const arr = s.value as unknown[];
        const identical = rng.chance(0.5);
        set(s, marker(st.mk, manyJson(tinyItem(st.draft.family, s === topList, arr[0] ?? 'x', !identical), identical)));
        return `json-many-items/${s === topList ? 'top-list' : `nested:${String(s.key).slice(0, 24)}`}:${identical ? 'identical' : 'distinct'}`;
      });
    case 'proto-names':
      return f && withSlots(f, slots => {
        const name = rng.pick(PROTO);
        if (rng.chance(0.6)) {
          // Enum-like fields (role, sender, type) are looked up in tables, so they get half the picks.
          const enumish = (x: Slot) => typeof x.value === 'string' && /^[a-z][a-z_]{0,20}$/.test(x.value);
          const s = (rng.chance(0.5) ? pickSlot(st, slots, enumish) : null) ?? pickSlot(st, slots, x => typeof x.value === 'string');
          if (!s) return null;
          set(s, name);
          return `proto-names/value:${String(s.key).slice(0, 24)}=${name}`;
        }
        const s = pickSlot(st, slots, x => isObj(x.value) && Object.keys(x.value).length > 0);
        if (!s) return null;
        const obj = s.value as Record<string, unknown>;
        const k = rng.pick(Object.keys(obj));
        set(s, Object.fromEntries(Object.entries(obj).map(([kk, v]) => [kk === k ? name : kk, v])));
        return `proto-names/key:${k.slice(0, 24)}=${name}`;
      });
    case 'numeric-edge':
      return f && withSlots(f, slots => {
        const s = pickSlot(st, slots, x => typeof x.value === 'number' || (typeof x.value === 'string' && /time|_at$|date/i.test(String(x.key))));
        if (!s) return null;
        const v = typeof s.value === 'number' && rng.chance(0.7) ? rng.pick(NUMBERS) : rng.pick([...TIMES, ...NUMBERS]);
        set(s, v);
        return `numeric-edge/${String(s.key).slice(0, 24)}=${String(v).slice(0, 24)}`;
      });
    case 'mapping-cycle':
      return f && withSlots(f, slots => {
        const convs = slots.filter(x => isObj(x.value) && isObj((x.value as Record<string, unknown>).mapping) && Object.keys((x.value as { mapping: object }).mapping).length >= 3);
        if (!convs.length) return null;
        const conv = rng.pick(convs).value as Record<string, unknown>;
        const mapping = conv.mapping as Record<string, Record<string, unknown>>;
        const ids = Object.keys(mapping).filter(id => isObj(mapping[id]));
        if (ids.length < 3) return null;
        const [a, b, c] = rng.some(ids, 3, 3);
        const ghost = `ghost-${rng.int(1_000_000)}`;
        const variant = op.variant ?? rng.pick(['self-parent', 'mutual-parent', 'missing-child', 'missing-parent', 'current-ghost', 'children-cycle', 'three-cycle', 'id-mismatch']);
        switch (variant) {
          case 'self-parent': mapping[a].parent = a; if (rng.chance(0.5)) conv.current_node = a; break;
          case 'mutual-parent': mapping[a].parent = b; mapping[b].parent = a; if (rng.chance(0.7)) conv.current_node = a; break;
          case 'missing-child': mapping[a].children = [...(Array.isArray(mapping[a].children) ? mapping[a].children as unknown[] : []), ghost]; if (rng.chance(0.5)) conv.current_node = ghost; break;
          case 'missing-parent': mapping[a].parent = ghost; conv.current_node = a; break;
          case 'current-ghost': conv.current_node = ghost; break;
          case 'children-cycle': mapping[a].children = [a, b]; mapping[b].children = [a]; break;
          case 'three-cycle': mapping[a].parent = b; mapping[b].parent = c; mapping[c].parent = a; conv.current_node = a; break;
          default: mapping[`${a}-renamed`] = mapping[a]; delete mapping[a]; break;
        }
        return `mapping-cycle/${variant}`;
      });
    case 'claude-branch':
      return f && withSlots(f, slots => {
        const convs = slots.filter(x => isObj(x.value) && Array.isArray((x.value as Record<string, unknown>).chat_messages));
        const conv = convs.length ? rng.pick(convs).value as Record<string, unknown> : null;
        const msgs = conv ? (conv.chat_messages as unknown[]).filter((m): m is Record<string, unknown> => isObj(m) && typeof m.uuid === 'string') : [];
        if (!conv || msgs.length < 2) return null;
        const [a, b] = rng.some(msgs, 2, 2);
        const variant = rng.pick(['self-parent', 'mutual-parent', 'ghost-leaf', 'ghost-parent', 'no-root', 'leaf-cycle']);
        switch (variant) {
          case 'self-parent': a.parent_message_uuid = a.uuid; conv.current_leaf_message_uuid = a.uuid; break;
          case 'mutual-parent': a.parent_message_uuid = b.uuid; b.parent_message_uuid = a.uuid; break;
          case 'ghost-leaf': conv.current_leaf_message_uuid = 'ffffffff-0000-4000-8000-000000000000'; break;
          case 'ghost-parent': a.parent_message_uuid = 'ffffffff-0000-4000-8000-000000000001'; break;
          case 'no-root': for (const m of msgs) if (m.parent_message_uuid === CLAUDE_ROOT) m.parent_message_uuid = 'deadbeef-0000-4000-8000-000000000000'; break;
          default: a.parent_message_uuid = b.uuid; b.parent_message_uuid = a.uuid; conv.current_leaf_message_uuid = a.uuid; break;
        }
        return `claude-branch/${variant}`;
      });
    case 'text-huge': {
      const t = textTarget(st);
      if (!t) return null;
      const h = hugeString(rng);
      const mode = rng.pick(['replace', 'splice', 'append']);
      const cur = t.get();
      t.put(mode === 'replace' ? h.text : mode === 'append' ? `${cur}\n${h.text}` : insertAt(cur, rng.int(cur.length + 1), h.text));
      st.heavy = true;
      st.eligible = false;
      return `text-huge/${mode}:${t.where}:${h.variant}`;
    }
    case 'text-many-lines': {
      const t = textTarget(st);
      if (!t) return null;
      const variant = op.variant ?? rng.pick(['bullets', 'sections', 'dupes', 'headings', 'wikilinks', 'blank', 'html-blocks']);
      const line: (i: number) => string = {
        bullets: (i: number) => `- Prefers item ${i}`,
        sections: (i: number) => `Entry ${i}\n§`,
        dupes: () => 'Prefers short answers.',
        headings: (i: number) => `# Heading ${i}`,
        wikilinks: (i: number) => `See [[Note ${i}]] and ![[img${i}.png]]`,
        blank: () => '',
        'html-blocks': (i: number) => geminiBlock('Gemini Apps', `Prompted q${i}<br>Sep 1, 2026, 9:00:00 AM UTC`),
      }[variant]!;
      const lines = new Array<string>(MANY_ITEMS);
      for (let i = 0; i < MANY_ITEMS; i++) lines[i] = line(i);
      const body = lines.join(variant === 'html-blocks' ? '' : '\n');
      t.put(rng.chance(0.5) ? body : `${t.get()}\n${body}`);
      st.heavy = true;
      st.eligible = false;
      return `text-many-lines/${variant}:${t.where}`;
    }
    case 'unicode-edge':
    case 'dict-splice': {
      const classes = op.m === 'unicode-edge' ? (op.variant ? [op.variant] : rng.some(Object.keys(UNICODE), 1, 3)) : [];
      const pieces = op.m === 'unicode-edge' ? classes.map(c => rng.pick(UNICODE[c])) : Array.from({ length: rng.range(1, 6) }, () => rng.pick(DICT));
      const label = op.m === 'unicode-edge' ? classes.join('+') : `${pieces.length}-tokens`;
      if (f) {
        return withSlots(f, slots => {
          const s = pickSlot(st, slots, x => typeof x.value === 'string', true);
          if (!s) return null;
          let v = s.value as string;
          for (const p of pieces) v = rng.chance(0.2) ? p + v : insertAt(v, rng.int(v.length + 1), p);
          set(s, v);
          return `${op.m}/${label}:json:${String(s.key).slice(0, 24)}`;
        });
      }
      const t = textTarget(st);
      if (!t) return null;
      let v = t.get();
      for (const p of pieces) v = rng.chance(0.2) ? p + v : insertAt(v, rng.int(v.length + 1), p);
      t.put(v);
      st.eligible = false;
      return `${op.m}/${label}:text:${t.where}`;
    }
    case 'truncate':
      if (st.draft.paste !== undefined) {
        const p = st.draft.paste;
        st.draft.paste = p.slice(0, rng.int(p.length));
        st.eligible = false;
        return 'truncate/paste';
      }
      st.byteOps.push(op);
      return '';
    case 'byte-flip':
    case 'invalid-utf8':
      st.byteOps.push(op);
      return '';
    case 'envelope':
      st.envelope = op;
      return '';
    default:
      if (op.m.startsWith('zip-')) st.zipOps.push(op);
      else if (op.m.startsWith('files-')) st.fileOps.push(op);
      return '';
  }
}

interface Bytes { path: string; data: Uint8Array }

function applyByteOp(st: State, op: OpSpec, files: Bytes[], archive: boolean): { name: string; target: 'archive' | 'file' } {
  const { rng } = st;
  if (op.m !== 'invalid-utf8' && archive && rng.chance(0.5)) return { name: `${op.m}/archive`, target: 'archive' };
  const pool = op.m === 'invalid-utf8' ? files.filter(f => /\.(json|md|txt|html?|ya?ml)$/i.test(f.path)) : files;
  if (!pool.length) return { name: `${op.m}/none`, target: 'file' };
  const f = rng.pick(pool);
  f.data = mutateBytes(rng, op.m, f.data);
  st.eligible = false;
  return { name: `${op.m}/file:${path.posix.basename(f.path)}`, target: 'file' };
}

function mutateBytes(rng: Rng, m: Mutation, data: Uint8Array): Uint8Array {
  if (m === 'truncate') return data.slice(0, rng.int(Math.max(1, data.length)));
  if (m === 'byte-flip') {
    const d = new Uint8Array(data);
    if (!d.length) return d;
    for (let n = rng.range(1, 8); n > 0; n--) {
      const at = rng.int(d.length);
      d[at] = rng.chance(0.7) ? d[at] ^ (1 << rng.int(8)) : rng.int(256);
    }
    return d;
  }
  // invalid-utf8: insert sequences no decoder may accept
  let d = data;
  for (let n = rng.range(1, 3); n > 0; n--) {
    const at = rng.int(d.length + 1);
    const seq = rng.pick(BAD_UTF8);
    const out = new Uint8Array(d.length + seq.length);
    out.set(d.subarray(0, at), 0);
    out.set(seq, at);
    out.set(d.subarray(at), at + seq.length);
    d = out;
  }
  return d;
}

function dirOf(files: Bytes[]): string {
  const p = files.find(f => /\.(md|txt)$/i.test(f.path))?.path ?? files[0]?.path ?? 'notes/x.md';
  const d = path.posix.dirname(p);
  return d === '.' ? '' : `${d}/`;
}

/** Phase three for zips: bend names, headers and the index. Returns names, and a post step on the finished bytes. */
function applyZipOp(st: State, op: OpSpec, entries: ZEntry[], opts: ZipOpts, files: Bytes[]): { name: string; post?: (l: Layout) => Uint8Array } {
  const { rng } = st;
  // An entry the parser will read: the export's data file, else a note outside hidden folders.
  const exportData = () => entries.find(e => /(^|\/)(conversations\.json|MyActivity\.(json|html)|memories\.json)$/i.test(td.decode(e.name)));
  const notes = () => entries.filter(e => /\.(md|txt)$/i.test(td.decode(e.name)) && !/(^|\/)\.(?!hermes\/)/.test(td.decode(e.name)));
  const dataEntry = () => exportData() ?? (notes().length ? rng.pick(notes()) : rng.pick(entries));
  const dir = dirOf(files);
  switch (op.m) {
    case 'zip-traversal': {
      const names = ['../../evil', ...rng.some(TRAVERSAL.slice(1), 0, 3)];
      entries.push(...names.map(n => zentry(n, EVIL_TEXT)));
      return { name: `zip-traversal/${names.length}-names` };
    }
    case 'zip-absolute': {
      const names = rng.some(ABSOLUTE, 1, 3);
      entries.push(...names.map(n => zentry(n, EVIL_TEXT)));
      return { name: `zip-absolute/${names.map(n => n.replace(/[\\/]/g, '|')).join(',')}` };
    }
    case 'zip-many-entries': {
      const target = rng.chance(0.25) ? ZIP_ENTRIES + 1 : ZIP_ENTRIES;
      for (let i = entries.length; i < target; i++) entries.push(zentry(`bulk/note-${String(i).padStart(5, '0')}.md`, `Bulk note ${i} about the garden.`, i % 97 === 0 ? 8 : 0));
      st.heavy = true;
      return { name: `zip-many-entries/${target === ZIP_ENTRIES ? 'at-limit' : 'over-limit'}` };
    }
    case 'zip-bomb': {
      const variant = op.variant ?? rng.pick(['claims-small', 'claims-huge', 'claims-under-limit', 'ratio-ok']);
      let e = exportData();
      if (!e) {
        // Notes are read whole; put the bomb where the parser will read it.
        e = zentry(st.draft.family === 'hermes' ? '.hermes/memories/bomb.md' : `${dir}bomb.md`, '');
        entries.push(e);
      }
      e.method = 8;
      if (variant === 'ratio-ok') {
        e.comp = bombStream(RATIO_OK.chunks * 16 * MiB + RATIO_OK.pad, RATIO_OK.pad);
        e.size = RATIO_OK.chunks * 16 * MiB + RATIO_OK.pad;
        e.crc = zeroCrc();
        st.heavy = true;
      } else {
        e.comp = bombStream(1024 * MiB);
        e.size = variant === 'claims-small' ? rng.pick([0, 1, 4096, 65_536]) : variant === 'claims-huge' ? 1024 * MiB : 250 * MiB;
        e.crc = 0;
      }
      return { name: `zip-bomb/${variant}:${td.decode(e.name).slice(-24)}` };
    }
    case 'zip-dup-names': {
      if (rng.chance(0.5) && entries.length) {
        const e = rng.pick(entries);
        entries.push({ ...zentry(e.name, DUP_TEXT), flags: e.flags });
        return { name: 'zip-dup-names/exact' };
      }
      entries.push(zentry(`${dir}café.md`, 'Café note about espresso.'), zentry(`${dir}café.md`.normalize('NFD'), DUP_TEXT));
      return { name: 'zip-dup-names/nfc-nfd' };
    }
    case 'zip-truncated-cd': {
      const variant = rng.pick(['cut-in-cd', 'cd-hole', 'count-high', 'cdsize-short']);
      return {
        name: `zip-truncated-cd/${variant}`,
        post: l => {
          const b = l.bytes;
          if (variant === 'cut-in-cd') return b.slice(0, l.cdOffset + 1 + rng.int(Math.max(1, l.cdSize - 1)));
          if (variant === 'cd-hole') {
            const a = l.cdOffset + rng.int(Math.max(1, l.cdSize));
            const n = 1 + rng.int(Math.min(64, Math.max(1, l.cdSize)));
            const out = new Uint8Array(b.length - Math.min(n, b.length - a));
            out.set(b.subarray(0, a), 0);
            out.set(b.subarray(a + n), a);
            return out;
          }
          const out = new Uint8Array(b);
          const dv = new DataView(out.buffer);
          if (variant === 'count-high') {
            const c = dv.getUint16(l.eocdOffset + 10, true) + 1 + rng.int(1000);
            dv.setUint16(l.eocdOffset + 8, c & 0xffff, true);
            dv.setUint16(l.eocdOffset + 10, c & 0xffff, true);
          } else dv.setUint32(l.eocdOffset + 12, Math.max(0, l.cdSize - 1 - rng.int(Math.max(1, l.cdSize))), true);
          return out;
        },
      };
    }
    case 'zip-encrypted': {
      const e = dataEntry();
      const variant = rng.pick(['both', 'central-only', 'local-only', 'strong', 'masked']);
      const base = e.flags;
      if (variant === 'both') { e.flags |= 1; e.localFlags = e.flags; } else if (variant === 'central-only') { e.flags |= 1; e.localFlags = base; } else if (variant === 'local-only') e.localFlags = base | 1;
      else if (variant === 'strong') { e.flags |= 0x41; e.localFlags = e.flags; } else { e.flags |= 0x2000; e.localFlags = e.flags; }
      return { name: `zip-encrypted/${variant}:${td.decode(e.name).slice(-24)}` };
    }
    case 'zip-symlink': {
      entries.push({ ...zentry(`${dir}link.md`, '../../../../etc/hosts', 0), madeBy: 0x031e, extAttr: (0o120777 << 16) >>> 0 });
      return { name: 'zip-symlink/unix-link' };
    }
    case 'zip-method': {
      const e = dataEntry();
      e.method = rng.pick([1, 6, 9, 12, 14, 93, 95, 98, 99]);
      return { name: `zip-method/${e.method}` };
    }
    case 'zip-data-descriptor': {
      const dirs = new Set<string>();
      for (const e of [...entries]) {
        const name = td.decode(e.name);
        e.descriptor = true;
        e.flags |= 0x8;
        e.madeBy = 0x0315;
        e.extra = MAC_EXTRA;
        const d = path.posix.dirname(name);
        if (d !== '.') d.split('/').forEach((_, i, segs) => dirs.add(`${segs.slice(0, i + 1).join('/')}/`));
        entries.push({ ...zentry(`__MACOSX/${d === '.' ? '' : `${d}/`}._${path.posix.basename(name)}`, APPLE_DOUBLE), descriptor: true, flags: 0x8, madeBy: 0x0315 });
      }
      for (const d of [...dirs].sort()) entries.unshift({ ...zentry(d, new Uint8Array(0), 0), madeBy: 0x0315, extAttr: (0o40755 << 16) >>> 0 });
      return { name: 'zip-data-descriptor/macos-archive-utility' };
    }
    case 'zip-nonutf8-name': {
      const variant = rng.pick(['cp437', 'flagged-invalid', 'latin1']);
      const bytes = variant === 'cp437' ? [...te.encode(`${dir}caf`), 0x82, ...te.encode(' menu.md')]
        : variant === 'flagged-invalid' ? [...te.encode(`${dir}bad`), 0xff, 0xfe, ...te.encode('.md')]
          : [...te.encode(`${dir}r`), 0xe9, ...te.encode('sum'), 0xe9, ...te.encode('.md')];
      entries.push({ ...zentry(new Uint8Array(bytes), 'Menu ideas for the café.'), flags: variant === 'flagged-invalid' ? 0x800 : 0 });
      return { name: `zip-nonutf8-name/${variant}` };
    }
    case 'zip-overlap':
      rng.pick(entries).dupCentral = true;
      return { name: 'zip-overlap/same-local-header' };
    case 'zip-zip64': {
      const variant = rng.pick(['locator-junk', 'count-ffff', 'size-ffffffff']);
      if (variant === 'locator-junk') opts.zip64Locator = true;
      else if (variant === 'count-ffff') opts.eocd = { ...opts.eocd, count: 0xffff };
      else dataEntry().centralSize = 0xffffffff;
      return { name: `zip-zip64/${variant}` };
    }
    case 'zip-comment': {
      const variant = rng.pick(['plain', 'fake-eocd']);
      opts.comment = variant === 'plain'
        ? te.encode(Array.from({ length: rng.range(1, 200) }, () => rng.pick([...PRINTABLE])).join(''))
        : new Uint8Array([0x50, 0x4b, 0x05, 0x06, ...new Uint8Array(18)]);
      return { name: `zip-comment/${variant}` };
    }
    case 'zip-split':
      opts.eocd = { ...opts.eocd, disk: 1, cdDisk: rng.pick([0, 1]) };
      return { name: 'zip-split/disk-1' };
    default:
      return { name: `${op.m}/n-a` };
  }
}

function applyFileOp(st: State, op: OpSpec, list: unknown[]): string {
  const { rng } = st;
  if (op.m === 'files-evil-names') {
    const names = rng.some([...TRAVERSAL, ...ABSOLUTE], 1, 3);
    for (const n of names) list.push({ path: n, data: te.encode(EVIL_TEXT) });
    return `files-evil-names/${names.length}`;
  }
  if (op.m === 'files-dup-names') {
    const real = list.filter((f): f is VirtualFile => isObj(f) && typeof f.path === 'string');
    if (real.length && rng.chance(0.5)) {
      list.push({ path: rng.pick(real).path, data: te.encode(DUP_TEXT) });
      return 'files-dup-names/exact';
    }
    const dir = real.length ? path.posix.dirname(real[0].path) : '.';
    const p = `${dir === '.' ? '' : `${dir}/`}café.md`;
    list.push({ path: p, data: te.encode('Café note about espresso.') }, { path: p.normalize('NFD'), data: te.encode(DUP_TEXT) });
    return 'files-dup-names/nfc-nfd';
  }
  // files-bad-entries
  const big = new Uint8Array(64).fill(0x61);
  const bad: unknown[] = [null, 42, 'notes.md', { path: 'x.md' }, { path: 7, data: te.encode('seven') }, { path: 'y.md', data: 'not bytes' },
    { path: 'z.md', data: [104, 105] }, { path: 'buf.md', data: Buffer.from('A Buffer note about tea.') }, { path: 'view.md', data: new Uint8Array(big.buffer, 3, 10) },
    { path: 'ab.md', data: new ArrayBuffer(4) }, { path: '', data: te.encode('empty name') }, { path: 'deep/'.repeat(300) + 'n.md', data: te.encode('deep path') }];
  const picked = rng.some(bad, 1, 4);
  for (const b of picked) list.splice(rng.int(list.length + 1), 0, b);
  return `files-bad-entries/${picked.length}`;
}

function envelopeFor(rng: Rng, real: unknown): { input: unknown; name: string } {
  const variants: Array<[string, () => unknown]> = [
    ['null', () => null], ['undefined', () => undefined], ['string', () => 'conversations.json'], ['number', () => 42], ['array', () => []], ['empty-object', () => ({})],
    ['files-string', () => ({ files: 'x' })], ['files-object', () => ({ files: {} })], ['zip-string', () => ({ zip: 'PK' })], ['zip-empty', () => ({ zip: new Uint8Array(0) })],
    ['zip-array', () => ({ zip: [80, 75, 3, 4] })], ['text-number', () => ({ text: 42 })], ['text-blank', () => ({ text: '\ufeff \n\t' })],
    ['two-keys', () => ({ ...(isObj(real) ? real : {}), text: 'Prefers tea.' })], ['files-holes', () => ({ files: new Array(3) })],
    ['null-proto', () => Object.assign(Object.create(null), isObj(real) ? real : {})], ['zip-arraybuffer', () => ({ zip: new ArrayBuffer(8) })],
  ];
  const [name, make] = rng.pick(variants);
  return { input: make(), name: `envelope/${name}` };
}

function octet(name: string, data: Uint8Array): unknown {
  // The raw-upload branch of the server: a .zip name or zip magic means a zip, anything else is one file.
  const isZip = /\.zip$/i.test(name) || (data[0] === 0x50 && data[1] === 0x4b && data[2] === 0x03 && data[3] === 0x04);
  return isZip ? { zip: data } : { files: [{ path: name.split(/[\\/]/).pop() || 'upload', data }] };
}

function feed(h: ReturnType<typeof createHash>, v: unknown, depth = 0): void {
  if (depth > 8) { h.update('~'); return; }
  if (v instanceof Uint8Array) { h.update(`b${v.length}:`); h.update(v); return; }
  if (v instanceof ArrayBuffer) { h.update(`ab${v.byteLength}`); return; }
  if (typeof v === 'string') { h.update(`s${v.length}:`); h.update(v); return; }
  if (Array.isArray(v)) { h.update(`[${v.length}`); for (let i = 0; i < v.length; i++) feed(h, v[i], depth + 1); h.update(']'); return; }
  if (v && typeof v === 'object') { h.update('{'); for (const k of Object.keys(v)) { h.update(`k${k}`); feed(h, (v as Record<string, unknown>)[k], depth + 1); } h.update('}'); return; }
  h.update(`v${String(v)}`);
}

export function generateCase(seed: number, index: number, profile: Profile = 'full'): FuzzCase {
  const rng = new Rng(caseSeed(seed, index));
  const plan = planCase(index, rng, profile);
  const draft = BUILDERS[plan.family](rng, plan.control);
  const st: State = { rng, draft, mk: { map: new Map(), n: 0 }, names: [], heavy: false, eligible: true, byteOps: [], zipOps: [], fileOps: [], envelope: null };
  // Specific structure first, so later generic changes cannot remove what it needs.
  const ops = [...plan.ops].sort((a, b) => Number(!['mapping-cycle', 'claude-branch'].includes(a.m)) - Number(!['mapping-cycle', 'claude-branch'].includes(b.m)));
  for (const op of ops) {
    const name = applyDraftOp(st, op);
    if (name === null) st.names.push(`${op.m}/n-a`);
    else if (name) st.names.push(name);
  }

  let container: Container;
  if (draft.paste !== undefined) container = 'text';
  else if (st.fileOps.length) container = 'files';
  else if (st.zipOps.length) container = rng.chance(0.75) ? 'zip' : 'octet';
  else container = rng.weighted([['zip', 5], ['files', 4], ['octet', 2]]);
  const single = draft.files.length === 1 && !st.zipOps.length;
  const archive = container === 'zip' || (container === 'octet' && !single);

  const files: Bytes[] = draft.files.map(f => ({
    path: f.path,
    data: f.json !== undefined ? te.encode(serializeJson(f.json, st.mk)) : f.text !== undefined ? te.encode(f.text) : f.bytes!,
  }));
  const archiveOps: OpSpec[] = [];
  for (const op of st.byteOps) {
    const r = applyByteOp(st, op, files, archive);
    st.names.push(r.name);
    if (r.target === 'archive') archiveOps.push(op);
  }

  let input: unknown;
  let zipBytes: Uint8Array | undefined;
  if (container === 'text') input = { text: draft.paste };
  else if (container === 'files' || (container === 'octet' && single)) {
    if (container === 'octet') input = octet(path.posix.basename(files[0].path), files[0].data);
    else {
      const list: unknown[] = files.map(f => ({ path: f.path, data: f.data }));
      for (const op of st.fileOps) st.names.push(applyFileOp(st, op, list));
      input = { files: list };
    }
  } else {
    const entries = files.map(f => zentry(f.path, f.data));
    const opts: ZipOpts = {};
    const posts: Array<(l: Layout) => Uint8Array> = [];
    for (const op of st.zipOps) {
      const r = applyZipOp(st, op, entries, opts, files);
      st.names.push(r.name);
      if (r.post) posts.push(r.post);
    }
    let bytes: Uint8Array;
    if (!st.zipOps.length && rng.chance(0.3)) {
      // The app's own writer, for zips that are valid on purpose.
      bytes = writeZip(files.map(f => ({ path: f.path, data: f.data })), { date: new Date(Date.UTC(2026, 8, 1)) });
    } else {
      const layout = buildZip(entries, opts);
      bytes = layout.bytes;
      for (const p of posts) bytes = p({ ...layout, bytes });
    }
    for (const op of archiveOps) bytes = mutateBytes(rng, op.m, bytes);
    zipBytes = bytes;
    input = container === 'zip' ? { zip: bytes } : octet(rng.pick(['chatgpt-export.zip', 'takeout-20260901T120000Z-001.zip', 'Export.ZIP', 'export']), bytes);
  }
  if (st.envelope) {
    const e = envelopeFor(rng, input);
    input = e.input;
    st.names.push(e.name);
  }
  const forced = rng.chance(1 / 8) ? rng.pick(FORMATS) : undefined;
  const h = createHash('sha256');
  h.update(`${plan.family}|${container}|${st.names.join(',')}|${forced ?? ''}|`);
  feed(h, input);
  return {
    seed, index, family: plan.family, container, mutations: st.names, heavy: st.heavy, control: plan.control, input, zipBytes, forced,
    native: draft.native, plant: draft.plant, expectDocs: draft.expectDocs, expectError: draft.expectError,
    privacyEligible: st.eligible, digest: h.digest('hex').slice(0, 16),
  };
}

// ---------- Running one case and checking it ----------

export type Property = 'P1-clean-error' | 'P2-time' | 'P3-memory' | 'P4-no-write' | 'P5-counts' | 'X-ledger' | 'X-privacy' | 'X-control';
export interface Failure { property: Property; entry: string; detail: string; stack?: string }
export interface EntryRun { entry: string; ms: number; budgetMs: number; outcome: 'report' | 'import-error' | 'zip-error' | 'crash' | 'masked-crash'; error?: string; rssGrowth: number }
export interface CaseResult {
  seed: number; index: number; family: Family; container: Container; mutations: string[]; heavy: boolean; control: boolean; digest: string;
  genMs: number; runs: EntryRun[]; format?: string; docs?: number; failures: Failure[];
  exceptions?: Array<{ className: string; description: string }>;
}

export interface RunEnv { tmpDir: string; evil: string[] }

const fsLog: string[] = [];
let spying = false;
const asyncEvents: string[] = [];
let gcFn: (() => void) | null = null;

/** Count every fs call that could write while a parser runs. The parser modules see these too (syncBuiltinESMExports). */
export function installFsSpies(): void {
  const w = fs.constants.O_WRONLY | fs.constants.O_RDWR | fs.constants.O_CREAT | fs.constants.O_APPEND | fs.constants.O_TRUNC;
  const writes = (args: unknown[]) => (typeof args[1] === 'number' ? (args[1] & w) !== 0 : typeof args[1] === 'string' && /[wa+]/.test(args[1]));
  const wrap = (obj: Record<string, unknown>, name: string, label: string, only?: (args: unknown[]) => boolean) => {
    const orig = obj[name];
    if (typeof orig !== 'function') return;
    obj[name] = function (this: unknown, ...args: unknown[]) {
      if (spying && (!only || only(args))) fsLog.push(`${label}(${String(args[0]).slice(0, 80)})`);
      return (orig as (...a: unknown[]) => unknown).apply(this, args);
    };
  };
  const f = fs as unknown as Record<string, unknown>;
  for (const n of ['writeFileSync', 'appendFileSync', 'mkdirSync', 'mkdtempSync', 'renameSync', 'copyFileSync', 'cpSync', 'symlinkSync', 'linkSync', 'truncateSync',
    'rmSync', 'rmdirSync', 'unlinkSync', 'writeSync', 'writevSync', 'createWriteStream', 'chmodSync', 'utimesSync', 'writeFile', 'appendFile', 'mkdir', 'mkdtemp',
    'rename', 'copyFile', 'cp', 'symlink', 'link', 'truncate', 'rm', 'rmdir', 'unlink', 'write', 'writev', 'chmod', 'utimes']) wrap(f, n, `fs.${n}`);
  wrap(f, 'openSync', 'fs.openSync', writes);
  wrap(f, 'open', 'fs.open', writes);
  const p = fs.promises as unknown as Record<string, unknown>;
  for (const n of ['writeFile', 'appendFile', 'mkdir', 'mkdtemp', 'rename', 'copyFile', 'cp', 'symlink', 'link', 'truncate', 'rm', 'rmdir', 'unlink', 'chmod', 'utimes']) wrap(p, n, `fs.promises.${n}`);
  wrap(p, 'open', 'fs.promises.open', writes);
  syncBuiltinESMExports();
  process.on('unhandledRejection', e => { asyncEvents.push(`unhandledRejection: ${String((e as Error)?.stack ?? e).slice(0, 400)}`); });
  process.on('uncaughtException', e => { asyncEvents.push(`uncaughtException: ${String(e?.stack ?? e).slice(0, 400)}`); });
  try {
    v8.setFlagsFromString('--expose-gc');
    gcFn = vm.runInNewContext('gc') as () => void;
  } catch { gcFn = null; }
}

function listTree(dir: string): string[] {
  const out: string[] = [];
  const stack = [''];
  while (stack.length && out.length < 50) {
    const rel = stack.pop()!;
    let names: string[] = [];
    try { names = fs.readdirSync(path.join(dir, rel)); } catch { continue; }
    for (const n of names) {
      const r = rel ? `${rel}/${n}` : n;
      out.push(r);
      try { if (fs.lstatSync(path.join(dir, r)).isDirectory()) stack.push(r); } catch { /* gone */ }
    }
  }
  return out.sort();
}

export function evilPaths(tmpDir: string): string[] {
  return [path.resolve(tmpDir, '../../evil'), path.resolve(tmpDir, '../evil'), path.resolve(tmpDir, 'evil'), ...ABS_EVIL];
}

const first = (s: string, n = 200) => (s.length > n ? `${s.slice(0, n)}...` : s);
const errName = (e: unknown) => (e instanceof Error ? e.constructor.name : typeof e);
const errText = (e: unknown) => (e instanceof Error ? `${e.constructor.name}: ${e.message}` : `thrown ${typeof e}: ${String(e)}`);
const isInt = (v: unknown) => typeof v === 'number' && Number.isInteger(v) && v >= 0;

/** Every count in a report, by name. */
function reportCounts(r: ImportReport): Array<[string, unknown]> {
  const out: Array<[string, unknown]> = [['docs', r.docs], ['tokens.considered', r.tokens.considered], ['tokens.imported', r.tokens.imported],
    ['tokens.dropped', r.tokens.dropped], ['sentences', r.sentences], ['ms', r.ms], ['unsorted.tokens', r.unsorted.tokens], ['unsorted.sentences', r.unsorted.sentences]];
  for (const [k, v] of Object.entries(r.byState)) out.push([`byState.${k}`, v]);
  for (const [k, v] of Object.entries(r.spansByState)) out.push([`spansByState.${k}`, v]);
  r.bySilo.forEach(s => { out.push([`bySilo.${s.silo}.tokens`, s.tokens], [`bySilo.${s.silo}.sentences`, s.sentences]); });
  r.dropped.forEach(d => out.push([`dropped["${d.what}"].tokens`, d.tokens]));
  return out;
}

function parsedCounts(p: ParsedImport): Array<[string, unknown]> {
  return [['docs', p.docs.length], ['tokens.considered', p.tokens.considered], ['tokens.imported', p.tokens.imported], ['tokens.dropped', p.tokens.dropped],
    ...p.dropped.map(d => [`dropped["${d.what}"].tokens`, d.tokens] as [string, unknown])];
}

/** Exceptions that the parsers throw and catch on purpose. */
function intended(className: string, description: string): boolean {
  const head = description.split('\n')[0];
  if (className === 'ZipError' || className === 'ImportError' || className === 'YAMLParseError' || className === 'YAMLWarning') return true;
  if (className === 'SyntaxError' && /JSON/.test(head)) return true; // readJson
  if (/ERR_ENCODING_INVALID_ENCODED_DATA/.test(head)) return true; // TextDecoder({ fatal: true })
  if (/ERR_BUFFER_TOO_LARGE/.test(head)) return true; // inflate stops at the declared size
  if (/^(Error|RangeError)\b.*(unexpected end of file|invalid (block type|distance|code|stored|literal)|incorrect|too many|need dictionary|Z_[A-Z_]+|zlib)/i.test(head)) return true;
  return false;
}

/** Pause on every thrown exception (caught or not) and keep the ones nobody meant to throw. */
function captureExceptions<T>(fn: () => T): { value?: T; error?: unknown; threw: boolean; exceptions: Array<{ className: string; description: string }> } {
  const s = new inspector.Session();
  s.connect();
  const exceptions: Array<{ className: string; description: string }> = [];
  s.on('Debugger.paused', m => {
    const d = (m.params as { data?: { className?: string; description?: string } }).data;
    const className = d?.className ?? '';
    const description = d?.description ?? '';
    if (!intended(className, description) && exceptions.length < 20) exceptions.push({ className, description: description.split('\n').slice(0, 8).join('\n') });
    s.post('Debugger.resume');
  });
  s.post('Debugger.enable');
  s.post('Debugger.setPauseOnExceptions', { state: 'all' });
  try {
    return { value: fn(), threw: false, exceptions };
  } catch (e) {
    return { error: e, threw: true, exceptions };
  } finally {
    s.post('Debugger.setPauseOnExceptions', { state: 'none' });
    s.post('Debugger.disable');
    s.disconnect();
  }
}

export function runCase(c: FuzzCase, env: RunEnv, genMs: number, notify?: (entry: string, budgetMs: number) => void, diagnose = false): CaseResult {
  const failures: Failure[] = [];
  const runs: EntryRun[] = [];
  const budget = c.heavy ? BUDGET_MS.heavy : BUDGET_MS.normal;
  const tmpBefore = listTree(env.tmpDir).join('|');
  const evilBefore = new Set(env.evil.filter(p => fs.existsSync(p)));
  let exceptions: CaseResult['exceptions'];

  const run = <T>(entry: string, fn: () => T, allowed: (e: unknown) => boolean): { value?: T; run: EntryRun } => {
    if (gcFn && process.memoryUsage().heapUsed > 256 * MiB) gcFn();
    notify?.(entry, budget);
    const before = process.memoryUsage().rss;
    fsLog.length = 0;
    spying = true;
    const t0 = performance.now();
    let value: T | undefined;
    let error: unknown;
    let threw = false;
    if (diagnose && entry === 'prepareImport') {
      const r = captureExceptions(fn);
      ({ value, error, threw } = r);
      exceptions = r.exceptions;
    } else {
      try { value = fn(); } catch (e) { threw = true; error = e; }
    }
    const ms = performance.now() - t0;
    spying = false;
    const growth = process.memoryUsage().rss - before;
    let outcome: EntryRun['outcome'] = 'report';
    if (threw) {
      const cause = error instanceof Error ? (error as Error & { cause?: unknown }).cause : undefined;
      if (allowed(error) && cause === undefined) outcome = error instanceof ZipError ? 'zip-error' : 'import-error';
      else if (allowed(error)) {
        // The catch-all in parseImport: a crash wearing a clean message.
        outcome = 'masked-crash';
        failures.push({ property: 'P1-clean-error', entry, detail: `masked crash: ${errText(cause)} (shown as "${first((error as Error).message, 80)}")`, stack: cause instanceof Error ? cause.stack : undefined });
      } else {
        outcome = 'crash';
        failures.push({ property: 'P1-clean-error', entry, detail: `threw ${errText(error)}`, stack: error instanceof Error ? error.stack : undefined });
      }
      if (allowed(error) && error instanceof Error && (!error.message.trim() || /\n\s+at /.test(error.message))) {
        failures.push({ property: 'P1-clean-error', entry, detail: `error message is not for a person: ${JSON.stringify(first(error.message, 120))}` });
      }
    }
    if (ms > budget) failures.push({ property: 'P2-time', entry, detail: `took ${Math.round(ms)} ms (budget ${budget} ms)` });
    if (growth > MEMORY_LIMIT_BYTES) failures.push({ property: 'P3-memory', entry, detail: `resident memory grew ${Math.round(growth / MiB)} MB` });
    if (fsLog.length) failures.push({ property: 'P4-no-write', entry, detail: `fs write calls: ${fsLog.slice(0, 5).join(', ')}` });
    runs.push({ entry, ms: Math.round(ms), budgetMs: budget, outcome, error: threw ? first(errText(error)) : undefined, rssGrowth: Math.round(growth / MiB) });
    return { value, run: runs[runs.length - 1] };
  };

  const isImportError = (e: unknown) => e instanceof ImportError;
  const main = run('prepareImport', () => prepareImport(c.input as ImportInput), isImportError);
  const report = main.value?.report;
  const docs = main.value?.docs ?? [];
  if (report) {
    for (const [k, v] of reportCounts(report)) if (!isInt(v)) failures.push({ property: 'P5-counts', entry: 'prepareImport', detail: `${k} = ${String(v)}` });
    const swallowed = report.skippedFiles.filter(s => s.reason === GUARD_REASON);
    if (swallowed.length) failures.push({ property: 'P1-clean-error', entry: 'prepareImport', detail: `crash swallowed by guard(): ${swallowed.map(s => `"${first(s.path, 60)}"`).join(', ')} skipped "${GUARD_REASON}"` });
    const { considered, imported, dropped } = report.tokens;
    if (considered !== imported + dropped || report.notes.some(n => n.startsWith(LEDGER_NOTE))) {
      failures.push({ property: 'X-ledger', entry: 'prepareImport', detail: `considered ${considered}, imported ${imported}, dropped ${dropped}` });
    }
    const text = docs.map(d => `${d.title}\n${d.body}`).join('\n');
    for (const always of [EVIL_TEXT, DUP_TEXT]) if (text.includes(always)) failures.push({ property: 'X-privacy', entry: 'prepareImport', detail: `imported text from a refused entry: ${always}` });
    if (c.privacyEligible && report.format === c.native) {
      const m = /NEVER-[A-Z0-9-]+/.exec(text);
      if (m && m[0] !== EVIL_TEXT && m[0] !== DUP_TEXT) failures.push({ property: 'X-privacy', entry: 'prepareImport', detail: `imported text that is not the person's own: ${m[0]}` });
    }
    // The report keeps the first 50 skipped files; look at the full list when it may be cut.
    if (report.skippedFiles.length >= 50 && !swallowed.length) {
      const full = run('parseImport(skips)', () => parseImport(c.input as ImportInput), isImportError);
      const more = full.value?.skippedFiles.filter(s => s.reason === GUARD_REASON) ?? [];
      if (more.length) failures.push({ property: 'P1-clean-error', entry: 'prepareImport', detail: `crash swallowed by guard(): ${more.map(s => `"${first(s.path, 60)}"`).join(', ')} skipped "${GUARD_REASON}"` });
    }
  }
  if (c.control) {
    if (c.expectError) {
      if (main.run.outcome !== 'import-error') failures.push({ property: 'X-control', entry: 'prepareImport', detail: `expected a clean ImportError, got ${main.run.outcome}` });
    } else if (!report) failures.push({ property: 'X-control', entry: 'prepareImport', detail: `no report: ${main.run.error}` });
    else {
      const text = docs.map(d => d.body).join('\n');
      const missing = c.plant.filter(p => !text.includes(p));
      if (report.format !== c.native) failures.push({ property: 'X-control', entry: 'prepareImport', detail: `format ${report.format}, expected ${c.native}` });
      if (missing.length) failures.push({ property: 'X-control', entry: 'prepareImport', detail: `planted text missing: ${missing.join(', ')}` });
      if (c.expectDocs !== undefined && report.docs !== c.expectDocs) failures.push({ property: 'X-control', entry: 'prepareImport', detail: `${report.docs} documents, expected ${c.expectDocs}` });
    }
  }
  if (c.zipBytes) run('readZip', () => readZip(c.zipBytes!), e => e instanceof ZipError);
  if (c.forced) {
    const forced = run(`parseImport(forced=${c.forced})`, () => parseImport(c.input as ImportInput, c.forced), isImportError);
    if (forced.value) {
      for (const [k, v] of parsedCounts(forced.value)) if (!isInt(v)) failures.push({ property: 'P5-counts', entry: forced.run.entry, detail: `${k} = ${String(v)}` });
      if (forced.value.skippedFiles.some(s => s.reason === GUARD_REASON)) failures.push({ property: 'P1-clean-error', entry: forced.run.entry, detail: `crash swallowed by guard(): ${forced.value.skippedFiles.filter(s => s.reason === GUARD_REASON).map(s => `"${first(s.path, 60)}"`).join(', ')}` });
    }
  }
  const tmpAfter = listTree(env.tmpDir).join('|');
  if (tmpAfter !== tmpBefore) failures.push({ property: 'P4-no-write', entry: 'all', detail: `temp folder changed: ${first(tmpAfter, 160)}` });
  const appeared = env.evil.filter(p => !evilBefore.has(p) && fs.existsSync(p));
  if (appeared.length) failures.push({ property: 'P4-no-write', entry: 'all', detail: `files appeared: ${appeared.join(', ')}` });
  return {
    seed: c.seed, index: c.index, family: c.family, container: c.container, mutations: c.mutations, heavy: c.heavy, control: c.control, digest: c.digest,
    genMs: Math.round(genMs), runs, format: report?.format, docs: report?.docs, failures, exceptions,
  };
}

// ---------- Worker: runs cases one at a time ----------

interface RunMsg { type: 'run'; seed: number; index: number; profile: Profile; diagnose?: boolean }
type WorkerMsg = { type: 'entry'; entry: string; budgetMs: number; rss: number } | { type: 'result'; result: CaseResult } | { type: 'generated'; ms: number; heavy: boolean } | { type: 'warm'; entries: string[]; ms: number };

/**
 * One untimed call to each entry point before a worker's first case (2026-10-10): loading the
 * modules, the first compile and the locale's data are the worker's start-up, not a parser's speed. Under heavy load the
 * first case of a run paid 2.6 s of it against its 2 s budget. Errors here are not findings: every case checks every entry.
 */
function warmUp(): string[] {
  const md = new TextEncoder().encode('# Warm-up\n\nOne line of notes.\n');
  const done: string[] = [];
  const call = (name: string, f: () => unknown) => { try { f(); } catch { /* see above */ } done.push(name); };
  call('prepareImport', () => prepareImport({ files: [{ path: 'warm-up.md', data: md }] }));
  call('parseImport', () => parseImport({ files: [{ path: 'warm-up.md', data: md }] }));
  call('readZip', () => readZip(writeZip([{ path: 'warm-up.md', data: md }])));
  return done;
}

async function workerMain(): Promise<void> {
  const env = (workerData as { env: RunEnv }).env;
  const port = parentPort!;
  const w0 = performance.now();
  const warmed = warmUp();
  port.postMessage({ type: 'warm', entries: warmed, ms: Math.round(performance.now() - w0) } satisfies WorkerMsg);
  installFsSpies();
  port.on('message', async (m: RunMsg) => {
    const t0 = performance.now();
    const c = generateCase(m.seed, m.index, m.profile);
    const genMs = performance.now() - t0;
    port.postMessage({ type: 'generated', ms: genMs, heavy: c.heavy } satisfies WorkerMsg);
    asyncEvents.length = 0;
    const result = runCase(c, env, genMs, (entry, budgetMs) => port.postMessage({ type: 'entry', entry, budgetMs, rss: process.memoryUsage().rss } satisfies WorkerMsg), m.diagnose);
    // Rejections surface after the current task; give them one turn of the event loop.
    await new Promise(r => setImmediate(r));
    for (const ev of asyncEvents.splice(0)) result.failures.push({ property: 'P1-clean-error', entry: 'async', detail: first(ev) });
    port.postMessage({ type: 'result', result } satisfies WorkerMsg);
  });
}

// ---------- Campaign: the orchestrator ----------

export interface CampaignOptions {
  seed: number;
  count: number;
  start?: number;
  profile?: Profile;
  /** Stop a case this long after an entry started (it is then a P2 failure). */
  killMs?: { normal: number; heavy: number };
  log?: (line: string) => void;
  diagnose?: boolean;
}

export interface FailureRow { seed: number; case: number; family: Family; container: Container; mutations: string[]; property: Property; entry: string; error: string }
export interface Distinct { signature: string; property: Property; entry: string; count: number; first: { seed: number; case: number; mutations: string[] }; message: string; frames: string[]; reproduce: string }
export interface Summary {
  seed: number; start: number; count: number; profile: Profile; node: string; elapsedMs: number; inputsDigest: string;
  entryPoints: Record<string, { runs: number; outcomes: Record<string, number>; maxMs: number }>;
  properties: Record<Property, { checked: number; failed: number }>;
  coverage: { mutations: Record<string, number>; families: Record<string, number>; containers: Record<string, number>; formats: Record<string, number>; heavyCases: number; controlCases: number };
  memory: { rssStartMB: number; rssEndMB: number; maxCaseGrowthMB: number; maxPeakGrowthMB: number };
  failures: FailureRow[];
  distinct: Distinct[];
  tempFolderLeftovers: string[];
  /** Each worker's untimed warm-up before its first case. */
  warmUp: { workers: number; entries: string[] };
}

const TSX_LOADER = pathToFileURL(path.join(PROJECT_ROOT, 'node_modules', 'tsx', 'dist', 'loader.mjs')).href;

function spawnWorker(env: RunEnv): Worker {
  return new Worker(new URL(import.meta.url), {
    workerData: { role: 'fuzz-worker', env },
    execArgv: ['--import', TSX_LOADER],
    resourceLimits: { maxOldGenerationSizeMb: 4096 },
    stdout: true,
    stderr: true,
  });
}

interface Outcome { result?: CaseResult; killed?: { entry: string; afterMs: number }; died?: string; peakGrowth: number }

class Runner {
  private worker: Worker | null = null;
  /** Workers that warmed up before their first timed case, and the entry points they warmed. */
  warmUps = 0;
  warmEntries: string[] = [];
  private peak = 0;
  private sampler: NodeJS.Timeout;
  constructor(private readonly env: RunEnv, private readonly killMs: { normal: number; heavy: number }) {
    this.sampler = setInterval(() => { const r = process.memoryUsage().rss; if (r > this.peak) this.peak = r; }, 20);
  }
  close(): Promise<void> {
    clearInterval(this.sampler);
    const w = this.worker;
    this.worker = null;
    return w ? w.terminate().then(() => undefined) : Promise.resolve();
  }
  run(m: RunMsg): Promise<Outcome> {
    const w = this.worker ??= spawnWorker(this.env);
    return new Promise(resolve => {
      let timer: NodeJS.Timeout | null = null;
      let entry = 'generate';
      let entryStart = performance.now();
      let rssAtEntry = process.memoryUsage().rss;
      let peakGrowth = 0;
      let heavy = false;
      const done = (o: Omit<Outcome, 'peakGrowth'>) => {
        if (timer) clearTimeout(timer);
        w.off('message', onMsg); w.off('error', onErr); w.off('exit', onExit);
        peakGrowth = Math.max(peakGrowth, this.peak - rssAtEntry);
        resolve({ ...o, peakGrowth });
      };
      const arm = (ms: number) => {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
          const afterMs = Math.round(performance.now() - entryStart);
          this.worker = null;
          void w.terminate();
          done({ killed: { entry, afterMs } });
        }, ms);
      };
      const onMsg = (msg: WorkerMsg) => {
        if (msg.type === 'warm') { this.warmUps++; this.warmEntries = msg.entries; }
        else if (msg.type === 'generated') heavy = msg.heavy;
        else if (msg.type === 'entry') {
          peakGrowth = Math.max(peakGrowth, this.peak - rssAtEntry);
          entry = msg.entry;
          entryStart = performance.now();
          rssAtEntry = msg.rss;
          this.peak = msg.rss;
          arm(heavy ? this.killMs.heavy : this.killMs.normal);
        } else done({ result: msg.result });
      };
      const onErr = (e: Error) => { this.worker = null; done({ died: `${errText(e)}${(e as NodeJS.ErrnoException).code ? ` [${(e as NodeJS.ErrnoException).code}]` : ''}` }); };
      const onExit = (code: number) => { this.worker = null; done({ died: `worker exited with code ${code}` }); };
      w.on('message', onMsg); w.on('error', onErr); w.on('exit', onExit);
      arm(120_000); // building the input
      w.postMessage(m);
    });
  }
}

const normalize = (s: string) => s.replace(/"[^"]*"/g, '"…"').replace(/\d+/g, 'N').slice(0, 160);

export async function runCampaign(o: CampaignOptions): Promise<Summary> {
  const start = o.start ?? 0;
  const profile = o.profile ?? 'full';
  const killMs = o.killMs ?? { normal: 6_000, heavy: 30_000 };
  const log = o.log ?? (() => undefined);
  const t0 = performance.now();
  const tmpDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-fuzz-')));
  const env: RunEnv = { tmpDir, evil: evilPaths(tmpDir) };
  const prevCwd = process.cwd();
  const prevHome = process.env.SHRUGBIT_HOME;
  let moved = false;
  try { process.chdir(tmpDir); moved = true; } catch { /* a worker thread cannot chdir; the other checks still run */ }
  process.env.SHRUGBIT_HOME = path.join(tmpDir, 'shrugbit-home');
  const rssStart = process.memoryUsage().rss;
  const runner = new Runner(env, killMs);
  const results: CaseResult[] = [];
  const failures: FailureRow[] = [];
  const firstBySig = new Map<string, { row: FailureRow; failure: Failure; killedEntry?: string }>();
  const counts = new Map<string, number>();
  const entryPoints: Summary['entryPoints'] = {};
  const props = Object.fromEntries((['P1-clean-error', 'P2-time', 'P3-memory', 'P4-no-write', 'P5-counts', 'X-ledger', 'X-privacy', 'X-control'] as Property[]).map(p => [p, { checked: 0, failed: 0 }])) as Summary['properties'];
  const cov = { mutations: {} as Record<string, number>, families: {} as Record<string, number>, containers: {} as Record<string, number>, formats: {} as Record<string, number>, heavyCases: 0, controlCases: 0 };
  const bump = (r: Record<string, number>, k: string) => { r[k] = (r[k] ?? 0) + 1; };
  const digest = createHash('sha256');
  let maxGrowth = 0;
  let maxPeak = 0;
  let leftovers: string[] = [];
  try {
    for (let index = start; index < start + o.count; index++) {
      const out = await runner.run({ type: 'run', seed: o.seed, index, profile });
      let r = out.result;
      if (!r) {
        // Rebuild the case here only for its labels; the input itself is not run again.
        const c = generateCase(o.seed, index, profile);
        r = { seed: o.seed, index, family: c.family, container: c.container, mutations: c.mutations, heavy: c.heavy, control: c.control, digest: c.digest, genMs: 0, runs: [], failures: [] };
        if (out.killed) r.failures.push({ property: 'P2-time', entry: out.killed.entry, detail: `no result after ${out.killed.afterMs} ms (budget ${c.heavy ? BUDGET_MS.heavy : BUDGET_MS.normal} ms); stopped` });
        else r.failures.push({ property: /OUT_OF_MEMORY|heap/i.test(out.died ?? '') ? 'P3-memory' : 'P1-clean-error', entry: 'worker', detail: `worker died: ${out.died}` });
      }
      if (out.peakGrowth > MEMORY_LIMIT_BYTES && !r.failures.some(f => f.property === 'P3-memory')) {
        r.failures.push({ property: 'P3-memory', entry: 'peak', detail: `resident memory peaked ${Math.round(out.peakGrowth / MiB)} MB above the start of an entry` });
      }
      maxPeak = Math.max(maxPeak, out.peakGrowth);
      for (const run of r.runs) maxGrowth = Math.max(maxGrowth, run.rssGrowth * MiB);
      results.push(r);
      digest.update(r.digest);
      for (const m of r.mutations) bump(cov.mutations, m.split('/')[0]);
      bump(cov.families, r.family);
      bump(cov.containers, r.container);
      if (r.format) bump(cov.formats, r.format);
      if (r.heavy) cov.heavyCases++;
      if (r.control) cov.controlCases++;
      for (const run of r.runs) {
        const e = entryPoints[run.entry.replace(/=.*\)$/, ')')] ??= { runs: 0, outcomes: {}, maxMs: 0 };
        e.runs++;
        bump(e.outcomes, run.outcome);
        e.maxMs = Math.max(e.maxMs, run.ms);
      }
      const ran = r.runs.length > 0;
      for (const p of Object.keys(props) as Property[]) {
        const applies = p === 'X-control' ? r.control : p === 'P5-counts' ? r.runs.some(x => x.outcome === 'report') : ran || p === 'P2-time' || p === 'P1-clean-error';
        if (applies) props[p].checked++;
        if (r.failures.some(f => f.property === p)) props[p].failed++;
      }
      for (const f of r.failures) {
        const row: FailureRow = { seed: r.seed, case: r.index, family: r.family, container: r.container, mutations: r.mutations, property: f.property, entry: f.entry, error: first(f.detail) };
        failures.push(row);
        log(`FAIL seed=${row.seed} case=${row.case} ${row.property} [${row.entry}] mutations=${row.mutations.join(' + ') || '(none)'} family=${row.family}/${row.container}: ${row.error}`);
        const top = f.stack ? (f.stack.split('\n').find(l => /^\s+at /.test(l)) ?? '').trim() : '';
        const sig = `${f.property}|${f.entry.replace(/=.*\)$/, ')')}|${normalize(f.detail.replace(/took \d+ ms.*|no result after.*/, 'slow').replace(/crash swallowed by guard\(\):.*/, 'swallowed'))}|${top}|${f.property === 'P2-time' ? r.mutations.map(m => m.split(':')[0]).join('+') : ''}`;
        counts.set(sig, (counts.get(sig) ?? 0) + 1);
        if (!firstBySig.has(sig)) firstBySig.set(sig, { row, failure: f, killedEntry: !out.result ? out.killed?.entry : undefined });
      }
      if ((index - start + 1) % 250 === 0) log(`... ${index - start + 1}/${o.count} cases, ${failures.length} failures, ${Math.round((performance.now() - t0) / 1000)} s`);
    }
    await runner.close();

    const distinct: Distinct[] = [];
    for (const [sig, { row, failure, killedEntry }] of firstBySig) {
      let frames = failure.stack ? failure.stack.split('\n').filter(l => /^\s+at /.test(l)).slice(0, 3).map(l => l.trim()) : [];
      let message = failure.detail;
      if (o.diagnose && !frames.length && /swallowed/.test(failure.detail)) {
        const d = await diagnoseExceptions(env, row.seed, row.case, profile);
        if (d.length) { message = `${failure.detail}; underlying: ${d[0].description.split('\n')[0]}`; frames = d[0].description.split('\n').filter(l => /^\s+at /.test(l)).slice(0, 3).map(l => l.trim()); }
      }
      if (o.diagnose && failure.property === 'P2-time' && !frames.length) {
        frames = await diagnoseHang(env, row.seed, row.case, profile, killedEntry ?? failure.entry);
      }
      distinct.push({ signature: sig, property: failure.property, entry: failure.entry, count: counts.get(sig)!, first: { seed: row.seed, case: row.case, mutations: row.mutations }, message: first(message, 300), frames, reproduce: `npx tsx scripts/fuzz-import.ts --seed ${row.seed} --case ${row.case}` });
    }
    distinct.sort((a, b) => b.count - a.count);
    leftovers = listTree(tmpDir);
    return {
      seed: o.seed, start, count: o.count, profile, node: process.version, elapsedMs: Math.round(performance.now() - t0), inputsDigest: digest.digest('hex').slice(0, 16),
      entryPoints, properties: props, coverage: cov,
      memory: { rssStartMB: Math.round(rssStart / MiB), rssEndMB: Math.round(process.memoryUsage().rss / MiB), maxCaseGrowthMB: Math.round(maxGrowth / MiB), maxPeakGrowthMB: Math.round(maxPeak / MiB) },
      failures, distinct, tempFolderLeftovers: leftovers, warmUp: { workers: runner.warmUps, entries: runner.warmEntries },
    };
  } finally {
    await runner.close();
    if (moved) process.chdir(prevCwd);
    if (prevHome === undefined) delete process.env.SHRUGBIT_HOME; else process.env.SHRUGBIT_HOME = prevHome;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

/** Run one case again and list the exceptions nobody meant to throw (the ones guard() hides). */
async function diagnoseExceptions(env: RunEnv, seed: number, index: number, profile: Profile): Promise<Array<{ className: string; description: string }>> {
  const runner = new Runner(env, { normal: 30_000, heavy: 60_000 });
  try {
    const out = await runner.run({ type: 'run', seed, index, profile, diagnose: true });
    return out.result?.exceptions ?? [];
  } finally {
    await runner.close();
  }
}

/** Run one slow case again, pause it from outside once it is past its budget, and read where it is. */
async function diagnoseHang(env: RunEnv, seed: number, index: number, profile: Profile, entry: string): Promise<string[]> {
  let session: inspector.Session;
  try { session = new inspector.Session(); session.connect(); } catch { return []; }
  const w = spawnWorker(env);
  let sessionId = '';
  let id = 1;
  const pending = new Map<number, (r: unknown) => void>();
  const call = (method: string, params: object = {}) => new Promise<unknown>(resolve => {
    const n = id++;
    pending.set(n, resolve);
    session.post('NodeWorker.sendMessageToWorker', { sessionId, message: JSON.stringify({ id: n, method, params }) });
  });
  return new Promise<string[]>(resolve => {
    let finished = false;
    const finish = (frames: string[]) => {
      if (finished) return;
      finished = true;
      void w.terminate().finally(() => { try { session.disconnect(); } catch { /* closed */ } resolve(frames); });
    };
    const giveUp = setTimeout(() => finish(['(no frames: the case did not reach the slow entry within 3 minutes)']), 180_000);
    session.on('NodeWorker.attachedToWorker', m => {
      sessionId = (m.params as { sessionId: string }).sessionId;
      void call('Debugger.enable');
    });
    session.on('NodeWorker.receivedMessageFromWorker', m => {
      const msg = JSON.parse((m.params as { message: string }).message) as { id?: number; method?: string; params?: { callFrames?: Array<{ callFrameId: string; functionName: string; url: string; location: { lineNumber: number; columnNumber: number } }> }; result?: unknown };
      if (msg.id && pending.has(msg.id)) { pending.get(msg.id)!(msg.result); pending.delete(msg.id); return; }
      if (msg.method !== 'Debugger.paused' || !msg.params?.callFrames) return;
      const cfs = msg.params.callFrames;
      const raw = cfs.slice(0, 3).map(f => `${f.functionName || '<anonymous>'} (${f.url.replace(/^file:\/\//, '').replace(`${PROJECT_ROOT}/`, '')}:${f.location.lineNumber + 1}:${f.location.columnNumber + 1})`);
      // A stack built at the paused point goes through the source maps, so its lines are the TypeScript lines.
      void call('Debugger.evaluateOnCallFrame', { callFrameId: cfs[0].callFrameId, expression: 'new Error("paused").stack', returnByValue: true }).then(r => {
        const stack = String((r as { result?: { value?: string } })?.result?.value ?? '');
        const mapped = stack.split('\n').filter(l => /^\s+at /.test(l) && !/eval|<anonymous>:/.test(l)).slice(0, 3).map(l => l.trim().replace(`${PROJECT_ROOT}/`, '').replace('file://', ''));
        clearTimeout(giveUp);
        void call('Debugger.resume');
        finish(mapped.length ? mapped : raw);
      });
    });
    session.post('NodeWorker.enable', { waitForDebuggerOnStart: false }, () => {
      w.on('message', (msg: WorkerMsg) => {
        if (msg.type === 'entry' && msg.entry === entry) setTimeout(() => { if (!finished) void call('Debugger.pause'); }, msg.budgetMs + 1_000);
        if (msg.type === 'result') { clearTimeout(giveUp); finish([`(finished in ${msg.result.runs.find(r => r.entry === entry)?.ms ?? '?'} ms when run again)`]); }
      });
      w.on('error', () => { clearTimeout(giveUp); finish([]); });
      w.postMessage({ type: 'run', seed, index, profile } satisfies RunMsg);
    });
  });
}

// ---------- Command line ----------

async function cliMain(): Promise<void> {
  const { values } = parseArgs({
    options: {
      count: { type: 'string', default: '1000' }, seed: { type: 'string', default: '1' }, start: { type: 'string', default: '0' },
      case: { type: 'string' }, profile: { type: 'string', default: 'full' }, 'no-diagnose': { type: 'boolean', default: false },
    },
  });
  const seed = Number(values.seed) >>> 0;
  const one = values.case !== undefined ? Number(values.case) : undefined;
  const summary = await runCampaign({
    seed, count: one !== undefined ? 1 : Number(values.count), start: one ?? Number(values.start), profile: values.profile === 'quick' ? 'quick' : 'full',
    diagnose: !values['no-diagnose'], log: line => process.stderr.write(`${line}\n`),
  });
  if (one !== undefined) {
    const c = generateCase(seed, one, summary.profile);
    process.stderr.write(`case ${one}: family=${c.family} container=${c.container} heavy=${c.heavy} mutations=${c.mutations.join(' + ') || '(none)'} digest=${c.digest}\n`);
  }
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  process.exitCode = summary.failures.length ? 1 : 0;
}

const isCli = isMainThread && !!process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (!isMainThread && (workerData as { role?: string } | null)?.role === 'fuzz-worker') void workerMain();
else if (isCli) void cliMain();
