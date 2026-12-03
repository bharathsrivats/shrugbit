#!/usr/bin/env node
/**
 * Behaviours of this build in plain words, turned on by the tree (2026-11-21). docs/claims-capabilities.json names each behaviour, the
 * source files it needs and the tests that show it. A page carries it in a marker, <!--cap:id:md-->...<!--/cap-->, which this script fills
 * with the words and the test when the behaviour is in the tree (every source file exists, every named test file holds the named title)
 * and empties when it is not. A behaviour with no named test never turns on. Switches (<!--sw:id-->...<!--/sw-->) follow the "on" value
 * in the registry, which a person sets by hand.
 *
 *   node scripts/sync-capabilities.mjs            write every marker
 *   node scripts/sync-capabilities.mjs --check    report drift, change nothing (exit 1)
 *   node scripts/sync-capabilities.mjs --status   list each behaviour as on or off, with the reason
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PAGES = ['docs/TECHNICAL.md', 'docs/START-HERE.md', 'docs/BRIEF-TECHNICAL.md', 'docs/launch/LAUNCH-POST.md', 'CHANGELOG.md', 'site/index.html'];
const CAP = /<!--cap:([a-z0-9-]+):(md|li|p)-->([\s\S]*?)<!--\/cap-->/g;
const SW = /<!--sw:([a-z0-9-]+)-->([\s\S]*?)<!--\/sw-->/g;
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Why a behaviour is off, or null when it is on. `read` reads a file of the tree (null when it does not exist). */
export function offReason(cap, read) {
  if (!cap.tests || cap.tests.length === 0) return cap.awaiting ? `no test named yet (${cap.awaiting})` : 'no test named';
  for (const s of cap.source ?? []) if (read(s) === null) return `${s} is not in the tree`;
  for (const t of cap.tests) { const text = read(t.file); if (text === null) return `${t.file} is not in the tree`; if (!text.includes(t.has)) return `${t.file} does not hold "${t.has}"`; }
  return null;
}
function words(cap, form) {
  const tests = cap.tests.map(t => t.file);
  const test = tests.length ? tests.join(', ') : '';
  if (form === 'li') return `<li>${esc(cap.words)} <code>${esc(test)}</code></li>`;
  if (form === 'md') return `- ${cap.words} (\`${test}\`)`;
  return `${cap.words} (\`${test}\`)`;
}
export function syncText(text, reg, read) {
  const drift = [];
  let out = text.replace(CAP, (all, id, form, old) => {
    const cap = reg.capabilities.find(c => c.id === id);
    if (!cap) throw new Error(`docs/claims-capabilities.json has no behaviour "${id}"`);
    const now = offReason(cap, read) === null ? words(cap, form) : '';
    if (now !== old) drift.push(`${id}: page ${old ? 'says it is on' : 'is empty'}, the tree says ${now ? 'on' : 'off'}`);
    return `<!--cap:${id}:${form}-->${now}<!--/cap-->`;
  });
  out = out.replace(SW, (all, id, old) => {
    const sw = reg.switches?.[id];
    if (!sw) throw new Error(`docs/claims-capabilities.json has no switch "${id}"`);
    const now = sw.on === true ? sw.words : '';
    if (now !== old) drift.push(`switch ${id}: page ${old ? 'on' : 'off'}, registry ${now ? 'on' : 'off'}`);
    return `<!--sw:${id}-->${now}<!--/sw-->`;
  });
  return { text: out, drift };
}
const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readTree = rel => { try { return fs.readFileSync(path.join(here, rel), 'utf8'); } catch { return null; } };
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const reg = JSON.parse(readTree('docs/claims-capabilities.json'));
  if (process.argv.includes('--status')) {
    for (const c of reg.capabilities) console.log(`${offReason(c, readTree) === null ? 'ON ' : 'off'}  ${c.id}  (${c.lane})${offReason(c, readTree) ? '  ' + offReason(c, readTree) : ''}`);
    for (const [k, s] of Object.entries(reg.switches ?? {})) console.log(`${s.on ? 'ON ' : 'off'}  switch ${k}`);
    process.exit(0);
  }
  const check = process.argv.includes('--check'); let bad = 0;
  for (const p of PAGES) {
    const t = readTree(p); if (t === null) continue;
    const r = syncText(t, reg, readTree);
    for (const d of r.drift) { if (check) console.error(`${p}: ${d}`); bad++; }
    if (!check && r.text !== t) fs.writeFileSync(path.join(here, p), r.text);
  }
  if (check && bad) { console.error(`${bad} behaviour(s) out of step: run node scripts/sync-capabilities.mjs`); process.exit(1); }
  console.log(check ? 'every behaviour is in step with the tree' : 'behaviours written');
}
