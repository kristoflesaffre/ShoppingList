"use client";

import * as React from "react";
import { db } from "@/lib/db";

/**
 * Aanwezigheid per ruimte, van de SONOFF-radarsensor via de Pi (bridge ≥ 1.38.0, `presence.py`).
 * De Pi schrijft per ruimte één record in `cinemaPlayback` (payload `kind: "presence"`, door `parsePlayback`
 * genegeerd), bij elke wijziging en elke 5 min als hartslag. Geen schemawijziging.
 */
export type RoomPresence = { room: string; present: boolean | null; since: number | null; at: number };
/** «bright» = gewoon dashboard, «aod» = always-on, «black» = zwart scherm, null = geen verse gegevens (aanraaktimer). */
export type PresenceScreen = "bright" | "aod" | "black" | null;

/** Hartslag elke 5 min: na 15 min zonder bericht vertrouwen we de sensor niet meer. */
export const PRESENCE_STALE_MS = 15 * 60_000;
/** Zo lang niemand in de ruimte → zwart scherm. */
export const PRESENCE_BLACK_AFTER_MS = 8 * 60 * 60_000;

export function parsePresence(value: unknown, room: string): RoomPresence | null {
  if (!value || typeof value !== "object") return null;
  const p = value as Record<string, unknown>;
  if (p.kind !== "presence" || p.room !== room) return null;
  if (typeof p.at !== "number" || !Number.isFinite(p.at)) return null;
  const present = p.present === true || p.present === false ? p.present : null;
  const since = typeof p.since === "number" && Number.isFinite(p.since) ? p.since : null;
  return { room, present, since, at: p.at };
}

export function presenceScreen(p: RoomPresence | null, now: number): PresenceScreen {
  if (!p || p.present === null || now - p.at > PRESENCE_STALE_MS) return null;
  if (p.present) return "bright";
  return p.since !== null && now - p.since >= PRESENCE_BLACK_AFTER_MS ? "black" : "aod";
}

/** Live schermkeuze voor een ruimte (`null` als `room` leeg is, niemand aangemeld is of de sensor stilvalt). */
export function useRoomPresenceScreen(room: string | null): PresenceScreen {
  const { user } = db.useAuth();
  const q = db.useQuery(room && user ? { cinemaPlayback: { $: { where: { ownerId: user.id } } } } : null);
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    if (!room) return;
    const t = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(t);
  }, [room]);
  if (!room) return null;
  const latest = (q.data?.cinemaPlayback ?? [])
    .map((r) => parsePresence(r.payload, room))
    .filter((p): p is RoomPresence => !!p)
    .sort((a, b) => b.at - a.at)[0] ?? null;
  // `now` loopt per minuut; een nieuw record is er meteen, dus neem de jongste van beide.
  return presenceScreen(latest, Math.max(now, latest?.at ?? 0));
}
