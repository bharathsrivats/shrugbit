/**
 * Build the practice playground: one self-contained page, site/play/index.html, where a first-time visitor watches Shrugbit
 * refuse to let a made-up secret out, with Shrugbit's own protection code compiled for the browser (the Iron Chest matcher,
 * Guard's outgoing check and approved-address rules, the sentence splitter and the rule-based detectors). Nothing is
 * installed and nothing is sent: the page's security policy blocks every connection. The sources are in site/play/src.
 *
 *   npx tsx scripts/build-play.ts              write site/play/index.html
 *   npx tsx scripts/build-play.ts --artifact   also write site/play/artifact.html, the copy for an artifact viewer
 *   npx tsx scripts/build-play.ts --check      fail if either file differs from a fresh build
 *
 * How the page is put together, and how the viewer copy differs, is in scripts/inline-page.ts.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildInlinePage, ROOT, writeOrCheck, type InlinePage } from './inline-page.js';

export const PLAY_PAGE_OUT = path.join(ROOT, 'site', 'play', 'index.html');
export const PLAY_ARTIFACT_OUT = path.join(ROOT, 'site', 'play', 'artifact.html');

export function buildPlay(): Promise<InlinePage> {
  return buildInlinePage({ entry: 'site/play/src/entry.ts', css: 'site/play/src/page.css', template: 'site/play/src/page.html' });
}

async function main(): Promise<void> {
  const t0 = performance.now();
  writeOrCheck('scripts/build-play.ts', { index: PLAY_PAGE_OUT, artifact: PLAY_ARTIFACT_OUT }, await buildPlay(), process.argv, t0);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(e => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
}
