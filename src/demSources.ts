// Feinere, offene Höhenmodelle je Region (Nutzer 02.12.2026, Schritt 4) – wie Kartverket in Norwegen:
//   USGS 3DEP        USA inkl. Alaska/Hawaii   ArcGIS ImageServer, beste verfügbare Auflösung (Lidar 1 m … 1/3")
//   swissALTI3D      Schweiz                   swisstopo STAC, 1-km-Kacheln als Cloud-GeoTIFF, 2 m
//   ArcticDEM v4.1   Island, Grönland,         PGC/AWS Open Data, 50-km-Kacheln als Cloud-GeoTIFF, 2 m;
//                    Spitzbergen, Arktis-Kanada  Oberflächenmodell (Bäume/Gebäude) – daher nur in baumlosen Gebieten
// Jede Quelle liefert 256×256-Web-Mercator-Kacheln (Float32, NaN = keine Daten); Lücken füllt dem.ts aus dem globalen Modell.
// Alle Dienste sind kostenlos, ohne Schlüssel und erlauben Abfragen aus dem Browser (CORS „*“, geprüft 02.12.2026).

import proj4 from "proj4";
import { tileBounds3857, tileLngLatBounds } from "./dem";

export type FineSource = "usgs" | "swiss" | "arcticdem";
export const FINE_LABEL: Record<FineSource, string> = {
  usgs: "USGS 3DEP (Lidar bis 1 m)",
  swiss: "swissALTI3D (2 m)",
  arcticdem: "ArcticDEM (2 m, Oberflächenmodell)",
};
const TILE = 256;
type BBox = [number, number, number, number];

const inBox = (b: BBox, r: BBox) => b[2] > r[0] && b[0] < r[2] && b[3] > r[1] && b[1] < r[3];
const CONUS: BBox = [-125, 24.3, -66.8, 49.4];
const ALASKA: BBox = [-170, 51, -129.9, 71.5];
const HAWAII: BBox = [-160.6, 18.8, -154.7, 22.4];
const SWISS: BBox = [5.95, 45.81, 10.5, 47.81];
/** baumlose Gebiete mit ArcticDEM: Island, Grönland, Spitzbergen, arktisches Kanada (nördlich ~64°) */
const ARCTIC_TREELESS: BBox[] = [[-24.6, 63.2, -13.3, 66.6], [-73.5, 59.5, -11, 84], [10, 76, 34, 81], [-141, 64, -60, 84]];

/** Feinste Quelle für eine Kachel ([W, S, O, N]); Norwegen bleibt bei Kartverket (vorher in dem.ts) */
export function fineSourceFor(b: BBox): FineSource | null {
  if (inBox(b, CONUS) || inBox(b, ALASKA) || inBox(b, HAWAII)) return "usgs"; // Alaska: 3DEP (Geländemodell) vor ArcticDEM
  if (inBox(b, SWISS)) return "swiss";
  // ArcticDEM ist ein Oberflächenmodell (Baumkronen) – nur in baumlosen Gebieten. Im Wald (Oulankajoki, Finnland) ergab es
  // ein flacheres Profil als das globale Modell (steilster Abschnitt 6,6 statt 12,9 m/km) – Unterschätzen wäre gefährlicher.
  if (ARCTIC_TREELESS.some((r) => inBox(b, r))) return "arcticdem";
  return null;
}

// ---------------------------------------------------------------------------
// Umrechnung: Raster in einer Projektion → Web-Mercator-Kachel (bilinear)

/** Raster mit Ausdehnung in Projektionsmetern [minx, miny, maxx, maxy], Zeile 0 = Norden */
export interface Raster { data: ArrayLike<number>; w: number; h: number; bbox: BBox; nodata?: number }

/**
 * Pixelmitten der Kachel → Projektion (über ein grobes 17×17-Gitter, dazwischen linear) → bilinear aus den Rastern.
 * Liefert NaN, wo kein Raster Daten hat; null, wenn gar keine Daten.
 */
