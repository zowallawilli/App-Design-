// Flusslauf zwischen Ein- und Ausstieg automatisch nachziehen.
//
// Verfahren: kostengünstigster Weg (Dijkstra) über ein Raster, dessen Kosten aus
// mehreren Quellen kombiniert werden:
//  1. Höhenmodell – Zellen nahe dem lokalen Talboden sind billig, Hänge teuer,
//     bergauf fließen kostet extra.
//  2. Sentinel-2 – Zellen mit Wassersignal (NDWI) sind billig.
//  3. OpenStreetMap – kartierte Gewässerlinien werden ins Raster „eingebrannt“.
// Fehlt eine Quelle, arbeiten die übrigen allein weiter.

import { cumulative, haversine, type LngLat } from "./geo";
import { lngLatToPixel, metersPerPixel, type TileLoader } from "./dem";
import { loadGrid, MinHeap, pixelToLngLat, type Grid } from "./flow";

/** Kostenfaktoren für Wasser bzw. unbewachsenes Flussbett (kleiner = stärker bevorzugt) */
export const WATER_MIN = 0.04;
export const BARE_MIN = 0.12;

/** Gewässer aus OSM: Linie (Fluss, Bach) oder Fläche (äußerer Ring) */
export interface WaterFeatureIn {
  name?: string;
  coords: LngLat[];
  area?: boolean;
  kind?: string;
}

export interface RouteInputs {
  /** Gewässerlinien im Ausschnitt (OSM), optional mit Namen */
  waterways?: (bbox: [number, number, number, number]) => Promise<WaterFeatureIn[]>;
  /** NDWI je Rasterzelle (NaN = keine Daten) */
  water?: (grid: Grid) => Promise<{ ndwi: Float32Array; ndvi?: Float32Array; label: string } | null>;
  loader?: TileLoader;
  maxZoom?: number;
  maxCells?: number;
  onProgress?: (msg: string) => void;
  /** nur für Tests/Diagnose: Zugriff auf Raster und Kosten */
  debug?: (g: Grid, cost: Float32Array, path: number[], layers: CostLayers & { demTrust: Float32Array }) => void;
}

export interface RouteResult {
  line: LngLat[];
  /** genutzte Quellen, z. B. ["OSM", "Sentinel-2 (2025-08-14)", "Höhenmodell"] */
  sources: string[];
  /** Anteil der Strecke auf OSM-Linien bzw. auf Wasser-/Flussbett-Pixeln aus Sentinel-2 (0–1) */
  shareOsm: number;
  shareWater: number;
  /** Rasterauflösung in m */
  resolution: number;
  reversed: boolean;
  /** Ein-/Ausstieg lag neben dem Fluss und wurde auf den Hauptfluss gesetzt */
  adjusted?: EndAdjust[];
  /** Ein-/Ausstieg weit weg von jedem Gewässer (m) – nur Hinweis */
  offWater?: { end: EndName; m: number }[];
}

export type EndName = "Put-in" | "Take-out";
export interface EndAdjust { end: EndName; m: number; river: string }

/** nächster Punkt auf einer Linie (lokal eben gerechnet) und Abstand in m */
function nearestOnLine(p: LngLat, coords: LngLat[]): { p: LngLat; d: number } {
  const kx = Math.cos((p[1] * Math.PI) / 180) * 111320, ky = 110540;
  let best = { p: coords[0], d: Infinity };
  for (let i = 0; i < coords.length; i++) {
    const a = coords[i], b = coords[Math.min(i + 1, coords.length - 1)];
    const ax = (a[0] - p[0]) * kx, ay = (a[1] - p[1]) * ky, dx = (b[0] - a[0]) * kx, dy = (b[1] - a[1]) * ky;
    const l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
    const d = Math.hypot(ax + t * dx, ay + t * dy);
    if (d < best.d) best = { p: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], d };
  }
  return best;
}

/** Abstand ab dem ein Ende als „neben dem Wasser“ gilt (m) */
export const OFF_WATER_M = 60;
/** Ein Ende wird nur bis zu diesem Abstand auf den Hauptfluss gesetzt (m) */
export const SNAP_MAX_M = 1500;

