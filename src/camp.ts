// Zeltplatz-Filter: mögliche Lagerflächen entlang von Flussabschnitten und Verbindungswegen.
// Nur ein Filter zum Drüberlegen – die eigentlichen Lagerplätze setzt der Nutzer selbst (eigene Stelle „Lagerplatz“).
//
// Kriterien (Nutzer 30.11.2026): ≤ 100 m zum Wasser, eben (Hang < 8 %), nicht in Wasser, Sumpf oder Wald,
// Abstand zu Straßen und Gebäuden, Platz für mindestens 5 Zelte. Flächen knapp über dem Wasserspiegel werden
// trotzdem gezeigt (eigene Farbe) – der Nutzer entscheidet selbst über die Hochwassergefahr.
// Grundlage: Höhenmodell (Norwegen 1 m, sonst AWS Terrain ~10–30 m) und OSM-Landbedeckung, optional
// Sentinel-2-Wasser. Ein Indikator, keine Prüfung: Blöcke, Wurzeln, Gebüsch und Privatgrund sieht das Modell nicht.

import { lngLatToPixel, type TileLoader } from "./dem";
import { loadGrid, pixelToLngLat, type Grid } from "./flow";
import { haversine, type LngLat } from "./geo";
import { rasterLines, rasterPolygons } from "./hike";

export const CAMP = {
  /** höchstens so weit vom nächsten Gewässer (m) */
  maxWaterM: 100,
  /** Suchstreifen um Fluss bzw. Verbindungsweg (m) */
  lineM: 150,
  /** größte Hangneigung (Δh/Δx) */
  maxSlope: 0.08,
  /** Mindestabstand zu Straßen/Bahn (m) – Pfade und Fahrwege zählen nicht */
  roadM: 30,
  /** Mindestabstand zu Gebäuden und Siedlungsflächen (m) */
  buildingM: 50,
  /** Mindestfläche für 5 Zelte (~ 2 × 2,5 m je Zelt mit Abstand) */
  minAreaM2: 150,
  /** jede Teilfläche muss ein Quadrat dieser Kantenlänge aufnehmen (keine schmalen Streifen) */
  minSideM: 12,
  /** darunter (m über dem nächsten Wasser) „knapp über dem Wasserspiegel“ */
  lowM: 2,
  /** Rasterzoom (z14 ≈ 6,5 m in den Alpen) */
  zoom: 14,
  /** Wald aus Sentinel-2 (ergänzt OSM, wo Baumgruppen nicht kartiert sind): dunkles Grün und dichte Vegetation.
   *  Abgeglichen an OSM-Wald Soča, Sanna, Sjoa (Median Grün 340–440, NDVI 0,78–0,87; Wiesen Grün 560–720). */
  s2WoodGreen: 430,
  s2WoodNdvi: 0.72,
  /** Länge der Teilstücke (km) und Rand (m) */
  pieceKm: 3,
  padM: 300,
};

/** OSM-Ebenen für den Filter (aus OpenFreeMap-Vektorkacheln) */
export interface CampLayers {
  /** Wasserflächen (äußere Ringe) */
  water: LngLat[][];
  /** Inseln in Wasserflächen (innere Ringe) */
  waterHoles?: LngLat[][];
  /** Lichtungen im Wald (innere Ringe) */
  woodHoles?: LngLat[][];
  /** Flüsse/Kanäle als Linien */
  rivers: LngLat[][];
  /** Bäche */
  streams: LngLat[][];
  /** Sumpf/Moor */
  wetland: LngLat[][];
  /** Wald, Gebüsch */
  wood: LngLat[][];
  /** Gebäude und Siedlungs-/Gewerbeflächen */
  built: LngLat[][];
  /** Straßen und Bahnlinien (ohne Pfade, Fahrwege) */
  roads: LngLat[][];
}

export function cellSize(g: Grid): number {
  const mid = pixelToLngLat(g.x0 + g.w / 2, g.y0 + g.h / 2, g.z);
  return (156543.03 * Math.cos((mid[1] * Math.PI) / 180)) / 2 ** g.z;
}

