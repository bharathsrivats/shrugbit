// Questions and requests typed to an AI, in conversations imported from an AI app, are left out unless the person keeps
// them (2026-10-29): stricter only. They were most of a new person's first questions (BENCHMARKS 42).
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { requestReason } from '../src/sentinel/detect.js';
import { addItem } from '../src/context/vault.js';
import { analyzeVault } from '../src/sentinel/analyze.js';

const made: string[] = [];
afterAll(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });

describe('what counts as a question or request to an AI', () => {
  it('questions and requests that say nothing about the person', () => {
    for (const t of ['Is that common?', 'Summarize this page for me: "Great hiking boots!', 'Plan a weekend in the Columbia Gorge.', 'Can you explain lifetimes in Rust?', 'Explain them with a short example.', 'Write a short cover letter.', 'Please list three options.'])
      expect(requestReason(t), t).not.toBeNull();
  });
  it('never a line about the person, and never a plain statement', () => {
    for (const t of ['I lead the billing migration at work and we ship on Thursdays.', 'I like answers short, with a checklist at the end.', 'My wifi keeps dropping.', 'What should I change my address on first?', 'I am learning Rust on weekends and I am stuck on lifetimes.', 'We are moving to Portland next month.', 'The quarterly offsite is in Lisbon in March.', 'Thursday releases are a good rhythm.', 'Our router is in the hallway.'])
      expect(requestReason(t), t).toBeNull();
  });
});

describe('in the vault', () => {
  it('in an imported AI conversation a request is left out, not asked about; a fact beside it is not; a typed note is untouched', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-requests-'));
    made.push(root);
    const chat = addItem({ kind: 'note', title: 'Weekend', text: 'Plan a weekend in the Columbia Gorge. I love long hikes and quiet cafes.', share: 'personal', source: 'chatgpt:conversations.json#c1' }, root);
    const typed = addItem({ kind: 'note', title: 'Garden', text: 'Plan a weekend in the Columbia Gorge.', share: 'personal', source: 'typed' }, root);
    const all = analyzeVault(root);
    const span = (id: string, starts: string) => all.find(a => a.file.id === id)!.spans.find(s => s.text.startsWith(starts))!;
    expect(span(chat.id, 'Plan a weekend').state).toBe('dropped');
    expect(span(chat.id, 'Plan a weekend').why).toMatch(/a request to an AI.*left out unless you keep it/);
    expect(span(chat.id, 'I love long hikes').state).not.toBe('dropped');
    expect(span(typed.id, 'Plan a weekend').state).not.toBe('dropped');
  });
});
