import { describe, expect, it } from "vitest";
import { snapEndsToRiver } from "../src/route";
import type { LngLat } from "../src/geo";

// Fluss „Sjoa“ von West nach Ost bei 61,70° N; Seitenbach „Bekk“ von Norden herab
const river: LngLat[] = Array.from({ length: 21 }, (_, i) => [9.40 + i * 0.01, 61.70]);
const creek: LngLat[] = [[9.45, 61.72], [9.45, 61.71], [9.45, 61.70]];
const ways = [{ name: "Sjoa", kind: "river", coords: river }, { name: "Bekk", kind: "stream", coords: creek }];

describe("Ein-/Ausstieg neben dem Fluss", () => {
  it("setzt einen Klick neben jedem Gewässer auf den Hauptfluss und meldet den Abstand", () => {
    const r = snapEndsToRiver([9.43, 61.709], [9.55, 61.7001], ways); // ~1 km nördlich, Ausstieg auf dem Fluss
    expect(r.adjusted).toHaveLength(1);
    expect(r.adjusted[0]).toMatchObject({ end: "Einstieg", river: "Sjoa" });
    expect(r.adjusted[0].m).toBeGreaterThan(900);
    expect(r.putIn[1]).toBeCloseTo(61.70, 4);
    expect(r.takeOut).toEqual([9.55, 61.7001]);
  });

  it("Klick direkt auf einen Bach bleibt (Bach-Befahrung)", () => {
    const r = snapEndsToRiver([9.4501, 61.715], [9.55, 61.70], ways);
    expect(r.adjusted).toHaveLength(0);
    expect(r.putIn).toEqual([9.4501, 61.715]);
  });

  it("ohne Fluss in der Nähe nur ein Hinweis", () => {
    const r = snapEndsToRiver([9.0, 61.5], [9.01, 61.5], ways);
    expect(r.adjusted).toHaveLength(0);
    expect(r.offWater.map((x) => x.end)).toEqual(["Einstieg", "Ausstieg"]);
  });

  it("ohne gemeinsamen Hauptfluss: jedes Ende einzeln auf den nächsten Fluss (Soča/Isar 12/2026)", () => {
    const r = snapEndsToRiver([9.41, 61.709], [9.452, 61.73], ways); // Ausstieg 3 km vom Fluss, 1,1 km vom Bach; Einstieg 2 km vom Bach
    expect(r.adjusted.map((a) => [a.end, a.river])).toEqual([["Einstieg", "Sjoa"], ["Ausstieg", "Bekk"]]);
    expect(r.putIn[1]).toBeCloseTo(61.70, 4);
    expect(r.takeOut[0]).toBeCloseTo(9.45, 4);
    expect(r.offWater).toHaveLength(0);
  });
});
