/**
 * Build the Guard playground: one self-contained page, site/guard/index.html, that shows what Shrugbit Guard does, with
 * Shrugbit's own checking code (src/guard/guard-checks.ts, src/chest/match.ts, src/guard/destination-rules.ts) compiled
 * for the browser. Nothing is installed and nothing is sent: the page's security policy blocks every connection.
 *
 *   npx tsx scripts/build-guard-playground.ts              write site/guard/index.html
 *   npx tsx scripts/build-guard-playground.ts --artifact   also write site/guard/artifact.html, the copy for an artifact viewer
 *   npx tsx scripts/build-guard-playground.ts --check      fail if either file differs from a fresh build
 *
 * How the page is put together, and how the viewer copy differs, is in scripts/inline-page.ts.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildInlinePage, ROOT, writeOrCheck, type InlinePage } from './inline-page.js';

export const GUARD_PAGE_OUT = path.join(ROOT, 'site', 'guard', 'index.html');
export const GUARD_ARTIFACT_OUT = path.join(ROOT, 'site', 'guard', 'artifact.html');

export function buildGuardPlayground(): Promise<InlinePage> {
  return buildInlinePage({ entry: 'src/guard-playground/entry.ts', css: 'src/guard-playground/page.css', template: 'src/guard-playground/page.html' });
}

async function main(): Promise<void> {
  const t0 = performance.now();
  writeOrCheck('scripts/build-guard-playground.ts', { index: GUARD_PAGE_OUT, artifact: GUARD_ARTIFACT_OUT }, await buildGuardPlayground(), process.argv, t0);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(e => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
}
