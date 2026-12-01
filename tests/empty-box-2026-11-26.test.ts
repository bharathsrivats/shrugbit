// Two buttons did nothing on an empty box (2026-11-26): Import's "Check this text" and Profile's "See what this closes". A press now
// answers in words ("Type or paste something first.") and puts the cursor back in the box; nothing is sent. Every submit handler under
// src/ui was read for the same silent early return on an empty field: these were the only two (a dropdown's empty choice and a
// cancelled passphrase prompt are not empty boxes). Each is pressed here with an empty and a blank box, through the page's own script.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { renderImport } from '../src/ui/import.js';
import { renderProfile } from '../src/ui/profile.js';
import { runPage } from './helpers/page-vm.js';

const MSG = 'Type or paste something first.';

describe('Import: "Check this text" on an empty box', () => {
  it.each(['', '   \n\t '])('says so, puts the cursor in the box, and sends nothing (%j)', async (value) => {
    const p = runPage(renderImport({ notes: 0, sorting: false }, 'n'), { path: '/import' });
    let focused = false;
    await p.el('paste-form').listeners.submit[0]({ preventDefault() {}, target: { text: { value, focus: () => { focused = true; } } } });
    await p.settle();
    expect(p.toasts.map(t => t.msg)).toContain(MSG);
    expect(focused).toBe(true);
    expect(p.calls.length).toBe(0);
  });
});

describe('Profile: "See what this closes" on an empty box', () => {
  it.each(['', '    '])('says so beside the button, puts the cursor in the box, and sends nothing (%j)', async (value) => {
    // The page asks for its closed areas on load; answered as the server does when none is closed (round 72: unanswered, that load
    // threw in the page after the test and showed as two unhandled errors).
    const p = runPage(renderProfile('n'), { path: '/profile', api: (path: string) => (path === '/api/closed/list' ? { all: [], areas: [] } : {}) });
    let focused = false;
    await p.el('close-form').listeners.submit[0]({ preventDefault() {}, target: { said: { value, focus: () => { focused = true; } } } });
    await p.settle();
    expect(String(p.el('close-status').textContent)).toBe(MSG);
    expect(focused).toBe(true);
    expect(p.calls.filter(c => String(c.path ?? c).includes('/api/closed/preview')).length).toBe(0);
  });
});

describe('no other page answers an empty box by doing nothing', () => {
  it('no submit handler under src/ui returns silently when a field it just read is empty', () => {
    const silent: string[] = [];
    for (const f of fs.readdirSync('src/ui').filter(x => x.endsWith('.ts'))) {
      const L = fs.readFileSync(path.join('src/ui', f), 'utf8').split('\n');
      L.forEach((l, i) => {
        // A variable that is a field's own value (`= e.target.text.value`, `= box.value.trim()`), not a call that reads one among its arguments.
        const m = /(?:const|let)\s+(\w+)\s*=\s*[^;(]*\.value(?:\.trim\(\))?\s*;/.exec(l);
        if (!m) return;
        for (let j = i; j < Math.min(i + 4, L.length); j++) {
          if (new RegExp(`if\\s*\\(\\s*!\\s*${m[1]}(\\.trim\\(\\))?\\s*\\)\\s*return\\s*;`).test(L[j])) silent.push(`${f}:${j + 1}: ${L[j].trim()}`);
        }
      });
    }
    expect(silent).toEqual([]);
  });
});
