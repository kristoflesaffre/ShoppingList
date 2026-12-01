"use client";

import * as React from "react";
import { db } from "@/lib/db";

export type CameraStreamState = "loading" | "live" | "failed";

/**
 * Eén WebRTC-stroom van een Nest-camera naar deze tablet zolang `open` waar is (deurbelscherm en camerarij op het
 * dashboard). De handdruk loopt via /api/doorbell/stream → de Pi → Home Assistant (`src/lib/server/doorbell.ts`);
 * het beeld zelf komt rechtstreeks van Google. Zonder `camera`: de deurbel na een belbeurt. Een andere camera of
 * sluiten stopt de stroom meteen.
 */
export function useCameraStream(
  open: boolean,
  videoRef: React.MutableRefObject<HTMLVideoElement | null>,
  camera?: string,
): CameraStreamState {
  const { user } = db.useAuth();
  const token = (user as { refresh_token?: string } | null | undefined)?.refresh_token ?? null;
  const [state, setState] = React.useState<CameraStreamState>("loading");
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
          body: JSON.stringify(camera ? { sdp: pc.localDescription?.sdp, camera } : { sdp: pc.localDescription?.sdp }),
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
  }, [open, token, videoRef, camera]);
  React.useEffect(() => {
    const v = videoRef.current;
    if (!v || !open) return;
    const live = () => setState("live");
    v.addEventListener("playing", live);
    return () => v.removeEventListener("playing", live);
  }, [open, videoRef]);
  return state;
}
