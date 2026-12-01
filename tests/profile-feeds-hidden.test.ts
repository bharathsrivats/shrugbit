// Notes for social feeds are hidden until something reads them (2026-10-11). The Profile page asked
// what a person wants to see on Instagram or YouTube, but nothing in Shrugbit reads those notes: the feed helper was designed,
// never built. A box that does nothing is a promise the app does not keep. Notes already saved stay on disk, untouched.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { renderProfile } from '../src/ui/profile.js';
import { saveAppNote, listAppNotes } from '../src/profile/app-notes.js';

describe('the Profile page and notes for social feeds', () => {
  it('offers notes for AI apps only', () => {
    const page = renderProfile('n');
    expect(page).not.toContain('Your feeds');
    expect(page).not.toContain('feed-notes');
    expect(page).not.toMatch(/social feeds/i);
    expect(page).toContain('id="ai-notes"');
  });
  it('a feed note saved before is kept, not deleted', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-feeds-hidden-'));
    saveAppNote('feed:instagram', 'Only climbing and friends; no diets.', root);
    renderProfile('n');
    expect(listAppNotes([], root).feeds.find(f => f.key === 'feed:instagram')?.note?.text).toBe('Only climbing and friends; no diets.');
  });
});
