// Hintergrund „Sentinel-2“ (Nutzer 28.12.2026): nur das aktuelle Bild – neueste wolkenarme Szene der letzten 60 Tage
// im Kartenausschnitt (satNow.latestViewImage), als Bild-Ebene `s2-now` direkt über den Kachel-Hintergründen.
// Lädt erst, wenn der Hintergrund gewählt ist; bei Verschieben/Vergrößern neu. Nur Bild und Datum, keine Deutung.

import type maplibregl from "maplibre-gl";
import { latestViewImage } from "../satNow";
import { withTimeout } from "../net";
import { fmtDate, map, updateImageDate } from "../main";

/** darunter kein Laden (Ausschnitt größer als eine Sentinel-2-Kachel, Bild zu grob) */
export const SAT_BASE_MIN_ZOOM = 10;

type St = { kind: "off" | "zoom" | "loading" | "none" | "error" } | { kind: "done"; date: string };
let on = false;
let state: St = { kind: "off" };
let req = 0;
/** geladener Ausschnitt [W, S, O, N] und Zoom beim Laden */
let loaded: { bbox: [number, number, number, number]; zoom: number } | null = null;
let timer = 0;

/** Text für die Kopfzeile (#img-date) */
export function satBaseText(): string {
  switch (state.kind) {
    case "zoom": return "Sentinel-2: zoom in to load the latest image";
    case "loading": return "Sentinel-2: searching latest image …";
    case "none": return "Sentinel-2: no cloud-free image here in the last 60 days";
    case "error": return "Sentinel-2 not reachable – move the map to try again";
    case "done": return `Sentinel-2 · ${fmtDate(state.date)} · 10 m`;
    default: return "";
  }
}

function setState(s: St) {
  state = s;
  void updateImageDate();
}

/** erste Ebene über den Kachel-Hintergründen (Bild liegt darunter, unter Strecke, Namen, Markern) */
function layerAbove(): string | undefined {
  const ids = map.getStyle().layers.map((l) => l.id);
  return ids.find((id) => !id.startsWith("base-") && id !== "s2-now");
}

function show(visible: boolean) {
  if (map.getLayer("s2-now")) map.setLayoutProperty("s2-now", "visibility", visible ? "visible" : "none");
}

const inside = (a: [number, number, number, number], b: [number, number, number, number]) => a[0] >= b[0] && a[1] >= b[1] && a[2] <= b[2] && a[3] <= b[3];

async function load() {
  if (!on) return;
  if (map.getZoom() < SAT_BASE_MIN_ZOOM) { show(false); loaded = null; return setState({ kind: "zoom" }); }
  const b = map.getBounds();
  const view: [number, number, number, number] = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()];
  // gleicher Ausschnitt und nicht deutlich feiner → nichts zu tun
  if (loaded && inside(view, loaded.bbox) && map.getZoom() < loaded.zoom + 2 && state.kind !== "error") { show(state.kind === "done"); return; }
  const dx = (view[2] - view[0]) * 0.25, dy = (view[3] - view[1]) * 0.25;
  const bbox: [number, number, number, number] = [view[0] - dx, view[1] - dy, view[2] + dx, view[3] + dy];
  const id = ++req;
  setState({ kind: "loading" });
  let img: Awaited<ReturnType<typeof latestViewImage>> | "error";
  try {
    img = await withTimeout(latestViewImage(bbox), 30000, "error" as const);
  } catch {
    img = "error";
  }
  if (id !== req || !on) return;
  if (img === "error") return setState({ kind: "error" });
  loaded = { bbox, zoom: map.getZoom() };
  if (!img) { show(false); return setState({ kind: "none" }); }
  const srcImg = map.getSource("s2-now") as maplibregl.ImageSource | undefined;
  if (srcImg) srcImg.updateImage({ url: img.url, coordinates: img.coordinates });
  else {
    map.addSource("s2-now", { type: "image", url: img.url, coordinates: img.coordinates });
    map.addLayer({ id: "s2-now", type: "raster", source: "s2-now", paint: { "raster-fade-duration": 0 } }, layerAbove());
  }
  show(true);
  setState({ kind: "done", date: img.date });
}

/** Hintergrund Sentinel-2 an/aus (aus dem Klick-Handler der Hintergrund-Knöpfe) */
export function setSatBase(v: boolean) {
  on = v;
  if (!v) { show(false); req++; state = { kind: "off" }; return; }
  void load();
}

/** Verdrahtung (aus main, keine Top-Level-Seiteneffekte) */
export function initSatBase() {
  map.on("moveend", () => {
    if (!on) return;
    clearTimeout(timer);
    timer = window.setTimeout(() => void load(), 800);
  });
}
