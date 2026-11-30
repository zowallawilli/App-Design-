import { describe, expect, it } from "vitest";
import { CAMP, campCells, campFeatures, components, distanceTransform, openSquare, splitLine, type CampLayers } from "../src/camp";
import { lngLatToPixel } from "../src/dem";
import type { Grid } from "../src/flow";
import { pixelToLngLat } from "../src/flow";
import type { LngLat } from "../src/geo";

// Raster z14 bei 47° N (~6,5 m je Zelle), 120 × 120 Zellen, eben auf 500 m
function flat(): Grid {
  const z = 14;
  const [px, py] = lngLatToPixel([11, 47], z);
  const w = 120, h = 120;
  return { z, x0: Math.floor(px), y0: Math.floor(py), w, h, elev: new Float32Array(w * h).fill(500) };
}
const ll = (g: Grid, x: number, y: number): LngLat => pixelToLngLat(g.x0 + x, g.y0 + y, g.z);
const none = (): CampLayers => ({ water: [], rivers: [], streams: [], wetland: [], wood: [], built: [], roads: [] });
/** Fluss waagrecht in Zeile 60 */
const river = (g: Grid) => [ll(g, 0, 60.5), ll(g, 120, 60.5)];
const rect = (g: Grid, x0: number, y0: number, x1: number, y1: number) => [ll(g, x0, y0), ll(g, x1, y0), ll(g, x1, y1), ll(g, x0, y1), ll(g, x0, y0)];

describe("Hilfsfunktionen", () => {
  it("Abstandstransformation: euklidisch zur nächsten Quelle", () => {
    const m = new Uint8Array(100);
    m[0] = 1;
    const { dist, src } = distanceTransform(10, 10, m);
    expect(dist[9 * 10 + 9]).toBeCloseTo(Math.hypot(9, 9), 3);
    expect(src[55]).toBe(0);
  });
  it("Öffnen entfernt schmale Streifen, behält Quadrate", () => {
    const m = new Uint8Array(20 * 20);
    for (let x = 0; x < 20; x++) m[2 * 20 + x] = 1; // 1 Zelle breiter Streifen
    for (let y = 10; y < 14; y++) for (let x = 10; x < 14; x++) m[y * 20 + x] = 1; // 4 × 4
    const o = openSquare(20, 20, m, 3);
    expect(o[2 * 20 + 5]).toBe(0);
    expect([...o].filter(Boolean).length).toBe(16);
    expect(components(20, 20, o).size).toEqual([16]);
  });
  it("Linie in Teilstücke ≤ km", () => {
    const line: LngLat[] = Array.from({ length: 101 }, (_, i) => [11 + i * 0.001, 47]); // ~7,6 km
    const parts = splitLine(line, 3);
    expect(parts.length).toBe(3);
    expect(parts[0][parts[0].length - 1]).toEqual(parts[1][0]);
  });
});

