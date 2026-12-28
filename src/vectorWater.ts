// Gewässer aus OpenStreetMap über vorberechnete Vektorkacheln (OpenFreeMap, OpenMapTiles-Schema).
// Schnell (CDN, zwischengespeichert), kostenlos, ohne Schlüssel – unabhängig von der oft
// überlasteten Overpass-API. Enthält Flusslinien (Ebene „waterway“) und Wasserflächen
// (Ebene „water“, z. B. als Fläche kartierte Flüsse und Seen).

import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
import type { LngLat } from "./geo";
import { timedFetch } from "./net";

/** Vektorkacheln: je Anfrage höchstens 15 s (eine hängende Kachel hielt sonst die Anzeige minutenlang auf) */
const tileFetch: typeof fetch = (i, o) => timedFetch(15000)(i, o);

export const OFM_TILEJSON = "https://tiles.openfreemap.org/planet";

export interface WaterFeature {
  name?: string;
  coords: LngLat[];
  /** true = Fläche (äußerer Ring), sonst Linie */
  area?: boolean;
  /** OpenMapTiles-Klasse: river, stream, canal, lake … */
  kind?: string;
}

let tileUrl: Promise<string> | null = null;
function template(fetchFn: typeof fetch): Promise<string> {
  if (!tileUrl) {
    tileUrl = fetchFn(OFM_TILEJSON).then((r) => r.json()).then((j: { tiles: string[] }) => j.tiles[0]);
    tileUrl.catch(() => (tileUrl = null));
  }
  return tileUrl;
}

const tileCache = new Map<string, Promise<WaterFeature[]>>();

function lon2tile(lon: number, z: number) {
  return Math.floor(((lon + 180) / 360) * 2 ** z);
}
function lat2tile(lat: number, z: number) {
  const r = (lat * Math.PI) / 180;
  return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z);
}

async function loadTile(z: number, x: number, y: number, fetchFn: typeof fetch): Promise<WaterFeature[]> {
  const url = (await template(fetchFn)).replace("{z}", String(z)).replace("{x}", String(x)).replace("{y}", String(y));
  const res = await fetchFn(url);
  if (res.status === 404 || res.status === 204) return [];
  if (!res.ok) throw new Error(`Vector tile HTTP ${res.status}`);
  const vt = new VectorTile(new Pbf(new Uint8Array(await res.arrayBuffer())));
  const out: WaterFeature[] = [];
  for (const layerName of ["waterway", "water"] as const) {
    const layer = vt.layers[layerName];
    if (!layer) continue;
    for (let i = 0; i < layer.length; i++) {
      const f = layer.feature(i);
      const props = f.properties as Record<string, string | number | boolean>;
      if (props.brunnel === "tunnel") continue; // verrohrte Abschnitte
      const kind = String(props.class ?? "");
      const gj = f.toGeoJSON(x, y, z) as GeoJSON.Feature;
      const name = (props["name:latin"] ?? props.name) as string | undefined;
      const geom = gj.geometry;
      if (layerName === "waterway") {
        const lines = geom.type === "LineString" ? [geom.coordinates] : geom.type === "MultiLineString" ? geom.coordinates : [];
        for (const l of lines) out.push({ name, kind, coords: l as LngLat[] });
      } else {
        const polys = geom.type === "Polygon" ? [geom.coordinates] : geom.type === "MultiPolygon" ? geom.coordinates : [];
        for (const p of polys) out.push({ name, kind, area: true, coords: p[0] as LngLat[] });
      }
    }
  }
  return out;
}

/** Alle Gewässer im Ausschnitt [W, S, O, N]. Zoom 14 (volle Detailstufe), bei großen Ausschnitten 13/12. */
export async function waterInBbox(bbox: [number, number, number, number], fetchFn: typeof fetch = tileFetch): Promise<WaterFeature[]> {
  let z = 14;
  const count = (zz: number) => (lon2tile(bbox[2], zz) - lon2tile(bbox[0], zz) + 1) * (lat2tile(bbox[1], zz) - lat2tile(bbox[3], zz) + 1);
  while (z > 11 && count(z) > 120) z--;
  const jobs: Promise<WaterFeature[]>[] = [];
  for (let x = lon2tile(bbox[0], z); x <= lon2tile(bbox[2], z); x++)
    for (let y = lat2tile(bbox[3], z); y <= lat2tile(bbox[1], z); y++) {
      const key = `${z}/${x}/${y}`;
      let t = tileCache.get(key);
      if (!t) {
        t = loadTile(z, x, y, fetchFn);
        t.catch(() => tileCache.delete(key));
        tileCache.set(key, t);
      }
      jobs.push(t);
    }
  return (await Promise.all(jobs)).flat();
}

