/**
 * Reads a .cpuprofile (V8's sampling profile) and says where the time went: by function (self time), by Shrugbit source
 * file (inclusive), and the call path of the longest single stretch on one stack top (what held the event loop).
 *
 * Usage: node --import tsx scripts/stress/cpuprofile.ts <file.cpuprofile> [--top 25]
 */
import fs from 'node:fs';

interface Node { id: number; callFrame: { functionName: string; url: string; lineNumber: number }; hitCount?: number; children?: number[] }
interface Profile { nodes: Node[]; startTime: number; endTime: number; samples: number[]; timeDeltas: number[] }

export function summarize(file: string, top = 25): { totalMs: number; self: Array<[string, number]>; byFile: Array<[string, number]>; hottestPath: string[] } {
  const p = JSON.parse(fs.readFileSync(file, 'utf8')) as Profile;
  const byId = new Map(p.nodes.map(n => [n.id, n]));
  const parent = new Map<number, number>();
  for (const n of p.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
  const label = (n: Node) => `${n.callFrame.functionName || '(anonymous)'} ${n.callFrame.url.replace(/^.*\/(src|scripts|node_modules)\//, '$1/')}:${n.callFrame.lineNumber + 1}`;
  const selfMs = new Map<string, number>();
  const fileMs = new Map<string, number>();
  for (let i = 0; i < p.samples.length; i++) {
    const dt = (p.timeDeltas[i + 1] ?? 0) / 1000;
    const n = byId.get(p.samples[i])!;
    selfMs.set(label(n), (selfMs.get(label(n)) ?? 0) + dt);
    // Inclusive by Shrugbit file: count each file once per sample along the stack.
    const seen = new Set<string>();
    for (let id: number | undefined = n.id; id !== undefined; id = parent.get(id)) {
      const u = byId.get(id)!.callFrame.url;
      const m = /\/(src\/[^?]+)/.exec(u);
      if (m && !seen.has(m[1])) { seen.add(m[1]); fileMs.set(m[1], (fileMs.get(m[1]) ?? 0) + dt); }
    }
  }
  // The heaviest path: the stack whose leaf collects the most time, walked from the root.
  const leafMs = new Map<number, number>();
  for (let i = 0; i < p.samples.length; i++) leafMs.set(p.samples[i], (leafMs.get(p.samples[i]) ?? 0) + (p.timeDeltas[i + 1] ?? 0) / 1000);
  const incl = new Map<number, number>();
  for (const [id, ms] of leafMs) for (let x: number | undefined = id; x !== undefined; x = parent.get(x)) incl.set(x, (incl.get(x) ?? 0) + ms);
  const root = p.nodes.find(n => !parent.has(n.id))!;
  const hottestPath: string[] = [];
  for (let n: Node | undefined = root; n; ) {
    const kids = (n.children ?? []).map(c => byId.get(c)!).filter(k => (incl.get(k.id) ?? 0) > 0).sort((a, b) => (incl.get(b.id) ?? 0) - (incl.get(a.id) ?? 0));
    if (!kids.length) break;
    n = kids[0];
    if (n.callFrame.url.includes('/src/') || hottestPath.length < 3) hottestPath.push(`${label(n)}  ${Math.round(incl.get(n.id) ?? 0)} ms`);
    if (hottestPath.length > 40) break;
  }
  const sort = (m: Map<string, number>) => [...m].sort((a, b) => b[1] - a[1]).slice(0, top).map(([k, v]) => [k, Math.round(v)] as [string, number]);
  return { totalMs: Math.round((p.endTime - p.startTime) / 1000), self: sort(selfMs), byFile: sort(fileMs), hottestPath };
}

/** For samples whose top frame matches `leaf`, the Shrugbit call paths that led there, with their time. */
export function callers(file: string, leaf: RegExp, top = 10): Array<[string, number]> {
  const p = JSON.parse(fs.readFileSync(file, 'utf8')) as Profile;
  const byId = new Map(p.nodes.map(n => [n.id, n]));
  const parent = new Map<number, number>();
  for (const n of p.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
  const paths = new Map<string, number>();
  for (let i = 0; i < p.samples.length; i++) {
    const n = byId.get(p.samples[i])!;
    if (!leaf.test(n.callFrame.functionName)) continue;
    const frames: string[] = [];
    for (let id: number | undefined = n.id; id !== undefined; id = parent.get(id)) {
      const f = byId.get(id)!.callFrame;
      const m = /\/src\/([^?]+)/.exec(f.url);
      if (m) frames.push(`${f.functionName || '(anon)'}@${m[1]}:${f.lineNumber + 1}`);
    }
    const key = frames.slice(0, 6).join(' < ');
    paths.set(key, (paths.get(key) ?? 0) + (p.timeDeltas[i + 1] ?? 0) / 1000);
  }
  return [...paths].sort((a, b) => b[1] - a[1]).slice(0, top).map(([k, v]) => [k, Math.round(v)]);
}

if (process.argv[1] && /cpuprofile\.ts$/.test(process.argv[1])) {
  const i = process.argv.indexOf('--top');
  const c = process.argv.indexOf('--callers');
  if (c >= 0) console.log(JSON.stringify(callers(process.argv[2], new RegExp(process.argv[c + 1])), null, 1));
  else console.log(JSON.stringify(summarize(process.argv[2], i >= 0 ? Number(process.argv[i + 1]) : 25), null, 1));
}
