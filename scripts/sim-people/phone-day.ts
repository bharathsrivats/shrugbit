/**
 * A phone person's morning: phone access is off after every start of Shrugbit (and needs the passphrase typed once after each
 * unlock), so it is turned on again, "until I stop it" (left alone it ends after 1 hour, which a moved simulated day passes while a call is under way); then each agent comes back with the tokens it kept, renewing them through the door.
 */
import { sleep } from './lib.js';
import { phoneReconnect } from './clients.js';
import { api, type Ctx, type Live } from './run.js';

export async function phoneMorning(ctx: Ctx, L: Live): Promise<void> {
  if (!L.phone) return;
  const names = [...L.phone.auth.keys()].filter(n => L.p.apps.get(n) && !L.p.apps.get(n)!.revoked);
  if (!names.length) return;
  let st = (await api(ctx, L, '/api/phone/status', {}, 'poll')).json;
  if (st?.state !== 'ready') {
    const start = await api(ctx, L, '/api/phone/start', { passphrase: L.p.passphrase, duration: 'never' });
    ctx.approve(L.p.id, 'phone: turn on again (passphrase)');
    st = start.json;
    for (let i = 0; i < 80 && st?.state === 'starting'; i++) { await sleep(250); st = (await api(ctx, L, '/api/phone/status', {}, 'poll')).json; }
    ctx.cell({ person: L.p.id, feature: 'phone', cell: 'phone access is on again after Shrugbit restarted', pass: st?.state === 'ready', detail: `${start.status} ${st?.state} ${st?.problem?.message ?? ''}` });
  }
  L.extra.doorPort = st?.state === 'ready' ? st.port : null;
  for (const name of names) {
    await L.apps.get(name)?.close();
    L.apps.delete(name);
    const a = await phoneReconnect(name, L.phone.host, () => L.extra.doorPort as number | null, L.phone.auth.get(name)!);
    ctx.cell({ person: L.p.id, feature: 'phone', cell: `${name} comes back the next day with its kept tokens (renewed through the door), no new approval`, pass: typeof a !== 'string', detail: typeof a === 'string' ? a : 'connected' });
    if (typeof a !== 'string') L.apps.set(name, a);
  }
}