/**
 * Liegt Ein- oder Ausstieg neben jedem Gewässer (> 60 m), wird er auf den nächsten Punkt des Hauptflusses gesetzt –
 * sonst folgt die Linie womöglich einem Seitenbach den Hang hinunter (Sjoa 12/2026: Start 1 km neben dem Fluss).
 * Hauptfluss = benannter Fluss (Klasse „river“ bevorzugt), der beiden Enden zusammen am nächsten liegt (je ≤ 1,5 km).
 * Ein Klick direkt auf einen Bach bleibt unverändert (Bach-Befahrung ist erlaubt).
 */
export function snapEndsToRiver(putIn: LngLat, takeOut: LngLat, ways: WaterFeatureIn[]): { putIn: LngLat; takeOut: LngLat; adjusted: EndAdjust[]; offWater: { end: EndName; m: number }[] } {
  const lines = ways.filter((w) => !w.area && w.coords.length > 1);
  const out = { putIn, takeOut, adjusted: [] as EndAdjust[], offWater: [] as { end: EndName; m: number }[] };
  if (!lines.length) return out;
  const nearAny = (p: LngLat) => Math.min(...ways.map((w) => nearestOnLine(p, w.coords).d));
  // Kandidaten: benannte Gewässer, nach Name zusammengefasst
  const byName = new Map<string, { coords: LngLat[][]; river: boolean }>();
  for (const w of lines) {
    if (!w.name) continue;
    const e = byName.get(w.name) ?? { coords: [], river: false };
    e.coords.push(w.coords);
    e.river ||= w.kind === "river";
    byName.set(w.name, e);
  }
  const distTo = (p: LngLat, cs: LngLat[][]) => cs.reduce((b, c) => { const r = nearestOnLine(p, c); return r.d < b.d ? r : b; }, { p, d: Infinity });
  let main: { name: string; coords: LngLat[][] } | null = null, bestScore = Infinity;
  for (const [name, e] of byName) {
    const da = distTo(putIn, e.coords).d, db = distTo(takeOut, e.coords).d;
    if (da > SNAP_MAX_M || db > SNAP_MAX_M) continue;
    const score = da + db + (e.river ? 0 : 500);
    if (score < bestScore) { bestScore = score; main = { name, coords: e.coords }; }
  }
  // kein gemeinsamer Hauptfluss (z. B. ein Ende 2 km daneben): jedes Ende einzeln auf den nächsten benannten Fluss
  // (Soča/Isar 12/2026: sonst folgte die Linie einem Bach den Hang hinauf bzw. quer über eine Terrasse)
  const nearestRiver = (p: LngLat) => {
    let best: { name: string; p: LngLat; d: number } | null = null, bestScore = Infinity;
    for (const [name, e] of byName) {
      const r = distTo(p, e.coords);
      if (r.d > SNAP_MAX_M) continue;
      const score = r.d + (e.river ? 0 : 500);
      if (score < bestScore) { bestScore = score; best = { name, p: r.p, d: r.d }; }
    }
    return best;
  };
  for (const [end, key] of [["Put-in", "putIn"], ["Take-out", "takeOut"]] as const) {
    const p = out[key];
    const dAny = nearAny(p);
    if (dAny <= OFF_WATER_M) continue; // direkt auf einem Gewässer geklickt
    const r = main ? { name: main.name, ...distTo(p, main.coords) } : nearestRiver(p);
    if (r) {
      out[key] = r.p;
      out.adjusted.push({ end, m: Math.round(r.d), river: r.name });
    } else if (dAny > 250) out.offWater.push({ end, m: Math.round(dAny) });
  }
  return out;
}

/** Abstand (m), ab dem ein Linienpunkt als „neben jedem Gewässer“ gilt */
export const OFF_LINE_M = 100;
/** Mindestlänge (m) einer Strecke neben dem Wasser, damit sie gemeldet wird */
export const OFF_LINE_MIN_M = 300;

/**
 * Teilstücke der Flusslinie, die > 100 m neben jedem OSM-Gewässer liegen (≥ 300 m lang) – Hinweis, dass die Linie den Fluss
 * verlassen hat (über Land/Terrasse). Nur Punkte innerhalb von `bbox` (dort sind die Gewässer vollständig geladen).
 * Rückgabe in m ab Linienanfang.
 */
