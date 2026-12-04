"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";
import { db } from "@/lib/db";
import { CAMERA_VIEW_MS, HOME_CAMERAS, homeCamera, swipeMove, viewLeft, type CameraMove } from "@/lib/cameras";
import { useCameraStream } from "@/components/use_camera_stream";
import { wakeScreen } from "@/components/doorbell_overlay";

/**
 * Camera's op het dashboard, canvas «Camera's op het dashboard» C · Derde rij links
 * (https://claude.ai/artifact/Br6d1SfDvhcqB2xnVGahjA): onderaan de linkerkolom een lage rij met de camera's in de
 * stijl Rij 5 · Rondjes (horizontaal scrollbaar). Een tik opent het live beeld meteen over het hele scherm (zoals het deurbelscherm), met
 * dezelfde rij onderaan om te wisselen; na 3 min of met ✕ sluit het. Pas op aanvraag, nooit vooraf (bridge ≥ 1.41.0).
 * Een draaibare camera (CAM-PT2, bridge ≥ 1.43.0) draait een stap per veeg over het beeld, zoals je het beeld meesleept.
 */

/** Pijl in het midden: de richting waarin de camera net draait. */
const NUDGE_ROTATION: Record<CameraMove, number> = { right: 0, down: 90, left: 180, up: 270 };

export type OpenCamera = { id: string; openedAt: number };

function CameraGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden className={className}>
      <path d="M15 10l5-3v10l-5-3" />
      <rect x="3" y="6" width="12" height="12" rx="2" />
    </svg>
  );
}

/** Per camera een eigen icoon en ringkleur (canvas Rij 5 · Rondjes). */
const LOOK: Record<string, { ring: string; icon: React.ReactNode }> = {
  voordeur_voordeur: {
    ring: "linear-gradient(135deg,#ffc53d,#ff7a59)",
    icon: (
      <>
        <path d="M6 21V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17M3 21h18" />
        <path d="M14.5 12h.01" />
      </>
    ),
  },
  achtertuin_achtertuin_camera: {
    ring: "linear-gradient(135deg,#7cc77e,#2f9a6a)",
    icon: (
      <>
        <path d="M12 21v-6" />
        <path d="M12 3a5 5 0 0 0-5 5 4 4 0 0 0 1 7h8a4 4 0 0 0 1-7 5 5 0 0 0-5-5z" />
      </>
    ),
  },
  achtertuin_camera_puddy: {
    ring: "linear-gradient(135deg,#5fd3c6,#178f86)",
    icon: (
      <>
        <path d="M15 10l5-3v10l-5-3" />
        <rect x="3" y="6" width="12" height="12" rx="2" />
      </>
    ),
  },
  woonkamer_woonkamer: {
    ring: "linear-gradient(135deg,#f08a6c,#d9534f)",
    icon: (
      <>
        <path d="M4 11V8a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v3" />
        <path d="M2 13a2 2 0 0 1 4 0v2h12v-2a2 2 0 0 1 4 0v5H2z" />
      </>
    ),
  },
  kinderkamer_kinderkamer: {
    ring: "linear-gradient(135deg,#9d86ef,#6a4fd1)",
    icon: <path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z" />,
  },
  cam_pt2_mainstream: {
    ring: "linear-gradient(135deg,#6fb6ff,#2f6fd6)",
    icon: (
      <>
        <circle cx="12" cy="10" r="6" />
        <circle cx="12" cy="10" r="2" />
        <path d="M8 20h8M12 16v4" />
      </>
    ),
  },
};