export function resampleToTile(rasters: Raster[], z: number, x: number, y: number, toProj: (lonlat: [number, number]) => [number, number]): Float32Array | null {
  const [w, s, e, n] = tileLngLatBounds(z, x, y);
  const G = 16;
  const grid: [number, number][] = [];
  for (let j = 0; j <= G; j++) {
    // Breite in Mercator gleichmäßig (Kachel ist in Mercator quadratisch)
    const my = Math.log(Math.tan(Math.PI / 4 + (n * Math.PI) / 360)) + (j / G) * (Math.log(Math.tan(Math.PI / 4 + (s * Math.PI) / 360)) - Math.log(Math.tan(Math.PI / 4 + (n * Math.PI) / 360)));
    const lat = ((2 * Math.atan(Math.exp(my)) - Math.PI / 2) * 180) / Math.PI;
    for (let i = 0; i <= G; i++) grid.push(toProj([w + ((e - w) * i) / G, lat]));
  }
  const out = new Float32Array(TILE * TILE).fill(NaN);
  let any = false;
  for (let r = 0; r < TILE; r++) {
    const fy = ((r + 0.5) / TILE) * G, j = Math.min(G - 1, Math.floor(fy)), ty = fy - j;
    for (let c = 0; c < TILE; c++) {
      const fx = ((c + 0.5) / TILE) * G, i = Math.min(G - 1, Math.floor(fx)), tx = fx - i;
      const k = j * (G + 1) + i;
      const px = (grid[k][0] * (1 - tx) + grid[k + 1][0] * tx) * (1 - ty) + (grid[k + G + 1][0] * (1 - tx) + grid[k + G + 2][0] * tx) * ty;
      const py = (grid[k][1] * (1 - tx) + grid[k + 1][1] * tx) * (1 - ty) + (grid[k + G + 1][1] * (1 - tx) + grid[k + G + 2][1] * tx) * ty;
      for (const ra of rasters) {
        if (px < ra.bbox[0] || px > ra.bbox[2] || py < ra.bbox[1] || py > ra.bbox[3]) continue;
        const cx = ((px - ra.bbox[0]) / (ra.bbox[2] - ra.bbox[0])) * ra.w - 0.5;
        const cy = ((ra.bbox[3] - py) / (ra.bbox[3] - ra.bbox[1])) * ra.h - 0.5;
        const x0 = Math.max(0, Math.min(ra.w - 1, Math.floor(cx))), y0 = Math.max(0, Math.min(ra.h - 1, Math.floor(cy)));
        const x1 = Math.min(ra.w - 1, x0 + 1), y1 = Math.min(ra.h - 1, y0 + 1);
        const ax = Math.max(0, Math.min(1, cx - x0)), ay = Math.max(0, Math.min(1, cy - y0));
        const v = [ra.data[y0 * ra.w + x0], ra.data[y0 * ra.w + x1], ra.data[y1 * ra.w + x0], ra.data[y1 * ra.w + x1]];
        if (v.some((q) => !Number.isFinite(q) || q === ra.nodata || q < -500 || q > 9000)) continue;
        out[r * TILE + c] = (v[0] * (1 - ax) + v[1] * ax) * (1 - ay) + (v[2] * (1 - ax) + v[3] * ax) * ay;
        any = true;
        break;
      }
    }
  }
  return any ? out : null;
}

// ---------------------------------------------------------------------------
// Cloud-GeoTIFF lesen (Ausschnitt, passende Übersichtsstufe wählt geotiff selbst)

type GeoTIFF = Awaited<ReturnType<(typeof import("geotiff"))["fromUrl"]>>;
const tiffCache = new Map<string, Promise<GeoTIFF>>();
function openTiff(url: string): Promise<GeoTIFF> {
  let t = tiffCache.get(url);
  if (!t) {
    t = import("geotiff").then(({ fromUrl }) => fromUrl(url));
    t.catch(() => tiffCache.delete(url));
    tiffCache.set(url, t);
    if (tiffCache.size > 60) tiffCache.delete(tiffCache.keys().next().value!);
  }
  return t;
}

/** Ausschnitt `want` (Projektionsmeter) aus einem COG, etwa `px` Pixel breit; null außerhalb */
async function readCog(url: string, want: BBox, px: number): Promise<Raster | null> {
  const tiff = await openTiff(url);
  const img = await tiff.getImage();
  const ib = img.getBoundingBox() as BBox;
  const bb: BBox = [Math.max(ib[0], want[0]), Math.max(ib[1], want[1]), Math.min(ib[2], want[2]), Math.min(ib[3], want[3])];
  if (bb[2] <= bb[0] || bb[3] <= bb[1]) return null;
  const nat = img.getResolution()[0];
  const w = Math.max(2, Math.min(Math.ceil((bb[2] - bb[0]) / nat), Math.ceil(px * ((bb[2] - bb[0]) / (want[2] - want[0])))));
  const h = Math.max(2, Math.round((w * (bb[3] - bb[1])) / (bb[2] - bb[0])));
  const nd = img.getGDALNoData();
  const rs = (await tiff.readRasters({ bbox: bb, width: w, height: h, resampleMethod: "bilinear", samples: [0] })) as unknown as ArrayLike<number>[];
  return { data: rs[0], w, h, bbox: bb, nodata: nd ?? undefined };
}