/** Name des nächsten benannten Fließgewässers höchstens `maxM` Meter neben p (feinste Kacheln). */
export async function riverNameAt(p: LngLat, maxM = 250, fetchFn: typeof fetch = tileFetch): Promise<string | undefined> {
  const kx = 111200 * Math.cos((p[1] * Math.PI) / 180), ky = 111200;
  const dx = maxM / kx, dy = maxM / ky;
  let best: string | undefined, bestM = maxM;
  for (const f of await waterInBbox([p[0] - dx, p[1] - dy, p[0] + dx, p[1] + dy], fetchFn)) {
    if (!f.name || f.area) continue;
    for (let i = 1; i < f.coords.length; i++) {
      const ax = (f.coords[i - 1][0] - p[0]) * kx, ay = (f.coords[i - 1][1] - p[1]) * ky;
      const bx = (f.coords[i][0] - p[0]) * kx - ax, by = (f.coords[i][1] - p[1]) * ky - ay;
      const t = Math.max(0, Math.min(1, -(ax * bx + ay * by) / (bx * bx + by * by || 1)));
      const m = Math.hypot(ax + t * bx, ay + t * by);
      if (m < bestM) { bestM = m; best = f.name; }
    }
  }
  return best;
}

/** Flussnamen entlang einer Strecke: Namen an mindestens einem Viertel der benannten Stichproben (auch Namenswechsel, z. B. Trisanna → Sanna). */
export async function riverNamesAlong(line: LngLat[], fetchFn: typeof fetch = tileFetch): Promise<string[]> {
  const n = Math.min(9, line.length);
  const pts = Array.from({ length: n }, (_, i) => line[Math.round((i * (line.length - 1)) / Math.max(1, n - 1))]);
  const names = (await Promise.all(pts.map((p) => riverNameAt(p, 100, fetchFn).catch(() => undefined)))).filter((x): x is string => !!x);
  const votes = new Map<string, number>();
  for (const x of names) votes.set(x, (votes.get(x) ?? 0) + 1);
  return [...votes].filter(([, v]) => v >= names.length / 4).sort((a, b) => b[1] - a[1]).map(([x]) => x);
}

/**
 * Gletscherfläche (km²) im Umkreis `radiusKm` um einen Punkt aus der OpenMapTiles-Ebene „landcover“
 * (Klasse ice/glacier, OSM natural=glacier). Grobe Näherung für Gletschereinfluss – der Umkreis ist
 * nicht das Einzugsgebiet. Gezählt werden Flächenteile, deren Schwerpunkt im Umkreis liegt.
 */
export async function glacierAreaNear(p: LngLat, radiusKm = 20, fetchFn: typeof fetch = tileFetch): Promise<number> {
  const z = 9;
  const dLat = radiusKm / 111.2, dLon = radiusKm / (111.2 * Math.cos((p[1] * Math.PI) / 180));
  const x0 = lon2tile(p[0] - dLon, z), x1 = lon2tile(p[0] + dLon, z), y0 = lat2tile(p[1] + dLat, z), y1 = lat2tile(p[1] - dLat, z);
  const tmpl = await template(fetchFn);
  const kx = 111.2 * Math.cos((p[1] * Math.PI) / 180);
  let area = 0;
  const jobs: Promise<void>[] = [];
  for (let x = x0; x <= x1; x++)
    for (let y = y0; y <= y1; y++)
      jobs.push(
        (async () => {
          const res = await fetchFn(tmpl.replace("{z}", String(z)).replace("{x}", String(x)).replace("{y}", String(y)));
          if (!res.ok) return;
          const layer = new VectorTile(new Pbf(new Uint8Array(await res.arrayBuffer()))).layers.landcover;
          if (!layer) return;
          for (let i = 0; i < layer.length; i++) {
            const f = layer.feature(i);
            if (f.properties.class !== "ice") continue;
            const g = (f.toGeoJSON(x, y, z) as GeoJSON.Feature).geometry;
            const polys = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
            for (const poly of polys) {
              const ring = poly[0] as LngLat[];
              let a = 0, cx = 0, cy = 0;
              for (let k = 0; k < ring.length - 1; k++) {
                const [ax, ay] = [(ring[k][0] - p[0]) * kx, (ring[k][1] - p[1]) * 111.2];
                const [bx, by] = [(ring[k + 1][0] - p[0]) * kx, (ring[k + 1][1] - p[1]) * 111.2];
                a += ax * by - bx * ay;
                cx += ax; cy += ay;
              }
              cx /= Math.max(1, ring.length - 1); cy /= Math.max(1, ring.length - 1);
              if (Math.hypot(cx, cy) <= radiusKm) area += Math.abs(a) / 2;
            }
          }
        })().catch(() => undefined),
      );
  await Promise.all(jobs);
  return area;
}