/** Volledig scherm: grote knoppen onderaan om van camera te wisselen (horizontaal scrollbaar). */
function CameraLane({ selected, onPick }: { selected: string; onPick: (id: string) => void }) {
  const laneRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    laneRef.current?.querySelector<HTMLElement>(`[data-camera="${selected}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [selected]);
  return (
    <div ref={laneRef} role="group" aria-label="Camera kiezen" className="flex snap-x snap-mandatory gap-2.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {HOME_CAMERAS.map((c) => {
        const on = c.id === selected;
        return (
          <button
            key={c.id}
            type="button"
            data-camera={c.id}
            aria-pressed={on}
            onClick={() => onPick(c.id)}
            className={cn(
              "h-14 shrink-0 snap-start rounded-pill px-[22px] text-[17px] font-bold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fixed-white",
              on ? "bg-fixed-white text-[#141821]" : "bg-fixed-white/[0.16] text-fixed-white",
            )}
          >
            {c.label}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Dicht: de lage rij onderaan de linkerkolom, canvas Rij 5 · Rondjes. Links enkel een geel camera-icoon, rechts
 * ronde knoppen met een gekleurde ring per camera (horizontaal scrollbaar).
 */
export function DashboardCameraRow({ onOpen }: { onOpen: (id: string) => void }) {
  return (
    <section
      aria-label="Camera's"
      className="flex h-[98px] shrink-0 items-center gap-3 overflow-hidden rounded-[22px] bg-[linear-gradient(120deg,#141821_0%,var(--doorbell-stage)_100%)] py-3 pl-4 text-fixed-white"
    >
      <span className="flex size-12 shrink-0 items-center justify-center rounded-[14px] bg-[var(--doorbell-accent)] text-[var(--doorbell-ink)]" aria-hidden>
        <CameraGlyph className="size-[26px]" />
      </span>
      <span className="h-14 w-px shrink-0 bg-fixed-white/[0.14]" aria-hidden />
      <div
        role="group"
        aria-label="Camera kiezen"
        className="flex min-w-0 flex-1 snap-x gap-1 overflow-x-auto pr-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {HOME_CAMERAS.map((c) => {
          const look = LOOK[c.id];
          return (
            <button
              key={c.id}
              type="button"
              onClick={() => onOpen(c.id)}
              className="group flex w-[76px] shrink-0 snap-start flex-col items-center gap-[5px] rounded-2xl text-[11.5px] font-bold text-fixed-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fixed-white"
            >
              <span className="size-[52px] rounded-full p-[2.5px] transition-transform group-active:scale-95" style={{ backgroundImage: look?.ring ?? "linear-gradient(135deg,#9aa3b5,#5d6472)" }}>
                <span className="flex size-full items-center justify-center rounded-full border-2 border-[#1a1f2a] bg-[#2b3444]">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden className="size-5">
                    {look?.icon ?? <path d="M15 10l5-3v10l-5-3M3 6h12v12H3z" />}
                  </svg>
                </span>
              </span>
              <span className="max-w-full truncate">{c.label}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

/** Open: het live beeld over het hele scherm (4:3, volledig zichtbaar), de rij onderaan om te wisselen. */
export function DashboardCameraLive({ camera, onPick, onClose }: { camera: OpenCamera; onPick: (id: string) => void; onClose: () => void }) {
  const info = homeCamera(camera.id);
  const videoRef = React.useRef<HTMLVideoElement | null>(null);
  const video = useCameraStream(true, videoRef, camera.id);
  const { user } = db.useAuth();
  const token = (user as { refresh_token?: string } | null | undefined)?.refresh_token ?? null;
  const swipeStart = React.useRef<{ id: number; x: number; y: number } | null>(null);
  const [nudge, setNudge] = React.useState<{ move: CameraMove; n: number } | null>(null);
  React.useEffect(() => {
    if (!nudge) return;
    const t = window.setTimeout(() => setNudge(null), 700);
    return () => window.clearTimeout(t);
  }, [nudge]);
  const turn = (move: CameraMove) => {
    setNudge((prev) => ({ move, n: (prev?.n ?? 0) + 1 }));
    if (!token) return;
    void fetch("/api/camera/move", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ camera: camera.id, direction: move }),
    }).catch(() => undefined);
  };
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  React.useEffect(() => {
    if (now - camera.openedAt >= CAMERA_VIEW_MS) onClose();
  }, [now, camera.openedAt, onClose]);
  // Het always-on-scherm dimt na 2 min zonder aanraking; zolang je kijkt, blijft het wakker.
  React.useEffect(() => {
    wakeScreen();
    const t = window.setInterval(wakeScreen, 60_000);
    return () => window.clearInterval(t);
  }, []);
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  if (!info) return null;
  return createPortal(
    <section
      role="dialog"
      aria-modal="true"
      aria-label={`Camera ${info.label}, live`}
      data-aod-pass
      className="fixed inset-0 z-[900] overflow-hidden bg-black font-sans text-fixed-white"
    >
      <video ref={videoRef} autoPlay muted playsInline className="absolute inset-0 size-full object-contain" />

      {info.ptz ? (
        <div
          aria-hidden
          className="absolute inset-0 touch-none select-none"
          onPointerDown={(e) => {
            swipeStart.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
          }}
          onPointerUp={(e) => {
            const start = swipeStart.current;
            swipeStart.current = null;
            if (!start || start.id !== e.pointerId) return;
            const move = swipeMove(e.clientX - start.x, e.clientY - start.y);
            if (move) turn(move);
          }}
          onPointerCancel={() => {
            swipeStart.current = null;
          }}
        />
      ) : null}

      {nudge ? (
        <span
          key={nudge.n}
          aria-hidden
          className="pointer-events-none absolute left-1/2 top-1/2 flex size-20 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-black/45 text-fixed-white motion-safe:animate-[pulse_0.7s_ease-out_1]"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" className="size-10" style={{ transform: `rotate(${NUDGE_ROTATION[nudge.move]}deg)` }}>
            <path d="M5 12h14M13 6l6 6-6 6" />
          </svg>
        </span>
      ) : null}

      {video !== "live" ? (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center">
          {video === "loading" ? (
            <>
              <span className="size-12 animate-spin rounded-full border-4 border-fixed-white/20 border-t-fixed-white" aria-hidden />
              <p className="text-lg font-semibold text-fixed-white/80">Beeld van {info.label.toLowerCase()} laden…</p>
            </>
          ) : (
            <>
              <p className="text-2xl font-extrabold">Geen beeld beschikbaar</p>
              <p className="max-w-sm text-base text-fixed-white/75">Probeer een andere camera of kijk in de Google Home-app.</p>
            </>
          )}
        </div>
      ) : null}

      <header className="absolute inset-x-0 top-0 flex items-center gap-[18px] bg-gradient-to-b from-[rgba(10,12,18,.78)] to-transparent px-7 pb-16 pt-7">
        <span className="flex size-16 shrink-0 items-center justify-center rounded-full bg-fixed-white/[0.18]">
          <CameraGlyph className="size-[30px]" />
        </span>
        <div className="min-w-0 flex-1">
          <h1 className="text-4xl font-extrabold leading-tight tracking-[-0.02em]">{info.label}</h1>
          <p className="mt-1 text-base font-semibold tabular-nums text-fixed-white/80">Live{info.ptz ? " · veeg om te draaien" : ""} · sluit vanzelf over {viewLeft(camera.openedAt, now)}</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Sluiten"
          className="flex size-16 shrink-0 items-center justify-center rounded-full bg-fixed-white/20 text-fixed-white transition-colors hover:bg-fixed-white/30 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fixed-white"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" aria-hidden className="size-7">
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
        </button>
      </header>

      <div className="absolute inset-x-0 bottom-0 flex items-center gap-4 bg-gradient-to-t from-[rgba(10,12,18,.8)] to-transparent px-7 pb-7 pt-[72px]">
        {video === "live" ? (
          <span className="inline-flex h-8 shrink-0 items-center gap-2 rounded-pill bg-black/55 px-3.5 text-[13px] font-extrabold tracking-[0.06em]">
            <span className="doorbell-live size-2 rounded-full bg-[var(--doorbell-live)]" aria-hidden />
            LIVE
          </span>
        ) : null}
        <div className="min-w-0 flex-1">
          <CameraLane selected={camera.id} onPick={onPick} />
        </div>
      </div>
    </section>,
    document.body,
  );
}
