/**
 * A vault with something on every page, simulated and kept on this computer, with the shops and the demand board it talks to, all on ports
 * the program finds free by itself. `shrugbit demo` starts it and opens the browser; scripts/walk-server.ts starts it on fixed ports for
 * the browser checks. Nothing is written outside a fresh folder under the system's temporary folder, removed by close.
 */
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

/** `url` is the practice page; `openUrl` is the link that hands a browser the key (the page refuses anyone without it). */
export interface Walkthrough { url: string; openUrl: string; ports: { ui: number; mcp: number; board: number; shops: number[] }; close(): Promise<void> }

/** n free ports on this computer, found by asking the system, all different. */
export async function freePorts(n: number): Promise<number[]> {
  const held: net.Server[] = []; const out: number[] = [];
  for (let i = 0; i < n; i++) {
    await new Promise<void>((res, rej) => { const s = net.createServer(); s.once('error', rej); s.listen(0, '127.0.0.1', () => { out.push((s.address() as net.AddressInfo).port); held.push(s); res(); }); });
  }
  await Promise.all(held.map(s => new Promise<void>(res => s.close(() => res()))));
  return out;
}

/**
 * Removes the practice folders and keeps checking: a sorting pass or a log write that was already under way when the servers
 * closed can put a few folders back a moment after the first removal (a small folder with a log of the simulated
 * data stayed in the temporary folder). Done when the folders have stayed gone for three checks in a row.
 */
export async function removeUntilQuiet(dirs: string[]): Promise<void> {
  let quiet = 0;
  for (let i = 0; i < 50 && quiet < 3; i++) {
    for (const d of dirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* removed again at the next check */ } }
    await new Promise<void>(res => setTimeout(res, 100));
    quiet = dirs.every(d => !fs.existsSync(d)) ? quiet + 1 : 0;
  }
}