export interface RiverLine {
  name: string;
  kind: string;
  coords: LngLat[];
}

/**
 * Benannte Flüsse (Ebene „waterway“) und Namen von Wasserflächen (Ebene „water_name“, z. B. Stauseen)
 * im Ausschnitt [W, S, O, N] aus groben Kacheln (Zoom 9, ~40 km je Kachel) – für das Einzugsgebiet.
 */
export async function riversInBbox(bbox: [number, number, number, number], fetchFn: typeof fetch = tileFetch, z = 9, withUnnamed = false): Promise<{ rivers: RiverLine[]; waterNames: { name: string; p: LngLat }[] }> {
  const tmpl = await template(fetchFn);
  const rivers: RiverLine[] = [];
  const waterNames: { name: string; p: LngLat }[] = [];
  const jobs: Promise<void>[] = [];
  for (let x = lon2tile(bbox[0], z); x <= lon2tile(bbox[2], z); x++)
    for (let y = lat2tile(bbox[3], z); y <= lat2tile(bbox[1], z); y++)
      jobs.push(
        (async () => {
          const res = await fetchFn(tmpl.replace("{z}", String(z)).replace("{x}", String(x)).replace("{y}", String(y)));
          if (!res.ok) return;
          const vt = new VectorTile(new Pbf(new Uint8Array(await res.arrayBuffer())));
          const ww = vt.layers.waterway;
          if (ww)
            for (let i = 0; i < ww.length; i++) {
              const f = ww.feature(i);
              const props = f.properties as Record<string, string | number | boolean>;
              const name = (props["name:latin"] ?? props.name) as string | undefined;
              if ((!name && !withUnnamed) || props.brunnel === "tunnel") continue;
              const g = (f.toGeoJSON(x, y, z) as GeoJSON.Feature).geometry;
              const lines = g.type === "LineString" ? [g.coordinates] : g.type === "MultiLineString" ? g.coordinates : [];
              for (const l of lines) rivers.push({ name: name ?? "", kind: String(props.class ?? ""), coords: l as LngLat[] });
            }
          const wn = vt.layers.water_name;
          if (wn)
            for (let i = 0; i < wn.length; i++) {
              const f = wn.feature(i);
              const name = (f.properties["name:latin"] ?? f.properties.name) as string | undefined;
              const g = (f.toGeoJSON(x, y, z) as GeoJSON.Feature).geometry;
              if (name && g.type === "Point") waterNames.push({ name, p: g.coordinates as LngLat });
            }
        })().catch(() => undefined),
      );
  await Promise.all(jobs);
  return { rivers, waterNames };
}

