/**
 * Camera's op het dashboard (Pi-bridge ≥ 1.41.0): de camera's in Home Assistant (Nest, en de SONOFF CAM-PT2 via ONVIF) die een tablet op aanvraag live
 * kan tonen (canvas «Camera's op het dashboard», C · Derde rij links). `id` is de object-id van `camera.<id>`; de
 * server laat enkel deze toe, de Pi enkel bestaande camera-entiteiten.
 */
export type HomeCamera = { id: string; label: string; /** Draait en kantelt via ONVIF (bridge ≥ 1.43.0). */ ptz?: true };

/** Waar de camera naartoe draait na één veeg. */
export type CameraMove = "left" | "right" | "up" | "down";
export const CAMERA_MOVES: readonly CameraMove[] = ["left", "right", "up", "down"];

export const HOME_CAMERAS: readonly HomeCamera[] = [
  { id: "voordeur_voordeur", label: "Voordeur" },
  { id: "achtertuin_achtertuin_camera", label: "Achtertuin" },
  { id: "achtertuin_camera_puddy", label: "Puddy" },
  { id: "woonkamer_woonkamer", label: "Woonkamer" },
  { id: "kinderkamer_kinderkamer", label: "Kinderkamer" },
  { id: "cam_pt2_mainstream", label: "Draaicamera", ptz: true },
];

/** Zo lang blijft een camera open op het dashboard; daarna komen weer en eten vanzelf terug. */
export const CAMERA_VIEW_MS = 180_000;

export function homeCamera(id: unknown): HomeCamera | null {
  return HOME_CAMERAS.find((c) => c.id === id) ?? null;
}

/** «2:41» voor de tijd tot de camera vanzelf sluit. */
export function viewLeft(openedAt: number, now: number): string {
  const s = Math.max(0, Math.ceil((openedAt + CAMERA_VIEW_MS - now) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/**
 * Een veeg over het live beeld → één draaistap, zoals je het beeld meesleept: naar links vegen toont wat rechts ligt
 * (de camera draait naar rechts), omhoog vegen toont wat lager ligt. Te kort of te schuin bepaalt de grootste richting;
 * onder `min` pixels is het geen veeg.
 */
export function swipeMove(dx: number, dy: number, min = 48): CameraMove | null {
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || Math.max(Math.abs(dx), Math.abs(dy)) < min) return null;
  if (Math.abs(dx) >= Math.abs(dy)) return dx < 0 ? "right" : "left";
  return dy < 0 ? "down" : "up";
}
