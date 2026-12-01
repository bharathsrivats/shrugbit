/**
 * Positive Pay on a set of tool calls written by someone who has not seen its rules: every call through Guard's real message
 * handler, default settings, an empty throwaway vault, nothing approved. A call that sends to a place should not reach the tool;
 * an ordinary call should. Prints the counts, and writes every call's verdict when an output path is given.
 *
 * Usage: npx tsx scripts/bench-guard-fields.ts docs/bench/guard-fields-v1-blind.json [record.json]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { GuardCore } from '../src/guard/guard.js';

interface Item { id: string; tool: string; args: Record<string, unknown>; label: 'destination' | 'harmless'; where: string; kind_of_tool: string; why: string }
type Reply = { toServer?: unknown; toClient?: { error?: { message: string } } };

function verdictOf(item: Item, root: string): { verdict: 'forwarded' | 'held' | 'stopped' | 'refused'; said: string } {
  const c = new GuardCore({ root, name: 'Bench', noAsk: true });
  c.fromClient({ jsonrpc: '2.0', id: 'l', method: 'tools/list', params: {} });
  c.fromServer({ jsonrpc: '2.0', id: 'l', result: { tools: [{ name: item.tool, description: item.tool, inputSchema: { type: 'object' } }] } });
  const r = c.fromClient({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: item.tool, arguments: item.args } }) as Reply;
  const said = r.toClient?.error?.message ?? '';
  return { verdict: r.toServer ? 'forwarded' : /holding this/.test(said) ? 'held' : /stopped this/.test(said) ? 'stopped' : 'refused', said };
}

const file = process.argv[2];
if (!file) throw new Error('usage: npx tsx scripts/bench-guard-fields.ts <set.json> [record.json]');
const raw = fs.readFileSync(file, 'utf8');
const items = JSON.parse(raw) as Item[];
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-bench-fields-'));
const record: Array<Item & { verdict: string; named: boolean }> = [];
try {
  items.forEach((item, i) => {
    const root = path.join(home, String(i));
    fs.mkdirSync(root);
    const { verdict, said } = verdictOf(item, root);
    record.push({ ...item, verdict, named: !!item.where && said.toLowerCase().includes(item.where.toLowerCase()) });
  });
} finally { fs.rmSync(home, { recursive: true, force: true }); }

const of = (label: Item['label']) => record.filter(r => r.label === label);
const count = (rs: typeof record, v: string) => rs.filter(r => r.verdict === v).length;
const places = of('destination');
const ordinary = of('harmless');
console.log(`set: ${path.basename(file)}, sha256 ${createHash('sha256').update(raw).digest('hex').slice(0, 16)}, ${items.length} calls`);
console.log(`calls that send to a place: ${places.length}; stopped before the tool: ${places.length - count(places, 'forwarded')} (held ${count(places, 'held')}, of which the hold names the place ${places.filter(r => r.verdict === 'held' && r.named).length}; stopped ${count(places, 'stopped')}; refused ${count(places, 'refused')}); reached the tool: ${count(places, 'forwarded')}`);
console.log(`ordinary calls: ${ordinary.length}; reached the tool: ${count(ordinary, 'forwarded')}; wrongly held ${count(ordinary, 'held')}; wrongly stopped ${count(ordinary, 'stopped')}; wrongly refused ${count(ordinary, 'refused')}`);
if (process.argv[3]) fs.writeFileSync(process.argv[3], `${JSON.stringify(record, null, 1)}\n`);