/**
 * Abstand (in Zellen) jeder Zelle zur nächsten markierten Zelle und deren Index (−1 = keine).
 * Zwei Durchläufe mit Weitergabe der nächsten Quelle (fast euklidisch).
 */
export function distanceTransform(w: number, h: number, mask: Uint8Array): { dist: Float32Array; src: Int32Array } {
  const n = w * h;
  const src = new Int32Array(n).fill(-1);
  const dist = new Float32Array(n).fill(Infinity);
  for (let i = 0; i < n; i++) if (mask[i]) { src[i] = i; dist[i] = 0; }
  const tryFrom = (i: number, j: number, x: number, y: number) => {
    const s = src[j];
    if (s < 0) return;
    const sx = s % w, sy = (s - sx) / w;
    const d = Math.hypot(x - sx, y - sy);
    if (d < dist[i]) { dist[i] = d; src[i] = s; }
  };
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (x > 0) tryFrom(i, i - 1, x, y);
      if (y > 0) {
        tryFrom(i, i - w, x, y);
        if (x > 0) tryFrom(i, i - w - 1, x, y);
        if (x + 1 < w) tryFrom(i, i - w + 1, x, y);
      }
    }
  for (let y = h - 1; y >= 0; y--)
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x;
      if (x + 1 < w) tryFrom(i, i + 1, x, y);
      if (y + 1 < h) {
        tryFrom(i, i + w, x, y);
        if (x + 1 < w) tryFrom(i, i + w + 1, x, y);
        if (x > 0) tryFrom(i, i + w - 1, x, y);
      }
    }
  return { dist, src };
}

/** Mittelwert im Quadrat (2r+1)² – glättet die Treppen des groben Höhenmodells */
export function boxBlur(w: number, h: number, a: Float32Array, r: number): Float32Array {
  if (r < 1) return a;
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let s = 0, c = 0;
      for (let k = Math.max(0, x - r); k <= Math.min(w - 1, x + r); k++) { s += a[y * w + k]; c++; }
      tmp[y * w + x] = s / c;
    }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let s = 0, c = 0;
      for (let k = Math.max(0, y - r); k <= Math.min(h - 1, y + r); k++) { s += tmp[k * w + x]; c++; }
      out[y * w + x] = s / c;
    }
  return out;
}

/** Hangneigung (Betrag des Gradienten, Horn) für ein Höhenfeld mit Zellgröße `cell` (m) */
export function slopeOf(w: number, h: number, z: Float32Array, cell: number): Float32Array {
  const out = new Float32Array(w * h);
  const at = (x: number, y: number) => z[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const dx = (at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1)) / (8 * cell);
      const dy = (at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1)) / (8 * cell);
      out[y * w + x] = Math.hypot(dx, dy);
    }
  return out;
}

/** Nur Zellen behalten, die in einem vollständig gültigen k×k-Quadrat liegen (morphologisches Öffnen) */
export function openSquare(w: number, h: number, m: Uint8Array, k: number): Uint8Array {
  if (k <= 1) return m.slice();
  const W = w + 1;
  const ps = new Int32Array(W * (h + 1));
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) ps[(y + 1) * W + x + 1] = (m[y * w + x] ? 1 : 0) + ps[y * W + x + 1] + ps[(y + 1) * W + x] - ps[y * W + x];
  const fits = new Uint8Array(w * h);
  for (let y = 0; y + k <= h; y++)
    for (let x = 0; x + k <= w; x++)
      if (ps[(y + k) * W + x + k] - ps[y * W + x + k] - ps[(y + k) * W + x] + ps[y * W + x] === k * k) fits[y * w + x] = 1;
  // Zelle gültig, wenn ein passendes Quadrat mit linker oberer Ecke in [x−k+1..x] × [y−k+1..y] existiert
  const pf = new Int32Array(W * (h + 1));
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) pf[(y + 1) * W + x + 1] = fits[y * w + x] + pf[y * W + x + 1] + pf[(y + 1) * W + x] - pf[y * W + x];
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - k + 1), y0 = Math.max(0, y - k + 1);
      if (pf[(y + 1) * W + x + 1] - pf[y0 * W + x + 1] - pf[(y + 1) * W + x0] + pf[y0 * W + x0] > 0) out[y * w + x] = 1;
    }
  return out;
}

