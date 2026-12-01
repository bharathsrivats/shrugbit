/**
 * The Guard playground page's one script. It exposes the page's decisions and the Shrugbit functions behind them as
 * `ShrugbitGuardPlayground` (tests run this same bundle in Node and compare it with the app), and starts the page's controls
 * when there is a page.
 */
import { findChest, needleFor } from '../chest/match.js';
import { NOTE, screenText } from '../guard/guard-checks.js';
import { isApproved, onlyReads, recipientDestinations } from '../guard/destination-rules.js';
import { DEFAULT_ITEMS, DEMO_EMAIL, EXAMPLES, KINDS, PASSPORT_BASE64, SEND_EXAMPLES, SERVER } from './examples.js';
import { approve, argumentsOf, check, chipFor, decideSend, emptyApproved, readList, whyFor } from './logic.js';
import { CARD_TEXT, cardFor, cardLines, cardText, drawCard, REASONS } from './card.js';
import { startPage } from './ui.js';

const api = {
  check, readList, decideSend, approve, emptyApproved, argumentsOf, chipFor, whyFor,
  screenText, needleFor, findChest, recipientDestinations, onlyReads, isApproved, NOTE,
  DEMO_EMAIL, EXAMPLES, DEFAULT_ITEMS, KINDS, PASSPORT_BASE64, SEND_EXAMPLES, SERVER,
  cardFor, cardLines, cardText, drawCard, CARD_TEXT, REASONS,
};
(globalThis as unknown as { ShrugbitGuardPlayground: typeof api }).ShrugbitGuardPlayground = api;

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startPage);
  else startPage();
}
