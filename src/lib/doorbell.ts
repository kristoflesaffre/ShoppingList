/**
 * «Er wordt aangebeld» (Pi-bridge ≥ 1.40.0, `doorbell.py`): een druk op de Nest-deurbel wordt via Home Assistant één
 * record in `cinemaPlayback` (payload `kind: "doorbell"`, door `parsePlayback` genegeerd). De tablets in dashboardstand
 * tonen dan ontwerp A van het canvas «Er wordt aangebeld» met het live beeld. Geen schemawijziging.
 */
export type Doorbell = { camera: string; at: number };

/** Zo lang staat het beeld open na een belbeurt (een nieuwe belbeurt begint opnieuw). */
export const DOORBELL_SHOW_MS = 60_000;
/** Aantal antwoordvakjes op de Pi: zoveel tablets kunnen tegelijk een beeld opvragen. */
export const DOORBELL_SLOTS = 4;

export function parseDoorbell(value: unknown): Doorbell | null {
  if (!value || typeof value !== "object") return null;
  const p = value as Record<string, unknown>;
  if (p.kind !== "doorbell" || typeof p.at !== "number" || !Number.isFinite(p.at)) return null;
  return { camera: typeof p.camera === "string" && p.camera ? p.camera : "voordeur", at: p.at };
}

/** De belbeurt die nu getoond moet worden, of null (te oud, of al weggetikt op dit toestel). */
export function visibleDoorbell(ring: Doorbell | null, now: number, dismissedAt: number | null): Doorbell | null {
  if (!ring) return null;
  if (dismissedAt !== null && ring.at <= dismissedAt) return null;
  // Een klok die een paar seconden voorloopt op de Pi mag de belbeurt niet verbergen.
  if (now - ring.at > DOORBELL_SHOW_MS || ring.at - now > 30_000) return null;
  return ring;
}

/** Seconden tot het beeld vanzelf sluit (0–60). */
export function secondsLeft(ring: Doorbell, now: number): number {
  return Math.max(0, Math.min(DOORBELL_SHOW_MS / 1000, Math.ceil((ring.at + DOORBELL_SHOW_MS - now) / 1000)));
}

/** «Voordeur» voor `voordeur_voordeur` (Home Assistant herhaalt de ruimte in de entiteitsnaam). */
export function cameraLabel(camera: string): string {
  const first = camera.split("_")[0] || "voordeur";
  return first.charAt(0).toUpperCase() + first.slice(1);
}
