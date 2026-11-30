"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { db } from "@/lib/db";
import { hhmm } from "@/lib/commute";
import { DOORBELL_SHOW_MS, cameraLabel, parseDoorbell, secondsLeft, visibleDoorbell, type Doorbell } from "@/lib/doorbell";

/**
 * «Er wordt aangebeld», canvas «Er wordt aangebeld» A · Volledig scherm (https://claude.ai/artifact/MtRvx5yjs1mihCoBsU4cTr):
 * het live beeld van de deurbel (4:3, 1600 × 1200) vult de hele tablet; bovenaan een geel schuddend belletje met
 * «Er wordt aangebeld · Voordeur 20:15» en een sluitknop, links onder «LIVE», rechts onder een aftelring. Na 60 s sluit
 * het vanzelf; een tik op ✕ sluit het op dit toestel. Enkel op tablets in dashboardstand (`enabled`).
 *
 * Het beeld: WebRTC rechtstreeks van Google naar de tablet. De handdruk loopt via /api/doorbell/stream → de Pi →
 * Home Assistant (zie `src/lib/server/doorbell.ts`). Pas na de belbeurt, nooit vooraf; elke tablet sluit zijn stroom bij
 * het sluiten van het scherm.
 */

const DISMISS_KEY = "doorbell-dismissed-at";

function readDismissed(): number | null {
  try {
    const v = Number(window.sessionStorage.getItem(DISMISS_KEY));
    return Number.isFinite(v) && v > 0 ? v : null;
  } catch {
    return null;
  }
}

function useDoorbell(enabled: boolean): { ring: Doorbell | null; now: number; dismiss: () => void } {
  const { user } = db.useAuth();
  const q = db.useQuery(enabled && user ? { cinemaPlayback: { $: { where: { ownerId: user.id } } } } : null);
  const latest =
    (q.data?.cinemaPlayback ?? [])
      .map((r) => parseDoorbell(r.payload))
      .filter((d): d is Doorbell => !!d)
      .sort((a, b) => b.at - a.at)[0] ?? null;
  const [now, setNow] = React.useState(() => Date.now());
  const [dismissedAt, setDismissedAt] = React.useState<number | null>(null);
  React.useEffect(() => setDismissedAt(readDismissed()), []);
  const ring = visibleDoorbell(latest, now, dismissedAt);
  // Elke seconde zolang er een belbeurt van de laatste minuut is (aftelling en vanzelf sluiten), anders niets.
  const fresh = latest !== null && Date.now() - latest.at < DOORBELL_SHOW_MS + 2000;
  React.useEffect(() => {
    if (!fresh) return;
    setNow(Date.now());
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [fresh, latest?.at]);
  const dismiss = React.useCallback(() => {
    if (!latest) return;
    setDismissedAt(latest.at);
    try { window.sessionStorage.setItem(DISMISS_KEY, String(latest.at)); } catch { /* privémodus */ }
  }, [latest]);
  return { ring, now, dismiss };
}

type VideoState = "loading" | "live" | "failed";

/** Eén WebRTC-stroom zolang het scherm open is (een nieuwe belbeurt tijdens het kijken houdt dezelfde stroom). */
function useDoorbellVideo(open: boolean, videoRef: React.MutableRefObject<HTMLVideoElement | null>): VideoState {
  const { user } = db.useAuth();
  const token = (user as { refresh_token?: string } | null | undefined)?.refresh_token ?? null;
  const [state, setState] = React.useState<VideoState>("loading");
  React.useEffect(() => {
    if (!open || !token) return;
    let stopped = false;
    setState("loading");
    const pc = new RTCPeerConnection();
    // Google's camera wil audio, video en een datakanaal in die volgorde (zoals de Home Assistant-app doet).
    pc.addTransceiver("audio", { direction: "recvonly" });
    pc.addTransceiver("video", { direction: "recvonly" });
    pc.createDataChannel("dataSendChannel");
    const stream = new MediaStream();
    pc.ontrack = (e) => {
      stream.addTrack(e.track);
      const v = videoRef.current;
      if (v && v.srcObject !== stream) v.srcObject = stream;
    };
    pc.onconnectionstatechange = () => {
      if (!stopped && (pc.connectionState === "failed" || pc.connectionState === "closed")) setState("failed");
    };
    (async () => {
      try {
        await pc.setLocalDescription(await pc.createOffer());
        const res = await fetch("/api/doorbell/stream", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({ sdp: pc.localDescription?.sdp }),
        });
        const data = (await res.json().catch(() => null)) as { sdp?: string } | null;
        if (stopped) return;
        if (!res.ok || !data?.sdp) throw new Error("no-answer");
        await pc.setRemoteDescription({ type: "answer", sdp: data.sdp });
      } catch {
        if (!stopped) setState("failed");
      }
    })();
    const shown = videoRef.current;
    return () => {
      stopped = true;
      pc.close();
      stream.getTracks().forEach((t) => t.stop());
      if (shown) shown.srcObject = null;
    };
  }, [open, token, videoRef]);
  React.useEffect(() => {
    const v = videoRef.current;
    if (!v || !open) return;
    const live = () => setState("live");
    v.addEventListener("playing", live);
    return () => v.removeEventListener("playing", live);
  }, [open, videoRef]);
  return state;
}

