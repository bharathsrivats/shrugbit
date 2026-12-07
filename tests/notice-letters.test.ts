// The "What they already hold" card: facts with a source and a date, a letter the person sends themselves, and nothing from the vault.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { NOTICE_CHECKED, NOTICE_COMPANIES, noticeLetter } from '../src/connect/notice.js';
import { renderShare } from '../src/ui/share.js';
import { addItem } from '../src/context/vault.js';

describe('the facts', () => {
  it('each company has its source on the web, a setting, and somewhere to send a request; the day they were read is on the page', () => {
    expect(NOTICE_COMPANIES.map(c => c.id)).toEqual(['openai', 'anthropic', 'meta']);
    for (const c of NOTICE_COMPANIES) {
      expect(new URL(c.source).protocol).toBe('https:');
      expect(new URL(c.requestAt).protocol).toBe('https:');
      expect(c.says.length).toBeGreaterThan(0);
      expect(c.setting.length).toBeGreaterThan(10);
    }
    expect(NOTICE_CHECKED).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('says what each page says, with no adjectives about a company', () => {
    const words = JSON.stringify(NOTICE_COMPANIES).toLowerCase();
    expect(words).not.toMatch(/greedy|hog|snoop|spy|steal|shady|creepy|—/);
  });
});

describe('the letter', () => {
  it('asks for a copy, deletion, an end to training and sale, and an answer in writing, and names the laws', () => {
    for (const c of NOTICE_COMPANIES) {
      const l = noticeLetter(c);
      expect(l).toContain(c.name);
      for (const want of ['GDPR Article 15', 'GDPR Article 17', 'GDPR Article 21', '1798.105', '1798.110', '1798.120', '1798.130', 'train', '[your name]', '[the email address of your account]']) expect(l).toContain(want);
      expect(l).not.toMatch(/—/);
    }
  });

  it('holds nothing from the vault and is the same whatever the vault holds', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-notice-'));
    try {
      addItem({ kind: 'about', text: 'PLANTED-NOTICE-9931 my therapist is Dr Orvano', share: 'personal' }, root);
      const page = renderShare({ grants: [], access: [], mcpUrl: 'http://127.0.0.1:1/mcp', projectDir: '/x', home: root, counts: { shareable: 1, privateCount: 0, unreviewed: 0 }, presets: [], slices: {} } as never, 'n');
      const card = page.slice(page.indexOf('id="notice"'), page.indexOf('</section>', page.indexOf('id="notice"')));
      expect(card).toContain('Copy the letter');
      expect(card).toContain('Shrugbit sends nothing');
      expect(card).not.toContain('PLANTED-NOTICE');
      expect(card).not.toContain(root);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });

  it('nothing here makes a network call: no fetch in the module', () => {
    const src = fs.readFileSync(path.resolve('src/connect/notice.ts'), 'utf8');
    expect(src).not.toMatch(/\bfetch\(|node:http|node:net/);
  });
});