/** Zusammenhängende Flächen (4er-Nachbarschaft): Nummer je Zelle (−1 = keine) und Zellenzahl je Fläche */
export function components(w: number, h: number, m: Uint8Array): { comp: Int32Array; size: number[] } {
  const comp = new Int32Array(w * h).fill(-1);
  const size: number[] = [];
  const stack: number[] = [];
  for (let i = 0; i < w * h; i++) {
    if (!m[i] || comp[i] >= 0) continue;
    const c = size.length;
    let n = 0;
    comp[i] = c;
    stack.push(i);
    while (stack.length) {
      const j = stack.pop()!;
      n++;
      const x = j % w, y = (j - x) / w;
      const nb = [x > 0 ? j - 1 : -1, x + 1 < w ? j + 1 : -1, y > 0 ? j - w : -1, y + 1 < h ? j + w : -1];
      for (const q of nb) if (q >= 0 && m[q] && comp[q] < 0) { comp[q] = c; stack.push(q); }
    }
    size.push(n);
  }
  return { comp, size };
}

export interface CampGrid {
  /** 0 = ungeeignet, 1 = geeignet, 2 = geeignet, aber knapp über dem Wasserspiegel */
  ok: Uint8Array;
  /** Höhe über dem nächsten Wasser (m, grob) */
  hAbove: Float32Array;
  /** Fläche je Zelle: Größe der zusammenhängenden Fläche (m²) */
  area: Float32Array;
  /** Abstand zum Wasser (m) */
  dWater: Float32Array;
  cell: number;
}

/**
 * Geeignete Zellen im Raster `g` entlang der Linie(n) `lines`.
 * `ndwi` (optional, Sentinel-2): Wasser > 0 ergänzt OSM (Flüsse ohne kartierte Fläche).
 */
