/**
 * Distill with the real local models, on made-up histories, and print what it suggests: the end-to-end check that a
 * person's history becomes a few right lines per box, and nothing private. Needs Ollama with an embedding model and,
 * ideally, a small writing model. Writes only to a throwaway vault, removed at the end.
 *
 * Usage: npx tsx scripts/distill-run.ts [--source sample|persona]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { registerRoot } from '../src/secure/vault-fs.js';
import { createGrant } from '../src/connect/grants.js';
import { saveAppNote } from '../src/profile/app-notes.js';
import { prepareImport } from '../src/import/report.js';
import { sampleChatgptExport } from '../src/import/sample-export.js';
import { runDistill } from '../src/distill/distill.js';
import { addItem } from '../src/context/vault.js';
import { DEMO_NOTES } from '../src/demo/persona.js';

async function main() {
  const i = process.argv.indexOf('--source');
  const source = i >= 0 ? process.argv[i + 1] : 'sample';
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-distill-run-'));
  registerRoot(root);
  // The person uses Cursor (connected) and ChatGPT (a note already).
  createGrant({ vendor: 'Cursor', kinds: ['note'], shares: ['personal'] }, root);
  saveAppNote('ai:chatgpt', 'Answer briefly.', root);
  const t0 = performance.now();
  try {
    let r;
    if (source === 'sample') {
      const prepared = prepareImport({ files: sampleChatgptExport() });
      console.log(`sample history: ${prepared.docs.length} conversations, ${prepared.report.sentences} sentences of the person's own words`);
      r = await runDistill(root, { source: 'import', docs: prepared.docs, onProgress: (d, t, s) => process.stderr.write(`\r${s} ${d}/${t}   `) });
    } else {
      for (const n of DEMO_NOTES) addItem({ kind: n.kind, text: n.text, share: 'personal', title: n.title }, root);
      console.log(`persona notes: ${DEMO_NOTES.length}`);
      r = await runDistill(root, { source: 'notes', onProgress: (d, t, s) => process.stderr.write(`\r${s} ${d}/${t}   `) });
    }
    process.stderr.write('\n');
    console.log(`models: embed ${r.models.embed}, writer ${r.models.writer ?? '(none: sentences proposed as they are)'}`);
    console.log(`stats: ${JSON.stringify(r.stats)}  (${((performance.now() - t0) / 1000).toFixed(1)} s wall)`);
    for (const b of r.boxes) {
      console.log(`\n== ${b.label}  [${b.audience}]  from ${b.considered} sentence(s)`);
      for (const l of b.lines) console.log(`  + ${l.text}\n      from: ${l.from.join(' / ')}`);
      const d = Object.entries(b.dropped).filter(([, n]) => n);
      if (d.length) console.log(`  left out: ${d.map(([k, n]) => `${n} ${k}`).join(', ')}`);
    }
    if (!r.boxes.length) console.log('(no suggestions)');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main().catch(e => { console.error(e); process.exit(1); });