/** Gletscherfläche (km²) in der Nähe mehrerer Punkte (je `radiusKm`), jede Fläche nur einmal gezählt. */
export async function glacierAreaAround(points: LngLat[], radiusKm = 8, fetchFn: typeof fetch = tileFetch): Promise<number> {
  if (!points.length) return 0;
  const z = 9;
  const tmpl = await template(fetchFn);
  const tiles = new Set<string>();
  for (const p of points) {
    const dLat = radiusKm / 111.2, dLon = radiusKm / (111.2 * Math.cos((p[1] * Math.PI) / 180));
    for (let x = lon2tile(p[0] - dLon, z); x <= lon2tile(p[0] + dLon, z); x++)
      for (let y = lat2tile(p[1] + dLat, z); y <= lat2tile(p[1] - dLat, z); y++) tiles.add(`${x}/${y}`);
  }
  let area = 0;
  await Promise.all(
    [...tiles].map(async (k) => {
      const [x, y] = k.split("/").map(Number);
      const res = await fetchFn(tmpl.replace("{z}", String(z)).replace("{x}", String(x)).replace("{y}", String(y))).catch(() => null);
      if (!res?.ok) return;
      const layer = new VectorTile(new Pbf(new Uint8Array(await res.arrayBuffer()))).layers.landcover;
      if (!layer) return;
      for (let i = 0; i < layer.length; i++) {
        const f = layer.feature(i);
        if (f.properties.class !== "ice") continue;
        const g = (f.toGeoJSON(x, y, z) as GeoJSON.Feature).geometry;
        const polys = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
        for (const poly of polys) {
          const ring = poly[0] as LngLat[];
          const c0 = ring[0];
          const kx = 111.2 * Math.cos((c0[1] * Math.PI) / 180);
          let a = 0, cx = 0, cy = 0;
          for (let j = 0; j < ring.length - 1; j++) {
            const ax = (ring[j][0] - c0[0]) * kx, ay = (ring[j][1] - c0[1]) * 111.2;
            const bx = (ring[j + 1][0] - c0[0]) * kx, by = (ring[j + 1][1] - c0[1]) * 111.2;
            a += ax * by - bx * ay;
            cx += ring[j][0]; cy += ring[j][1];
          }
          const cen: LngLat = [cx / Math.max(1, ring.length - 1), cy / Math.max(1, ring.length - 1)];
          const near = points.some((p) => Math.hypot((cen[0] - p[0]) * 111.2 * Math.cos((p[1] * Math.PI) / 180), (cen[1] - p[1]) * 111.2) <= radiusKm);
          if (near) area += Math.abs(a) / 2;
        }
      }
    }),
  );
  return area;
}

/**
 * Für Verbindungswege zu Fuß: Wege (Ebene „transportation“: Pfade, Fahrwege, Straßen – ohne Autobahn/Bahn),
 * Flüsse/Bäche, Wasserflächen und Gletscher im Ausschnitt [W, S, O, N] (Zoom 13, bei großen Ausschnitten 12).
 */
export async function hikeLayersInBbox(bbox: [number, number, number, number], fetchFn: typeof fetch = tileFetch): Promise<{ paths: LngLat[][]; rivers: LngLat[][]; streams: LngLat[][]; water: LngLat[][]; glacier: LngLat[][]; wetland: LngLat[][] }> {
  const tmpl = await template(fetchFn);
  let z = 13;
  const count = (zz: number) => (lon2tile(bbox[2], zz) - lon2tile(bbox[0], zz) + 1) * (lat2tile(bbox[1], zz) - lat2tile(bbox[3], zz) + 1);
  // Wege (Pfade, Steige) enthalten die Kacheln erst ab Zoom 13 → möglichst dort bleiben
  while (z > 12 && count(z) > 160) z--;
  const out = { paths: [] as LngLat[][], rivers: [] as LngLat[][], streams: [] as LngLat[][], water: [] as LngLat[][], glacier: [] as LngLat[][], wetland: [] as LngLat[][] };
  const NO_WALK = new Set(["motorway", "trunk", "rail", "transit", "ferry", "aerialway", "busway"]);
  const jobs: Promise<void>[] = [];
  for (let x = lon2tile(bbox[0], z); x <= lon2tile(bbox[2], z); x++)
    for (let y = lat2tile(bbox[3], z); y <= lat2tile(bbox[1], z); y++)
      jobs.push(
        (async () => {
          const res = await fetchFn(tmpl.replace("{z}", String(z)).replace("{x}", String(x)).replace("{y}", String(y)));
          if (!res.ok) return;
          const vt = new VectorTile(new Pbf(new Uint8Array(await res.arrayBuffer())));
          const each = (name: string, fn: (props: Record<string, unknown>, g: GeoJSON.Geometry) => void) => {
            const l = vt.layers[name];
            if (l) for (let i = 0; i < l.length; i++) { const f = l.feature(i); fn(f.properties, (f.toGeoJSON(x, y, z) as GeoJSON.Feature).geometry); }
          };
          const lines = (g: GeoJSON.Geometry) => (g.type === "LineString" ? [g.coordinates] : g.type === "MultiLineString" ? g.coordinates : []) as LngLat[][];
          const rings = (g: GeoJSON.Geometry) => (g.type === "Polygon" ? [g.coordinates[0]] : g.type === "MultiPolygon" ? g.coordinates.map((p) => p[0]) : []) as LngLat[][];
          each("transportation", (p, g) => { if (!NO_WALK.has(String(p.class)) && p.brunnel !== "tunnel") out.paths.push(...lines(g)); });
          each("waterway", (p, g) => {
            if (p.brunnel === "tunnel" || p.brunnel === "bridge") return;
            (p.class === "river" || p.class === "canal" ? out.rivers : out.streams).push(...lines(g));
          });
          each("water", (_p, g) => out.water.push(...rings(g)));
          each("landcover", (p, g) => {
            if (p.class === "ice") out.glacier.push(...rings(g));
            else if (p.class === "wetland") out.wetland.push(...rings(g)); // Sumpf, Moor, Feuchtgebiet
          });
        })().catch(() => undefined),
      );
  await Promise.all(jobs);
  return out;
}