export function offWaterStretches(line: LngLat[], ways: WaterFeatureIn[], bbox?: [number, number, number, number]): { d0: number; d1: number }[] {
  if (line.length < 2 || !ways.length) return [];
  const cum = cumulative(line);
  // nur Gewässer in der Nähe der Linie prüfen (grobe Vorauswahl über Hüllrechteck)
  const pad = 0.01;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of line) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
  const near = ways.filter((w) => w.coords.some((c) => c[0] > x0 - pad && c[0] < x1 + pad && c[1] > y0 - pad && c[1] < y1 + pad));
  if (!near.length) return []; // keine OSM-Gewässer in der Gegend → keine Aussage
  const inside = (p: LngLat) => !bbox || (p[0] >= bbox[0] && p[0] <= bbox[2] && p[1] >= bbox[1] && p[1] <= bbox[3]);
  const out: { d0: number; d1: number }[] = [];
  let start = -1;
  const step = Math.max(1, Math.floor(line.length / 1500));
  const flush = (i: number) => {
    if (start >= 0 && cum[i] - cum[start] >= OFF_LINE_MIN_M) out.push({ d0: cum[start], d1: cum[i] });
    start = -1;
  };
  for (let i = 0; i < line.length; i += step) {
    const p = line[i];
    const off = inside(p) && near.every((w) => nearestOnLine(p, w.coords).d > OFF_LINE_M && !(w.area && pointInRing(p, w.coords)));
    if (off) { if (start < 0) start = i; } else flush(i);
  }
  flush(line.length - 1);
  return out;
}

/** Abstand (m) zum nächsten Gewässer (Linie oder Fläche, innerhalb einer Fläche 0) */
export function distToWater(p: LngLat, ways: WaterFeatureIn[]): number {
  let best = Infinity;
  for (const w of ways) {
    if (w.area && pointInRing(p, w.coords)) return 0;
    if (w.coords.length) best = Math.min(best, nearestOnLine(p, w.coords).d);
  }
  return best;
}

function pointInRing(p: LngLat, ring: LngLat[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Laufendes Minimum über ein Fenster ±r (eindimensional, O(n·r) ausreichend für kleine r). */
function minFilter(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let m = Infinity;
      for (let k = Math.max(0, x - r); k <= Math.min(w - 1, x + r); k++) m = Math.min(m, src[y * w + k]);
      tmp[y * w + x] = m;
    }
  for (let x = 0; x < w; x++)
    for (let y = 0; y < h; y++) {
      let m = Infinity;
      for (let k = Math.max(0, y - r); k <= Math.min(h - 1, y + r); k++) m = Math.min(m, tmp[k * w + x]);
      out[y * w + x] = m;
    }
  return out;
}

/** Zeichnet eine Linie ins Raster (Bresenham), Wert = min(bestehend, v). */
function burnLine(mask: Float32Array, g: Grid, coords: LngLat[], v: number) {
  let prev: [number, number] | null = null;
  for (const c of coords) {
    const [px, py] = lngLatToPixel(c, g.z);
    const cur: [number, number] = [Math.floor(px - g.x0), Math.floor(py - g.y0)];
    if (prev) {
      let [x0, y0] = prev;
      const [x1, y1] = cur;
      const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0);
      const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
      let err = dx + dy;
      for (let guard = 0; guard < 100000; guard++) {
        if (x0 >= 0 && y0 >= 0 && x0 < g.w && y0 < g.h) mask[y0 * g.w + x0] = Math.min(mask[y0 * g.w + x0], v);
        if (x0 === x1 && y0 === y1) break;
        const e2 = 2 * err;
        if (e2 >= dy) { err += dy; x0 += sx; }
        if (e2 <= dx) { err += dx; y0 += sy; }
      }
    }
    prev = cur;
  }
}

/** Füllt eine Fläche (Ring in Koordinaten) ins Raster, Wert = min(bestehend, v). */
function fillPolygon(mask: Float32Array, g: Grid, ring: LngLat[], v: number) {
  const pts = ring.map((c) => {
    const [px, py] = lngLatToPixel(c, g.z);
    return [px - g.x0, py - g.y0] as [number, number];
  });
  let y0 = Infinity, y1 = -Infinity;
  for (const [, y] of pts) { y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  for (let y = Math.max(0, Math.floor(y0)); y <= Math.min(g.h - 1, Math.ceil(y1)); y++) {
    const yc = y + 0.5;
    const xs: number[] = [];
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xa, ya] = pts[i], [xb, yb] = pts[j];
      if ((ya > yc) !== (yb > yc)) xs.push(xa + ((yc - ya) / (yb - ya)) * (xb - xa));
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2)
      for (let x = Math.max(0, Math.ceil(xs[k] - 0.5)); x <= Math.min(g.w - 1, Math.floor(xs[k + 1] - 0.5)); x++)
        mask[y * g.w + x] = Math.min(mask[y * g.w + x], v);
  }
}

