// Aktueller Zustand aus der neuesten wolkenarmen Sentinel-2-Szene (Nutzer 02.12.2026): Szenenklassen (Schnee/Eis, Wolken),
// Echtfarbenbild zum Einblenden. Quelle: Earth Search (AWS Open Data, frei).

import proj4 from "proj4";
import type { LngLat } from "./geo";
import { openImage, STAC_SEARCH, utmDef, type Scene } from "./sentinel";
import { classStats, SCL, type SatNow } from "./satState";

export interface NowScene extends Scene {
  scl: string;
  visual: string;
}

/** Neueste Szenen (letzte `days` Tage), neueste zuerst */
export async function latestScenes(bbox: [number, number, number, number], days = 60, fetchFn: typeof fetch = fetch): Promise<NowScene[]> {
  const now = new Date();
  const from = new Date(now.getTime() - days * 864e5);
  const res = await fetchFn(STAC_SEARCH, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      collections: ["sentinel-2-l2a"],
      bbox,
      datetime: `${from.toISOString()}/${now.toISOString()}`,
      query: { "eo:cloud_cover": { lt: 70 } },
      sortby: [{ field: "properties.datetime", direction: "desc" }],
      limit: 20,
    }),
  });
  if (!res.ok) throw new Error(`Sentinel-2-Katalog HTTP ${res.status}`);
  const json = (await res.json()) as { features: { id: string; bbox: [number, number, number, number]; properties: Record<string, unknown>; assets: Record<string, { href: string }> }[] };
  const inside = (b: number[]) => b[0] <= bbox[0] && b[1] <= bbox[1] && b[2] >= bbox[2] && b[3] >= bbox[3];
  return json.features
    .filter((f) => ["green", "red", "nir", "scl", "visual"].every((k) => f.assets[k]?.href?.startsWith("https://")))
    .map((f) => ({
      id: f.id,
      bbox: f.bbox,
      date: String(f.properties.datetime).slice(0, 10),
      cloud: Number(f.properties["eo:cloud_cover"]),
      epsg: Number(f.properties["proj:epsg"] ?? String(f.properties["proj:code"] ?? "").replace("EPSG:", "")),
      green: f.assets.green.href, red: f.assets.red.href, nir: f.assets.nir.href, scl: f.assets.scl.href, visual: f.assets.visual.href,
    }))
    .filter((s) => s.epsg > 32600 && s.epsg < 32800)
    // ganze Strecke in der Kachel bevorzugen, sonst neueste
    .sort((a, b) => Number(inside(b.bbox)) - Number(inside(a.bbox)) || b.date.localeCompare(a.date));
}

/** Fenster eines COG für einen WGS84-Ausschnitt lesen, höchstens `maxPx` Pixel je Seite (über Übersichten verkleinert) */
async function readWindow(url: string, epsg: number, bbox: [number, number, number, number], maxPx: number, bands?: number[]) {
  const img = await openImage(url);
  const fwd = proj4("EPSG:4326", utmDef(epsg));
  const corners = [[bbox[0], bbox[1]], [bbox[0], bbox[3]], [bbox[2], bbox[1]], [bbox[2], bbox[3]]].map((p) => fwd.forward(p) as [number, number]);
  const [ox, oy] = img.getOrigin();
  const [rx, ry] = img.getResolution();
  const W = img.getWidth(), H = img.getHeight();
  const minE = Math.min(...corners.map((c) => c[0])), maxE = Math.max(...corners.map((c) => c[0]));
  const minN = Math.min(...corners.map((c) => c[1])), maxN = Math.max(...corners.map((c) => c[1]));
  const c0 = Math.max(0, Math.floor((minE - ox) / rx)), c1 = Math.min(W, Math.ceil((maxE - ox) / rx));
  const r0 = Math.max(0, Math.floor((maxN - oy) / ry)), r1 = Math.min(H, Math.ceil((minN - oy) / ry));
  if (c1 <= c0 || r1 <= r0) return null;
  const f = Math.max(1, Math.max(c1 - c0, r1 - r0) / maxPx);
  const w = Math.max(1, Math.round((c1 - c0) / f)), h = Math.max(1, Math.round((r1 - r0) / f));
  const data = (await img.readRasters({ window: [c0, r0, c1, r1], width: w, height: h, resampleMethod: "nearest", ...(bands ? { samples: bands } : {}) })) as unknown as ArrayLike<number>[];
  // Pixel → UTM → WGS84
  const pxE = (c1 - c0) * rx / w, pxN = (r1 - r0) * ry / h; // ry < 0
  const inv = proj4(utmDef(epsg), "EPSG:4326");
  const toLL = (i: number, j: number) => inv.forward([ox + c0 * rx + (i + 0.5) * pxE, oy + r0 * ry + (j + 0.5) * pxN]) as LngLat;
  const fromLL = (p: LngLat) => {
    const [e, n] = fwd.forward(p) as [number, number];
    return [Math.floor((e - ox - c0 * rx) / pxE), Math.floor((n - oy - r0 * ry) / pxN)] as [number, number];
  };
  const edges = { tl: inv.forward([ox + c0 * rx, oy + r0 * ry]) as LngLat, tr: inv.forward([ox + c1 * rx, oy + r0 * ry]) as LngLat, br: inv.forward([ox + c1 * rx, oy + r1 * ry]) as LngLat, bl: inv.forward([ox + c0 * rx, oy + r1 * ry]) as LngLat };
  return { data, w, h, toLL, fromLL, edges };
}