/** Ausdehnung der Kachel in einer Projektion (Ecken + Kantenmitten, mit Rand) */
function projBox(z: number, x: number, y: number, toProj: (p: [number, number]) => [number, number], pad: number): BBox {
  const [w, s, e, n] = tileLngLatBounds(z, x, y);
  const pts = [[w, s], [w, n], [e, s], [e, n], [(w + e) / 2, s], [(w + e) / 2, n], [w, (s + n) / 2], [e, (s + n) / 2]].map((p) => toProj(p as [number, number]));
  return [Math.min(...pts.map((p) => p[0])) - pad, Math.min(...pts.map((p) => p[1])) - pad, Math.max(...pts.map((p) => p[0])) + pad, Math.max(...pts.map((p) => p[1])) + pad];
}

// ---------------------------------------------------------------------------
// ArcticDEM v4.1 (EPSG:3413, Polarstereographisch Nord)

export const ARCTIC_PROJ = "+proj=stere +lat_0=90 +lat_ts=70 +lon_0=-45 +k=1 +x_0=0 +y_0=0 +datum=WGS84 +units=m +no_defs";
const ARCTIC_BASE = "https://pgc-opendata-dems.s3.us-west-2.amazonaws.com/arcticdem/mosaics/v4.1/2m";
const toArctic = proj4("EPSG:4326", ARCTIC_PROJ);

/** 50-km-Kachel der ArcticDEM-Mosaik-Version 4.1 für einen Punkt in EPSG:3413 (Name „ZZ_SS_a_b“, a = Nord-/Südhälfte) */
export function arcticTileName(px: number, py: number): string {
  const ix = px + 4_000_000, iy = py + 4_000_000;
  const col = Math.floor(ix / 100_000) + 1, row = Math.floor(iy / 100_000) + 1;
  const b = Math.floor((ix % 100_000) / 50_000) + 1, a = Math.floor((iy % 100_000) / 50_000) + 1;
  const p2 = (v: number) => String(v).padStart(2, "0");
  return `${p2(row)}_${p2(col)}_${a}_${b}`;
}
export const arcticUrl = (name: string) => `${ARCTIC_BASE}/${name.slice(0, 5)}/${name}_2m_v4.1_dem.tif`;

async function arcticTile(z: number, x: number, y: number): Promise<Float32Array | null> {
  const fwd = (p: [number, number]) => toArctic.forward(p) as [number, number];
  const box = projBox(z, x, y, fwd, 20);
  const names = new Set([arcticTileName(box[0], box[1]), arcticTileName(box[0], box[3]), arcticTileName(box[2], box[1]), arcticTileName(box[2], box[3])]);
  const rasters = (await Promise.all([...names].map((nm) => readCog(arcticUrl(nm), box, TILE * 1.5).catch(() => null)))).filter((r): r is Raster => !!r);
  return rasters.length ? resampleToTile(rasters, z, x, y, fwd) : null;
}

// ---------------------------------------------------------------------------
// swissALTI3D (EPSG:2056, LV95) über den STAC-Katalog von swisstopo

export const SWISS_PROJ = "+proj=somerc +lat_0=46.9524055555556 +lon_0=7.43958333333333 +k_0=1 +x_0=2600000 +y_0=1200000 +ellps=bessel +towgs84=674.374,15.056,405.346,0,0,0,0 +units=m +no_defs";
const SWISS_STAC = "https://data.geo.admin.ch/api/stac/v0.9/collections/ch.swisstopo.swissalti3d/items";
const toSwiss = proj4("EPSG:4326", SWISS_PROJ);

/** Je 1-km-Kachel die neueste Ausgabe, Datei mit 2 m Auflösung */
export function pickSwissAssets(features: { id: string; assets: Record<string, { href: string }> }[]): string[] {
  const best = new Map<string, { year: number; href: string }>();
  for (const f of features) {
    const m = /^swissalti3d_(\d{4})_(\d+-\d+)$/.exec(f.id);
    if (!m) continue;
    const a = Object.values(f.assets).find((x) => /_2_2056_5728\.tif$/.test(x.href));
    if (!a) continue;
    const year = Number(m[1]), old = best.get(m[2]);
    if (!old || year > old.year) best.set(m[2], { year, href: a.href });
  }
  return [...best.values()].map((b) => b.href);
}

type SwissFeature = { id: string; bbox: BBox; assets: Record<string, { href: string }> };
/** Katalog je Zoom-12-Kachel (~6 km) einmal abfragen und für alle feineren Kacheln darin nutzen */
const swissCatalog = new Map<string, Promise<SwissFeature[]>>();
function swissItems(z: number, x: number, y: number, fetchFn: typeof fetch): Promise<SwissFeature[]> {
  const pz = Math.min(z, 12), f = 2 ** (z - pz), px = Math.floor(x / f), py = Math.floor(y / f);
  const key = `${pz}/${px}/${py}`;
  let p = swissCatalog.get(key);
  if (!p) {
    const b = tileLngLatBounds(pz, px, py);
    p = (async () => {
      const out: SwissFeature[] = [];
      let url: string | null = `${SWISS_STAC}?bbox=${b.map((v) => v.toFixed(5)).join(",")}&limit=100`;
      for (let page = 0; url && page < 5; page++) {
        const res = await fetchFn(url);
        if (!res.ok) throw new Error(`swisstopo HTTP ${res.status}`);
        const j = (await res.json()) as { features?: SwissFeature[]; links?: { rel: string; href: string }[] };
        out.push(...(j.features ?? []));
        url = j.links?.find((l) => l.rel === "next")?.href ?? null;
      }
      return out;
    })();
    p.catch(() => swissCatalog.delete(key));
    swissCatalog.set(key, p);
  }
  return p;
}

