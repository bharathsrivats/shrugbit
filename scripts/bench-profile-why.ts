/** For a recorded run: each item the provenance gate would drop, with its reason. Design aid. */
import fs from 'node:fs';
import path from 'node:path';
import { profileSentences } from '../src/profile/compile.js';
import { provenanceGate } from '../src/profile/provenance.js';
const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const run = JSON.parse(fs.readFileSync(arg('--run', ''), 'utf8'));
const mod = await import(path.resolve(arg('--set', '')));
for (const r of run.results) {
  if (!r.detail) continue;
  const c = mod.PROFILE_CASES.find((x: { id: string }) => x.id === r.id);
  const held = new Set(r.detail.held.map((h: { text: string }) => h.text.trim()));
  const kept = profileSentences(c.input).filter(s => !held.has(s.trim()));
  const items = Object.entries(r.detail.files as Record<string, string>).flatMap(([, b]) => b.split('\n').filter(l => /^(?:- |\d+\. )/.test(l)).map(l => l.replace(/^(?:- |\d+\. )/, '')));
  const g = provenanceGate({ facts: items, preferences: [], rules: [], skills: [], flags: [] }, { kept, held: [...held] as string[] });
  for (const f of g.flags) console.log(`${r.id}\t${f}`);
}
