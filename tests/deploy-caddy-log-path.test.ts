// The web log keeps the path and drops the query string (found on a real server, 2026-11-27: every request was written as "?").
// Inside double quotes Caddy keeps every backslash except the one before a quote, so "\\?.*" reached the pattern engine as
// "an optional backslash, then anything" and replaced the whole address. The pattern is read here the way Caddy reads it.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const read = (p: string) => fs.readFileSync(path.resolve(import.meta.dirname, '..', p), 'utf8');
/** A double-quoted Caddyfile word as Caddy reads it: \" becomes ", every other backslash stays. */
const caddyWord = (w: string) => w.replace(/\\"/g, '"');

describe.each(['deploy/Caddyfile', 'deploy/standby/Caddyfile'])('%s: the logged address', file => {
  const rules = [...read(file).matchAll(/^[ \t]*request>uri[ \t]+regexp[ \t]+"((?:\\.|[^"\\])*)"[ \t]+"((?:\\.|[^"\\])*)"[ \t]*$/gm)];
  const logged = (uri: string) => uri.replace(new RegExp(caddyWord(rules[0]![1]!), 'g'), caddyWord(rules[0]![2]!));

  it('has exactly one address rule', () => expect(rules).toHaveLength(1));
  it('keeps a path that has no query string as it is', () => {
    for (const uri of ['/', '/mcp', '/mcp/lane/work', '/oauth/authorize', '/.well-known/oauth-protected-resource']) expect(logged(uri)).toBe(uri);
  });
  it('drops the whole query string and keeps the path', () => {
    expect(logged('/oauth/authorize?code=made-up-code&state=s1')).toBe('/oauth/authorize?');
    expect(logged('/search?q=a?b#c')).toBe('/search?');
    expect(logged('/?')).toBe('/?');
  });
});