async function swissTile(z: number, x: number, y: number, fetchFn: typeof fetch): Promise<Float32Array | null> {
  const tb = tileLngLatBounds(z, x, y);
  const feats = (await swissItems(z, x, y, fetchFn)).filter((f) => !f.bbox || inBox(f.bbox, tb));
  const hrefs = pickSwissAssets(feats);
  if (!hrefs.length) return null;
  const fwd = (p: [number, number]) => toSwiss.forward(p) as [number, number];
  const box = projBox(z, x, y, fwd, 10);
  const rasters = (await Promise.all(hrefs.map((h) => readCog(h, box, TILE * 1.5).catch(() => null)))).filter((r): r is Raster => !!r);
  return rasters.length ? resampleToTile(rasters, z, x, y, fwd) : null;
}

// ---------------------------------------------------------------------------
// USGS 3DEP: Kachel direkt in Web-Mercator vom ImageServer

const USGS = "https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage";
export function usgsUrl(z: number, x: number, y: number): string {
  const b = tileBounds3857(z, x, y);
  return `${USGS}?bbox=${b.map((v) => v.toFixed(2)).join(",")}&bboxSR=3857&imageSR=3857&size=${TILE},${TILE}&format=tiff&pixelType=F32&interpolation=RSP_BilinearInterpolation&f=image`;
}
async function usgsTile(z: number, x: number, y: number, fetchFn: typeof fetch): Promise<Float32Array | null> {
  const res = await fetchFn(usgsUrl(z, x, y));
  if (!res.ok) throw new Error(`USGS HTTP ${res.status}`);
  if (!(res.headers.get("content-type") ?? "").includes("tiff")) return null;
  const { fromArrayBuffer } = await import("geotiff");
  const img = await (await fromArrayBuffer(await res.arrayBuffer())).getImage();
  const [band] = (await img.readRasters()) as unknown as [ArrayLike<number>];
  if (band.length !== TILE * TILE) return null;
  const out = Float32Array.from(band, (v) => (Number.isFinite(v) && v > -500 && v < 9000 ? v : NaN));
  return out.some((v) => !Number.isNaN(v)) ? out : null;
}

// ---------------------------------------------------------------------------
// Laden mit Zeitlimit, begrenzter Parallelität und Schutzschalter je Quelle

/** Zeitlimit je Kachel (ms); USGS antwortet beim ersten Aufruf teils erst nach ~10 s */
export const FINE_TIMEOUT: Record<FineSource, number> = { usgs: 25000, swiss: 15000, arcticdem: 15000 };
export const breakers: Record<FineSource, { failures: number; openUntil: number; lastError: string }> = {
  usgs: { failures: 0, openUntil: 0, lastError: "" },
  swiss: { failures: 0, openUntil: 0, lastError: "" },
  arcticdem: { failures: 0, openUntil: 0, lastError: "" },
};
let running = 0;
const queue: (() => void)[] = [];
async function limited<T>(fn: () => Promise<T>): Promise<T> {
  if (running >= 8) await new Promise<void>((r) => queue.push(r));
  running++;
  try { return await fn(); } finally { running--; queue.shift()?.(); }
}

/** Kachel der feinen Quelle (NaN = Lücke) oder null (keine Abdeckung); wirft bei Störung (dann globales Modell) */
export function loadFineTile(src: FineSource, z: number, x: number, y: number, fetchFn: typeof fetch = fetch): Promise<Float32Array | null> {
  const br = breakers[src];
  if (Date.now() < br.openUntil) return Promise.reject(new Error(br.lastError || "Dienst gestört"));
  return limited(async () => {
    const timeout = new Promise<never>((_, rej) => setTimeout(() => rej(new Error("Zeitüberschreitung")), FINE_TIMEOUT[src]));
    try {
      const job = src === "usgs" ? usgsTile(z, x, y, fetchFn) : src === "swiss" ? swissTile(z, x, y, fetchFn) : arcticTile(z, x, y);
      const t = await Promise.race([job, timeout]);
      br.failures = 0;
      return t;
    } catch (e) {
      br.lastError = (e as Error).message;
      if (++br.failures >= 3) br.openUntil = Date.now() + 60_000;
      throw e;
    }
  });
}
