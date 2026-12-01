"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";
import { CAMERA_VIEW_MS, HOME_CAMERAS, homeCamera, viewLeft } from "@/lib/cameras";
import { useCameraStream } from "@/components/use_camera_stream";
import { wakeScreen } from "@/components/doorbell_overlay";

/**
 * Camera's op het dashboard, canvas «Camera's op het dashboard» C · Derde rij links
 * (https://claude.ai/artifact/Br6d1SfDvhcqB2xnVGahjA): onderaan de linkerkolom een lage rij met de camera's
 * (horizontaal scrollbaar). Een tik opent het live beeld meteen over het hele scherm (zoals het deurbelscherm), met
 * dezelfde rij onderaan om te wisselen; na 3 min of met ✕ sluit het. Pas op aanvraag, nooit vooraf (bridge ≥ 1.41.0).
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

function CameraLane({ selected, onPick, large = false }: { selected: string | null; onPick: (id: string) => void; large?: boolean }) {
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
      className={cn(
        "flex snap-x snap-mandatory overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
        large ? "gap-2.5" : "-mx-3 gap-1.5 scroll-px-3 px-3",
      )}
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
              large ? "h-14 shrink-0 snap-start rounded-pill px-[22px] text-[17px] font-bold transition-colors" : "h-[52px] min-w-[92px] shrink-0 snap-start rounded-[14px] px-4 text-[13.5px] font-bold transition-colors",
              "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fixed-white",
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

/** Open: het live beeld over het hele scherm (4:3, volledig zichtbaar), de rij onderaan om te wisselen. */
export function DashboardCameraLive({ camera, onPick, onClose }: { camera: OpenCamera; onPick: (id: string) => void; onClose: () => void }) {
  const info = homeCamera(camera.id);
  const videoRef = React.useRef<HTMLVideoElement | null>(null);
  const video = useCameraStream(true, videoRef, camera.id);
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

      {video !== "live" ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center">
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
          <p className="mt-1 text-base font-semibold tabular-nums text-fixed-white/80">Live · sluit vanzelf over {viewLeft(camera.openedAt, now)}</p>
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
          <CameraLane selected={camera.id} onPick={onPick} large />
        </div>
      </div>
    </section>,
    document.body,
  );
}
