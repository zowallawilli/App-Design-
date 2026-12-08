import { describe, expect, it } from "vitest";
import { checkOffRiver, offRiverText } from "../src/offRiver";
import { offWaterStretches } from "../src/route";
import { withTimeout } from "../src/net";
import type { LngLat } from "../src/geo";
import { cumulative } from "../src/geo";

// Fluss von West nach Ost bei 47,90° N
const river: LngLat[] = Array.from({ length: 41 }, (_, i) => [11.40 + i * 0.001, 47.90]);
const ways = [{ name: "Isar", kind: "river", coords: river }];
const profileOf = (line: LngLat[], z: (i: number) => number) => {
  const cum = cumulative(line);
  return line.map((p, i) => ({ p, d: cum[i], z: z(i) }));
};

describe("Linie verlässt den Fluss", () => {
  it("Linie auf dem Fluss (auch mit Wasserfall) ist unauffällig", () => {
    const prof = profileOf(river, (i) => (i < 20 ? 600 : 560)); // 40-m-Stufe mitten im Fluss
    expect(checkOffRiver(prof, ways)).toBeNull();
  });

  it("meldet ein Teilstück quer über Land mit Gefälle und ein Ende neben dem Wasser", () => {
    // 1 km nach Norden über die Terrasse, dann auf dem Fluss
    const land: LngLat[] = Array.from({ length: 10 }, (_, i) => [11.40, 47.909 - i * 0.001]);
    const line = [...land, ...river.slice(1)];
    const prof = profileOf(line, (i) => (i < 10 ? 700 - i * 12 : 590));
    const o = checkOffRiver(prof, ways)!;
    expect(o).not.toBeNull();
    expect(o.stretches).toHaveLength(1);
    expect(o.stretches[0].d0).toBe(0);
    expect(o.stretches[0].grad).toBeGreaterThan(80);
    expect(o.ends.map((e) => e.end)).toEqual(["Einstieg"]);
    expect(offRiverText(o)).toMatch(/verlässt vermutlich den Fluss.*Einstieg liegt \d+ m/);
  });

  it("ohne Gewässer in der Gegend keine Aussage", () => {
    expect(offWaterStretches([[0, 0], [0.01, 0]], ways)).toEqual([]);
  });
});

describe("Zeitlimit", () => {
  it("liefert nach Ablauf den Ersatzwert, sonst das Ergebnis", async () => {
    expect(await withTimeout(new Promise(() => {}), 20, "zu spät")).toBe("zu spät");
    expect(await withTimeout(Promise.resolve(5), 1000, 0)).toBe(5);
    expect(await withTimeout(Promise.reject(new Error("x")), 1000, -1)).toBe(-1);
  });
});
