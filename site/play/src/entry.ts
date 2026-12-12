/**
 * The practice playground's one script. It exposes the page's decisions as `ShrugbitPlay` (tests run this same bundle in Node
 * and grade it), and starts the page's controls when there is a page.
 */
import * as logic from './logic.js';
import * as doors from './doors.js';
import { findChest, needleFor, shapeHits } from '../../../src/chest/match.js';
import { startPage } from './ui.js';

const api = { ...logic, ...doors, findChest, needleFor, shapeHits };
(globalThis as unknown as { ShrugbitPlay: typeof api }).ShrugbitPlay = api;

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startPage);
  else startPage();
}
