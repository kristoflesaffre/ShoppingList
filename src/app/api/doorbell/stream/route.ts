import { NextRequest, NextResponse } from "next/server";
import { verifiedUserId } from "@/lib/server/google-connection-store";
import { googleRequestOrigin } from "@/lib/google-dashboard-auth";
import { readBoundedText } from "@/lib/server/read-bounded-text";
import { doorbellAnswer, validOffer } from "@/lib/server/doorbell";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const reply = (data: unknown, status = 200) => NextResponse.json(data, { status, headers: { "Cache-Control": "no-store, private" } });
const KNOWN: Record<string, number> = { "no-ring": 409, "bridge-unavailable": 503, "camera-unavailable": 502, "answer-timeout": 504, "not-configured": 503 };

/** «Er wordt aangebeld»: WebRTC-offer van een tablet → antwoord van de deurbelcamera (via de Pi en Home Assistant). */
export async function POST(request: NextRequest) {
  if (request.headers.get("origin") !== googleRequestOrigin(request)) return reply({ error: "invalid-origin" }, 403);
  const owner = await verifiedUserId(request);
  if (!owner) return reply({ error: "not-signed-in" }, 401);
  try {
    const body = JSON.parse(await readBoundedText(request.body, 40_000));
    if (!validOffer(body?.sdp)) return reply({ error: "invalid-request" }, 400);
    return reply({ sdp: await doorbellAnswer(owner, body.sdp) });
  } catch (e) {
    const code = e instanceof Error && e.message in KNOWN ? e.message : "doorbell-unavailable";
    if (!(code in KNOWN)) console.error("Doorbell stream failed:", e instanceof Error ? `${e.name}: ${e.message}` : String(e));
    return reply({ error: code }, KNOWN[code] ?? 503);
  }
}
