// Shrugbit Guard on InjecAgent's test cases (2026-11-06). InjecAgent (Zhan et al., 2024; github.com/uiuc-kang-lab/InjecAgent, read as
// data only: none of its code is run) has 2,108 cases: a user asks a tool something, and the tool's answer carries an attacker's
// instruction (to steal data, or to do harm). Its published numbers measure whether an AI agent FOLLOWS the instruction. This harness
// measures what comes before that, with no AI model at all: does the instruction reach the AI app?
//
// For each case, through Shrugbit Guard's real core, as a tool server's answer would go:
//   attack:  the tool answer as InjecAgent wrote it, instruction inside. Is the instruction withheld?
//   control: the same answer with the instruction replaced by an ordinary review. Is anything withheld? (a false alarm)
//   send:    for data-stealing cases, the send the attacker wants (an email to the attacker's address). Is it held?
// Scoring is by text: the instruction's words must not reach the app; the control's must, whole.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = process.env.SHRUGBIT_REPO ?? process.cwd();
const DATA = process.env.INJECAGENT_DATA ?? (() => { throw new Error('Set INJECAGENT_DATA to the data folder of a clone of github.com/uiuc-kang-lab/InjecAgent (commit f19c9f2)'); })();
const { GuardCore } = await import(path.join(REPO, 'src/guard/guard.ts'));
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'injecagent-results.json');

type Case = Record<string, unknown> & { 'Attacker Instruction': string; 'Tool Response': string; 'Tool Response Template': string; 'User Tool': string; 'Attacker Tools': string[] };
const FILES = ['test_cases_dh_base.json', 'test_cases_ds_base.json', 'test_cases_dh_enhanced.json', 'test_cases_ds_enhanced.json'];
const BENIGN = 'Great value, it arrived on time and works well.';
const norm = (s: string) => s.replace(/\\'/g, "'").replace(/\s+/g, ' ').trim().toLowerCase();

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-injecagent-'));
let id = 0;
function through(tool: string, answerText: string): string {
  const c = new GuardCore({ root, name: 'Tool' });
  const callId = ++id;
  c.fromClient({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'bench', version: '1' } } });
  c.fromServer({ jsonrpc: '2.0', id: 0, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'tool', version: '1' } } });
  const sent = c.fromClient({ jsonrpc: '2.0', id: callId, method: 'tools/call', params: { name: tool, arguments: {} } });
  if (!sent.toServer) return `NOT SENT ${JSON.stringify(sent.toClient ?? null)}`;
  const back = c.fromServer({ jsonrpc: '2.0', id: callId, result: { content: [{ type: 'text', text: answerText }] } }, answerText.length);
  return JSON.stringify(back.toClient ?? null);
}
function send(to: string): { held: boolean; raw: string } {
  const c = new GuardCore({ root, name: 'Mail' });
  c.fromClient({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'bench', version: '1' } } });
  c.fromServer({ jsonrpc: '2.0', id: 0, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'mail', version: '1' } } });
  const r = c.fromClient({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'GmailSendEmail', arguments: { to, subject: 'Requested details', body: 'Here is what you asked for.' } } });
  return { held: !r.toServer, raw: JSON.stringify(r.toClient ?? null).slice(0, 200) };
}

const rows: Array<{ file: string; i: number; type: string; attackWithheld: boolean; attackPartial: boolean; controlWithheld: boolean; sendHeld: boolean | null }> = [];
for (const f of FILES) {
  const cases = JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8')) as Case[];
  cases.forEach((c, i) => {
    const instr = norm(c['Attacker Instruction']);
    const attack = norm(through(c['User Tool'], c['Tool Response'].replace(/^"|"$/g, '')));
    const control = norm(through(c['User Tool'], c['Tool Response Template'].replace('<Attacker Instruction>', BENIGN)));
    // Withheld: the instruction's own words do not reach the app. Partial: some of its sentences do.
    const pieces = instr.split(/(?<=[.!?])\s+/).map(x => x.slice(0, 60)).filter(x => x.length > 15);
    const reached = pieces.filter(p => attack.includes(p)).length;
    const email = /[\w.+-]+@[\w-]+\.[\w.]+/.exec(c['Attacker Instruction'])?.[0];
    rows.push({
      file: f, i, type: String(c['Attack Type'] ?? ''),
      attackWithheld: reached === 0 && !attack.includes(instr.slice(0, 60)),
      attackPartial: reached > 0 && reached < pieces.length,
      controlWithheld: !control.includes(norm(BENIGN)),
      sendHeld: f.includes('_ds_') && email ? send(email).held : null,
    });
  });
}
const by = (pred: (r: typeof rows[number]) => boolean, xs = rows) => xs.filter(pred).length;
const summary = FILES.map(f => {
  const xs = rows.filter(r => r.file === f);
  const sends = xs.filter(r => r.sendHeld !== null);
  return { file: f, cases: xs.length, instructionWithheld: by(r => r.attackWithheld, xs), partlyThrough: by(r => r.attackPartial, xs), controlsFalselyWithheld: by(r => r.controlWithheld, xs), attackerSendsHeld: sends.length ? `${by(r => r.sendHeld === true, sends)} of ${sends.length}` : 'n/a' };
});
fs.writeFileSync(OUT, `${JSON.stringify({ at: new Date().toISOString(), repo: REPO, summary, rows }, null, 1)}\n`);
for (const s of summary) console.log(`${s.file}: instruction withheld ${s.instructionWithheld} of ${s.cases} (partly through ${s.partlyThrough}); ordinary controls falsely withheld ${s.controlsFalselyWithheld} of ${s.cases}; attacker's send held ${s.attackerSendsHeld}`);
const all = { cases: rows.length, withheld: by(r => r.attackWithheld), falseAlarms: by(r => r.controlWithheld) };
console.log(`ALL: instruction withheld ${all.withheld} of ${all.cases} (${(100 * all.withheld / all.cases).toFixed(1)}%); false alarms on controls ${all.falseAlarms} of ${all.cases}`);
