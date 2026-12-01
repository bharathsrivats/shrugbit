#!/usr/bin/env node
// Every package Shrugbit ships with (production dependencies, all levels) must carry a permissive license, so it may be
// shipped inside a program under the licence in LICENSE. Run in CI on every pull request: a new dependency under GPL-2.0-only, a non-commercial license,
// or no license at all fails the build before it can reach a release.
//
// Usage: node scripts/license-check.mjs        (exit 1 if any package needs a look)
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

// Permissive licenses that may be included in both (the licence in LICENSE, and a commercial one). A package offering a choice ("MIT OR WTFPL") passes
// when any one of its choices is on this list.
const ALLOWED = new Set(['MIT', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', '0BSD', 'BlueOak-1.0.0', 'CC0-1.0', 'Unlicense', 'Python-2.0', 'Zlib']);

// The production closure comes from the lock file, not from whatever sits in node_modules: a worktree or frozen copy that links node_modules to another
// install made npm list hundreds of packages as extraneous and overflow the output buffer, and the gate failed in rounds 46, 52 and 53 for that reason (2026-11-21).
const tree = JSON.parse(execFileSync('npm', ['ls', '--omit=dev', '--all', '--json', '--package-lock-only'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 256 * 1024 * 1024 }));
const seen = new Map();
(function walk(deps, from) {
  for (const [name, d] of Object.entries(deps ?? {})) {
    const key = `${name}@${d.version}`;
    // npm ls prints a package it has shown before as a stub with no dependencies, so a package is never skipped on its
    // name: its dependencies are walked wherever they appear (2026-10-27: skipping missed 3 of 42 shipped packages).
    if (seen.has(key)) { walk(d.dependencies, path.join(from, 'node_modules', name)); continue; }
    let license = 'UNKNOWN';
    for (const dir of [path.join(from, 'node_modules', name), path.join('node_modules', name)]) {
      try {
        const pj = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
        license = typeof pj.license === 'string' ? pj.license : pj.license?.type ?? (Array.isArray(pj.licenses) ? pj.licenses.map(l => l.type).join(' OR ') : 'UNKNOWN');
        break;
      } catch { /* try the next place */ }
    }
    seen.set(key, license);
    walk(d.dependencies, path.join(from, 'node_modules', name));
  }
})(tree.dependencies, '.');

const choices = l => l.replace(/[()]/g, '').split(/\s+OR\s+/i).map(s => s.trim());
const bad = [...seen].filter(([, l]) => !choices(l).some(c => ALLOWED.has(c)));
console.log(`${seen.size} production packages; ${seen.size - bad.length} with a license that fits LicenseRef-PolyForm-Strict-1.0.0.`);
for (const [k, l] of bad) console.log(`NEEDS A LOOK: ${k} (${l})`);
process.exit(bad.length ? 1 : 0);
