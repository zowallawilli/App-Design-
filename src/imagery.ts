// Herkunft, Aufnahmedatum und Auflösung des hochauflösenden Luft-/Satellitenbilds
// (Esri World Imagery) an beliebigen Punkten. Esri veröffentlicht dazu je Bildstand einen
// Metadaten-Dienst mit Layern je Auflösungsstufe (SRC_DATE, SRC_RES, NICE_NAME …).

import type { LngLat } from "./geo";
import { timedFetch } from "./net";

/** Zeitlimits je Anfrage (Prüfung 28.12.2026: langsamer Dienst ließ die Kopfzeile minutenlang bei „loading …“) */
const POINT_MS = 12000, BATCH_MS = 15000;

const META_ROOT = "https://metadata.maptiles.arcgis.com/arcgis/rest/services";

export interface ImageryInfo {
  /** Aufnahmedatum (YYYY-MM-DD) */
  date: string;
  /** Bodenauflösung in m */
  resolution: number;
  /** Quelle, z. B. „Slovenia2023“ / „GURS“ oder „Vivid“ / „Vantor“ */
  name: string;
  provider: string;
  /** feinste Kachelstufe, bis zu der Esri dieses Bild herausgibt (z. B. 17 am Charyn Canyon trotz 0,34 m) */
  maxLevel?: number;
}

let serviceUrl: Promise<string> | null = null;

/** Neuesten Metadaten-Dienst ermitteln (entspricht dem aktuell angezeigten Bildstand). */
export function metadataService(fetchFn: typeof fetch = fetch): Promise<string> {
  if (!serviceUrl) {
    serviceUrl = timedFetch(POINT_MS, fetchFn)(`${META_ROOT}?f=json`)
      .then((r) => r.json())
      .then((d: { services: { name: string }[] }) => {
        const names = d.services.map((s) => s.name).filter((n) => /^World_Imagery_Metadata_\d{4}_r\d+$/.test(n)).sort();
        if (!names.length) throw new Error("no image metadata found");
        return `${META_ROOT}/${names[names.length - 1]}/MapServer`;
      });
    serviceUrl.catch(() => (serviceUrl = null));
  }
  return serviceUrl;
}

/** Metadaten-Layer: 0 = 1,9 cm … 13 = 150 m. Detailbild: 7,5 cm … 2,4 m; für die gerade sichtbare Stufe
 *  auch die groben Übersichtsbilder (bis 150 m), die Esri beim Herauszoomen zeigt – oft andere Jahreszeit. */
const LAYERS_DETAIL = [2, 3, 4, 5, 6, 7];
const LAYERS_ALL = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13];

const parseDate = (v: string | number | null | undefined) => {
  if (v === null || v === undefined || v === "" || String(v) === "null") return ""; // Übersichtsbilder ohne Datum
  const s = String(v);
  return s.length === 8 ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : s;
};

/**
 * Bildinfo an einem Punkt für die Detailstufe `zoom` (Kachel-Zoom der Karte).
 * Bei mehreren Treffern gewinnt der mit der höchsten Zeichenreihenfolge (das sichtbare Bild).
 * `zoom = "max"`: das Bild der feinsten verfügbaren Stufe – das, was man bei stärkster Vergrößerung sieht
 * (Referenz für Pegel/Wasserstand; Esri zeigt in gröberen Stufen teils ältere/andere Aufnahmen).
 */
export async function imageryAt(p: LngLat, zoom: number | "max" = "max", fetchFn: typeof fetch = fetch): Promise<ImageryInfo | null> {
  const base = await metadataService(fetchFn);
  const tf = timedFetch(POINT_MS, fetchFn);
  const results = await Promise.all(
    (zoom === "max" ? LAYERS_DETAIL : LAYERS_ALL).map(async (l) => {
      const url =
        `${base}/${l}/query?geometry=${p[0]},${p[1]}&geometryType=esriGeometryPoint&inSR=4326` +
        `&spatialRel=esriSpatialRelIntersects&outFields=SRC_DATE,SRC_RES,NICE_NAME,NICE_DESC,MinMapLevel,MaxMapLevel,DrawOrder&returnGeometry=false&f=json`;
      // fehlgeschlagene Ebene einmal wiederholen (Inn 12/2026: sonst fehlte das Bilddatum in der Kopfzeile)
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const d = (await (await tf(url)).json()) as { error?: unknown; features?: { attributes: Record<string, string | number> }[] };
          if (d.error) throw new Error("Esri metadata: error");
          return d.features?.map((f) => f.attributes) ?? [];
        } catch {
          if (attempt === 0) await new Promise((r) => setTimeout(r, 800));
        }
      }
      return [];
    }),
  );
  return pickImagery(results.flat(), zoom);
}

type Attrs = Record<string, string | number>;