const sclAt = (win: NonNullable<Awaited<ReturnType<typeof readWindow>>>, p: LngLat) => {
  const [i, j] = win.fromLL(p);
  return i < 0 || j < 0 || i >= win.w || j >= win.h ? SCL.NODATA : win.data[0][j * win.w + i];
};

/**
 * Zustand der neuesten brauchbaren Szene: Wolken über dem Fluss, Schnee/Eis am Fluss und im Umkreis (oberhalb der Strecke). `elevations` liefert Höhen für Punkte (für „oberhalb der Strecke“).
 */
export async function satelliteNow(
  profile: { d: number; p: LngLat; z: number }[],
  elevations?: (pts: LngLat[]) => Promise<number[]>,
): Promise<SatNow | null> {
  const line = profile.map((q) => q.p);
  const lons = line.map((p) => p[0]), lats = line.map((p) => p[1]);
  const pad = 0.004;
  const lineBox: [number, number, number, number] = [Math.min(...lons) - pad, Math.min(...lats) - pad, Math.max(...lons) + pad, Math.max(...lats) + pad];
  const lat0 = (lineBox[1] + lineBox[3]) / 2, dLat = 0.1, dLon = 0.1 / Math.cos((lat0 * Math.PI) / 180);
  const areaBox: [number, number, number, number] = [lineBox[0] - dLon, lineBox[1] - dLat, lineBox[2] + dLon, lineBox[3] + dLat];
  const scenes = await latestScenes(lineBox);
  const centers = profile.filter((_, i) => i % Math.max(1, Math.floor(profile.length / 300)) === 0).map((q) => q.p);
  // neueste Szene, über der der Fluss überwiegend wolkenfrei ist (höchstens 5 prüfen)
  for (const sc of scenes.slice(0, 5)) {
    const win = await readWindow(sc.scl, sc.epsg, lineBox, 1500).catch(() => null);
    if (!win) continue;
    const corridor = classStats(centers.map((p) => sclAt(win, p)));
    if (corridor.valid < centers.length * 0.5 || corridor.clear < 0.6) continue;
    // Umkreis (~10 km) grob, Schnee oberhalb der höchsten Stelle der Strecke
    const area = await readWindow(sc.scl, sc.epsg, areaBox, 160).catch(() => null);
    const areaStats = area ? classStats(area.data[0]) : corridor;
    let above: SatNow["above"] = null;
    if (area && elevations) {
      const pts: LngLat[] = [];
      for (let j = 0; j < area.h; j++) for (let i = 0; i < area.w; i++) pts.push(area.toLL(i, j));
      const z = await elevations(pts).catch(() => null);
      const zTop = Math.max(...profile.map((q) => q.z));
      if (z) above = classStats(area.data[0], z.map((v) => Number.isFinite(v) && v > zTop + 100));
    }
    return { date: sc.date, lat: lat0, sceneCloud: sc.cloud, corridor, above, area: areaStats, scene: { id: sc.id, visual: sc.visual, epsg: sc.epsg } };
  }
  return null;
}

/** Echtfarbenbild der Szene um die Strecke als Bild-URL + Ecken (für eine MapLibre-image-Ebene) */
export async function satImage(scene: SatNow["scene"], bbox: [number, number, number, number], maxPx = 1600): Promise<{ url: string; coordinates: [LngLat, LngLat, LngLat, LngLat] } | null> {
  const win = await readWindow(scene.visual, scene.epsg, bbox, maxPx, [0, 1, 2]);
  if (!win) return null;
  const cv = document.createElement("canvas");
  cv.width = win.w; cv.height = win.h;
  const ctx = cv.getContext("2d")!;
  const im = ctx.createImageData(win.w, win.h);
  const [r, g, b] = win.data;
  for (let i = 0; i < win.w * win.h; i++) {
    im.data[i * 4] = r[i]; im.data[i * 4 + 1] = g[i]; im.data[i * 4 + 2] = b[i];
    im.data[i * 4 + 3] = r[i] === 0 && g[i] === 0 && b[i] === 0 ? 0 : 255;
  }
  ctx.putImageData(im, 0, 0);
  return { url: cv.toDataURL("image/jpeg", 0.85), coordinates: [win.edges.tl, win.edges.tr, win.edges.br, win.edges.bl] };
}