export interface CostLayers {
  /** Höhe über lokalem Talboden (m) */
  hand: Float32Array;
  /** Multiplikator Wasser (Sentinel-2), 1 = kein Wasser */
  water: Float32Array;
  /** Multiplikator OSM, 1 = keine Linie */
  osm: Float32Array;
}

/**
 * Kosten je Zelle und „Vertrauen ins Höhenmodell“ (0–1). Je deutlicher Satellit oder
 * OSM ein Gewässer zeigen, desto weniger zählt das Höhenmodell – es ist in Schluchten
 * oft um einige Pixel verschoben.
 */
export function buildCost(g: Grid, layers: CostLayers): { cost: Float32Array; demTrust: Float32Array } {
  const cost = new Float32Array(g.w * g.h);
  const demTrust = new Float32Array(g.w * g.h);
  for (let i = 0; i < cost.length; i++) {
    const sat = layers.water[i] * layers.osm[i];
    const k = Math.min(1, sat) ** 4;
    demTrust[i] = k;
    // Höhe über Talboden: moderat steigende Strafe (max. ×11), damit einzelne falsch
    // eingeordnete Zellen den Weg nicht blockieren
    cost[i] = (1 + (Math.min(30, layers.hand[i]) / 3) * k) * sat;
  }
  return { cost, demTrust };
}

/** Dijkstra von a nach b (Zellindizes). Liefert Zellfolge oder null. */
export function leastCostPath(g: Grid, cost: Float32Array, a: number, b: number, uphillPenalty = 2, demTrust?: Float32Array): number[] | null {
  const n = g.w * g.h;
  const dist = new Float64Array(n).fill(Infinity);
  const prev = new Int32Array(n).fill(-1);
  const done = new Uint8Array(n);
  const heap = new MinHeap(1 << 16);
  dist[a] = 0;
  heap.push(0, a);
  const dx = [-1, 0, 1, -1, 1, -1, 0, 1];
  const dy = [-1, -1, -1, 0, 0, 1, 1, 1];
  const len = [Math.SQRT2, 1, Math.SQRT2, 1, 1, Math.SQRT2, 1, Math.SQRT2];
  while (heap.size > 0) {
    const c = heap.pop();
    if (done[c]) continue;
    done[c] = 1;
    if (c === b) break;
    const cx = c % g.w, cy = (c - cx) / g.w;
    for (let k = 0; k < 8; k++) {
      const nx = cx + dx[k], ny = cy + dy[k];
      if (nx < 0 || ny < 0 || nx >= g.w || ny >= g.h) continue;
      const ni = ny * g.w + nx;
      if (done[ni]) continue;
      // bergauf kostet extra – abgeschwächt, wo Satellit/OSM eindeutig ein Gewässer zeigen
      const up = Math.max(0, g.elev[ni] - g.elev[c]) * (demTrust ? demTrust[ni] : 1);
      const d = dist[c] + len[k] * (cost[c] + cost[ni]) * 0.5 + uphillPenalty * up;
      if (d < dist[ni]) {
        dist[ni] = d;
        prev[ni] = c;
        heap.push(d, ni);
      }
    }
  }
  if (prev[b] < 0 && a !== b) return null;
  const path: number[] = [];
  for (let c = b; c >= 0; c = prev[c]) {
    path.push(c);
    if (c === a) break;
  }
  return path.reverse();
}

/** Billigste Zelle im Umkreis r (Zellen) um einen Punkt. */
function snap(g: Grid, cost: Float32Array, p: LngLat, r: number): number {
  const [fx, fy] = lngLatToPixel(p, g.z);
  const sx = Math.floor(fx - g.x0), sy = Math.floor(fy - g.y0);
  let best = sy * g.w + sx, bestC = Infinity;
  for (let y = Math.max(0, sy - r); y <= Math.min(g.h - 1, sy + r); y++)
    for (let x = Math.max(0, sx - r); x <= Math.min(g.w - 1, sx + r); x++) {
      const d2 = (x - sx) ** 2 + (y - sy) ** 2;
      if (d2 > r * r) continue;
      const c = cost[y * g.w + x] * (1 + d2 / (r * r)); // Nähe zum Klick leicht bevorzugen
      if (c < bestC) { bestC = c; best = y * g.w + x; }
    }
  return best;
}

