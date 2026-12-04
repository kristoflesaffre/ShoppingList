import { NextRequest, NextResponse } from "next/server";
import { verifiedUserId } from "@/lib/server/google-connection-store";
import { googleRequestOrigin } from "@/lib/google-dashboard-auth";
import { readBoundedText } from "@/lib/server/read-bounded-text";
import { cameraMove } from "@/lib/server/doorbell";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const reply = (data: unknown, status = 200) => NextResponse.json(data, { status, headers: { "Cache-Control": "no-store, private" } });
const KNOWN: Record<string, number> = { "unknown-camera": 400, "invalid-move": 400, "bridge-unavailable": 503, "not-configured": 503 };

/** Een veeg op het live camerabeeld van het dashboard → de draaibare camera één stap draaien (via de Pi). */
export async function POST(request: NextRequest) {
  if (request.headers.get("origin") !== googleRequestOrigin(request)) return reply({ error: "invalid-origin" }, 403);
  const owner = await verifiedUserId(request);
  if (!owner) return reply({ error: "not-signed-in" }, 401);
  try {
    const body = JSON.parse(await readBoundedText(request.body, 1_000));
    await cameraMove(owner, body?.camera, body?.direction);
    return reply({ ok: true });
  } catch (e) {
    const code = e instanceof Error && e.message in KNOWN ? e.message : "move-unavailable";
    if (!(code in KNOWN)) console.error("Camera move failed:", e instanceof Error ? `${e.name}: ${e.message}` : String(e));
    return reply({ error: code }, KNOWN[code] ?? 503);
  }
}
