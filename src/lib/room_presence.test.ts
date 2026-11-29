import { describe, expect, it } from "vitest";
import { parsePresence, presenceScreen, PRESENCE_BLACK_AFTER_MS, PRESENCE_STALE_MS } from "./room_presence";
import { parsePlayback } from "./cinema-companion";

const now = 1_800_000_000_000;
const row = (present: boolean | null, since: number | null, at = now) => ({ kind: "presence", room: "keuken", present, since, at });

describe("room presence", () => {
  it("someone in the kitchen = bright", () => {
    expect(presenceScreen(parsePresence(row(true, now - 5_000), "keuken"), now)).toBe("bright");
  });
  it("nobody = always-on, after 8 hours black", () => {
    expect(presenceScreen(parsePresence(row(false, now - 60_000), "keuken"), now)).toBe("aod");
    expect(presenceScreen(parsePresence(row(false, now - PRESENCE_BLACK_AFTER_MS + 1), "keuken"), now)).toBe("aod");
    expect(presenceScreen(parsePresence(row(false, now - PRESENCE_BLACK_AFTER_MS), "keuken"), now)).toBe("black");
  });
  it("falls back to the touch timer without fresh, usable data", () => {
    expect(presenceScreen(null, now)).toBeNull();
    expect(presenceScreen(parsePresence(row(null, null), "keuken"), now)).toBeNull();
    expect(presenceScreen(parsePresence(row(true, now, now - PRESENCE_STALE_MS - 1), "keuken"), now)).toBeNull();
  });
  it("absent without a since stays always-on, never black", () => {
    expect(presenceScreen(parsePresence(row(false, null), "keuken"), now)).toBe("aod");
  });
  it("only reads presence rows of its own room", () => {
    expect(parsePresence(row(true, now), "bureau")).toBeNull();
    expect(parsePresence({ sessionId: "abcdefgh", state: "playing" }, "keuken")).toBeNull();
    expect(parsePresence(null, "keuken")).toBeNull();
  });
  it("a presence row is never mistaken for projector playback", () => {
    expect(parsePlayback(row(true, now))).toBeNull();
  });
});
