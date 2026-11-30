/**
 * Bridge ≥ 1.40.0 (doorbell.py) writes two kinds of records when someone rings the Nest doorbell:
 * - cinemaPlayback companionId("{owner}:doorbell"), payload.kind "doorbell" (the tablets read it live);
 * - cinemaCompanionData «{owner}:doorbell-answer:0..3»: the camera's WebRTC answer for a tablet (the app's server reads it).
 * Like allow-bridge-commute.mjs and allow-bridge-frame.mjs this adds narrow exceptions for the Pi's scoped account: create/
 * update exactly those records (fixed ids and keys), never read or delete, never any other record. Every other rule
 * stays as it is. Dry run by default; `--apply` installs and checks the refusals (backup in .cache/cinema-companion/).
 */
import fs from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import nextEnv from '@next/env';
import { init } from '@instantdb/admin';
nextEnv.loadEnvConfig(process.cwd(), true, { info() {}, error() {} });
const appId = 'c63df57f-510a-46bc-8687-912d030c9359', adminToken = process.env.INSTANT_APP_ADMIN_TOKEN;
if (!adminToken) throw Error('Instant admin configuration missing');
const companionId = key => { const h = createHash('sha256').update(key).digest('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`; };
const headers = { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' };
const url = `https://api.instantdb.com/superadmin/apps/${appId}/perms`;
const response = await fetch(url, { headers }); const previous = await response.json();
if (!response.ok || !previous.perms?.cinemaPlayback?.allow || !previous.perms?.cinemaCompanionData?.allow) throw Error('Cannot read existing permissions');
const playback = previous.perms.cinemaPlayback.allow, companion = previous.perms.cinemaCompanionData.allow;
// The Pi's account, its bridge id and the owner come from the existing playback rule.
const match = playback.create.match(/auth\.id == '([a-f0-9-]{36})' && data\.id == '([a-f0-9-]{36})' && data\.bridgeId == '\2' && data\.ownerId == '([a-f0-9-]{36})'/);
if (!match) throw Error('Unexpected cinemaPlayback create rule: nothing changed');
const [, workerId, bridgeId, ownerId] = match;
const ringId = companionId(`${ownerId}:doorbell`);
const answers = [0, 1, 2, 3].map(slot => { const key = `${ownerId}:doorbell-answer:${slot}`; return { key, id: companionId(key) }; });
if (JSON.stringify(previous.perms).includes(ringId)) { console.log('Doorbell exceptions already installed.'); process.exit(0); }
const worker = `auth.id == '${workerId}'`;
const ownRing = `data.id == '${ringId}' && data.bridgeId == '${bridgeId}' && data.ownerId == '${ownerId}'`;
const ring = {
  create: `(${worker} && ${ownRing} && data.payload.kind == 'doorbell')`,
  update: `(${worker} && ${ownRing} && request.modifiedFields.all(field, field in ['payload', 'ownerId', 'bridgeId']) && newData.ownerId == '${ownerId}' && newData.bridgeId == '${bridgeId}' && newData.payload.kind == 'doorbell')`,
};
const one = ({ key, id }) => `(data.id == '${id}' && data.ownerId == '${ownerId}' && data.key == '${key}')`;
const kept = answers.map(a => `(${one(a)} && newData.ownerId == '${ownerId}' && newData.key == '${a.key}')`).join(' || ');
const answer = {
  create: `(${worker} && (${answers.map(one).join(' || ')}))`,
  update: `(${worker} && (${kept}) && request.modifiedFields.all(field, field in ['payload', 'expiresAt', 'ownerId', 'key']))`,
};
const rules = {
  ...previous.perms,
  cinemaPlayback: { allow: { ...playback, create: `(${playback.create}) || ${ring.create}`, update: `(${playback.update}) || ${ring.update}` } },
  cinemaCompanionData: { allow: { ...companion, create: `(${companion.create}) || ${answer.create}`, update: `(${companion.update}) || ${answer.update}` } },
};
const mask = s => s.replace(/[a-f0-9-]{36}/g, m => `<${m.slice(0, 4)}>`);
console.log('cinemaPlayback create +', mask(ring.create));
console.log('cinemaCompanionData create +', mask(answer.create));
console.log('view/delete/$default unchanged; other namespaces unchanged:', Object.keys(previous.perms).filter(n => !['cinemaPlayback', 'cinemaCompanionData'].includes(n)).length);
if (!process.argv.includes('--apply')) { console.log('Dry run. Run with --apply to install.'); process.exit(0); }
await fs.mkdir('.cache/cinema-companion', { recursive: true, mode: 0o700 });
await fs.writeFile(`.cache/cinema-companion/permissions-before-${Date.now()}.json`, JSON.stringify(previous.perms), { mode: 0o600 });
const save = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ code: rules }) });
if (!save.ok) throw Error('Cannot install permissions');
const db = init({ appId, adminToken }), guest = init({ appId }).asUser({ guest: true });
async function denied(name, fn) { try { await fn(); } catch { return; } throw Error(`Forbidden write succeeded: ${name}`); }
const otherId = randomUUID();
try {
  await denied('guest ring', () => guest.transact(guest.tx.cinemaPlayback[ringId].update({ ownerId, bridgeId, payload: { kind: 'doorbell', at: Date.now() } })));
  await denied('guest answer', () => guest.transact(guest.tx.cinemaCompanionData[answers[0].id].update({ ownerId, key: answers[0].key, payload: {}, expiresAt: Date.now() })));
  await denied('guest other', () => guest.transact(guest.tx.cinemaCompanionData[otherId].update({ ownerId, key: `${ownerId}:x`, payload: {}, expiresAt: Date.now() })));
  if ((await guest.query({ cinemaCompanionData: {} })).cinemaCompanionData.length) throw Error('Private data was readable');
  console.log('Installed. Guest refused. The Pi writes these records on the first ring.');
} finally {
  await db.transact(db.tx.cinemaCompanionData[otherId].delete()).catch(() => {});
}
