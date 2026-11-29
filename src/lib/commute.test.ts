import { describe, expect, it } from "vitest";
import { commuteMinutesLeft, commuteProgress, parseCommute, visibleCommute } from "./commute";

const T = 1_795_000_000_000;
const onTheWay = { kind: "commute", person: "kristof", state: "onderweg", from: "KBC Leuven", departedAt: T, eta: T + 40 * 60_000, minutes: 40, at: T };

describe("commute", () => {
  it("parses only commute rows for that person", () => {
    expect(parseCommute(onTheWay, "kristof")?.eta).toBe(T + 40 * 60_000);
    expect(parseCommute({ ...onTheWay, person: "chloe" }, "kristof")).toBeNull();
    expect(parseCommute({ kind: "presence", room: "keuken", at: T }, "kristof")).toBeNull();
    expect(parseCommute({ ...onTheWay, state: "weg" }, "kristof")).toBeNull();
  });

  it("shows on the way until well after the eta, home for 20 minutes", () => {
    const c = parseCommute(onTheWay, "kristof")!;
    expect(visibleCommute(c, T + 10 * 60_000)).not.toBeNull();
    expect(visibleCommute(c, T + 84 * 60_000)).not.toBeNull();
    expect(visibleCommute(c, T + 86 * 60_000)).toBeNull();
    const home = parseCommute({ ...onTheWay, state: "thuis", at: T + 41 * 60_000 }, "kristof")!;
    expect(visibleCommute(home, T + 60 * 60_000)).not.toBeNull();
    expect(visibleCommute(home, T + 62 * 60_000)).toBeNull();
    expect(visibleCommute(parseCommute({ ...onTheWay, state: "uit" }, "kristof"), T)).toBeNull();
  });

  it("progress and minutes left follow the clock", () => {
    const c = parseCommute(onTheWay, "kristof")!;
    expect(commuteProgress(c, T + 20 * 60_000)).toBeCloseTo(0.5);
    expect(commuteMinutesLeft(c, T + 20 * 60_000 + 1)).toBe(20);
    expect(commuteMinutesLeft(c, T + 50 * 60_000)).toBe(0);
  });
});
