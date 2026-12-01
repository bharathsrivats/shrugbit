// The Iron Chest page must not promise more than the code does (round-5 referee, 2026-11-22): the chest items are never indexed or sent to a
// model, a password in an ordinary note is not a chest item, and a value an app types into a search is read by the model on this Mac.
import { describe, it, expect } from 'vitest';
import { renderChest } from '../src/ui/chest.js';

describe('the Iron Chest page says what is true about search', () => {
  it('names both exceptions: words an app types into a search or a question are read by the model on this Mac', () => {
    const html = renderChest('n0nce');
    // Audit C of 9e56139 (2026-11-26): since security control 255 an app's question is read as typed too, so the page names both exceptions.
    expect(html).toContain('Two exceptions: words an app types into a search, or into a question it asks, are read as typed by the model on this Mac; a question with a number of two or more digits that your notes never say is still refused, and a model off this Mac gets no app question while the Iron Chest holds anything.');
    expect(html).not.toContain('One exception');
    expect(html).toContain('The chest items themselves are never indexed or sent to a model.');
  });
});
