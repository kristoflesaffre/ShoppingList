"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { CAMERA_VIEW_MS, HOME_CAMERAS, homeCamera, viewLeft } from "@/lib/cameras";
import { useCameraStream } from "@/components/use_camera_stream";
import { wakeScreen } from "@/components/doorbell_overlay";

/**
 * Camera's op het dashboard, canvas «Camera's op het dashboard» C · Derde rij links
 * (https://claude.ai/artifact/Br6d1SfDvhcqB2xnVGahjA): onderaan de linkerkolom een lage rij met de camera's
 * (horizontaal scrollbaar). Een tik maakt van de hele linkerkolom het live beeld (4:3) met dezelfde rij eronder;
 * na 3 min of met «Sluiten» komen weer en eten terug. Pas op aanvraag, nooit vooraf (bridge ≥ 1.41.0).
 */

export type OpenCamera = { id: string; openedAt: number };

function CameraGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden className={className}>
      <path d="M15 10l5-3v10l-5-3" />
      <rect x="3" y="6" width="12" height="12" rx="2" />
    </svg>
  );
}

function CameraLane({ selected, onPick }: { selected: string | null; onPick: (id: string) => void }) {
  const laneRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (!selected) return;
    laneRef.current?.querySelector<HTMLElement>(`[data-camera="${selected}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [selected]);
  return (
    <div
      ref={laneRef}
      role="group"
      aria-label="Camera kiezen"
      className="-mx-3 flex snap-x snap-mandatory gap-1.5 overflow-x-auto scroll-px-3 px-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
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
              "h-[52px] min-w-[92px] shrink-0 snap-start rounded-[14px] px-4 text-[13.5px] font-bold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fixed-white",
              on ? "bg-fixed-white text-[#141821]" : "bg-fixed-white/[0.12] text-fixed-white [@media(hover:hover)]:hover:bg-fixed-white/20",
            )}
          >
            {c.label}
          </button>
        );
      })}
    </div>
  );
}

/** Dicht: de lage rij onderaan de linkerkolom. */
export function DashboardCameraRow({ onOpen }: { onOpen: (id: string) => void }) {
  return (
    <section aria-label="Camera's" className="flex shrink-0 flex-col gap-2 rounded-[22px] bg-[var(--doorbell-stage)] px-3 pb-3 pt-2.5 text-fixed-white">
      <span className="flex items-center gap-1.5 pl-1 text-[10.5px] font-extrabold tracking-[0.08em] text-fixed-white/75">
        <CameraGlyph className="size-3.5" />
        CAMERA&apos;S
      </span>
      <CameraLane selected={null} onPick={onOpen} />
    </section>
  );
}

/** Open: het live beeld vult de linkerkolom; dezelfde rij eronder om te wisselen. */
export function DashboardCameraLive({ camera, onPick, onClose }: { camera: OpenCamera; onPick: (id: string) => void; onClose: () => void }) {
  const info = homeCamera(camera.id);
  const videoRef = React.useRef<HTMLVideoElement | null>(null);
  const video = useCameraStream(true, videoRef, camera.id);
  const [now, setNow] = React.useState(() => Date.now());
  const [full, setFull] = React.useState(false);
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
    if (!full) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setFull(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [full]);
  if (!info) return null;
  const left = viewLeft(camera.openedAt, now);
  return (
    <section
      aria-label={`Camera ${info.label}, live`}
      data-aod-pass
      className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[24px] bg-[var(--doorbell-stage)] text-fixed-white shadow-[0_18px_40px_-22px_rgba(20,24,33,0.8)]"
    >
      <div className={cn("relative overflow-hidden bg-black", full ? "fixed inset-0 z-[900]" : "aspect-[4/3] w-full shrink-0")}>
        <video ref={videoRef} autoPlay muted playsInline className={cn("absolute inset-0 size-full", full ? "object-contain" : "object-cover")} />
        {video !== "live" ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center">
            {video === "loading" ? (
              <>
                <span className="size-10 animate-spin rounded-full border-4 border-fixed-white/20 border-t-fixed-white" aria-hidden />
                <p className="text-base font-semibold text-fixed-white/80">Beeld van {info.label.toLowerCase()} laden…</p>
              </>
            ) : (
              <>
                <p className="text-xl font-extrabold">Geen beeld beschikbaar</p>
                <p className="text-sm text-fixed-white/75">Probeer een andere camera of kijk in de Google Home-app.</p>
              </>
            )}
          </div>
        ) : (
          <span className="absolute left-3.5 top-3.5 inline-flex h-[30px] items-center gap-2 rounded-pill bg-black/55 px-3 text-xs font-extrabold tracking-[0.06em]">
            <span className="doorbell-live size-2 rounded-full bg-[var(--doorbell-live)]" aria-hidden />
            LIVE
          </span>
        )}
        <button
          type="button"
          onClick={() => setFull((f) => !f)}
          aria-label={full ? "Kleiner" : "Volledig scherm"}
          className={cn(
            "absolute flex items-center justify-center rounded-full bg-black/55 text-fixed-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-fixed-white",
            full ? "bottom-7 right-7 size-16" : "bottom-3 right-3 size-11",
          )}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden className={full ? "size-7" : "size-5"}>
            {full ? <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" /> : <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />}
          </svg>
        </button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col justify-end gap-3 px-3 pb-3 pt-4">
        <div className="flex items-center gap-2.5 pl-1">
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="text-[22px] font-extrabold leading-tight">{info.label}</span>
            <span className="text-[12.5px] font-semibold tabular-nums text-fixed-white/70">Weer en eten terug over {left}</span>
          </span>
          <button
            type="button"
            onClick={onClose}
            className="h-11 shrink-0 rounded-pill bg-fixed-white/[0.18] px-4 text-sm font-bold text-fixed-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fixed-white"
          >
            Sluiten
          </button>
        </div>
        <CameraLane selected={camera.id} onPick={onPick} />
      </div>
    </section>
  );
}
