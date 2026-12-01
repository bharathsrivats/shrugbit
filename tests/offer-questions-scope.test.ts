// get_offer names the yes-or-no questions the person opened on Iron Chest items ("annual income"). The name alone says what the
// person keeps, so a connection is told of a question only when it may read that question's area (2026-11-15, red team: a
// shopping-only connection was told the person keeps an income, a debt and a condition).
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { addChestItem } from '../src/chest/chest.js';
import { createGrant, loadGrants } from '../src/connect/grants.js';
import { handleMcp, questionAreas, resetRateLimits } from '../src/connect/mcp.js';
import type { Silo } from '../src/context/silo.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-offer-questions-'));
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

addItem({ kind: 'note', text: 'I want a linen couch for the den.', share: 'personal' }, root);
encryptVault(root, { keychain: false, passphrase: 'a long enough passphrase for this test' });
addChestItem({ label: 'Salary', kind: 'money', value: '$148,000', ask: { name: 'annual income', limit: 2 } }, root);
addChestItem({ label: 'Card balance', kind: 'money', value: '$9,200', ask: { name: 'debt', limit: 2 } }, root);
addChestItem({ label: 'Diagnosis', kind: 'text', value: 'lupus', ask: { name: 'autoimmune condition', limit: 2 } }, root);
addChestItem({ label: 'Lucky number', kind: 'number', value: '70423', ask: { name: 'lucky number', limit: 2 } }, root);
addChestItem({ label: 'Router password', kind: 'password', value: 'zorro-rojo-42-xyz' }, root);

async function asked(silos: Silo[] | undefined): Promise<string[]> {
  const { grant } = createGrant({ vendor: `App ${silos?.join('+') ?? 'default'}`, kinds: ['note', 'about'], shares: ['personal'], ...(silos ? { silos } : {}) }, root);
  resetRateLimits();
  const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_offer', arguments: {} } }, { root, grant: loadGrants(root).find(g => g.id === grant.id)!, surface: 'mcp-http' }) as { result: { content: Array<{ text: string }>; structuredContent: { questions: Array<{ ask: string }> } } };
  return r.result.structuredContent.questions.map(q => q.ask).sort();
}

describe('get_offer lists a chest question only to a connection that may read its area', () => {
  it('a shopping-only connection is told of no question, and its reply names none of them', async () => {
    expect(await asked(['shopping'])).toEqual([]);
  });
  it('a connection with the default areas (none of the locked ones) is told of none', async () => {
    expect(await asked(undefined)).toEqual([]);
  });
  it('a money connection is told of the income and the debt, not the condition', async () => {
    expect(await asked(['money'])).toEqual(['annual income', 'debt']);
  });
  it('a health connection is told of the condition only', async () => {
    expect(await asked(['health'])).toEqual(['autoimmune condition']);
  });
  it('a question nothing places counts as identity: only a connection with identity is told of it', async () => {
    expect(questionAreas({ label: 'Lucky number', kind: 'number', ask: { name: 'lucky number' } })).toEqual(['identity']);
    expect(await asked(['money', 'health'])).toEqual(['annual income', 'autoimmune condition', 'debt']);
    expect(await asked(['identity', 'money', 'health'])).toEqual(['annual income', 'autoimmune condition', 'debt', 'lucky number']);
  });
});