/** Maakt een dimmend of zwart always-on-scherm wakker (zelfde weg als een tik; `use_always_on.ts`). */
function wakeScreen() {
  window.dispatchEvent(new Event("pointerdown"));
}

function BellGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden className={className}>
      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
    </svg>
  );
}

function CountdownRing({ seconds }: { seconds: number }) {
  const r = 32;
  const c = 2 * Math.PI * r;
  const left = seconds / (DOORBELL_SHOW_MS / 1000);
  return (
    <span className="relative flex size-[76px] items-center justify-center rounded-full bg-black/55" aria-hidden>
      <svg viewBox="0 0 76 76" className="absolute inset-0 size-full -rotate-90">
        <circle cx="38" cy="38" r={r} fill="none" stroke="rgba(255,255,255,.18)" strokeWidth="5" />
        <circle
          cx="38"
          cy="38"
          r={r}
          fill="none"
          stroke="var(--doorbell-accent)"
          strokeWidth="5"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - left)}
          className="transition-[stroke-dashoffset] duration-1000 ease-linear"
        />
      </svg>
      <span className="relative text-xl font-extrabold tabular-nums text-fixed-white">{seconds}</span>
    </span>
  );
}

export function DoorbellOverlay({ enabled }: { enabled: boolean }) {
  const { ring, now, dismiss } = useDoorbell(enabled);
  const open = enabled && ring !== null;
  const videoRef = React.useRef<HTMLVideoElement | null>(null);
  const video = useDoorbellVideo(open, videoRef);
  const [mounted, setMounted] = React.useState(false);
  React.useEffect(() => setMounted(true), []);
  React.useEffect(() => {
    if (open) wakeScreen();
  }, [open, ring?.at]);
  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && dismiss();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, dismiss]);
  if (!open || !ring || !mounted) return null;
  return createPortal(
    <DoorbellOverlayView ring={ring} seconds={secondsLeft(ring, now)} video={video} videoRef={videoRef} onClose={dismiss} />,
    document.body,
  );
}

export function DoorbellOverlayView({
  ring,
  seconds,
  video,
  videoRef,
  onClose,
}: {
  ring: Doorbell;
  seconds: number;
  video: VideoState;
  videoRef: React.MutableRefObject<HTMLVideoElement | null>;
  onClose: () => void;
}) {
  const place = cameraLabel(ring.camera);
  return (
    <section
      role="dialog"
      aria-modal="true"
      aria-label={`Er wordt aangebeld aan de ${place.toLowerCase()} om ${hhmm(ring.at)}`}
      data-aod-pass
      className="fixed inset-0 z-[1000] overflow-hidden bg-[var(--doorbell-stage)] font-sans text-fixed-white"
    >
      <video ref={videoRef} autoPlay muted playsInline className="absolute inset-0 size-full object-cover" />

      {video !== "live" ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-center">
          {video === "loading" ? (
            <>
              <span className="size-12 animate-spin rounded-full border-4 border-fixed-white/20 border-t-fixed-white" aria-hidden />
              <p className="text-lg font-semibold text-fixed-white/80">Beeld van de {place.toLowerCase()} laden…</p>
            </>
          ) : (
            <>
              <p className="text-2xl font-extrabold">Geen beeld beschikbaar</p>
              <p className="max-w-sm text-base text-fixed-white/75">Kijk op de Hub Max of in de Google Home-app.</p>
            </>
          )}
        </div>
      ) : null}

      <header className="absolute inset-x-0 top-0 flex items-start gap-[18px] bg-gradient-to-b from-[rgba(10,12,18,.78)] to-transparent px-7 pb-[60px] pt-7">
        <span className="doorbell-bell flex size-16 shrink-0 items-center justify-center rounded-full bg-[var(--doorbell-accent)] text-[var(--doorbell-ink)]">
          <BellGlyph className="size-8" />
        </span>
        <div className="min-w-0 flex-1">
          <h1 className="mt-0.5 text-4xl font-extrabold leading-tight tracking-[-0.02em]">Er wordt aangebeld</h1>
          <p className="mt-1 text-base font-semibold text-fixed-white/80">
            {place} · {hhmm(ring.at)}
          </p>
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

      {video === "live" ? (
        <span className="absolute bottom-7 left-7 inline-flex h-8 items-center gap-2 rounded-full bg-black/55 px-3.5 text-[13px] font-extrabold tracking-[0.06em]">
          <span className="doorbell-live size-2 rounded-full bg-[var(--doorbell-live)]" aria-hidden />
          LIVE
        </span>
      ) : null}

      <span className="absolute bottom-7 right-7">
        <CountdownRing seconds={seconds} />
        <span className="sr-only">Sluit vanzelf over {seconds} seconden</span>
      </span>
    </section>
  );
}