/**
 * Gletscherfläche (km²), die an den flussaufwärts verfolgten Flussläufen liegt: je Gletscher nur der Anteil seiner
 * Randpunkte, die höchstens `radiusKm` von den Linien entfernt sind (ein großer Eisschild im Nachbartal, der nur mit
 * einer Zunge heranreicht, zählt also nur anteilig).
 */
export async function glacierAreaNearLines(lines: LngLat[][], radiusKm = 3, fetchFn: typeof fetch = tileFetch): Promise<number> {
  const all = lines.flat();
  if (!all.length) return 0;
  const step = Math.max(1, Math.floor(all.length / 200));
  const pts = all.filter((_, i) => i % step === 0);
  const z = 9;
  const tmpl = await template(fetchFn);
  const tiles = new Set<string>();
  for (const p of pts) {
    const dLat = radiusKm / 111.2, dLon = radiusKm / (111.2 * Math.cos((p[1] * Math.PI) / 180));
    for (let x = lon2tile(p[0] - dLon, z); x <= lon2tile(p[0] + dLon, z); x++)
      for (let y = lat2tile(p[1] + dLat, z); y <= lat2tile(p[1] - dLat, z); y++) tiles.add(`${x}/${y}`);
  }
  const near = (c: LngLat) => pts.some((p) => Math.hypot((c[0] - p[0]) * 111.2 * Math.cos((p[1] * Math.PI) / 180), (c[1] - p[1]) * 111.2) <= radiusKm);
  const seen = new Set<string>();
  let area = 0;
  await Promise.all(
    [...tiles].map(async (k) => {
      const [x, y] = k.split("/").map(Number);
      const res = await fetchFn(tmpl.replace("{z}", String(z)).replace("{x}", String(x)).replace("{y}", String(y))).catch(() => null);
      if (!res?.ok) return;
      const layer = new VectorTile(new Pbf(new Uint8Array(await res.arrayBuffer()))).layers.landcover;
      if (!layer) return;
      for (let i = 0; i < layer.length; i++) {
        const f = layer.feature(i);
        if (f.properties.class !== "ice") continue;
        const g = (f.toGeoJSON(x, y, z) as GeoJSON.Feature).geometry;
        const polys = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
        for (const poly of polys) {
          const ring = poly[0] as LngLat[];
          const key = ring.slice(0, 3).map((p) => p.map((v) => v.toFixed(3)).join(",")).join(";");
          if (seen.has(key)) continue;
          seen.add(key);
          const c0 = ring[0], kx = 111.2 * Math.cos((c0[1] * Math.PI) / 180);
          let a = 0;
          for (let j = 0; j + 1 < ring.length; j++) a += ((ring[j][0] - c0[0]) * kx) * ((ring[j + 1][1] - c0[1]) * 111.2) - ((ring[j + 1][0] - c0[0]) * kx) * ((ring[j][1] - c0[1]) * 111.2);
          const rs = Math.max(1, Math.floor(ring.length / 60));
          const sample = ring.filter((_, j) => j % rs === 0);
          const share = sample.filter(near).length / sample.length;
          area += (Math.abs(a) / 2) * share;
        }
      }
    }),
  );
  return area;
}

const campTiles = new Map<string, Promise<import("./camp").CampLayers>>();
/**
 * Für den Zeltplatz-Filter: Gewässer, Sumpf, Wald/Gebüsch, Gebäude/Siedlung und Straßen/Bahn im Ausschnitt
 * (Zoom 14 – Gebäude und Gebüsch fehlen in gröberen Kacheln). Kacheln werden zwischengespeichert.
 */
