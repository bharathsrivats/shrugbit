// The landing page (site/index.html) had no content security policy (2026-10-27, scripts/headers-audit.ts). It now pins
// its one inline script by hash: this test fails when the script changes and the pin is not recomputed, or the policy
// would let the page load or send anything.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { createHash } from 'node:crypto';

const html = fs.readFileSync(new URL('../site/index.html', import.meta.url), 'utf8');
const policy = /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(html)?.[1] ?? '';

describe('the landing page', () => {
  it('has a policy that reaches nothing and runs only its own script', () => {
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain("base-uri 'none'");
    expect(policy).toContain("form-action 'none'");
    expect(policy).not.toMatch(/connect-src|img-src|https?:/);
    expect(html).toContain('<meta name="referrer" content="no-referrer">');
  });
  it('pins every inline script by its hash', () => {
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
    expect(scripts.length).toBeGreaterThan(0);
    for (const s of scripts) expect(policy).toContain(`'sha256-${createHash('sha256').update(s, 'utf8').digest('base64')}'`);
    expect([...html.matchAll(/<script\b/g)].length).toBe(scripts.length);
  });
});