export function campCells(g: Grid, L: CampLayers, lines: LngLat[][], s2?: { ndwi: Float32Array; ndvi: Float32Array; green?: Float32Array } | null, isRiver = false, lineZ?: number[][]): CampGrid {
  const { w, h } = g;
  const n = w * h;
  const cell = cellSize(g);
  // Wasser
  const water = new Uint8Array(n);
  rasterPolygons(g, L.water, water);
  rasterPolygons(g, L.waterHoles ?? [], water, 0);
  rasterLines(g, L.rivers, water);
  rasterLines(g, L.streams, water);
  const routeMask = new Uint8Array(n);
  rasterLines(g, lines.map((l) => (l.length === 1 ? [l[0], l[0]] : l)), routeMask);
  if (s2) for (let i = 0; i < n; i++) if (s2.ndwi[i] > 0.05) water[i] = 1;
  // Flusslinien (Mittellinie) etwas verbreitern: Ufer ist meist ≥ 1 Zelle entfernt
  const riverLine = new Uint8Array(n);
  rasterLines(g, L.rivers, riverLine);
  if (isRiver) rasterLines(g, lines, riverLine); // die Strecke selbst ist Wasser (auch wenn OSM den Fluss nicht kennt)
  dilateInto(w, h, riverLine, water, 1);
  // Ausschlussflächen
  const wet = new Uint8Array(n), wood = new Uint8Array(n), built = new Uint8Array(n), roads = new Uint8Array(n);
  rasterPolygons(g, L.wetland, wet);
  rasterPolygons(g, L.wood, wood);
  rasterPolygons(g, L.woodHoles ?? [], wood, 0);
  if (s2?.green) {
    // Baumgruppen, die OSM nicht kennt: Anteil dunkler, dichter Vegetation im Umkreis ~10 m ≥ 50 %
    const dark = new Float32Array(n);
    for (let i = 0; i < n; i++) dark[i] = s2.green[i] < CAMP.s2WoodGreen && s2.ndvi[i] > CAMP.s2WoodNdvi ? 1 : 0;
    const share = boxBlur(w, h, dark, Math.max(1, Math.round(10 / cell)));
    for (let i = 0; i < n; i++) if (share[i] >= 0.5) wood[i] = 1;
  }
  rasterPolygons(g, L.built, built);
  rasterLines(g, L.roads, roads);
  const dW = distanceTransform(w, h, water);
  const dl = distanceTransform(w, h, routeMask);
  const dLine = dl.dist;
  // Wasserspiegel entlang der Strecke aus dem geglätteten Flussprofil (das Höhenmodell liegt in engen Tälern
  // am Fluss oft mehrere Meter zu hoch → Uferflächen erschienen sonst fälschlich „knapp über dem Wasser“)
  const routeZ = new Float32Array(n).fill(NaN);
  if (lineZ) lines.forEach((l, k) => { if (lineZ[k]?.length === l.length) rasterLineValues(g, l, lineZ[k], routeZ); });
  const dRoad = distanceTransform(w, h, roads).dist;
  const dBuilt = distanceTransform(w, h, built).dist;
  // Höhen glätten (grobes Modell, auf ~30 m Fenster), dann Hangneigung
  const z = boxBlur(w, h, g.elev, Math.max(0, Math.round(10 / cell)));
  const slope = slopeOf(w, h, z, cell);
  const valid = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (water[i] || wet[i] || wood[i]) continue;
    if (dW.dist[i] * cell > CAMP.maxWaterM || dLine[i] * cell > CAMP.lineM) continue;
    if (dRoad[i] * cell < CAMP.roadM || dBuilt[i] * cell < CAMP.buildingM) continue;
    if (!(slope[i] <= CAMP.maxSlope)) continue;
    valid[i] = 1;
  }
  const k = Math.max(2, Math.round(CAMP.minSideM / cell));
  const opened = openSquare(w, h, valid, k);
  const { comp, size } = components(w, h, opened);
  const ok = new Uint8Array(n), hAbove = new Float32Array(n).fill(NaN), area = new Float32Array(n), dWater = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    if (comp[i] < 0) continue;
    const a = size[comp[i]] * cell * cell;
    if (a < CAMP.minAreaM2) continue;
    const s = dW.src[i];
    let wz = s >= 0 ? z[s] : NaN;
    const r = dl.src[i];
    if (r >= 0 && dLine[i] * cell <= CAMP.maxWaterM + 50 && Number.isFinite(routeZ[r])) wz = Number.isFinite(wz) ? Math.min(wz, routeZ[r]) : routeZ[r];
    const hh = z[i] - wz;
    hAbove[i] = hh;
    area[i] = a;
    dWater[i] = dW.dist[i] * cell;
    ok[i] = hh < CAMP.lowM ? 2 : 1;
  }
  return { ok, hAbove, area, dWater, cell };
}

/** Werte entlang einer Linie ins Raster schreiben (linear zwischen den Punkten, Schritt ½ Zelle) */
function rasterLineValues(g: Grid, line: LngLat[], val: number[], out: Float32Array) {
  const px = line.map((p) => lngLatToPixel(p, g.z));
  for (let i = 0; i + 1 < line.length; i++) {
    const [ax, ay] = px[i], [bx, by] = px[i + 1];
    const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) * 2));
    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      const x = Math.floor(ax + (bx - ax) * t - g.x0), y = Math.floor(ay + (by - ay) * t - g.y0);
      if (x >= 0 && y >= 0 && x < g.w && y < g.h) out[y * g.w + x] = val[i] + (val[i + 1] - val[i]) * t;
    }
  }
}

function dilateInto(w: number, h: number, from: Uint8Array, into: Uint8Array, r: number) {
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (!from[y * w + x]) continue;
      for (let dy = -r; dy <= r; dy++)
        for (let dx = -r; dx <= r; dx++) {
          const xx = x + dx, yy = y + dy;
          if (xx >= 0 && yy >= 0 && xx < w && yy < h) into[yy * w + xx] = 1;
        }
    }
}

/**
 * Geeignete Zellen als Rechtecke (je Rasterzeile zusammengefasst) für die Karte.
 * `seen`: bereits ausgegebene Zellen (globale Pixel) – überlappende Teilstücke nicht doppelt zeichnen.
 */
