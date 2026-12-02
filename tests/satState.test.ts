import { describe, expect, it } from "vitest";
import { classStats, SCL } from "../src/satState";

describe("Aktuelles Satellitenbild – Szenenwahl", () => {
  it("zählt wolkenfreie Pixel (Wolken/Schatten/keine Daten raus)", () => {
    const scl = [SCL.NODATA, SCL.CLOUD_HIGH, SCL.SHADOW, SCL.SNOW, SCL.SNOW, SCL.WATER, SCL.VEG, SCL.SOIL];
    const s = classStats(scl);
    expect(s.valid).toBe(7);
    expect(s.clear).toBeCloseTo(5 / 7);
    expect(classStats(scl, [0, 0, 0, 1, 0, 0, 0, 0]).clear).toBe(1);
  });
});