describe("Zeltplatz-Filter", () => {
  it("ebene Ufer bis 100 m sind geeignet, Wasser und weiter weg nicht", () => {
    const g = flat();
    const L = none();
    L.rivers = [river(g)];
    const c = campCells(g, L, [river(g)], null, true, [[500, 500]]);
    const at = (x: number, y: number) => c.ok[y * g.w + x];
    expect(at(60, 60)).toBe(0); // im Fluss
    expect(at(60, 70)).toBeGreaterThan(0); // ~65 m vom Fluss
    expect(at(60, 80)).toBe(0); // ~130 m – zu weit
    // eben auf Höhe des Wassers → „knapp über dem Wasser“
    expect(at(60, 70)).toBe(2);
  });
  it("Fläche erhöht über dem Fluss: geeignet, nicht „knapp“", () => {
    const g = flat();
    for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) if (y >= 66 || y <= 54) g.elev[y * g.w + x] = 505; // Terrasse 5 m
    const L = none();
    L.rivers = [river(g)];
    const c = campCells(g, L, [river(g)], null, true, [[500, 500]]);
    expect(c.ok[72 * g.w + 60]).toBe(1);
    expect(c.hAbove[72 * g.w + 60]).toBeGreaterThan(CAMP.lowM);
  });
  it("Wald, Sumpf, Hang, Gebäude und Straßen sind ausgeschlossen", () => {
    const g = flat();
    // Südufer: Hang 20 %
    const cell = 6.5;
    for (let y = 61; y < g.h; y++) for (let x = 0; x < g.w; x++) g.elev[y * g.w + x] = 500 + (y - 61) * cell * 0.2;
    const L = none();
    L.rivers = [river(g)];
    L.wood = [rect(g, 0, 40, 40, 60)];
    L.wetland = [rect(g, 40, 40, 80, 60)];
    L.built = [rect(g, 100, 50, 102, 52)]; // Haus
    L.roads = [[ll(g, 0, 45), ll(g, 120, 45)]];
    const c = campCells(g, L, [river(g)], null, true, [[500, 500]]);
    const ok = (x0: number, x1: number, y0: number, y1: number) => { let n = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) n += c.ok[y * g.w + x] ? 1 : 0; return n; };
    expect(ok(0, 120, 61, 120)).toBe(0); // Hang
    expect(ok(0, 40, 40, 60)).toBe(0); // Wald
    expect(ok(40, 80, 40, 60)).toBe(0); // Sumpf
    expect(ok(96, 107, 47, 57)).toBe(0); // Umkreis Haus (< 50 m)
    expect(ok(80, 95, 41, 49)).toBe(0); // < 30 m an der Straße
    expect(ok(82, 90, 52, 59)).toBeGreaterThan(0); // zwischen Straße und Fluss, weit genug vom Haus
  });
  it("Lichtung im Wald (innerer Ring) bleibt geeignet", () => {
    const g = flat();
    const L = none();
    L.rivers = [river(g)];
    L.wood = [rect(g, 0, 40, 120, 60)];
    L.woodHoles = [rect(g, 50, 45, 70, 59)];
    const c = campCells(g, L, [river(g)], null, true, [[500, 500]]);
    expect(c.ok[52 * g.w + 60]).toBeGreaterThan(0);
    expect(c.ok[52 * g.w + 20]).toBe(0);
  });
  it("zu kleine Fläche (< 5 Zelte) fällt weg", () => {
    const g = flat();
    const L = none();
    L.rivers = [river(g)];
    L.wood = [rect(g, 0, 40, 120, 60)];
    L.woodHoles = [rect(g, 60, 50, 61, 53)]; // 1 × 3 Zellen ≈ 6,5 × 20 m: schmal und < 150 m²
    const c = campCells(g, L, [river(g)], null, true);
    expect([...c.ok.slice(0, 60 * g.w)].filter(Boolean).length).toBe(0);
  });
  it("Sentinel-2: dunkle dichte Vegetation zählt als Wald", () => {
    const g = flat();
    const L = none();
    L.rivers = [river(g)];
    const n = g.w * g.h;
    const s2 = { ndwi: new Float32Array(n).fill(-0.5), ndvi: new Float32Array(n).fill(0.85), green: new Float32Array(n).fill(700) };
    for (let y = 40; y < 60; y++) for (let x = 0; x < 60; x++) s2.green[y * g.w + x] = 300;
    const c = campCells(g, L, [river(g)], s2, true);
    expect(c.ok[50 * g.w + 20]).toBe(0);
    expect(c.ok[50 * g.w + 90]).toBeGreaterThan(0);
  });
  it("Rechtecke je Zeile, ohne Doppelte", () => {
    const g = flat();
    const L = none();
    L.rivers = [river(g)];
    const c = campCells(g, L, [river(g)], null, true);
    const seen = new Set<number>();
    const f = campFeatures(g, c, seen);
    expect(f.length).toBeGreaterThan(0);
    expect(campFeatures(g, c, seen).length).toBe(0);
  });
});
