import { randomUUID } from "node:crypto";
import { getInstantAdminDb } from "./instant-admin";
import { companionId } from "./cinema-companion";
import { ownerBridge } from "./projector-relay";
import { DOORBELL_SHOW_MS, DOORBELL_SLOTS, parseDoorbell } from "../doorbell";
import { CAMERA_MOVES, homeCamera, type CameraMove } from "../cameras";

/**
 * «Er wordt aangebeld»: de videohanddruk voor één tablet (Pi-bridge ≥ 1.40.0, `doorbell.py`).
 * De tablet maakt een WebRTC-offer; deze server zet die als opdracht `doorbell-offer:<slot>:<sessie>:<SDP>` klaar voor de
 * Pi (buiten het gewone opdrachtenslot, zodat een film of X-Ray de deurbel nooit ophoudt). De Pi vraagt de camera in
 * Home Assistant om een antwoord en schrijft dat in «doorbell-answer:<slot>». Het beeld zelf gaat rechtstreeks van
 * Google naar de tablet. Zonder camera: enkel kort na een echte belbeurt (de deurbel), anders weigert de server.
 * Met een camera uit `HOME_CAMERAS` (de camerarij op het dashboard, bridge ≥ 1.41.0): altijd, de opdracht wordt
 * `doorbell-offer:<slot>:<sessie>:<camera>:<SDP>` en de Pi opent daarvoor zelf zijn snelle lus.
 */
const OFFER_TTL_MS = 20_000;
const ANSWER_WAIT_MS = 15_000;
const MAX_SDP = 24_000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const base64url = (s: string) => Buffer.from(s, "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

function database() {
  const db = getInstantAdminDb();
  if (!db) throw new Error("not-configured");
  return db;
}

export function validOffer(sdp: unknown): sdp is string {
  return typeof sdp === "string" && sdp.startsWith("v=0") && sdp.length <= MAX_SDP && /m=video/.test(sdp);
}

type AnswerPayload = { sessionId?: string; sdp?: string; error?: string; at?: number };

export async function doorbellAnswer(owner: string, offer: string, camera?: string): Promise<string> {
  const db = database();
  const now = Date.now();
  if (camera !== undefined) {
    if (!homeCamera(camera)) throw new Error("unknown-camera");
  } else {
    const ringRows = await db.query({ cinemaPlayback: { $: { where: { id: companionId(`${owner}:doorbell`) } } } });
    const ring = parseDoorbell(ringRows.cinemaPlayback[0]?.ownerId === owner ? ringRows.cinemaPlayback[0]?.payload : null);
    if (!ring || now - ring.at > DOORBELL_SHOW_MS + 30_000) throw new Error("no-ring");
  }
  const bridge = await ownerBridge(owner);
  if (!bridge?.enabled) throw new Error("bridge-unavailable");
  const slot = Math.floor(Math.random() * DOORBELL_SLOTS);
  const sessionId = randomUUID();
  await db.transact(db.tx.projectorCommands[randomUUID()].create({
    bridgeId: bridge.id,
    action: `doorbell-offer:${slot}:${sessionId}:${camera ? `${camera}:` : ""}${base64url(offer)}`,
    createdAt: now,
    expiresAt: now + OFFER_TTL_MS,
    state: "pending",
  }));
  const answerId = companionId(`${owner}:doorbell-answer:${slot}`);
  while (Date.now() - now < ANSWER_WAIT_MS) {
    await sleep(250);
    const rows = await db.query({ cinemaCompanionData: { $: { where: { id: answerId } } } });
    const row = rows.cinemaCompanionData[0];
    const payload = (row?.ownerId === owner ? row.payload : null) as AnswerPayload | null;
    if (payload?.sessionId !== sessionId) continue;
    if (typeof payload.sdp === "string" && payload.sdp.startsWith("v=0")) return payload.sdp;
    throw new Error("camera-unavailable");
  }
  throw new Error("answer-timeout");
}

const MOVE_TTL_MS = 5_000;

/**
 * Een veeg op het live beeld van een draaibare camera (bridge ≥ 1.43.0): opdracht `camera-move:<camera>:<richting>`.
 * De snelle lus van de Pi (open zolang een tablet kijkt) roept `onvif.ptz` aan; een oude veeg vervalt na 5 s.
 */
export async function cameraMove(owner: string, camera: unknown, direction: unknown): Promise<void> {
  const info = homeCamera(camera);
  if (!info?.ptz) throw new Error("unknown-camera");
  if (!CAMERA_MOVES.includes(direction as CameraMove)) throw new Error("invalid-move");
  const db = database();
  const bridge = await ownerBridge(owner);
  if (!bridge?.enabled) throw new Error("bridge-unavailable");
  const now = Date.now();
  await db.transact(db.tx.projectorCommands[randomUUID()].create({
    bridgeId: bridge.id,
    action: `camera-move:${info.id}:${direction}`,
    createdAt: now,
    expiresAt: now + MOVE_TTL_MS,
    state: "pending",
  }));
}
