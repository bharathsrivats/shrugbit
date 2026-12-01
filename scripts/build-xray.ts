/**
 * Build the airplane-mode X-ray: one self-contained page, site/xray/index.html, that reads an AI chat export and counts what
 * it holds, entirely in the browser. Every script and style is inside the file; its security policy allows nothing else.
 *
 *   npx tsx scripts/build-xray.ts              write site/xray/index.html
 *   npx tsx scripts/build-xray.ts --artifact   also write site/xray/artifact.html, the copy for an artifact viewer
 *   npx tsx scripts/build-xray.ts --check      fail if either file differs from a fresh build
 *
 * How the page is put together, and how the viewer copy differs, is in scripts/inline-page.ts. Code shared with the app was
 * made platform-neutral for this page (src/import/zip-read.ts, src/import/formats-core.ts, base64Text in
 * src/sentinel/detect.ts).
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildInlinePage, ROOT, writeOrCheck, type InlinePage } from './inline-page.js';

export { cspFor } from './inline-page.js';
export const XRAY_OUT = path.join(ROOT, 'site', 'xray', 'index.html');
export const XRAY_ARTIFACT_OUT = path.join(ROOT, 'site', 'xray', 'artifact.html');

export type XrayBuild = InlinePage;

export function buildXray(): Promise<XrayBuild> {
  return buildInlinePage({ entry: 'src/xray/entry.ts', css: 'src/xray/page.css', template: 'src/xray/page.html' });
}

async function main(): Promise<void> {
  const t0 = performance.now();
  writeOrCheck('scripts/build-xray.ts', { index: XRAY_OUT, artifact: XRAY_ARTIFACT_OUT }, await buildXray(), process.argv, t0);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(e => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
}