/**
 * Zieht den Flusslauf zwischen Ein- und Ausstieg nach. Läuft der gefundene Weg am
 * Rand des Ausschnitts entlang (Fluss macht einen großen Bogen), wird der Ausschnitt
 * vergrößert und neu gerechnet.
 */
export async function traceRiver(putIn: LngLat, takeOut: LngLat, inpIn: RouteInputs = {}): Promise<RouteResult> {
  const inp = { ...inpIn, waterways: inpIn.waterways && sharedWaterways(inpIn.waterways) };
  const spanKm = haversine(putIn, takeOut) / 1000;
  // Flüsse mäandern: Ausschnitt deutlich größer als die Luftlinie
  let marginDeg = Math.max(0.015, (spanKm / 111) * 0.4);
  // Enden neben dem Fluss auf den Hauptfluss setzen (gleicher Ausschnitt wie der erste Durchgang → Daten werden geteilt)
  let adjusted: EndAdjust[] = [], offWater: { end: EndName; m: number }[] = [];
  if (inp.waterways) {
    const k = Math.cos((putIn[1] * Math.PI) / 180);
    const bb: [number, number, number, number] = [Math.min(putIn[0], takeOut[0]) - marginDeg / k, Math.min(putIn[1], takeOut[1]) - marginDeg, Math.max(putIn[0], takeOut[0]) + marginDeg / k, Math.max(putIn[1], takeOut[1]) + marginDeg];
    const ways = await inp.waterways(bb).catch(() => null);
    if (ways) ({ putIn, takeOut, adjusted, offWater } = snapEndsToRiver(putIn, takeOut, ways));
  }
  let res: RouteResult & { touchesEdge: boolean; climbM: number } = await traceOnce(putIn, takeOut, inp, marginDeg);
  // Ausschnitt vergrößern, wenn der Weg am Rand entlangläuft ODER bergauf über einen Rücken führt: Ein Fluss steigt nie –
  // dann liegt sein Bogen außerhalb des Ausschnitts (Soča Bovec → Tolmin über Srpenica/Kobarid, Nutzer 28.12.2026:
  // Linie lief über Drežnica, +700 m)
  for (let attempt = 0; attempt < 2 && (res.touchesEdge || res.climbM > CLIMB_MAX_M); attempt++) {
    marginDeg *= 2;
    inp.onProgress?.(res.touchesEdge ? "River leaves the area – computing a larger area …" : "Route climbs over a ridge – searching a larger area …");
    const next = await traceOnce(putIn, takeOut, inp, marginDeg);
    if (!res.touchesEdge && next.climbM >= res.climbM) break; // größerer Ausschnitt hilft nicht → beim ersten bleiben
    res = next;
  }
  const { touchesEdge: _ignored, climbM: _climb, ...coarse0 } = res;
  const coarse = { ...coarse0, adjusted, offWater };
  if (coarse.resolution <= REFINE_ABOVE_M) return coarse;

  // Lange Strecke: grob gefundenen Verlauf in Stücke teilen und jedes Stück fein nachziehen
  const cum = cumulative(coarse.line);
  const total = cum[cum.length - 1];
  const pieces = Math.max(2, Math.ceil(total / (REFINE_PIECE_KM * 1000)));
  const cut = (k: number) => coarse.line[cum.findIndex((d) => d >= (total * k) / pieces)] ?? coarse.line[coarse.line.length - 1];
  const parts: RouteResult[] = [];
  for (let k = 0; k < pieces; k++) {
    const a = k === 0 ? putIn : cut(k), b = k === pieces - 1 ? takeOut : cut(k + 1);
    const say = (m: string) => inp.onProgress?.(`Refining ${k + 1}/${pieces}: ${m}`);
    const i0 = cum.findIndex((d) => d >= (total * k) / pieces), i1 = cum.findIndex((d) => d >= (total * (k + 1)) / pieces);
    const coarsePiece = coarse.line.slice(i0, i1 < 0 ? undefined : i1 + 1);
    try {
      const span = haversine(a, b) / 1000;
      // Rand: 0,4 × Luftlinie, höchstens ~1,5 km (der grobe Verlauf ist ohnehin eingeschlossen)
      const r = await traceOnce(a, b, { ...inp, onProgress: say }, Math.min(0.0135, Math.max(0.012, (span / 111) * 0.4)), coarsePiece);
      parts.push(r);
    } catch {
      // Stück nicht verfeinerbar → groben Verlauf übernehmen
      parts.push({ ...coarse, line: coarsePiece });
    }
  }
  const lens = parts.map((p) => cumulative(p.line).at(-1) ?? 0);
  const sum = lens.reduce((x, y) => x + y, 0) || 1;
  const wavg = (f: (p: RouteResult) => number) => parts.reduce((acc, p, i) => acc + f(p) * lens[i], 0) / sum;
  return {
    line: parts.flatMap((p, i) => (i === 0 ? p.line : p.line.slice(1))),
    sources: mergeSources(parts.flatMap((p) => p.sources), Math.max(...parts.map((p) => p.resolution))),
    shareOsm: wavg((p) => p.shareOsm),
    shareWater: wavg((p) => p.shareWater),
    resolution: Math.max(...parts.map((p) => p.resolution)),
    reversed: coarse.reversed,
    adjusted,
    offWater,
  };
}

