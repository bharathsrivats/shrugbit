/**
 * One self-contained page from Shrugbit's own code: the script bundled for the browser with esbuild, the stylesheet minified,
 * both put inside the HTML and pinned by hash in the page's security policy, which allows nothing else. Used by the X-ray
 * (scripts/build-xray.ts) and the Guard playground (scripts/build-guard-playground.ts).
 *
 * Each page is built twice from one template:
 * - index.html, a whole document that a person opens or saves. Its security policy sits in its head and blocks every
 *   connection.
 * - artifact.html, the same page for a viewer that puts a file inside its own document's body (an artifact viewer
 *   does). There a document's own <head> is ignored, and with it the security policy: a browser applies such a policy only
 *   from the head. So this copy carries no doctype, html, head or body tags and no policy of its own (the viewer's
 *   applies), keeps its title and stylesheet at the top, and says only what is true there. The script is the same, byte
 *   for byte.
 * Template blocks marked <!--standalone-->...<!--/standalone--> appear only in index.html, and blocks marked
 * <!--artifact-->...<!--/artifact--> only in artifact.html.
 *
 * The bundle is built for the browser platform, so any module that reaches for Node (node:zlib, node:path, an import of
 * Buffer) fails the build instead of shipping. A bare `Buffer` with no import is not caught by esbuild; the page's tests run
 * the script in a realm without one.
 */
import { build, transform } from 'esbuild';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('base64');

export interface InlinePage { html: string; artifact: string; script: string; style: string; csp: string; scriptHash: string; styleHash: string }

export function cspFor(scriptHash: string, styleHash: string): string {
  return [
    "default-src 'none'",
    `script-src 'sha256-${scriptHash}'`,
    `style-src 'sha256-${styleHash}'`,
    'img-src data: blob:',
    "connect-src 'none'",
    "font-src 'none'",
    "media-src 'none'",
    "object-src 'none'",
    "frame-src 'none'",
    "worker-src 'none'",
    "manifest-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
  ].join('; ');
}

const BLOCK = (name: string) => new RegExp(`<!--${name}-->([\\s\\S]*?)<!--/${name}-->`, 'g');

/** The template for one of the two copies: its own blocks kept (markers removed), the other copy's blocks dropped. */
export function variantOf(template: string, which: 'standalone' | 'artifact'): string {
  const other = which === 'standalone' ? 'artifact' : 'standalone';
  const out = template.replace(BLOCK(other), '').replace(BLOCK(which), '$1');
  if (/<!--\/?(?:standalone|artifact)-->/.test(out)) throw new Error('the page template has an unmatched copy marker');
  return out;
}

/**
 * The page for a viewer's body: the title and the stylesheet from the head, then the body's content. Everything else in
 * the head (charset, viewport, the security policy, the icon) is the viewer's to set, and would be ignored in a body.
 */
export function forViewer(html: string): string {
  const m = /^<!doctype html>\s*<html\b[^>]*>\s*<head>([\s\S]*?)<\/head>\s*<body>\s*([\s\S]*?)\s*<\/body>\s*<\/html>\s*$/i.exec(html);
  if (!m) throw new Error('the page is not one <html> with one <head> and one <body>');
  const title = m[1].match(/<title>[^<]*<\/title>/g);
  const style = m[1].match(/<style>[\s\S]*?<\/style>/g);
  if (title?.length !== 1 || style?.length !== 1) throw new Error('the head must hold exactly one <title> and one <style>');
  return `${title[0]}\n${style[0]}\n${m[2]}\n`;
}

export async function buildInlinePage(src: { entry: string; css: string; template: string }): Promise<InlinePage> {
  const bundled = await build({
    entryPoints: [path.join(ROOT, src.entry)],
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    target: ['es2022'],
    minify: true,
    legalComments: 'none',
    charset: 'ascii',
    logLevel: 'silent',
  });
  const script = bundled.outputFiles[0].text.trim();
  const css = await transform(fs.readFileSync(path.join(ROOT, src.css), 'utf8'), { loader: 'css', minify: true, charset: 'ascii' });
  const style = css.code.trim();
  // Inline script text must not end the script element early or open an HTML comment inside it.
  if (/<\/script|<!--/i.test(script)) throw new Error('the bundle holds "</script" or "<!--"; it cannot be inlined safely');
  if (/<\/style/i.test(style)) throw new Error('the stylesheet holds "</style"');
  const scriptHash = sha256(script);
  const styleHash = sha256(style);
  const csp = cspFor(scriptHash, styleHash);
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as { version: string };
  const template = fs.readFileSync(path.join(ROOT, src.template), 'utf8');
  const parts: Record<string, string> = {
    __CSP__: csp,
    __STYLE__: style,
    __SCRIPT__: script,
    __VERSION__: `${pkg.version}, build ${createHash('sha256').update(script + style + template).digest('hex').slice(0, 12)}`,
  };
  const fill = (t: string) => {
    for (const k of Object.keys(parts)) if (t.split(k).length !== 2) throw new Error(`the page template must hold ${k} exactly once`);
    return t.replace(/__CSP__|__STYLE__|__SCRIPT__|__VERSION__/g, k => parts[k]);
  };
  const html = fill(variantOf(template, 'standalone'));
  const artifact = forViewer(fill(variantOf(template, 'artifact')));
  return { html, artifact, script, style, csp, scriptHash, styleHash };
}

/** Write a page's copies, or with `--check` fail when a file differs from a fresh build. */
export function writeOrCheck(name: string, out: { index: string; artifact: string }, b: InlinePage, argv: string[], t0: number): void {
  const files: Array<[string, string]> = [[out.index, b.html]];
  if (argv.includes('--artifact') || argv.includes('--check')) files.push([out.artifact, b.artifact]);
  if (argv.includes('--check')) {
    let stale = false;
    for (const [f, text] of files) {
      const now = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '';
      if (now !== text) { console.error(`${path.relative(ROOT, f)} is out of date: run npx tsx ${name} --artifact`); stale = true; }
      else console.log(`${path.relative(ROOT, f)} matches a fresh build.`);
    }
    if (stale) process.exit(1);
    return;
  }
  const kb = (n: number) => `${(n / 1024).toFixed(1)} KB`;
  for (const [f, text] of files) {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, text);
    console.log(`Wrote ${path.relative(ROOT, f)}: ${kb(Buffer.byteLength(text))} (script ${kb(Buffer.byteLength(b.script))}, style ${kb(Buffer.byteLength(b.style))}) in ${Math.round(performance.now() - t0)} ms`);
  }
}
