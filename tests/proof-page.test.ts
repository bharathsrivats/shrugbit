// The proof page (2026-11-18): site/proof/index.html lists every claim in docs/claims.json, built by scripts/build-proof-page.ts. These
// tests hold that the file in the repository is a fresh build, that every claim id and every NOT MET claim is on the page, that a
// NOT MET entry is drawn exactly like a met one (same element, same size, nothing hidden), and that the page makes no request:
// no web address, no script, no fetch, XMLHttpRequest, WebSocket or sendBeacon.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { buildProof } from '../scripts/build-proof-page.js';

const FILE = path.resolve('site/proof/index.html');
const reg = JSON.parse(fs.readFileSync(path.resolve('docs/claims.json'), 'utf8'));
const ids: string[] = [
  ...reg.claims.map((c: { id: string }) => c.id), ...reg.facts.map((f: { id: string }) => f.id), ...reg.derived.map((d: { id: string }) => d.id),
];
const html = buildProof();
const articles = html.match(/<article class="claim [a-z]+"[\s\S]*?<\/article>/g) ?? [];

describe('the proof page', () => {
  it('is the file in the repository: a registry or record that changed makes this fail until the page is rebuilt', () => {
    expect(fs.existsSync(FILE), 'site/proof/index.html is missing: npx tsx scripts/build-proof-page.ts').toBe(true);
    expect(fs.readFileSync(FILE, 'utf8') === html, 'site/proof/index.html is out of date: npx tsx scripts/build-proof-page.ts').toBe(true);
  });
  it('is the same two builds in a row, byte for byte', () => { expect(buildProof()).toBe(html); });

  it('shows every claim id in docs/claims.json as an entry, and the gate itself', () => {
    expect(ids.length).toBeGreaterThan(20);
    for (const id of ids) expect(html, id).toContain(`<h3>${id}</h3>`);
    expect(html).toContain('<h3>gateA1</h3>');
    expect(articles.length).toBe(ids.length + reg.devRanges.length + 1);
  });

  it('shows every NOT MET claim, with the same markup and in the same list as the met ones', () => {
    const notMet = articles.filter(a => a.includes('class="status notmet">NOT MET<'));
    expect(notMet.length).toBeGreaterThanOrEqual(10);
    for (const id of ['tags.first-run.v3', 'tags.first-run.v8.two-embedders', 'tags.first-run.v9.pooled', 'g4.profile-compiler.first-runs', 'g4.profile-compiler.v6-first-run']) {
      expect(notMet.some(a => a.includes(`<h3>${id}</h3>`)), id).toBe(true);
    }
    // A label that says NOT MET in the registry is never shown as met or only measured.
    for (const f of reg.facts.filter((x: { label: string }) => /NOT MET/.test(x.label))) expect(notMet.some(a => a.includes(`<h3>${f.id}</h3>`)), f.id).toBe(true);
    // Same shape: every entry is built from the same parts, whatever its status, and the css gives one size to all three.
    const shape = (a: string) => [...a.matchAll(/<(header|h3|span|p|dl|dt|dd)\b/g)].map(m => m[1]).filter((v, i, all) => all.indexOf(v) === i).sort().join();
    expect(new Set(articles.map(shape)).size, 'entries differ in structure').toBeLessThanOrEqual(2);
    expect(html).not.toMatch(/<details|display:\s*none|visibility:\s*hidden|hidden>|font-size:\s*0(?![.\d])|opacity:\s*0(?![.\d])/);
    expect(html).not.toMatch(/\.claim\.notmet\s*\{[^}]*(padding|font-size|margin|max-height|height)/);
  });

  it('states gate A1 as the registry does, and every first run v3 to v9 on the tag layer NOT MET', () => {
    expect(reg.gateA1.status).toBe('MET');
    expect(html).toContain(`Gate A1 as a whole is MET for ${reg.gateA1.scope}.`);
    expect(html).not.toMatch(/Gate A1 as a whole is NOT MET/);
    for (const a of articles.filter(x => /<h3>tags\.first-run\./.test(x))) expect(a).toContain('class="status notmet">NOT MET<');
    // the claims of record are drawn as met; three tags, over the taps bar, is drawn as not met
    for (const id of reg.gateA1.record) expect(articles.some(a => a.includes(`<h3>${id}</h3>`) && a.includes('class="status met">MET<')), id).toBe(true);
    expect(articles.some(a => a.includes('<h3>tags.a1.v12c.notaps.k3</h3>') && a.includes('class="status notmet">NOT MET<'))).toBe(true);
  });

  it('counts add up: entries = met + not met + measured', () => {
    const n = (s: string) => Number(new RegExp(`<li><b>(\\d+)</b><span>${s}</span>`).exec(html)![1]);
    expect(n('met') + n('not met') + n('measured only')).toBe(n('entries'));
    expect(n('entries')).toBe(articles.length);
    expect(n('not met')).toBe(articles.filter(a => a.includes('class="status notmet"')).length);
  });

  it('makes no request: no web address, no script, no fetch, XMLHttpRequest, WebSocket or sendBeacon, no outside font or image', () => {
    expect(html).not.toMatch(/https?:\/\//i);
    expect(html).not.toMatch(/<script\b/i);
    expect(html).not.toMatch(/\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource|importScripts/);
    expect(html).not.toMatch(/<(iframe|object|embed|img|link|video|audio|source)\b/i);
    expect(html).not.toMatch(/@import|@font-face|url\s*\(/i);
    expect(html).not.toMatch(/\son[a-z]+=/i);
    expect(html).toContain(`Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'`);
  });

  it('every link is relative and points at a file that exists', () => {
    const hrefs = [...html.matchAll(/\shref="([^"]*)"/g)].map(m => m[1]!);
    expect(hrefs.length).toBeGreaterThan(10);
    for (const h of hrefs) {
      expect(h, h).not.toMatch(/^[a-z]+:/i);
      expect(fs.existsSync(path.resolve('site/proof', h.replace(/&amp;/g, '&'))), `link target ${h}`).toBe(true);
    }
  });

  it('has light and dark themes and a phone-width layout', () => {
    expect(html).toContain('prefers-color-scheme: dark');
    expect(html).toContain('name="viewport" content="width=device-width, initial-scale=1');
    expect(html).toMatch(/@media \(max-width: \d+px\)/);
  });

  it('holds no machine path, key or token', () => {
    expect(html).not.toMatch(/\/Users\/|\/var\/folders|\/private\/|\/tmp\/|Bearer |shrugbit_key/);
  });
});
