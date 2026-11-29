"use client";

import * as React from "react";
import { db } from "@/lib/db";

/**
 * «Onderweg naar huis», van Home Assistant via de Pi (bridge ≥ 1.39.0, `commute.py`).
 * Automatisaties in Home Assistant zien dat Kristof KBC Leuven verlaat, vragen Waze de rijtijd naar huis en sturen
 * `shoppinglist_commute`; de Pi schrijft per persoon één record in `cinemaPlayback` (payload `kind: "commute"`,
 * door `parsePlayback` genegeerd). Geen locatie, enkel de toestand en de tijden. Geen schemawijziging.
 */
export type CommuteState = "onderweg" | "thuis" | "uit";
export type Commute = {
  person: string;
  state: CommuteState;
  from: string | null;
  departedAt: number | null;
  eta: number | null;
  minutes: number | null;
  at: number;
};

/** Langer onderweg dan dit zonder bericht = iets liep mis (gsm uit, Home Assistant herstart): niet meer tonen. */
export const COMMUTE_STALE_MS = 3 * 60 * 60_000;
/** Na de verwachte aankomst blijft «onderweg» nog zo lang staan (file, tankbeurt) voor het verdwijnt. */
export const COMMUTE_LATE_MS = 45 * 60_000;
/** «Is thuis» blijft zo lang staan na de aankomst. */
export const COMMUTE_HOME_MS = 20 * 60_000;

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

export function parseCommute(value: unknown, person: string): Commute | null {
  if (!value || typeof value !== "object") return null;
  const p = value as Record<string, unknown>;
  if (p.kind !== "commute" || p.person !== person) return null;
  if (p.state !== "onderweg" && p.state !== "thuis" && p.state !== "uit") return null;
  const at = num(p.at);
  if (at === null) return null;
  return {
    person,
    state: p.state,
    from: typeof p.from === "string" && p.from.trim() ? p.from.trim() : null,
    departedAt: num(p.departedAt),
    eta: num(p.eta),
    minutes: num(p.minutes),
    at,
  };
}

/** Wat er nu getoond wordt, of null. */
export function visibleCommute(c: Commute | null, now: number): Commute | null {
  if (!c) return null;
  if (c.state === "onderweg") {
    if (now - c.at > COMMUTE_STALE_MS) return null;
    if (c.eta !== null && now > c.eta + COMMUTE_LATE_MS) return null;
    return c;
  }
  if (c.state === "thuis") return now - c.at <= COMMUTE_HOME_MS ? c : null;
  return null;
}

/** 0–1: hoe ver de rit al gevorderd is (null zonder vertrek- of aankomsttijd). */
export function commuteProgress(c: Commute, now: number): number | null {
  if (c.state === "thuis") return 1;
  if (c.departedAt === null || c.eta === null || c.eta <= c.departedAt) return null;
  return Math.min(1, Math.max(0, (now - c.departedAt) / (c.eta - c.departedAt)));
}

/** Nog zoveel minuten (afgerond naar boven, nooit negatief). */
export function commuteMinutesLeft(c: Commute, now: number): number | null {
  if (c.eta === null) return c.minutes;
  return Math.max(0, Math.ceil((c.eta - now) / 60_000));
}

export function hhmm(ms: number): string {
  return new Date(ms).toLocaleTimeString("nl-BE", { hour: "2-digit", minute: "2-digit" });
}

/** Live «onderweg» van één persoon voor de aangemelde eigenaar, plus de profielfoto. */
export function useCommute(person = "kristof"): { commute: Commute | null; now: number; photo: string | null; name: string } {
  const { user } = db.useAuth();
  const q = db.useQuery(
    user
      ? {
          cinemaPlayback: { $: { where: { ownerId: user.id } } },
          profiles: { $: { where: { instantUserId: user.id } } },
        }
      : null,
  );
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(t);
  }, []);
  const latest =
    (q.data?.cinemaPlayback ?? [])
      .map((r) => parseCommute(r.payload, person))
      .filter((c): c is Commute => !!c)
      .sort((a, b) => b.at - a.at)[0] ?? null;
  const clock = Math.max(now, latest?.at ?? 0);
  const profile = (q.data?.profiles ?? [])[0] as { avatarUrl?: string; firstName?: string } | undefined;
  const name = profile?.firstName?.trim() || person.charAt(0).toUpperCase() + person.slice(1);
  return { commute: visibleCommute(latest, clock), now: clock, photo: profile?.avatarUrl || null, name };
}