/** Größter Anstieg entlang der Linie in Fließrichtung (m), ab dem der Ausschnitt vergrößert wird.
 *  Brücken, Fehler im Höhenmodell in Schluchten bleiben meist darunter. */
export const CLIMB_MAX_M = 80;

/** Größter Anstieg in Fließrichtung: max(z[j] − min(z[0..j])) */
export function maxClimb(elev: ArrayLike<number>): number {
  let lo = Infinity, best = 0;
  for (let i = 0; i < elev.length; i++) {
    const z = elev[i];
    if (!Number.isFinite(z)) continue;
    if (z < lo) lo = z;
    else if (z - lo > best) best = z - lo;
  }
  return best;
}

/** Höchstens so lange wird auf OSM-Gewässer gewartet (ms); danach ohne OSM weiter. */
export const OSM_TIMEOUT = 8000;

/**
 * Gewässerlinien nur einmal für den größten Ausschnitt laden; Teilstücke beim Feinabgleich
 * nutzen dieselben Daten. Antwortet OSM nicht rechtzeitig, wird ohne OSM gerechnet.
 */
function sharedWaterways(fetchWays: NonNullable<RouteInputs["waterways"]>): NonNullable<RouteInputs["waterways"]> {
  let loaded: { bbox: [number, number, number, number]; ways: Promise<{ name?: string; coords: LngLat[] }[] | null> } | null = null;
  return async (bbox) => {
    const inside = loaded && loaded.bbox[0] <= bbox[0] && loaded.bbox[1] <= bbox[1] && loaded.bbox[2] >= bbox[2] && loaded.bbox[3] >= bbox[3];
    if (!inside) {
      const timeout = new Promise<null>((r) => setTimeout(() => r(null), OSM_TIMEOUT));
      loaded = { bbox, ways: Promise.race([fetchWays(bbox).catch(() => null), timeout]) };
    }
    const ways = await loaded!.ways;
    if (!ways) throw new Error("OSM not available");
    return ways;
  };
}

/** Ab dieser Rastergröße (m) wird eine lange Strecke stückweise fein nachgezogen. */
export const REFINE_ABOVE_M = 10;
/** Länge der Stücke beim Feinabgleich (km). */
export const REFINE_PIECE_KM = 6;

