import { describe, expect, it } from "vitest";
import { CAMERA_VIEW_MS, HOME_CAMERAS, homeCamera, viewLeft } from "./cameras";

describe("cameras", () => {
  it("only knows the home cameras, with ids the Pi accepts", () => {
    expect(homeCamera("achtertuin_camera_puddy")?.label).toBe("Puddy");
    expect(homeCamera("camera.voordeur_voordeur")).toBeNull();
    expect(homeCamera(undefined)).toBeNull();
    for (const c of HOME_CAMERAS) expect(c.id).toMatch(/^[a-z0-9_]{1,64}$/);
  });

  it("counts down the view", () => {
    expect(viewLeft(0, 0)).toBe("3:00");
    expect(viewLeft(0, 19_100)).toBe("2:41");
    expect(viewLeft(0, CAMERA_VIEW_MS + 5_000)).toBe("0:00");
  });
});