export function campFeatures(g: Grid, c: CampGrid, seen: Set<number>): GeoJSON.Feature[] {
  const out: GeoJSON.Feature[] = [];
  const key = (x: number, y: number) => (g.x0 + x) * 8388608 + (g.y0 + y);
  for (let y = 0; y < g.h; y++) {
    let x = 0;
    while (x < g.w) {
      const i = y * g.w + x, v = c.ok[i];
      if (!v || seen.has(key(x, y))) { x++; continue; }
      const x0 = x;
      let hMin = Infinity, aMax = 0;
      while (x < g.w && c.ok[y * g.w + x] === v && !seen.has(key(x, y))) {
        seen.add(key(x, y));
        const j = y * g.w + x;
        if (c.hAbove[j] < hMin) hMin = c.hAbove[j];
        if (c.area[j] > aMax) aMax = c.area[j];
        x++;
      }
      const a = pixelToLngLat(g.x0 + x0, g.y0 + y, g.z), b = pixelToLngLat(g.x0 + x, g.y0 + y + 1, g.z);
      out.push({
        type: "Feature",
        properties: { low: v === 2, h: Number.isFinite(hMin) ? Math.round(hMin * 10) / 10 : null, area: Math.round(aMax) },
        geometry: { type: "Polygon", coordinates: [[[a[0], a[1]], [b[0], a[1]], [b[0], b[1]], [a[0], b[1]], [a[0], a[1]]]] },
      });
    }
  }
  return out;
}

/** Linie in Teilstücke von höchstens `km` Länge zerlegen (mit einem Punkt Überlappung) */
export function splitLine(line: LngLat[], km: number): LngLat[][] {
  if (line.length < 2) return [line];
  const out: LngLat[][] = [];
  let cur: LngLat[] = [line[0]], d = 0;
  for (let i = 1; i < line.length; i++) {
    d += haversine(line[i - 1], line[i]);
    cur.push(line[i]);
    if (d >= km * 1000 && i < line.length - 1) { out.push(cur); cur = [line[i]]; d = 0; }
  }
  out.push(cur);
  return out;
}

export function padBbox(pts: LngLat[], padM: number): [number, number, number, number] {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const [x, y] of pts) { w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y); }
  const lat = (s + n) / 2;
  const dLat = padM / 111_200, dLon = padM / (111_200 * Math.cos((lat * Math.PI) / 180));
  return [w - dLon, s - dLat, e + dLon, n + dLat];
}

export interface CampInput {
  loader: TileLoader;
  layers: (bbox: [number, number, number, number]) => Promise<CampLayers>;
  /** optional: Sentinel-2 (Wasser, Wald) für das Raster (Fehler werden ignoriert) */
  s2?: (g: Grid) => Promise<{ ndwi: Float32Array; ndvi: Float32Array; green?: Float32Array } | null>;
  onProgress?: (done: number, total: number) => void;
  /** Abbruch (z. B. Filter ausgeschaltet) */
  cancelled?: () => boolean;
}

/** Mögliche Zeltflächen entlang einer Linie (Fluss oder Verbindungsweg) als GeoJSON-Rechtecke */
export async function campZones(line: LngLat[], isRiver: boolean, inp: CampInput, seen = new Set<number>(), lineZ?: number[]): Promise<GeoJSON.Feature[]> {
  const pieces = splitLine(line, CAMP.pieceKm);
  // Höhen den Teilstücken zuordnen (Teilstücke überlappen um einen Punkt)
  const zPieces: number[][] = [];
  if (lineZ?.length === line.length) { let o = 0; for (const p of pieces) { zPieces.push(lineZ.slice(o, o + p.length)); o += p.length - 1; } }
  const out: GeoJSON.Feature[] = [];
  for (let k = 0; k < pieces.length; k++) {
    if (inp.cancelled?.()) break;
    const piece = pieces[k];
    const bb = padBbox(piece, CAMP.padM);
    const [g, L] = await Promise.all([loadGrid(bb, inp.loader, 2_000_000, CAMP.zoom), inp.layers(bb)]);
    const s2 = inp.s2 ? await inp.s2(g).catch(() => null) : null;
    out.push(...campFeatures(g, campCells(g, L, [piece], s2, isRiver, zPieces[k] ? [zPieces[k]] : undefined), seen));
    inp.onProgress?.(k + 1, pieces.length);
    await new Promise((r) => setTimeout(r, 0));
  }
  return out;
}