async function traceOnce(putIn: LngLat, takeOut: LngLat, inp: RouteInputs, marginDeg: number, cover: LngLat[] = []): Promise<RouteResult & { touchesEdge: boolean; climbM: number }> {
  const say = inp.onProgress ?? (() => {});
  // Ausschnitt um Ein-/Ausstieg und (Verfeinerung) den ganzen groben Verlauf des Stücks – sonst schneidet er Flussbögen ab
  const ends = [putIn, takeOut, ...cover];
  const k = Math.cos((putIn[1] * Math.PI) / 180);
  const bbox: [number, number, number, number] = [
    Math.min(...ends.map((p) => p[0])) - marginDeg / k,
    Math.min(...ends.map((p) => p[1])) - marginDeg,
    Math.max(...ends.map((p) => p[0])) + marginDeg / k,
    Math.max(...ends.map((p) => p[1])) + marginDeg,
  ];

  say("Loading elevation model …");
  const osmPromise = inp.waterways ? inp.waterways(bbox).catch(() => null) : Promise.resolve(null);
  const g = await loadGrid(bbox, inp.loader, inp.maxCells ?? 3_000_000, inp.maxZoom ?? 15, (d, t) => say(`Elevation model ${Math.round((d / t) * 100)} %`));
  const mpp = metersPerPixel((bbox[1] + bbox[3]) / 2, g.z);
  const n = g.w * g.h;

  // 1) Höhe über lokalem Talboden (Radius ~ 60 m)
  say("Computing the valley floor …");
  const r = Math.max(2, Math.round(60 / mpp));
  const floor = minFilter(g.elev, g.w, g.h, r);
  const hand = new Float32Array(n);
  for (let i = 0; i < n; i++) hand[i] = g.elev[i] - floor[i];

  const sources: string[] = [];

  // 2) OSM-Gewässer (Linien und Flächen) – aus hochauflösenden Luftbildern kartiert
  say("Loading water features …");
  const osm = new Float32Array(n).fill(1);
  const ways = await osmPromise;
  let osmMask: Uint8Array | null = null;
  if (ways && ways.length) {
    // Fluss nächst Ein- und Ausstieg (bis 1,5 km) bekommt Vorrang vor Nebenbächen
    const lines = ways.filter((w) => !w.area);
    const nearestName = (p: LngLat) => {
      let best = { d: Infinity, name: undefined as string | undefined };
      for (const w of lines) {
        if (!w.name) continue;
        const bonus = w.kind === "stream" ? 150 : 0; // Flüsse vor Bächen
        for (const c of w.coords) {
          const d = haversine(c, p) + bonus;
          if (d < best.d) best = { d, name: w.name };
        }
      }
      return best;
    };
    const na = nearestName(putIn), nb = nearestName(takeOut);
    const main = new Set([na.d < 1500 ? na.name : undefined, nb.d < 1500 ? nb.name : undefined].filter(Boolean));
    for (const w of ways) {
      if (w.area) fillPolygon(osm, g, w.coords, w.kind === "river" || (w.name && main.has(w.name)) ? 0.03 : 0.08);
      else burnLine(osm, g, w.coords, w.name && main.has(w.name) ? 0.03 : w.kind === "stream" || w.kind === "ditch" || w.kind === "drain" ? 0.5 : 0.15);
    }
    osmMask = new Uint8Array(n);
    for (let i = 0; i < n; i++) if (osm[i] < 1) osmMask[i] = 1;
    sources.push("OpenStreetMap");
  }

  // 3) Sentinel-2: Wasser (NDWI) und unbewachsenes Flussbett (NDVI)
  const water = new Float32Array(n).fill(1);
  let haveSat = false;
  if (inp.water) {
    say("Searching Sentinel-2 scene …");
    try {
      const w = await inp.water(g);
      if (w) {
        haveSat = true;
        // „Nähe zu Wasser“ (≤ 60 m): OSM-Gewässer oder Sentinel-Wasser. Unbewachsene Flächen ziehen
        // nur dort stark an – sonst würden Straßen, Bahnschotter, Dächer und abgeerntete Felder
        // im Mittelgebirge als „Flussbett“ gelten.
        const far = new Float32Array(n).fill(1);
        let anyWater = false;
        for (let i = 0; i < n; i++)
          if (osm[i] < 0.6 || w.ndwi[i] > 0.05) { far[i] = 0; anyWater = true; }
        const near = anyWater ? minFilter(far, g.w, g.h, Math.max(1, Math.round(60 / mpp))) : null;
        for (let i = 0; i < n; i++) {
          const v = w.ndwi[i];
          if (Number.isNaN(v)) continue;
          // Wasser: NDWI −0,1 … 0,2 → Multiplikator 1 … WATER_MIN
          const tw = Math.min(1, Math.max(0, (v + 0.1) / 0.3));
          let m = 1 - (1 - WATER_MIN) * tw;
          // Unbewachsenes Flussbett (Kies, Fels, Wildwasser): NDVI 0,4 … 0,1 → 1 … BARE_MIN.
          // Nur bis 40 m über dem Talboden und – wenn Wasser bekannt ist – nur nahe am Wasser.
          const nd = w.ndvi?.[i];
          if (nd !== undefined && !Number.isNaN(nd) && hand[i] < 40) {
            const tb = Math.min(1, Math.max(0, (0.4 - nd) / 0.3));
            const nearWater = !near || near[i] === 0;
            const floor = nearWater ? BARE_MIN : 0.7;
            m = Math.min(m, 1 - (1 - floor) * tb);
          }
          // dichter Bewuchs (Wald) ist selten Flussbett
          if (nd !== undefined && nd > 0.65) m *= 1.5;
          water[i] = m;
        }
        // Lücken durch Mischpixel (Bäume über dem Flussbett) schließen
        water.set(minFilter(water, g.w, g.h, Math.max(1, Math.round(5 / mpp))));
        sources.push(`Sentinel-2 (${w.label})`);
      }
    } catch (e) {
      say(`Sentinel-2 not available (${(e as Error).message})`);
    }
  }
  sources.push(`Elevation model (${mpp.toFixed(1)} m)`);

  const { cost, demTrust } = buildCost(g, { hand, water, osm });
  // Klicks liegen oft neben dem Fluss (Ortsmitte, Straße): mit Gewässerdaten bis 250 m zum
  // günstigsten Gewässerpunkt; nur mit Höhenmodell 80 m (sonst springt er an den Talboden)
  const snapR = Math.max(2, Math.round((osmMask || haveSat ? 250 : 80) / mpp));
  let a = snap(g, cost, putIn, snapR);
  let b = snap(g, cost, takeOut, snapR);

  // Fließrichtung: Einstieg soll höher liegen; sonst intern tauschen
  let reversed = false;
  if (g.elev[a] < g.elev[b] - 2) {
    [a, b] = [b, a];
    reversed = true;
  }

  say("Tracing the river course …");
  const path = leastCostPath(g, cost, a, b, 2, demTrust);
  if (!path || path.length < 2) throw new Error("No continuous river course found between put-in and take-out.");

  inp.debug?.(g, cost, path, { hand, water, osm, demTrust });
  const edge = 2;
  const touchesEdge = path.some((c) => {
    const x = c % g.w, y = (c - x) / g.w;
    return x < edge || y < edge || x >= g.w - edge || y >= g.h - edge;
  });
  let onOsm = 0, onWater = 0;
  for (const c of path) {
    if (osmMask?.[c]) onOsm++;
    if (haveSat && water[c] < 0.5) onWater++;
  }

  // Treppen glätten (gleitendes Mittel über 5 Zellen), Endpunkte bleiben
  const pts = path.map((c) => [c % g.w, Math.floor(c / g.w)] as [number, number]);
  let line = pts.map((_, k) => {
    const h = Math.min(2, k, pts.length - 1 - k);
    let sx = 0, sy = 0;
    for (let j = k - h; j <= k + h; j++) { sx += pts[j][0]; sy += pts[j][1]; }
    const m = 2 * h + 1;
    return pixelToLngLat(g.x0 + sx / m + 0.5, g.y0 + sy / m + 0.5, g.z);
  });
  if (reversed) line = line.reverse();

  return {
    line,
    sources,
    shareOsm: onOsm / path.length,
    shareWater: onWater / path.length,
    resolution: mpp,
    reversed,
    touchesEdge,
    climbM: maxClimb(path.map((c) => g.elev[c])), // Pfad läuft von a (oben) nach b (unten)
  };
}

/** Quellen der Teilstücke zusammenfassen: alle Sentinel-2-Daten in einem Eintrag. */
function mergeSources(all: string[], resolution: number): string[] {
  const dates = [...new Set(all.filter((x) => x.startsWith("Sentinel-2")).flatMap((x) => x.slice(12, -1).split(", ")))].sort();
  return [
    ...(dates.length ? [`Sentinel-2 (${dates.join(", ")})`] : []),
    ...(all.includes("OpenStreetMap") ? ["OpenStreetMap"] : []),
    `Elevation model (${resolution.toFixed(1)} m)`,
  ];
}