export async function startWalkthrough(fixed?: { ui: number; mcp: number; board: number; shops: [number, number] }): Promise<Walkthrough> {
  const [ui, mcp, board, s1, s2] = fixed ? [fixed.ui, fixed.mcp, fixed.board, fixed.shops[0], fixed.shops[1]] : await freePorts(5);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-demo-'));
  process.env.SHRUGBIT_HOME = home;
  process.env.SHRUGBIT_PRACTICE = '1';
  process.env.SHRUGBIT_DEMAND_BOARD = `http://127.0.0.1:${board}`;
  process.env.SHRUGBIT_DEMO_CHECKOUTS = `127.0.0.1:${s1},127.0.0.1:${s2}`;
  process.env.SHRUGBIT_SHOP_URL = `http://127.0.0.1:${s1}`;
  process.env.SHRUGBIT_APP_CONFIGS = '';
  const { addItem, updateItem } = await import('../context/vault.js');
  const { LOCKED_SILOS } = await import('../context/silo.js');
  const { analyzeVault } = await import('../sentinel/analyze.js');
  const { recordAnswers } = await import('../sentinel/one-answer.js');
  const { createGrant } = await import('../connect/grants.js');
  const { laneInput } = await import('../connect/lanes.js');
  const { handleMcp } = await import('../connect/mcp.js');
  const { createUiServer } = await import('../server.js');
  const { ensureLocalKey, localOrigin, openLink, readLocalHost } = await import('../secure/local-key.js');
  const { startMcpHttp } = await import('../connect/mcp-http.js');
  const { startBoard } = await import('../demand/board.js');
  const { startShops } = await import('../demo/store.js');
  const { getDemoCredentials, setSelfValue, submitRequest } = await import('../verify/holder.js');
  const { createRequest, newAppKey, ageAtLeast } = await import('../verify/protocol.js');
  const { recordHold } = await import('../guard/destinations.js');

  const notes: Array<[string, string, string]> = [
    ['Favorite editor is Helix, and I like short answers.', 'style', 'tools'],
    ['I want a green rain jacket from a small outdoor brand.', 'shopping', 'wishlist'],
    ['The quarterly roadmap review moves to Thursday mornings.', 'work', 'meetings'],
    ['I paint watercolour harbours on weekends.', 'interests', 'hobbies'],
    ['My physiotherapist suggested gentle stretching for my knee.', 'health', 'condition'],
  ];
  // Each note carries its true area, set as the person would set it, and the sharing that area implies: a locked area (health, money, identity, beliefs) is Private, an everyday note is Personal. Until then every note was
  // added as Personal with no area, so the first screen showed the physiotherapist note as Other and shareable.
  for (const [text, silo] of notes) {
    const locked = (LOCKED_SILOS as string[]).includes(silo);
    const added = addItem({ kind: 'note', text, share: locked ? 'private' : 'personal' }, home);
    updateItem(added.id, { silo: silo as never, siloBy: 'user' }, home);
  }
  for (const an of analyzeVault(home)) for (const s of an.spans) { const n = notes.find(x => x[0] === s.text); if (n) recordAnswers(home, [{ fileId: an.file.id, key: s.key, d: { silo: n[1] as never, sub: n[2] } }], { refuse: 'all' }); }

  const planner = createGrant({ vendor: 'Planner', kinds: ['note', 'about'], shares: ['personal'], silos: ['interests', 'style'], days: 30 }, home);
  const reader = createGrant({ vendor: 'Second Brain', kinds: ['note', 'about'], shares: ['personal'], silos: ['shopping', 'interests'], days: 30 }, home);
  createGrant(laneInput('shopping', 'Muse'), home);
  createGrant(laneInput('work', 'Muse'), home);
  const call = (g: typeof planner.grant, name: string, args: Record<string, unknown>) => handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { grant: g, root: home, surface: 'mcp-http' });
  for (const q of ['editor', 'hiking', 'salary', 'medication', 'everything about me', 'address']) await call(planner.grant, 'search', { query: q });
  await call(planner.grant, 'get_context', {});
  await call(planner.grant, 'fetch', { id: 'n_not_a_note' });
  await call(planner.grant, 'request_access', { areas: ['health'], reason: 'I would like to read your health notes to plan your week.' });
  await call(planner.grant, 'request_access', { areas: ['work'], reason: 'I could plan your meetings around your work calendar if I could read your work notes.', days: 30 });
  for (const q of ['jacket', 'watercolour']) await call(reader.grant, 'search', { query: q });
  getDemoCredentials(home, { birthDate: '1988-04-12', balance: 5200, region: 'US' }, 8);
  setSelfValue(home, 'budget_usd', 700);
  const shop = newAppKey();
  submitRequest(home, createRequest({ rpId: `http://127.0.0.1:${s1}`, rpName: 'Maple & Pine', secretKeyHex: shop.secretKeyHex, statements: [ageAtLeast(21)], purpose: 'Age check for an age-restricted item' }), 'web');
  recordHold(home, { at: new Date().toISOString(), server: 'Mail', tool: 'send_email', destinations: ['drop@evil.example'] });

  const started = startBoard({ port: board, dir: path.join(home, '..', `${path.basename(home)}-board`), id: `http://127.0.0.1:${board}`, simulatedBuyers: 40 });
  await started.ready;
  started.board.ensureDemoOffers({ checkouts: { 'Maple & Pine': `http://127.0.0.1:${s1}/checkout` } });
  // The browser key is taken only on the vault's own host: the page address and the shops' way back both name it.
  const openKey = ensureLocalKey(home);
  const ownHost = readLocalHost(home);
  if (!ownHost) throw new Error('the practice vault has no own host name');
  const own = localOrigin(ownHost, ui);
  const shops = startShops({ dir: path.join(home, '..', `${path.basename(home)}-shops`), ports: [s1, s2], boardUrl: `http://127.0.0.1:${board}`, shrugbitUrl: own });
  const mcpServer = await startMcpHttp({ port: mcp, root: home, uiUrl: `http://127.0.0.1:${ui}` });
  const uiServer = createUiServer({ port: ui, mcpPort: mcp, root: home, localAuth: true });
    await new Promise<void>(res => uiServer.listen(ui, '127.0.0.1', () => res()));
    return {
      // The own host the key link ends on and sets its cookie for: every page and every shop redirect uses it, so the cookie goes with each hop.
      url: own,
      openUrl: openLink(ui, openKey),
      ports: { ui, mcp, board, shops: [s1, s2] },
      close: async () => { for (const s of [uiServer, mcpServer.server, started.server, ...shops]) await new Promise<void>(res => { (s as { closeAllConnections?: () => void }).closeAllConnections?.(); s.close(() => res()); }); // The Iron Chest checks what apps asked a moment after the reply; those checks write their record into the vault. Finish them now,
      // while the folder is still there, or they put it back after it is removed.
      (await import('../chest/chest.js')).flushAppQuestions(home);
      await removeUntilQuiet([home, `${home}-board`, `${home}-shops`]); },
    };
  }
