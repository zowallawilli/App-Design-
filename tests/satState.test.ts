import { describe, expect, it } from "vitest";
import { classStats, satTexts, SCL, snowWord, type SatNow } from "../src/satState";

describe("Satellit aktuell – Auswertung", () => {
  it("zählt klare, Schnee- und Wasserpixel (Wolken/Schatten/keine Daten raus)", () => {
    const scl = [SCL.NODATA, SCL.CLOUD_HIGH, SCL.SHADOW, SCL.SNOW, SCL.SNOW, SCL.WATER, SCL.VEG, SCL.SOIL];
    const s = classStats(scl);
    expect(s.valid).toBe(7);
    expect(s.clear).toBeCloseTo(5 / 7);
    expect(s.snow).toBeCloseTo(2 / 5);
    expect(s.water).toBeCloseTo(1 / 5);
    expect(classStats(scl, [0, 0, 0, 1, 0, 0, 0, 0]).snow).toBe(1);
  });

  it("Schnee als Wort", () => {
    expect(snowWord(0.5)).toBe("viel Schnee");
    expect(snowWord(0)).toBe("kein Schnee");
  });

  it("Texte ohne Abflusszahl", () => {
    const base: SatNow = {
      date: "2026-11-28", sceneCloud: 15,
      corridor: { valid: 500, clear: 0.95, snow: 0.02, water: 0.2 },
      above: { valid: 9000, clear: 0.9, snow: 0.35, water: 0 },
      area: { valid: 20000, clear: 0.9, snow: 0.2, water: 0.01 },
      scene: { id: "x", visual: "https://v", epsg: 32633 },
    };
    const t = satTexts(base).join(" ");
    expect(t).toMatch(/Oberhalb der Strecke etwas Schnee \(35 %.*bleibt in dieser Jahreszeit meist liegen/);
    expect(satTexts({ ...base, date: "2026-05-10" }).join(" ")).toMatch(/Schmelze kann den Wasserstand heben/);
    expect(satTexts({ ...base, date: "2026-11-10", lat: -44 }).join(" ")).toMatch(/Schmelze kann den Wasserstand heben/);
    expect(t).toMatch(/Wassermenge lässt sich aus dem Satellitenbild nicht verlässlich ablesen/);
    expect(t).not.toMatch(/m³/);
    expect(satTexts({ ...base, corridor: { ...base.corridor, clear: 0.3 } }).join(" ")).toMatch(/unter Wolken/);
    expect(satTexts({ ...base, corridor: { ...base.corridor, snow: 0.6 } }).join(" ")).toMatch(/eisbedeckt/);
  });
});
