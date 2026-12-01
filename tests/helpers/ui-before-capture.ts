/**
 * Records what every page said before there was a simple view and an advanced view (commit 6836e03), as words in reading order,
 * so a test can hold that the advanced view still says all of it (tests/ui-simple-advanced.test.ts).
 *
 * How the record was made (2026-11-20): a checkout of 6836e03 beside this one; this file, ui-pages.ts and html-view.ts copied into
 * its tests/helpers; then, in that checkout:
 *
 *   npx tsx tests/helpers/ui-before-capture.ts <path to>/tests/fixtures/ui-before-6836e03.json
 *
 * It starts the made-up practice vault of that commit, asks its own server for every page, makes fixed what differs between two
 * runs (times, dates, ports, ids, the temporary path: the recorded tour's own rule, scripts/build-tour-site.ts), and writes the
 * words of each page's own column (the recorded tour's pageBody: no sidebar, no script, no live status line, no footer). Nothing of anyone's own vault is read: the practice vault is made up and lives in a temporary folder.
 */
import fs from 'node:fs';
import path from 'node:path';
import { normalise, pageBody } from '../../scripts/build-tour-site.js';
import { allPages, openPractice } from './ui-pages.js';
import { wordsDrawn } from './html-view.js';

const out = process.argv[2];
if (!out) { console.error('say where to write the record'); process.exit(2); }
const p = await openPractice();
try {
  const pages = await allPages(p);
  const record: Record<string, string> = {};
  for (const [route, html] of Object.entries(pages)) record[route] = wordsDrawn(normalise(pageBody(html)), 'all').join(' ');
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  fs.writeFileSync(path.resolve(out), JSON.stringify({ commit: '6836e03', made: 'tests/helpers/ui-before-capture.ts', pages: record }, null, 1) + '\n');
  console.log(`recorded ${Object.keys(record).length} pages, ${Object.values(record).reduce((n, t) => n + t.split(' ').length, 0)} words`);
} finally { await p.close(); }
process.exit(0);