export async function campLayersInBbox(bbox: [number, number, number, number], fetchFn: typeof fetch = tileFetch): Promise<import("./camp").CampLayers> {
  const tmpl = await template(fetchFn);
  let z = 14;
  const count = (zz: number) => (lon2tile(bbox[2], zz) - lon2tile(bbox[0], zz) + 1) * (lat2tile(bbox[1], zz) - lat2tile(bbox[3], zz) + 1);
  while (z > 12 && count(z) > 64) z--;
  // Pfade, Fahrwege und Steige stören nicht; Straßen, Bahn, Seilbahn schon
  const NOT_ROAD = new Set(["path", "track", "ferry", "bridleway", "footway", "cycleway"]);
  const BUILT = new Set(["residential", "commercial", "industrial", "retail", "railway", "garages", "cemetery", "military", "quarry", "farmyard", "suburb", "neighbourhood"]);
  const jobs: Promise<import("./camp").CampLayers>[] = [];
  for (let x = lon2tile(bbox[0], z); x <= lon2tile(bbox[2], z); x++)
    for (let y = lat2tile(bbox[3], z); y <= lat2tile(bbox[1], z); y++) {
      const key = `${z}/${x}/${y}`;
      let t = campTiles.get(key);
      if (!t) {
        t = (async () => {
          const out = { water: [] as LngLat[][], waterHoles: [] as LngLat[][], woodHoles: [] as LngLat[][], rivers: [] as LngLat[][], streams: [] as LngLat[][], wetland: [] as LngLat[][], wood: [] as LngLat[][], built: [] as LngLat[][], roads: [] as LngLat[][] };
          const res = await fetchFn(tmpl.replace("{z}", String(z)).replace("{x}", String(x)).replace("{y}", String(y)));
          if (res.status === 404 || res.status === 204) return out;
          if (!res.ok) throw new Error(`Vector tile HTTP ${res.status}`);
          const vt = new VectorTile(new Pbf(new Uint8Array(await res.arrayBuffer())));
          const each = (name: string, fn: (props: Record<string, unknown>, g: GeoJSON.Geometry) => void) => {
            const l = vt.layers[name];
            if (l) for (let i = 0; i < l.length; i++) { const f = l.feature(i); fn(f.properties, (f.toGeoJSON(x, y, z) as GeoJSON.Feature).geometry); }
          };
          const lines = (g: GeoJSON.Geometry) => (g.type === "LineString" ? [g.coordinates] : g.type === "MultiLineString" ? g.coordinates : []) as LngLat[][];
          const rings = (g: GeoJSON.Geometry) => (g.type === "Polygon" ? [g.coordinates[0]] : g.type === "MultiPolygon" ? g.coordinates.map((p) => p[0]) : []) as LngLat[][];
          each("transportation", (p, g) => { if (!NOT_ROAD.has(String(p.class)) && p.brunnel !== "tunnel") out.roads.push(...lines(g)); });
          each("waterway", (p, g) => {
            if (p.brunnel === "tunnel") return;
            (p.class === "river" || p.class === "canal" ? out.rivers : out.streams).push(...lines(g));
          });
          // innere Ringe: Inseln im Fluss, Lichtungen im Wald – gerade dort liegen oft Lagerplätze
          const holes = (g: GeoJSON.Geometry) => (g.type === "Polygon" ? g.coordinates.slice(1) : g.type === "MultiPolygon" ? g.coordinates.flatMap((p) => p.slice(1)) : []) as LngLat[][];
          each("water", (_p, g) => { out.water.push(...rings(g)); out.waterHoles.push(...holes(g)); });
          each("landcover", (p, g) => {
            if (p.class === "wetland") out.wetland.push(...rings(g));
            else if (p.class === "wood" || p.subclass === "scrub") { out.wood.push(...rings(g)); out.woodHoles.push(...holes(g)); } // Wald, Gebüsch
          });
          each("landuse", (p, g) => { if (BUILT.has(String(p.class))) out.built.push(...rings(g)); });
          each("building", (_p, g) => out.built.push(...rings(g)));
          return out;
        })();
        t.catch(() => campTiles.delete(key));
        campTiles.set(key, t);
      }
      jobs.push(t);
    }
  const parts = await Promise.all(jobs);
  const all = { water: [], waterHoles: [], woodHoles: [], rivers: [], streams: [], wetland: [], wood: [], built: [], roads: [] } as Required<import("./camp").CampLayers>;
  for (const p of parts) for (const k of Object.keys(all) as (keyof typeof all)[]) all[k].push(...(p[k] ?? []));
  return all;
}
