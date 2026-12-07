/**
 * The X-ray page's one script. It exposes the analysis as `ShrugbitXray` (tests run this same bundle in Node), and starts the
 * page's controls when there is a page.
 */
import { analyzeExport, bytesFile, CATEGORIES, CATEGORY_INFO } from './analyze.js';
import { CARD_TEXT, cardFor, cardLines, cardText, drawCard } from './card.js';
import { startPage } from './ui.js';

const api = { analyzeExport, bytesFile, cardFor, cardLines, cardText, drawCard, CARD_TEXT, CATEGORIES, CATEGORY_INFO };
(globalThis as unknown as { ShrugbitXray: typeof api }).ShrugbitXray = api;

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startPage);
  else startPage();
}
