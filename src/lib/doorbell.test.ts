import { describe, expect, it } from "vitest";
import { cameraLabel, parseDoorbell, secondsLeft, visibleDoorbell } from "./doorbell";

describe("doorbell", () => {
  it("reads only doorbell records", () => {
    expect(parseDoorbell({ kind: "doorbell", camera: "voordeur_voordeur", at: 1000 })).toEqual({ camera: "voordeur_voordeur", at: 1000 });
    expect(parseDoorbell({ kind: "commute", at: 1000 })).toBeNull();
    expect(parseDoorbell({ kind: "doorbell" })).toBeNull();
    expect(parseDoorbell(null)).toBeNull();
  });

  it("shows a ring for 60 s unless dismissed on this device", () => {
    const ring = { camera: "voordeur", at: 100_000 };
    expect(visibleDoorbell(ring, 100_000 + 59_000, null)).toBe(ring);
    expect(visibleDoorbell(ring, 100_000 + 61_000, null)).toBeNull();
    expect(visibleDoorbell(ring, 100_000 + 5_000, 100_000)).toBeNull();
    expect(visibleDoorbell({ ...ring, at: 200_000 }, 205_000, 100_000)).not.toBeNull();
    expect(visibleDoorbell(ring, 95_000, null)).toBe(ring);
  });

  it("counts down and names the camera", () => {
    expect(secondsLeft({ camera: "voordeur", at: 0 }, 8_200)).toBe(52);
    expect(secondsLeft({ camera: "voordeur", at: 0 }, 90_000)).toBe(0);
    expect(cameraLabel("voordeur_voordeur")).toBe("Voordeur");
  });
});
