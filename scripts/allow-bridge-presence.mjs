/**
 * Bridge ≥ 1.38.0 writes kitchen presence (presence.py) to cinemaPlayback, record companionId("{owner}:presence:keuken"),
 * which the owner's kitchen tablet already may read (view = auth.id == data.ownerId). The Pi's scoped account may only
 * write its own playback row; this adds one narrow exception: create/update exactly that one presence record (fixed
 * id, bridgeId and ownerId, payload.kind "presence"), never delete, never any other record. Every other rule stays
 * as it is. Dry run by default; `--apply` installs, checks a guest is refused and waits for the Pi's own write (backup of the
 * previous rules in .cache/cinema-companion/).
 */
import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import nextEnv from '@next/env';
import { init } from '@instantdb/admin';
nextEnv.loadEnvConfig(process.cwd(), true, { info() {}, error() {} });
const appId = 'c63df57f-510a-46bc-8687-912d030c9359', adminToken = process.env.INSTANT_APP_ADMIN_TOKEN;
if (!adminToken) throw Error('Instant admin configuration missing');
const companionId = key => { const h = createHash('sha256').update(key).digest('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`; };
const headers = { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' };
const url = `https://api.instantdb.com/superadmin/apps/${appId}/perms`;
const response = await fetch(url, { headers }); const previous = await response.json();
if (!response.ok || !previous.perms?.cinemaPlayback?.allow) throw Error('Cannot read existing permissions');
const before = previous.perms.cinemaPlayback.allow;
// The Pi's account, its bridge id and the owner come from the existing playback rule (.cache may be gone after a move).
const match = before.create.match(/^auth\.id == '([a-f0-9-]{36})' && data\.id == '([a-f0-9-]{36})' && data\.bridgeId == '\2' && data\.ownerId == '([a-f0-9-]{36})'$/);
if (!match) throw Error('Unexpected cinemaPlayback create rule: nothing changed');
const identity = { userId: match[1] }, bridge = { id: match[2], ownerId: match[3] };
const rooms = ['keuken'];
const ids = rooms.map(room => companionId(`${bridge.ownerId}:presence:${room}`));
if (JSON.stringify(before).includes(ids[0])) { console.log('Presence exception already installed.'); process.exit(0); }
const worker = `auth.id == '${identity.userId}'`;
const idList = ids.map(id => `'${id}'`).join(', ');
const own = `data.id in [${idList}] && data.bridgeId == '${bridge.id}' && data.ownerId == '${bridge.ownerId}'`;
const presence = {
  create: `(${worker} && ${own} && data.payload.kind == 'presence')`,
  update: `(${worker} && ${own} && request.modifiedFields.all(field, field in ['payload', 'ownerId', 'bridgeId']) && newData.ownerId == '${bridge.ownerId}' && newData.bridgeId == '${bridge.id}' && newData.payload.kind == 'presence')`,
};
const rules = { ...previous.perms, cinemaPlayback: { allow: {
  ...before,
  create: `(${before.create}) || ${presence.create}`,
  update: `(${before.update}) || ${presence.update}`,
} } };
console.log('Added to create:', presence.create.replace(/[a-f0-9-]{36}/g, m => `<${m.slice(0, 4)}>`));
console.log('Added to update:', presence.update.replace(/[a-f0-9-]{36}/g, m => `<${m.slice(0, 4)}>`));
console.log('view/delete/$default unchanged; other namespaces unchanged:', Object.keys(previous.perms).filter(n => n !== 'cinemaPlayback').length);
if (!process.argv.includes('--apply')) { console.log('Dry run. Run with --apply to install.'); process.exit(0); }
await fs.mkdir('.cache/cinema-companion', { recursive: true, mode: 0o700 });
await fs.writeFile(`.cache/cinema-companion/permissions-before-${Date.now()}.json`, JSON.stringify(previous.perms), { mode: 0o600 });
const save = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ code: rules }) });
if (!save.ok) throw Error('Cannot install permissions');
const db = init({ appId, adminToken }), guest = init({ appId }).asUser({ guest: true });
async function denied(name, fn) { try { await fn(); } catch { return; } throw Error(`Forbidden write succeeded: ${name}`); }
const probe = { kind: 'presence', room: rooms[0], present: null, since: null, at: Date.now() };
await denied('guest create', () => guest.transact(guest.tx.cinemaPlayback[ids[0]].update({ ownerId: bridge.ownerId, bridgeId: bridge.id, payload: probe })));
if ((await guest.query({ cinemaPlayback: {} })).cinemaPlayback.length) throw Error('Playback was readable by a guest');
console.log('Installed. Guest refused. Waiting up to 6 min for the Pi\'s own presence write (heartbeat every 5 min)…');
for (let i = 0; i < 72; i++) {
  const row = (await db.query({ cinemaPlayback: { $: { where: { id: ids[0] } } } })).cinemaPlayback[0];
  if (row?.payload?.kind === 'presence') { console.log('Pi presence arrived:', JSON.stringify({ ...row.payload, ageS: Math.round((Date.now() - row.payload.at) / 1000) })); process.exit(0); }
  await new Promise(r => setTimeout(r, 5000));
}
throw Error('No presence write from the Pi within 6 min');
