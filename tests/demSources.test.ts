import { describe, expect, it } from "vitest";
import proj4 from "proj4";
import { ARCTIC_PROJ, arcticTileName, arcticUrl, fineSourceFor, pickSwissAssets, resampleToTile, usgsUrl, type Raster } from "../src/demSources";
import { tileBounds3857, tileLngLatBounds } from "../src/dem";

const box = (lon: number, lat: number): [number, number, number, number] => [lon - 0.01, lat - 0.01, lon + 0.01, lat + 0.01];

describe("feinere Höhenmodelle", () => {
  it("wählt je Region die Quelle (USA, Schweiz, baumlose Arktis; sonst keine)", () => {
    expect(fineSourceFor(box(-120.85, 38.78))).toBe("usgs"); // Kalifornien
    expect(fineSourceFor(box(-149.5, 60.9))).toBe("usgs"); // Alaska: 3DEP vor ArcticDEM
    expect(fineSourceFor(box(9.3, 46.8))).toBe("swiss");
    expect(fineSourceFor(box(-16.39, 65.84))).toBe("arcticdem"); // Island
    expect(fineSourceFor(box(29.4, 66.36))).toBeNull(); // Finnland (Wald)
    expect(fineSourceFor(box(13.6, 46.3))).toBeNull(); // Slowenien
  });

  it("ArcticDEM-Kachelname aus EPSG:3413 (geprüft am Dettifoss: 17_53_2_2)", () => {
    const [x, y] = proj4("EPSG:4326", ARCTIC_PROJ).forward([-16.3846, 65.8143]);
    expect(arcticTileName(x, y)).toBe("17_53_2_2");
    expect(arcticUrl("17_53_2_2")).toMatch(/\/2m\/17_53\/17_53_2_2_2m_v4\.1_dem\.tif$/);
  });

  it("swissALTI3D: je Kachel die neueste Ausgabe mit 2 m", () => {
    const f = (id: string) => ({ id, assets: { a: { href: `https://x/${id}/${id}_0.5_2056_5728.tif` }, b: { href: `https://x/${id}/${id}_2_2056_5728.tif` } } });
    const h = pickSwissAssets([f("swissalti3d_2019_2742-1184"), f("swissalti3d_2021_2742-1184"), f("swissalti3d_2019_2743-1184")]);
    expect(h).toHaveLength(2);
    expect(h.some((x) => /2021_2742-1184_2_2056/.test(x))).toBe(true);
  });

  it("USGS-Anfrage in Web-Mercator mit 256×256", () => {
    const u = usgsUrl(14, 2691, 6268);
    expect(u).toContain("bboxSR=3857");
    expect(u).toContain("size=256,256");
    expect(u).toContain(tileBounds3857(14, 2691, 6268)[0].toFixed(2));
  });

  it("rechnet ein Raster auf die Kachel um (bilinear), Lücken bleiben NaN", () => {
    const [w, s, e, n] = tileLngLatBounds(14, 9527, 4112);
    // Raster in „Gradmetern“ (Identität) über die linke Kachelhälfte, Höhe = 100 + 10·Längengrad-Anteil
    const W = 20, H = 20, bbox: [number, number, number, number] = [w, s, (w + e) / 2, n];
    const data = new Float32Array(W * H).map((_, i) => 100 + (i % W));
    const r: Raster = { data, w: W, h: H, bbox };
    const t = resampleToTile([r], 14, 9527, 4112, (p) => p)!;
    expect(Number.isNaN(t[128 * 256 + 250])).toBe(true); // rechte Hälfte: keine Daten
    const v = t[128 * 256 + 64]; // Viertel der Breite ≈ Mitte des Rasters
    expect(v).toBeGreaterThan(108);
    expect(v).toBeLessThan(111);
  });
});
