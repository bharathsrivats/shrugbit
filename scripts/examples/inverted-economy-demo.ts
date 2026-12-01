// Inverted economy demo (experimental, simulated). Two made-up AI apps put prices on yes-or-no questions to one made-up person:
//   (a) a shopping app pays for a yes-or-no about the person's budget;
//   (b) a probing app walks a ladder of balance thresholds: every refusal is charged in full, and the privacy budget stops it;
//   (c) the person's price floor refuses a low offer;
//   (d) the month's statement, signed and checked from the file alone; then one edited price fails the check.
// Simulated only: no money moves, Shrugbit holds no balance, nothing is paid out, the asker does not countersign.
// Made-up data in a fresh temp folder only; no network, no port, no Keychain. Run: CI=1 npx tsx scripts/examples/inverted-economy-demo.ts
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-econ-demo-'));
process.env.SHRUGBIT_HOME = root;

const { createGrant, loadGrants } = await import('../../src/connect/grants.js');
const { handleMcp, resetRateLimits } = await import('../../src/connect/mcp.js');
const { KINDS } = await import('../../src/context/doc.js');
const { decide, getDemoCredentials, setSelfValue } = await import('../../src/verify/holder.js');
const { setAgentRewards } = await import('../../src/demand/rewards-setting.js');
const { setRules } = await import('../../src/demand/rewards-pricing.js');
const { checkLedger, pricingState, rewardCounts } = await import('../../src/demand/rewards-ledger.js');
const { checkExport, ledgerExport, makeStatement, verdictText } = await import('../../src/demand/rewards-statement.js');
const { forgetRoot } = await import('../../src/secure/vault-fs.js');

try {
  // The made-up person: a balance of 5273 from a simulated bank issuer, and a shopping budget of 400 they stated themselves.
  getDemoCredentials(root, { balance: 5273, region: 'US' }, 12);
  setSelfValue(root, 'budget_usd', 400);
  const app = (vendor: string) => createGrant({ vendor, kinds: [...KINDS], shares: ['personal'], silos: ['interests'], days: null }, root).grant;
  const shop = app('Made-up shopping app');
  const probe = app('Made-up probing app');
  const names = { [`app:${shop.id}`]: shop.vendor, [`app:${probe.id}`]: probe.vendor };
  const call = async (g: typeof shop, name: string, args: Record<string, unknown>) => {
    resetRateLimits();
    return (await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { root, grant: loadGrants(root).find(x => x.id === g.id)!, surface: 'mcp-stdio' }) as any).result;
  };
  const ask = async (g: typeof shop, attr: string, min: number, price: number) => (await call(g, 'request_proof', { statements: [{ type: 'atLeast', attr, min }], purpose: 'Made-up check', price_credits: price })).structuredContent;
  const seen = async (g: typeof shop, id: string) => (await call(g, 'get_proof', { request_id: id })).structuredContent.status;
  const last = () => checkLedger(root).receipts.at(-1);

  console.log('== Off by default ==');
  console.log('pricing:', pricingState(root));
  const off = await ask(shop, 'budget_usd', 100, 30);
  console.log('shopping app sends a price of 30; reply carries a price?', 'price_credits' in off);
  decide(root, off.request_id, 'allow');
  console.log('receipt files after a decision:', fs.readdirSync(root).filter(n => n.startsWith('agent-rewards')).length);

  console.log('\n== The person turns the experiment on, with a floor of 20 credits for shopping questions ==');
  setAgentRewards(true, root);
  setRules({ floors: { shopping: 20 } }, root);
  console.log('pricing:', pricingState(root));

  console.log('\n== (a) The shopping app pays for a yes-or-no about the budget ==');
  const a = await ask(shop, 'budget_usd', 250, 30);
  console.log('asks: budget at least 250? offer', a.price_credits, a.unit);
  console.log('person presses Allow ->', decide(root, a.request_id, 'allow').status, '| app sees:', await seen(shop, a.request_id));
  console.log('receipt:', JSON.stringify({ decision: last()!.decision, price: last()!.price }));
  const a2 = await ask(shop, 'budget_usd', 350, 30);
  console.log('asks: budget at least 350? offer', a2.price_credits);
  console.log('person presses Deny ->', decide(root, a2.request_id, 'deny').status, '| app sees:', await seen(shop, a2.request_id));
  console.log('receipt:', JSON.stringify({ decision: last()!.decision, price: last()!.price }));

  console.log('\n== (b) The probing app walks a ladder of balance thresholds, 10 credits a rung; the person presses Allow every time ==');
  for (const min of [1000, 2000, 4000, 8000, 6000]) {
    const r = await ask(probe, 'balance_usd', min, 10);
    const p = decide(root, r.request_id, 'allow');
    console.log(`balance at least ${min}: app sees ${await seen(probe, r.request_id)}; receipt ${last()!.decision} ${last()!.price}${p.error ? ` | ${p.error}` : ''}`);
  }

  console.log('\n== (c) The shopping app offers 5 credits, below the person\'s floor of 20 ==');
  const c = await ask(shop, 'budget_usd', 300, 5);
  const pc = decide(root, c.request_id, 'allow');
  console.log('person presses Allow ->', pc.status, '|', pc.error);
  console.log('app sees:', await seen(shop, c.request_id), '| receipt:', JSON.stringify({ decision: last()!.decision, price: last()!.price }));

  console.log('\n== (d) Month end: the receipts, the counts, the statement ==');
  const chk = checkLedger(root);
  for (const r of chk.receipts) console.log(JSON.stringify({ asker: names[r.asker] ?? r.asker, decision: r.decision, price: r.price, unit: r.unit, requestHash: r.requestHash.slice(0, 12) + '...', sig: r.sig.slice(0, 12) + '...' }));
  console.log('ledger check:', JSON.stringify({ ok: chk.ok, receipts: chk.receipts.length }));
  const n = rewardCounts(root);
  console.log('counts on the Verify page:', JSON.stringify({ requests: n.requests, answered: n.answered, refused: n.refused, credits: n.credits }), '|', n.note);
  const st = makeStatement(root, names);
  for (const m of st.body.months) for (const x of m.apps) console.log(`statement ${m.month}: ${st.body.names[x.app] ?? x.app}: ${x.requests} requests, ${x.answered} answered, ${x.refused} refused, ${x.credits} ${st.body.unit}`);
  const file = path.join(root, 'statement.json');
  fs.writeFileSync(file, JSON.stringify(st, null, 2));
  console.log(verdictText(checkExport(fs.readFileSync(file, 'utf8'))));

  console.log('\n== Someone edits one price in the ledger export ==');
  const ex = ledgerExport(root) as any;
  ex.entries[0].data.price = 250;
  console.log(verdictText(checkExport(JSON.stringify(ex))).split('\n')[0]);
  console.log('\n(This demo\'s temp folder is now removed.)');
} finally {
  forgetRoot(root);
  fs.rmSync(root, { recursive: true, force: true });
}
