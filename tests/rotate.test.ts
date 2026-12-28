import { describe, expect, it } from "vitest";
import { wheelToDeg, WHEEL_DEG_PER_PX } from "../src/ui/rotate";

describe("Alt + Scrollen dreht die Karte", () => {
  it("rechnet Pixel, Zeilen und die stärkere Achse um", () => {
    expect(wheelToDeg({ deltaX: 0, deltaY: 100, deltaMode: 0 })).toBeCloseTo(100 * WHEEL_DEG_PER_PX);
    expect(wheelToDeg({ deltaX: 0, deltaY: -3, deltaMode: 1 })).toBeCloseTo(-48 * WHEEL_DEG_PER_PX);
    expect(wheelToDeg({ deltaX: 40, deltaY: 5, deltaMode: 0 })).toBeCloseTo(40 * WHEEL_DEG_PER_PX); // Trackpad seitlich
  });
});