/** Aus allen Treffern an einem Punkt das sichtbare Bild wählen (siehe `imageryAt`). */
function pickImagery(flat: Attrs[], zoom: number | "max"): ImageryInfo | null {
  if (!flat.length) return null;
  let all: Attrs[];
  if (zoom === "max") {
    // feinste Stufe, die überhaupt ein Bild hat; dort das oberste
    const top = Math.max(...flat.map((a) => Number(a.MaxMapLevel) || 0));
    all = flat.filter((a) => (Number(a.MaxMapLevel) || 0) === top);
  } else {
    const hits = flat.filter((a) => Number(a.MinMapLevel) <= zoom && Number(a.MaxMapLevel) >= zoom);
    all = hits.length ? hits : flat;
  }
  all.sort((a, b) => Number(b.DrawOrder) - Number(a.DrawOrder) || Number(a.SRC_RES) - Number(b.SRC_RES));
  const a = all[0];
  const maxLevel = Number(a.MaxMapLevel);
  return { date: parseDate(a.SRC_DATE), resolution: Number(a.SRC_RES), name: String(a.NICE_NAME), provider: String(a.NICE_DESC), ...(Number.isFinite(maxLevel) ? { maxLevel } : {}) };
}

/** Punkt in Esri-Polygon (Ringe, gerade/ungerade-Regel – Löcher werden dadurch richtig behandelt) */
export function inRings(p: LngLat, rings: number[][][]): boolean {
  let inside = false;
  for (const r of rings) {
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [xi, yi] = r[i], [xj, yj] = r[j];
      if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

/**
 * Bildinfo (feinste Stufe) für viele Punkte auf einmal: je Metadaten-Ebene **eine** Anfrage mit allen Punkten
 * (Multipoint, Umrisse vereinfacht), Zuordnung zu den Punkten im Browser. Statt Punkte × 6 nur 6 Anfragen.
 */
export async function imageryAtMany(points: LngLat[], fetchFn: typeof fetch = fetch): Promise<(ImageryInfo | null)[]> {
  if (!points.length) return [];
  const base = await metadataService(fetchFn);
  const tf = timedFetch(BATCH_MS, fetchFn);
  const geom = JSON.stringify({ points: points.map((p) => [Math.round(p[0] * 1e6) / 1e6, Math.round(p[1] * 1e6) / 1e6]), spatialReference: { wkid: 4326 } });
  const perLayer = await Promise.all(
    LAYERS_DETAIL.map(async (l) => {
      const q = new URLSearchParams({
        geometry: geom, geometryType: "esriGeometryMultipoint", inSR: "4326", spatialRel: "esriSpatialRelIntersects",
        outFields: "SRC_DATE,SRC_RES,NICE_NAME,NICE_DESC,MinMapLevel,MaxMapLevel,DrawOrder",
        returnGeometry: "true", outSR: "4326", maxAllowableOffset: "0.00005", geometryPrecision: "6", f: "json",
      });
      // je Ebene mit Zeitlimit und einem zweiten Versuch; eine hängende Ebene blockiert nicht mehr alle
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const res = await tf(`${base}/${l}/query?${q}`);
          const d = (await res.json()) as { error?: unknown; features?: { attributes: Attrs; geometry?: { rings: number[][][] } }[] };
          if (d.error || !d.features) throw new Error("Esri metadata: batch query failed");
          return d.features;
        } catch (e) {
          if (attempt === 1) throw e;
        }
      }
      return [];
    }),
  );
  return points.map((p) => pickImagery(perLayer.flat().filter((f) => f.geometry && inRings(p, f.geometry.rings)).map((f) => f.attributes), "max"));
}

export interface ImageryStretch extends ImageryInfo {
  d0: number;
  d1: number;
}

/** Bildstände entlang einer Strecke (Stichproben alle `every` m, gleiche Bilder zusammengefasst). */
export async function imageryAlong(points: { d: number; p: LngLat }[], every = 1500, fetchFn: typeof fetch = fetch): Promise<ImageryStretch[]> {
  if (!points.length) return [];
  const total = points[points.length - 1].d;
  const n = Math.max(2, Math.round(total / every) + 1);
  const picks = Array.from({ length: n }, (_, k) => {
    const d = (total * k) / (n - 1);
    return points.reduce((b, q) => (Math.abs(q.d - d) < Math.abs(b.d - d) ? q : b));
  });
  // eine Sammelabfrage je Ebene; falls der Dienst sie ablehnt, wie früher Punkt für Punkt
  const infos = await imageryAtMany(picks.map((q) => q.p), fetchFn).catch(() =>
    Promise.all(picks.map((q) => imageryAt(q.p, "max", fetchFn).catch(() => null))),
  );
  const out: ImageryStretch[] = [];
  picks.forEach((q, k) => {
    const info = infos[k];
    if (!info) return;
    const last = out[out.length - 1];
    if (last && last.date === info.date && last.name === info.name) last.d1 = q.d;
    else out.push({ ...info, d0: q.d, d1: q.d });
  });
  // Lücken zwischen Stichproben dem jeweils vorherigen Bild zuschlagen
  out.forEach((s, i) => (s.d1 = out[i + 1] ? out[i + 1].d0 : total));
  if (out[0]) out[0].d0 = 0;
  return out;
}
