import { describe, expect, it } from "vitest";
import { CAMERA_VIEW_MS, HOME_CAMERAS, homeCamera, swipeMove, viewLeft } from "./cameras";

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

  it("turns a swipe into one camera step, like dragging the picture", () => {
    expect(swipeMove(-120, 10)).toBe("right");
    expect(swipeMove(120, -30)).toBe("left");
    expect(swipeMove(20, -90)).toBe("down");
    expect(swipeMove(-10, 90)).toBe("up");
    expect(swipeMove(30, -20)).toBeNull();
    expect(swipeMove(Number.NaN, 200)).toBeNull();
    expect(HOME_CAMERAS.filter((c) => c.ptz).map((c) => c.id)).toEqual(["cam_pt2_mainstream"]);
  });
});
