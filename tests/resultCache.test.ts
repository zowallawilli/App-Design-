import { describe, expect, it } from "vitest";
import { cacheKey } from "../src/resultCache";
import type { LngLat } from "../src/geo";

describe("Ergebnis-Zwischenspeicher", () => {
  it("Schlüssel bleibt gleich, wenn die Linie beim Speichern auf ~1 m gerundet wird", () => {
    const line: LngLat[] = Array.from({ length: 501 }, (_, i) => [10.4912345678 + i * 0.000137, 47.1176543 + Math.sin(i / 20) * 0.0004]);
    const r5 = line.map((p) => [Math.round(p[0] * 1e5) / 1e5, Math.round(p[1] * 1e5) / 1e5] as LngLat);
    const set = { segmentLength: 500, dem: "auto" };
    expect(cacheKey(r5, set)).toBe(cacheKey(line, set));
    expect(cacheKey(line, { ...set, segmentLength: 250 })).not.toBe(cacheKey(line, set));
    expect(cacheKey(line.slice(0, 400), set)).not.toBe(cacheKey(line, set));
  });
});
