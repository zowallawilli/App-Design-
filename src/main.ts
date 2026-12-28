import type { Notes } from "./notes";
import maplibregl, { type GeoJSONSource, type FilterSpecification, type StyleSpecification } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import "./style.css";

import { analyzeRiver, type Analysis } from "./analysis";
import { compositeTileLoader, demStats, ElevationSampler, kartverketBreaker, nearFineDem, nearNorway, TERRARIUM_URL, type DemSource } from "./dem";
import { breakers, FINE_LABEL, fineSourceFor } from "./demSources";
import { download, shareFile, toCsv, toGeoJson } from "./export";
import { type OsmPlace } from "./osmPlaces";
import { haversine, lineLength, locateOnLine, type LngLat } from "./geo";
import { geocode, waterwaysInBbox } from "./osm";
import { OFM_TILEJSON, hikeLayersInBbox, waterInBbox } from "./vectorWater";
import { checkOffRiver, offRiverText, type OffRiver } from "./offRiver";
import { findHike, type HikeResult } from "./hike";
import { PRESETS } from "./presets";
import { cacheKey, cachePut } from "./resultCache";
import { loadEsriTile } from "./esriTiles";
import { traceRiver } from "./route";
import { sentinelPoints, sentinelWater } from "./sentinel";
import { analyzeNarrows, GORGE_FINE, GORGE_GLOBAL, type NarrowKind, type NarrowsResult } from "./narrows";
import { imageryAt, type ImageryInfo, type ImageryStretch } from "./imagery";
import { type Basin, type Conditions, type Glacier, type Regime } from "./weather";
import { type Catchment } from "./catchment";
import { nveKey, resetGaugeCache, setNveKey, type GaugeMatch } from "./gauges";
import { streamPower, waveVelocityRange, WAVE_DEPTHS } from "./power";
import { type Breakline, type OrthoSource, type WhitewaterBin, type WhitewaterLabel, type WhitewaterSpot } from "./whitewater";
import { ghToken, uploadLabels } from "./githubUpload";
import { exportJson, loadHidden, loadLabels, saveHidden, mergeLabels, parseImport, saveLabels } from "./whitewaterStore";
import { clearGaugeMarker, clearImgMarkers, hideSatImage, loadFlowInfo, loadSat, rateMode, rated, ratingQ, renderFlowInfo, updateQOptions } from "./ui/flow";
import { computeSpots, renderWhitewater, runWhitewater, showLearnResult } from "./frozen/whitewaterUi";
import { analyzeTrib, loadTribs } from "./ui/tribs";
import { initSatBase, satBaseText, setSatBase } from "./ui/satBase";
import { initRotateGestures } from "./ui/rotate";
import { campOn, setCamp } from "./ui/camp";
import { drawChart, jumpTo } from "./ui/chart";
import { focusNarrow, hazards, loadOsm, renderHazards, renderOsm, renderTourNav, resetTourIndex, tour } from "./ui/places";
import { favSource, initFavMenu, renderFavs, toggleFavorite } from "./ui/favoritesUi";
import { fileBase, gpxFile, gpxText } from "./ui/exportUi";
import { addLabelAt, afterLabelChange, exportPlaces, moveLabelTo, ownMarkers, renderLabels, renderOwnList, renderOwnMarkers } from "./ui/ownPlaces";
import { hikeEditOf, hikeFromEdit, insertPopup, moveAnchor, nearestAnchor, renderEditHandles } from "./ui/edit";
import { renderTour, restoreTrip } from "./ui/tour";
import { initWhitewaterControls, setWwLearned, wwModels, wwParams } from "./frozen/whitewaterControls";
import { withTimeout } from "./net";
import { initMobileBar, isNarrow, touchText } from "./ui/mobile";
import { initShare, openSharedTour } from "./ui/share";
import { initReport } from "./ui/report";
import { initFirstHint } from "./ui/firstHint";
import { initLicences } from "./ui/licences";
import type { SatNow } from "./satState";
import { askConfirm } from "./ui/dialog";

// ---------- DOM ----------
export const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const statusEl = $("status");
export const setStatus = (msg: string, error = false) => {
  statusEl.textContent = msg;
  statusEl.classList.toggle("error", error);
};
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** ISO-Datum → „7 Sep 2023“ (feste Monatsnamen, unabhängig von der Browser-Sprache) */
export const fmtDate = (iso: string) => {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return m ? `${d} ${MONTHS[m - 1]} ${y}` : iso;
};
export const fmtKm = (m: number) => `${(m / 1000).toFixed(m < 10000 ? 2 : 1)} km`;

// ---------- Karte ----------
const BASEMAPS = {
  esri: {
    // eigenes Protokoll: fehlende feine Stufen werden aus der feinsten vorhandenen Kachel vergrößert (esriTiles.ts)
    tiles: ["esri://tile/{z}/{y}/{x}"],
    attribution: "Imagery © Esri, Vantor/Maxar, Earthstar Geographics et al.",
    maxzoom: 19,
  },
  topo: {
    tiles: ["https://tile.opentopomap.org/{z}/{x}/{y}.png"],
    attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors, SRTM | style © <a href="https://opentopomap.org">OpenTopoMap</a> (CC-BY-SA)',
    maxzoom: 17,
  },
} as const;
/** „s2“ = aktuelles Sentinel-2-Bild als Bild-Ebene `s2-now` (ui/satBase.ts), keine Kacheln (Nutzer 28.12.2026: nur das aktuelle Bild,
 *  nicht mehr das EOX-Mosaik 2023) */
type BaseKey = keyof typeof BASEMAPS | "s2";

export const empty = { type: "FeatureCollection", features: [] } as GeoJSON.FeatureCollection;


// Orts- und Flussnamen über Luftbild/Sentinel-2 (Nutzer 28.12.2026): OpenFreeMap-Vektorkacheln (OSM, kostenlos, ohne Schlüssel).
// Lateinische Umschrift bevorzugt (Zentralasien u. a.), sonst der Name vor Ort.
const LABEL_NAME = ["coalesce", ["get", "name:latin"], ["get", "name"]] as unknown as string;
const LABEL_HALO = { "text-halo-color": "rgba(15, 22, 18, 0.85)", "text-halo-width": 1.4, "text-halo-blur": 0.3 };
export const NAME_LAYERS = ["names-border-casing", "names-border", "names-country", "names-water-line", "names-water-point", "names-river", "names-place-small", "names-place"];
const BORDER_FILTER = ["all", ["==", ["get", "admin_level"], 2], ["!=", ["get", "maritime"], 1]] as unknown as FilterSpecification;
const KEY_NAMES = "packraft.names";
// Nebenflüsse / OSM-Stellen: Standard aus, eigene Knöpfe im Block „Paddle“ (Nutzer 28.12.2026)
const KEY_TRIBS = "packraft.showTribs", KEY_OSMP = "packraft.showOsmPlaces";
const flagOn = (k: string) => { try { return localStorage.getItem(k) === "1"; } catch { return false; } };
const saveFlag = (k: string, on: boolean) => { try { localStorage.setItem(k, on ? "1" : "0"); } catch { /* privater Modus */ } };
export const namesWanted = () => { try { return localStorage.getItem(KEY_NAMES) !== "0"; } catch { return true; } };

const style: StyleSpecification = {
  version: 8,
  glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
  sources: {
    names: { type: "vector", url: OFM_TILEJSON, attribution: '<a href="https://openfreemap.org">OpenFreeMap</a> <a href="https://openmaptiles.org/">© OpenMapTiles</a> <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap</a>' },
    ...Object.fromEntries(
      Object.entries(BASEMAPS).map(([k, b]) => [
        k,
        // Luftbild auf hochauflösenden Bildschirmen eine Stufe feiner laden (128 statt 256 px je Kachel)
        { type: "raster", tiles: [...b.tiles], tileSize: k === "esri" && window.devicePixelRatio >= 1.5 ? 128 : 256, attribution: b.attribution, maxzoom: b.maxzoom },
      ]),
    ),
    dem: {
      type: "raster-dem",
      tiles: [TERRARIUM_URL],
      encoding: "terrarium",
      tileSize: 256,
      maxzoom: 15,
      attribution: "Elevation: AWS Terrain Tiles (SRTM, EU-DEM et al.)",
    },
    river: { type: "geojson", data: empty },
    camp: { type: "geojson", data: empty },
    tour: { type: "geojson", data: empty },
    tribs: { type: "geojson", data: empty },
    "ww-labels": { type: "geojson", data: empty },
    narrows: { type: "geojson", data: empty },
    gauge: { type: "geojson", data: empty },
    section: { type: "geojson", data: empty },
    draft: { type: "geojson", data: empty },
    cursor: { type: "geojson", data: empty },
  },
  layers: [
    ...(Object.keys(BASEMAPS) as BaseKey[]).map((k) => ({
      id: `base-${k}`,
      type: "raster" as const,
      source: k,
      layout: { visibility: (k === "esri" ? "visible" : "none") as "visible" | "none" },
    })),
    // Zeltplatz-Filter: mögliche Lagerflächen (nur grün – Modell zu grob für eine Abstufung; Nutzer 01.12.2026)
    {
      id: "camp-fill", type: "fill", source: "camp", layout: { visibility: "none" },
      paint: { "fill-color": "#38b000", "fill-opacity": 0.5, "fill-antialias": false },
    },
    // Ländergrenzen zur Orientierung (Nutzer 28.12.2026): unter Strecke und Tour, ohne Seegrenzen
    {
      id: "names-border-casing", type: "line", source: "names", "source-layer": "boundary", filter: BORDER_FILTER,
      layout: { "line-join": "round", visibility: namesWanted() ? "visible" : "none" },
      paint: { "line-color": "#0f1612", "line-width": ["interpolate", ["linear"], ["zoom"], 4, 2.5, 10, 4.5, 15, 6], "line-opacity": 0.55 },
    },
    {
      id: "names-border", type: "line", source: "names", "source-layer": "boundary", filter: BORDER_FILTER,
      layout: { "line-join": "round", visibility: namesWanted() ? "visible" : "none" },
      paint: { "line-color": "#ffffff", "line-width": ["interpolate", ["linear"], ["zoom"], 4, 1, 10, 2, 15, 2.6], "line-dasharray": [5, 2, 1, 2] },
    },
    { id: "river", type: "line", source: "river", paint: { "line-color": "#7fd3ff", "line-width": 3, "line-opacity": 0.85 } },
    // Nebenflüsse (anklicken = analysieren)
    { id: "tribs-hit", type: "line", source: "tribs", layout: { visibility: flagOn(KEY_TRIBS) ? "visible" : "none" }, paint: { "line-color": "#000", "line-width": 14, "line-opacity": 0 } },
    { id: "tribs", type: "line", source: "tribs", layout: { "line-cap": "round", visibility: flagOn(KEY_TRIBS) ? "visible" : "none" }, paint: { "line-color": "#00b4d8", "line-width": 3.5, "line-dasharray": [1.2, 1.2] } },
    // weitere Abschnitte der Tour (blass) und Verbindungswege
    { id: "tour-river", type: "line", source: "tour", filter: ["==", ["get", "kind"], "fluss"], layout: { "line-cap": "round" }, paint: { "line-color": ["get", "color"], "line-width": 5, "line-opacity": 0.9 } },
    { id: "tour-hike-casing", type: "line", source: "tour", filter: ["==", ["get", "kind"], "weg"], layout: { "line-cap": "round" }, paint: { "line-color": "#fff", "line-width": ["match", ["get", "sel"], 2, 7, 1, 5, 3], "line-opacity": ["match", ["get", "sel"], 0, 0.4, 0.9] } },
    { id: "tour-hike", type: "line", source: "tour", filter: ["==", ["get", "kind"], "weg"], layout: { "line-cap": "round" }, paint: { "line-color": ["get", "color"], "line-width": ["match", ["get", "sel"], 2, 4, 1, 3, 2], "line-dasharray": [2, 1], "line-opacity": ["match", ["get", "sel"], 0, 0.55, 1] } },
    // unsichtbare breite Trefferzonen (Handy, Nutzer 24.12.2026): Tippen bis ~14 px neben der Linie trifft
    { id: "tour-river-hit", type: "line", source: "tour", filter: ["==", ["get", "kind"], "fluss"], paint: { "line-color": "#000", "line-width": 28, "line-opacity": 0 } },
    { id: "tour-hike-hit", type: "line", source: "tour", filter: ["==", ["get", "kind"], "weg"], paint: { "line-color": "#000", "line-width": 28, "line-opacity": 0 } },
    { id: "section-casing", type: "line", source: "section", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#102027", "line-width": 9, "line-opacity": 0.7 } },
    { id: "section", type: "line", source: "section", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ["get", "color"], "line-width": 6 } },
    { id: "section-hit", type: "line", source: "section", paint: { "line-color": "#000", "line-width": 28, "line-opacity": 0 } },
    {
      id: "section-confined", type: "line", source: "section", filter: ["==", ["get", "confined"], true],
      paint: { "line-color": "#ffffff", "line-width": 2, "line-dasharray": [1.5, 1.5], "line-offset": 7 },
    },
    {
      id: "narrows-casing", type: "line", source: "narrows", layout: { "line-cap": "round" },
      paint: { "line-color": "#ffffff", "line-width": 6, "line-offset": -9, "line-opacity": 0.9 },
    },
    {
      id: "narrows", type: "line", source: "narrows", layout: { "line-cap": "round" },
      paint: { "line-color": ["get", "color"], "line-width": 4, "line-offset": -9 },
    },
    // Namen (unter den Zeichnungen und Markern, über Strecke und Tour)
    {
      id: "names-river", type: "symbol", source: "names", "source-layer": "waterway", minzoom: 9,
      filter: ["any", ["==", ["get", "class"], "river"], ["all", [">=", ["zoom"], 13], ["in", ["get", "class"], ["literal", ["stream", "canal"]]]]],
      layout: { "symbol-placement": "line", "text-field": LABEL_NAME, "text-font": ["Noto Sans Italic"], "text-size": ["interpolate", ["linear"], ["zoom"], 9, 11, 15, 14], "text-letter-spacing": 0.08, "symbol-spacing": 350, "text-max-angle": 30, visibility: namesWanted() ? "visible" : "none" },
      paint: { "text-color": "#c9ecff", ...LABEL_HALO },
    },
    {
      id: "names-water-line", type: "symbol", source: "names", "source-layer": "water_name", filter: ["match", ["geometry-type"], ["LineString", "MultiLineString"], true, false],
      layout: { "symbol-placement": "line", "text-field": LABEL_NAME, "text-font": ["Noto Sans Italic"], "text-size": 13, "text-letter-spacing": 0.1, visibility: namesWanted() ? "visible" : "none" },
      paint: { "text-color": "#c9ecff", ...LABEL_HALO },
    },
    {
      id: "names-water-point", type: "symbol", source: "names", "source-layer": "water_name", filter: ["match", ["geometry-type"], ["MultiPoint", "Point"], true, false],
      layout: { "text-field": LABEL_NAME, "text-font": ["Noto Sans Italic"], "text-size": 13, "text-max-width": 8, visibility: namesWanted() ? "visible" : "none" },
      paint: { "text-color": "#c9ecff", ...LABEL_HALO },
    },
    {
      id: "names-place-small", type: "symbol", source: "names", "source-layer": "place", minzoom: 12,
      filter: ["in", ["get", "class"], ["literal", ["hamlet", "isolated_dwelling", "locality", "neighbourhood"]]],
      layout: { "text-field": LABEL_NAME, "text-font": ["Noto Sans Regular"], "text-size": 11.5, "text-max-width": 8, visibility: namesWanted() ? "visible" : "none" },
      paint: { "text-color": "#f1efe8", ...LABEL_HALO },
    },
    {
      id: "names-place", type: "symbol", source: "names", "source-layer": "place",
      filter: ["in", ["get", "class"], ["literal", ["city", "town", "village"]]],
      layout: {
        "text-field": LABEL_NAME, "text-font": ["match", ["get", "class"], "village", ["literal", ["Noto Sans Regular"]], ["literal", ["Noto Sans Bold"]]],
        "text-size": ["match", ["get", "class"], "city", 16, "town", 14, 12.5], "text-max-width": 8, "symbol-sort-key": ["match", ["get", "class"], "city", 0, "town", 1, 2],
        visibility: namesWanted() ? "visible" : "none",
      },
      paint: { "text-color": "#ffffff", ...LABEL_HALO },
    },
    {
      id: "names-country", type: "symbol", source: "names", "source-layer": "place", maxzoom: 9, filter: ["==", ["get", "class"], "country"],
      layout: {
        "text-field": ["coalesce", ["get", "name:en"], ["get", "name:latin"], ["get", "name"]], "text-font": ["Noto Sans Bold"], "text-transform": "uppercase",
        "text-size": ["interpolate", ["linear"], ["zoom"], 3, 11, 8, 17], "text-letter-spacing": 0.12, "text-max-width": 7,
        visibility: namesWanted() ? "visible" : "none",
      },
      paint: { "text-color": "#ffffff", ...LABEL_HALO },
    },
    { id: "draft-line", type: "line", source: "draft", filter: ["==", ["geometry-type"], "LineString"], paint: { "line-color": "#ffd166", "line-width": 3, "line-dasharray": [2, 1] } },
    { id: "draft-pts", type: "circle", source: "draft", filter: ["==", ["geometry-type"], "Point"], paint: { "circle-radius": 4, "circle-color": "#ffd166", "circle-stroke-color": "#000", "circle-stroke-width": 1 } },
    {
      id: "gauge", type: "circle", source: "gauge",
      paint: {
        "circle-radius": ["match", ["get", "kind"], "gauge", 8, 6],
        "circle-color": ["match", ["get", "kind"], "gauge", "#e63946", "#1f78b4"],
        "circle-stroke-color": "#fff", "circle-stroke-width": 2,
      },
    },
    {
      id: "ww-labels", type: "circle", source: "ww-labels", layout: { visibility: "none" }, // nur beim Markieren sichtbar
      paint: { "circle-radius": 7, "circle-color": ["case", ["get", "gefahr"], "#d62828", ["get", "schwall"], "#00b4d8", "#9e9e9e"], "circle-opacity": ["case", ["get", "show"], 1, 0.55], "circle-stroke-color": ["case", ["get", "show"], "#ffd166", "#fff"], "circle-stroke-width": 2 },
    },
    { id: "cursor", type: "circle", source: "cursor", paint: { "circle-radius": 7, "circle-color": "#ffffff", "circle-stroke-color": "#000000", "circle-stroke-width": 2 } },
  ],
};

maplibregl.addProtocol("esri", async (params, abort) => ({ data: await loadEsriTile(params.url, abort.signal) }));

export const map = new maplibregl.Map({
  container: "map",
  style,
  center: [13.62, 46.31],
  zoom: 10.5,
  maxPitch: 75,
  attributionControl: { compact: true },
});
map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "top-right");
map.addControl(new maplibregl.ScaleControl({ unit: "metric" }), "bottom-right");
map.addControl(new maplibregl.GeolocateControl({ trackUserLocation: false }), "top-right");
export const src = (id: string) => map.getSource(id) as GeoJSONSource;
// für automatisierte Tests im Entwicklungsmodus
if (import.meta.env.DEV) (window as unknown as { __map: maplibregl.Map }).__map = map;

document.querySelectorAll<HTMLButtonElement>("#basemap button[data-base]").forEach((b) =>
  b.addEventListener("click", () => {
    const key = b.dataset.base as BaseKey;
    for (const k of Object.keys(BASEMAPS)) map.setLayoutProperty(`base-${k}`, "visibility", k === key ? "visible" : "none");
    currentBase = key;
    setSatBase(key === "s2");
    applyNames();
    void updateImageDate();
    document.querySelectorAll("#basemap button[data-base]").forEach((x) => x.classList.toggle("on", x === b));
  }),
);
// Namen nur über Luftbild/Sentinel-2 (Topo hat eigene Beschriftung), Schalter „Names“ gespeichert
let currentBase: BaseKey = "esri";
function applyNames() {
  const on = $<HTMLInputElement>("names-on").checked && currentBase !== "topo";
  for (const id of NAME_LAYERS) if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", on ? "visible" : "none");
  $("names-label").hidden = currentBase === "topo";
}
$<HTMLInputElement>("names-on").checked = namesWanted();
$<HTMLInputElement>("names-on").addEventListener("change", (e) => {
  try { localStorage.setItem(KEY_NAMES, (e.target as HTMLInputElement).checked ? "1" : "0"); } catch { /* privater Modus */ }
  applyNames();
});
$<HTMLInputElement>("terrain").addEventListener("change", (e) => {
  const on = (e.target as HTMLInputElement).checked;
  map.setTerrain(on ? { source: "dem", exaggeration: 1.4 } : null);
  $("rot").hidden = !on;
  if (on && map.getPitch() < 30) map.easeTo({ pitch: 55 });
  if (!on) { stopOrbit(); map.easeTo({ pitch: 0, bearing: 0 }); }
});

// Karte drehen (v. a. in 3D, um die Topografie von allen Seiten zu sehen)
// Rundflug als fortlaufende Kamerafahrt (easeTo). Früher setBearing je Bild – damit verschwand in 3D das
// Gelände (nur Route sichtbar, Rest weiß/schwarz), weil die Kacheln nie fertig geladen wurden.
let orbiting = false;
const orbitStep = () => { if (orbiting) map.easeTo({ bearing: map.getBearing() + 40, duration: 5000, easing: (t) => t }); };
function stopOrbit() {
  if (!orbiting) return;
  orbiting = false;
  map.off("moveend", orbitStep);
  map.stop();
  $("rot-orbit").classList.remove("on");
}
function startOrbit() {
  stopOrbit();
  orbiting = true;
  $("rot-orbit").classList.add("on");
  map.on("moveend", orbitStep);
  orbitStep(); // 8° pro Sekunde
}
const rotateBy = (deg: number) => { stopOrbit(); map.easeTo({ bearing: map.getBearing() + deg, duration: 700 }); };
$("rot-left").addEventListener("click", () => rotateBy(-45));
$("rot-right").addEventListener("click", () => rotateBy(45));
$("rot-north").addEventListener("click", () => { stopOrbit(); map.easeTo({ bearing: 0, duration: 700 }); });
$("rot-orbit").addEventListener("click", () => (orbiting ? stopOrbit() : startOrbit()));
// eigene Bedienung der Karte beendet den Rundflug
for (const ev of ["mousedown", "touchstart", "wheel"] as const) map.on(ev, stopOrbit);
// stufenlos drehen: Trackpad-Geste (Safari), Alt + Scrollen (Nutzer 28.12.2026)
initRotateGestures(map, stopOrbit);

// Aufnahmedatum/Auflösung des Luftbilds in der Kartenmitte anzeigen
let imgReq = 0;
const imgCache = new Map<string, Promise<ImageryInfo | null>>();
export async function updateImageDate() {
  const el = $("img-date");
  updateExternalLinks();
  if (currentBase === "s2") { el.classList.remove("warn"); return (el.textContent = satBaseText()); }
  const esriOn = map.getLayoutProperty("base-esri", "visibility") !== "none";
  if (!esriOn || map.getZoom() < (current ? 8 : 12)) { el.classList.remove("warn"); return (el.textContent = ""); }
  const id = ++imgReq;
  const c = map.getCenter();
  try {
    // gleicher Ort (~200 m) und gleiche Stufe → zwischengespeichert (spart je Kartenbewegung 12 Esri-Anfragen)
    const z = Math.round(map.getZoom()) + 1;
    const key = `${z}:${c.lng.toFixed(3)}:${c.lat.toFixed(3)}`;
    let q = imgCache.get(key);
    if (!q) {
      // neuer Ort: alte Angabe nicht stehen lassen (zeigte sonst kurz das Bild des vorigen Flusses)
      if (el.dataset.key !== key) { el.textContent = "Image: loading capture date …"; el.classList.remove("warn"); }
      q = imageryAt([c.lng, c.lat], z);
      imgCache.set(key, q);
      q.catch(() => imgCache.delete(key));
      if (imgCache.size > 300) imgCache.delete(imgCache.keys().next().value!);
    }
    const info = await q;
    if (!info) imgCache.delete(key); // nichts gefunden (evtl. Störung) → beim nächsten Mal neu fragen
    if (id !== imgReq) return;
    el.dataset.key = key;
    const cond = info ? current?.flow?.conditions.get(info.date) : undefined;
    // Esri gibt manche Bilder nur bis zu einer gröberen Stufe heraus – dann wird vergrößert (unscharf)
    const capped = info?.maxLevel !== undefined && info.maxLevel < 19 && map.getZoom() + 1 > info.maxLevel + 0.5;
    // Pegel/Wasserstand beziehen sich auf das Detailbild (stärkste Vergrößerung); weiter draußen zeigt Esri teils
    // ein anderes Bild (z. B. mit Schnee) – dann deutlich darauf hinweisen
    const ref = refImageNear([c.lng, c.lat]);
    const other = info && ref && ref.date !== info.date;
    el.textContent = info
      ? `${info.date ? `Image: ${fmtDate(info.date)}` : "Overview image without capture date"} · ${info.resolution} m · ${info.provider}${cond ? ` · water level ${cond.tendency}` : ""}` +
        (other ? ` · ⚠ different image from the detail view (gauge/water level info refers to ${fmtDate(ref!.date)}) – zoom in` : "") +
        (capped ? " · Esri imagery only upscaled here – Google/Apple may be sharper" : "")
      : "Image: capture date unavailable";
    el.classList.toggle("warn", !!other);
  } catch {
    // Esri antwortet nicht (Zeitlimit in imagery.ts) – nicht bei „loading …“ stehen lassen; nächste Bewegung fragt neu
    if (id === imgReq) { el.textContent = "Image: capture date unavailable"; delete el.dataset.key; }
  }
}
/** Detailbild (Referenz der Pegel-/Wasserstand-Angaben) des Bildabschnitts nahe `p`, falls eine Strecke geladen ist */
function refImageNear(p: LngLat): ImageryStretch | null {
  const f = current?.flow;
  if (!f?.imagery.length || !current) return null;
  const at = locateOnLine(current.analysis.profile.map((q) => q.p), p);
  if (at.offset > 3000) return null;
  return f.imagery.find((im) => at.d >= im.d0 - 1 && at.d <= im.d1 + 1) ?? null;
}
/** Links zur selben Stelle in Google Maps, Google Earth und Apple Karten (oft feiner aufgelöst als Esri;
 *  dürfen nur angezeigt, nicht eingebunden werden – deshalb als Link in einem neuen Fenster). */
function updateExternalLinks() {
  const c = map.getCenter(), z = map.getZoom();
  const lat = c.lat.toFixed(6), lon = c.lng.toFixed(6);
  const zi = Math.min(21, Math.max(3, Math.round(z + 1)));
  // Kamerahöhe für Google Earth so, dass der Ausschnitt etwa der Karte entspricht
  const dist = Math.round(Math.max(150, (40075016 * Math.cos((c.lat * Math.PI) / 180)) / 2 ** (z + 1) * 1.6));
  $<HTMLAnchorElement>("ext-gmaps").href = `https://www.google.com/maps/@?api=1&map_action=map&center=${lat},${lon}&zoom=${zi}&basemap=satellite`;
  $<HTMLAnchorElement>("ext-gearth").href = `https://earth.google.com/web/@${lat},${lon},0a,${dist}d,35y,0h,0t,0r`;
  $<HTMLAnchorElement>("ext-apple").href = `https://maps.apple.com/?ll=${lat},${lon}&z=${zi}&t=k`;
  $("ext-view").hidden = z < 11;
}
// erst wenn die Karte kurz ruht (Zoomen/Ziehen löst sonst viele Abfragen aus)
let imgTimer = 0;
map.on("moveend", () => { clearTimeout(imgTimer); imgTimer = window.setTimeout(() => void updateImageDate(), 500); });
map.on("load", () => void updateImageDate());

// ---------- Zustand ----------
type Mode = "idle" | "hike-a" | "hike-b" | "route-in" | "route-out" | "draw" | "wave" | "ww-label";
export let mode: Mode = "idle";
let putIn: LngLat | null = null;
let drawPts: LngLat[] = [];
export interface FlowInfo {
  imagery: ImageryStretch[];
  /** offizieller Pegel an der Strecke (gemessene Werte) */
  gauge: GaugeMatch | null;
  /** Hinweise aus Wetter und Jahreszeit je Tag (Aufnahmetage und heute) */
  conditions: Map<string, Conditions>;
  glacier?: Glacier;
  /** Gletscher-, Schneeschmelze- oder Regenfluss */
  regime?: Regime;
  /** Einzugsgebiet oberhalb (Bezugspunkte fürs Wetter) */
  catchment?: Catchment;
  basin?: Basin;
  today: string;
  gaugeErrors: string[];
  error?: string;
  /** „Pegel & Quellen“ aufgeklappt (bleibt beim Neuzeichnen offen) */
  catchOpen?: boolean;
}
/** Weißwasser-Suche im offenen Orthofoto */
export interface WwState {
  status: "loading" | "done" | "none" | "error" | "off";
  message?: string;
  source?: OrthoSource;
  bins?: WhitewaterBin[];
  /** Stationierung und Lage der Abtastpunkte (für Kurven/Lage der Stellen) */
  track?: { d: Float64Array; p: LngLat[] };
  coverage?: number;
  spots: WhitewaterSpot[];
  /** Gefahrenstellen: Abbruchkante im Bild + Höhenverlust */
  breaks?: Breakline[];
}
/** Stellen aus OpenStreetMap entlang der Strecke */
interface OsmState { status: "loading" | "done" | "error" | "off"; places: OsmPlace[]; message?: string }
export type Cur = { analysis: Analysis; name: string; source: string; dem: string; literature?: string; narrows?: NarrowsResult; flow?: FlowInfo; ww?: WwState; osm?: OsmState; sat?: SatState; offRiver?: OffRiver | null };
/** Satellit aktuell: Ergebnis, „nichts Brauchbares“ (null) oder Fehler */
export type SatState = { status: "done"; now: SatNow | null } | { status: "error"; message: string };
export let current: Cur | null = null;
/** vom Nutzer gelöschte/verschobene erkannte Stellen (nur Anzeige, nicht fürs Lernen) */
export let wwHidden: LngLat[] = loadHidden();
export let wwLabels: WhitewaterLabel[] = loadLabels();

/** Darstellung der Engstellen-Typen */
export const NARROW_STYLE: Record<NarrowKind, { color: string; letter: string; label: string }> = {
  engstelle: { color: "#ff9f1c", letter: "N", label: "Narrows (river width, Sentinel-2)" },
  schlucht: { color: "#8e44ad", letter: "G", label: "Gorge (valley cross-section, elevation model)" },
  // Klammen werden als Schlucht gezeigt; sehr steile, im Bild verdeckte Abschnitte zusätzlich als Gefahrenstelle
  klamm: { color: "#8e44ad", letter: "G", label: "Gorge (river hidden in the aerial image, steep slopes)" },
};
type Section = { line: LngLat[]; name: string; source: string; literature?: string };
export let lastSection: Section | null = null;
export let markers: maplibregl.Marker[] = [];
/** Schwallstellen-Marker (im Markier-Modus ziehbar) */
export let wwMarkers: maplibregl.Marker[] = [];
/** Symbole der eigenen Stellen (bleiben beim Zurücksetzen der Analyse erhalten) */
export let lastDragEnd = 0;
/** Zeitpunkt des letzten Ziehens merken (ein Klick direkt danach soll nichts auslösen) */
/** `current` von außen setzen (z. B. GPX der ganzen Tour rechnet Abschnitt für Abschnitt) */
export function setCurrent(c: Cur | null) {
  current = c;
}
/** Wegpunkte-Zustand ersetzen (z. B. Favorit abrufen) */
export function setRouteEditRaw(r: RouteEdit | null) {
  routeEdit = r;
}
/** neuer Vorgang: laufende Abfragen erkennen an der geänderten Nummer, dass sie veraltet sind */
export function nextRunId() {
  return ++runId;
}
export function markDragEnd() {
  lastDragEnd = Date.now();
}
/** Jeder neue Vorgang erhöht den Zähler; ältere Ergebnisse werden verworfen. */
export let runId = 0;
export let busy = false;

/** Wird geworfen, wenn ein Vorgang abgebrochen bzw. durch einen neuen ersetzt wurde. */
class Cancelled extends Error {
  constructor() {
    super("Cancelled");
    this.name = "Cancelled";
  }
}
/**
 * Fortschrittsmeldung für Vorgang `id`. Ist inzwischen ein neuer Vorgang gestartet
 * oder wurde abgebrochen, bricht die Meldung den alten Vorgang ab (statt im
 * Hintergrund weiterzurechnen).
 */
export const progressFor = (id: number) => (m: string) => {
  if (id !== runId) throw new Cancelled();
  setStatus(m);
};
export const isCancel = (e: unknown) => e instanceof Cancelled;

/** laufende Hintergrund-Ladevorgänge (Pegel/Luftbild, OSM-Stellen, Zuflüsse) – für die Ladeanzeige */
let pending = 0;
function updateLoading() {
  const on = busy || pending > 0;
  $("loading").hidden = !on;
  $("map-loading").hidden = !on;
  $("loading-text").textContent = busy ? "Analysing …" : "Loading gauges, aerial image and OpenStreetMap …";
}
const loadingNow = new Set<string>();
if (import.meta.env.DEV) (window as unknown as { __loading: Set<string> }).__loading = loadingNow;
function track<T>(p: Promise<T>, what = ""): Promise<T> {
  pending++;
  const key = `${what}#${pending}`;
  loadingNow.add(key);
  updateLoading();
  const t0 = performance.now();
  return p.finally(() => {
    pending = Math.max(0, pending - 1);
    loadingNow.delete(key);
    if (import.meta.env.DEV) ((window as unknown as { __loadTimes?: string[] }).__loadTimes ??= []).push(`${what} ${((performance.now() - t0) / 1000).toFixed(1)} s`);
    updateLoading();
  });
}
export function setBusy(b: boolean) {
  busy = b;
  updateLoading();
  $("cancel").hidden = !b;
  document.querySelectorAll<HTMLButtonElement>("#load-preset, .modes button, #finish-draw, #undo-draw").forEach((x) => (x.disabled = b));
  document.querySelectorAll<HTMLSelectElement>("#panel details select").forEach((x) => (x.disabled = b));
  document.body.classList.toggle("busy", b);
}

const MODE_HELP: Record<Mode, string> = {
  idle: "Choose a mode or open a favourite. Drag the put-in/take-out labels to adjust the river section; on foot: drag the white waypoints, click the line → “Insert waypoint here”.",
  "route-in": "Click the put-in on the river.",
  "route-out": "Click the take-out – the river course in between is traced automatically and added as another section of the trip (previous rivers are kept).",
  "hike-a": "Hike route: click the start point.",
  "hike-b": "Hike route: click the end point – the app finds the route with the shortest walking time (prefers paths, avoids steep slopes, bogs and river crossings without a bridge).",
  draw: "Own hiking track: click on the map point by point. Double-click or “Done” finishes. Esc cancels.",
  "ww-label": "My spots: click on the map to add a spot (type, class, note). Click a spot = edit/delete, drag = move. Click beside the window to close it. Saved in this browser, included in the GPX. Esc or “My spots” again ends the mode.",
  wave: "Zoom far into the aerial image and click the crests of a wave train one after another (at least 3) – across the crests, i.e. along the flow. Double-click or “Finish measurement” evaluates. Esc cancels.",
};

export function setMode(m: Mode) {
  mode = m;
  // eigene Markierungen nur im Markier-Modus zeigen – sonst stören sie bei der Planung (bleiben gespeichert, zählen fürs Lernen)
  // Lern-Markierungen (nicht angezeigt) nur beim Bearbeiten mit eingeschalteter Erkennung zeigen
  if (map.getLayer("ww-labels")) map.setLayoutProperty("ww-labels", "visibility", m === "ww-label" && wwAuto() ? "visible" : "none");
  wwMarkers.forEach((mk) => mk.setDraggable(m === "ww-label"));
  ownMarkers.forEach((mk) => mk.setDraggable(m === "ww-label"));
  if (m !== "ww-label") labelPopup?.remove();
  // Handy: auch die Anleitung in der Seitenleiste mit „Tap“ statt „Click“, ohne Tastatur-Hinweise (Prüfung 28.12.2026)
  $("mode-help").textContent = isNarrow() ? touchText(MODE_HELP[m]) : MODE_HELP[m];
  const group = m.startsWith("route") ? "route" : m === "draw" ? "draw" : "";
  document.querySelectorAll<HTMLButtonElement>(".modes button").forEach((b) => b.classList.toggle("on", b.dataset.mode === group));
  $("finish-draw").hidden = m !== "draw" && m !== "wave";
  $("undo-draw").hidden = m !== "draw" && m !== "wave";
  $("finish-draw").textContent = m === "wave" ? "Finish measurement" : "Done";
  $("wave-btn").classList.toggle("on", m === "wave");
  $("hike-btn").classList.toggle("on", m.startsWith("hike"));
  $("draw-btn").classList.toggle("on", m === "draw");
  renderEditHandles();
  $("own-btn").classList.toggle("on", m === "ww-label");
  // Doppelklick beendet im Zeichenmodus die Linie statt zu zoomen
  if (m === "draw" || m === "wave") map.doubleClickZoom.disable();
  else map.doubleClickZoom.enable();
  map.getCanvas().style.cursor = m === "idle" ? "" : "crosshair";
  document.body.dataset.mode = m;
  document.body.classList.toggle("tool-active", m !== "idle");
}

function clearMarkers() {
  markers.forEach((m) => m.remove());
  markers = [];
}

/** während Ein-/Ausstieg gezogen wird, die Ergebnisanzeige nicht neu aufbauen (sonst ginge der Zug verloren) */
let endpointDragging = false;
function endpointMarker(p: LngLat, label: string, color: string, draggable = false) {
  const el = document.createElement("div");
  el.className = "endpoint";
  el.style.cssText = `background:${color};color:#fff;font:600 11px var(--font);padding:2px 8px;border-radius:99px;border:2px solid #fff;box-shadow:0 1px 3px #0008${draggable ? ";cursor:grab" : ""}`;
  el.textContent = label;
  if (draggable) el.title = `Move ${label.toLowerCase()}: drag – the section is recalculated`;
  const m = new maplibregl.Marker({ element: el, anchor: "bottom", offset: [0, -4], draggable }).setLngLat(p).addTo(map);
  if (draggable) {
    m.on("dragstart", () => (endpointDragging = true));
    m.on("dragend", () => { endpointDragging = false; void moveAnchor(nearestAnchor(p), [m.getLngLat().lng, m.getLngLat().lat]); });
  }
  markers.push(m);
  return m;
}

// ---------- Strecke bearbeiten: Ankerpunkte und Teilstücke ----------
/** Bearbeitbare Strecke: Ankerpunkte (Ein-/Ausstieg, Zwischenpunkte) und die Teilstücke dazwischen
 *  (am Fluss nachgezogen oder gerade). */
export interface RouteEdit { anchors: LngLat[]; parts: LngLat[][]; traced: boolean[]; kind?: "fluss" | "weg"; offTrail?: number[] }
export let routeEdit: RouteEdit | null = null;
export function setRouteEdit(anchors: LngLat[], parts: LngLat[][], traced: boolean[]) {
  routeEdit = { kind: "fluss", anchors: anchors.map((a) => [a[0], a[1]] as LngLat), parts: parts.map((q) => q.slice()), traced: traced.slice() };
}

/** Aktuelle Strecke verwerfen. `all` = auch die Tour (alle Abschnitte und Verbindungswege) löschen. */
export function resetAll(all = false) {
  runId++;
  active = -1;
  if (all) trip = [];
  setBusy(false);
  lastSection = null;
  routeEdit = null;
  putIn = null;
  drawPts = [];
  current = null;
  clearMarkers();
  src("river").setData(empty);
  src("section").setData(empty);
  src("narrows").setData(empty);
  src("gauge").setData(empty);
  clearGaugeMarker();
  clearImgMarkers();
  hideSatImage();
  src("draft").setData(empty);
  src("cursor").setData(empty);
  selectedD = null;
  $("results").hidden = true;
  $("profile-wrap").hidden = true;
  src("tribs").setData(empty);
  map.resize();
  setStatus("");
  renderTour();
}

export function fitLine(line: LngLat[]) {
  const b = new maplibregl.LngLatBounds(line[0], line[0]);
  line.forEach((p) => b.extend(p));
  map.fitBounds(b, { padding: 60, duration: 800 });
}

// ---------- Tour: mehrere Flussabschnitte und Verbindungswege ----------
export interface TourItem {
  kind: "fluss" | "weg";
  cur?: Cur;
  edit?: RouteEdit | null;
  last?: Section | null;
  /** Verbindungsweg: Routen (beste + Alternativen), gewählte, Art der Suche */
  hike?: HikeResult[];
  sel?: number;
  how?: string;
  /** eigener Wandertrack (von Hand gesetzt) statt gesuchtem Verbindungsweg */
  own?: boolean;
  /** Checkliste (Genehmigung, Shuttle, Notausstiege …) */
  notes?: Notes;
}
export let trip: TourItem[] = [];
export let active = -1;
$("camp-btn").addEventListener("click", () => setCamp(!campOn));

/** Abschnitt der Tour anzeigen (ohne neu zu rechnen) */
export function activate(i: number, fit = true) {
  const t = trip[i];
  if (!t || busy) return;
  if (t.kind === "fluss" && !t.cur && t.last) {
    // beim Wiederherstellen fehlgeschlagen → jetzt neu analysieren (wird hinten angehängt)
    const sec = t.last;
    trip.splice(i, 1);
    resetAll();
    routeEdit = t.edit ?? null;
    void runAnalysis(sec.line, sec.name, sec.source, "", sec.literature);
    return;
  }
  if (mode !== "idle") setMode("idle");
  runId++;
  active = i;
  clearMarkers();
  if (t.kind === "fluss" && t.cur) {
    current = t.cur;
    routeEdit = t.edit ?? null;
    lastSection = t.last ?? null;
    const line = current.analysis.profile.map((q) => q.p);
    src("river").setData({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: line } });
    updateQOptions();
    showResults();
    void updateImageDate();
    fitLine(line);
    renderTour();
    if (!current.flow) void track(loadFlowInfo(current.analysis, runId), "loadFlowInfo");
    void loadOffRiver(current);
    if (!current.sat) void track(loadSat(current.analysis), "loadSat");
    if (!current.osm) void loadOsm(current.analysis, runId); // eigene Anzeige in der OSM-Liste, hält die Ladeanzeige nicht auf
    void track(loadTribs(current.analysis, runId), "loadTribs");
    return;
  }
  current = null;
  lastSection = null;
  {
    const rr = t.hike?.[t.sel ?? 0];
    if (rr && !t.edit) t.edit = hikeEditOf(rr);
    routeEdit = t.edit ?? null;
  }
  for (const id of ["river", "section", "narrows", "gauge", "tribs", "cursor"]) src(id).setData(empty);
  clearImgMarkers();
  hideSatImage();
  $("results").hidden = true;
  const r = t.hike?.[t.sel ?? 0];
  // Höhenprofil des Verbindungswegs unten (wie bei Flussabschnitten)
  $("profile-wrap").hidden = !r;
  map.resize();
  if (r) { if (fit) fitLine(r.line); requestAnimationFrame(drawChart); }
  renderEditHandles();
  renderTour();
}
export function removeItem(i: number) {
  if (busy) return;
  pushUndo();
  const wasActive = i === active;
  trip.splice(i, 1);
  if (wasActive) { resetAll(); return; }
  if (active > i) active--;
  renderTour();
}

// ---------- Rückgängig (↶, Strg/⌘ + Z) ----------
/** Zustand vor einem Bearbeitungsschritt: eigene Stellen, ausgeblendete Erkennungen, Tour (Abschnitte bleiben
 *  als Objekte erhalten → Rückgängig rechnet nichts neu) */
interface UndoSnap { labels: string; hidden: string; trip: TourItem[]; active: number }
const undoStack: UndoSnap[] = [];
const cloneItem = (t: TourItem): TourItem => ({
  ...t,
  edit: t.edit ? { anchors: t.edit.anchors.map((p) => [p[0], p[1]] as LngLat), parts: t.edit.parts.map((q) => q.slice()), traced: t.edit.traced.slice() } : t.edit,
});
export function pushUndo() {
  undoStack.push({ labels: JSON.stringify(wwLabels), hidden: JSON.stringify(wwHidden), trip: trip.map(cloneItem), active });
  if (undoStack.length > 40) undoStack.shift();
  $<HTMLButtonElement>("undo").disabled = false;
}
function undo() {
  if (busy || !undoStack.length) return;
  const s = undoStack.pop()!;
  $<HTMLButtonElement>("undo").disabled = undoStack.length === 0;
  labelPopup?.remove();
  wwLabels = JSON.parse(s.labels);
  wwHidden = JSON.parse(s.hidden);
  saveLabels(wwLabels);
  saveHidden(wwHidden);
  const keep = s.trip;
  resetAll(true);
  trip = keep;
  if (mode.startsWith("hike") || mode.startsWith("route") || mode === "draw") setMode("idle");
  renderOwnMarkers();
  renderOwnList();
  const a = Math.min(s.active, trip.length - 1);
  if (a >= 0 && (trip[a].cur || trip[a].kind === "weg")) activate(a);
  else renderTour();
  setStatus("Last step undone.");
}

// ---------- Verbindungswege zu Fuß ----------
let hikeA: LngLat | null = null;
async function runHike(a: LngLat, b: LngLat) {
  const id = ++runId;
  setBusy(true);
  const progress = progressFor(id);
  try {
    const res = await findHike({ from: [[a]], to: [[b]], loader: compositeTileLoader("global"), layers: (bbox) => hikeLayersInBbox(bbox), onProgress: progress }, a, b);
    if (id !== runId) return;
    setBusy(false);
    pushUndo();
    resetAll();
    trip.push({ kind: "weg", hike: res, sel: 0, edit: hikeEditOf(res[0]) });
    activate(trip.length - 1);
    setStatus(`Hike route: ${res.length} route${res.length > 1 ? "s" : ""} found – indicator from the elevation model and OSM paths, check on site.`);
  } catch (e) {
    if (id !== runId || isCancel(e)) return;
    setBusy(false);
    if (current) showResults();
    setStatus(`Hike route: ${(e as Error).message}`, true);
  }
}

// ---------- Analyse ----------

/** Plausibilität: verlässt die Linie den Fluss (Ende neben dem Wasser, Teilstück über Land)? → Warnkasten im Ergebnis */
async function loadOffRiver(cur: Cur) {
  if (cur.offRiver !== undefined) return;
  const line = cur.analysis.profile.map((q) => q.p);
  const pad = 0.006;
  const xs = line.map((p) => p[0]), ys = line.map((p) => p[1]);
  const k = Math.cos((ys[0] * Math.PI) / 180);
  const bb: [number, number, number, number] = [Math.min(...xs) - pad / k, Math.min(...ys) - pad, Math.max(...xs) + pad / k, Math.max(...ys) + pad];
  const ways = await waterInBbox(bb).catch(() => null);
  if (cur.offRiver !== undefined) return;
  cur.offRiver = ways ? checkOffRiver(cur.analysis.profile, ways) : null;
  if (current === cur && cur.offRiver) showResults();
}
export const demSource = () => $<HTMLSelectElement>("opt-dem").value as DemSource;

/** Zoomstufe der Höhenabfrage: Norwegen (Kartverket, 1 m) eine Stufe feiner als global. */
function analysisZoom(line: LngLat[]): number {
  // feinere Modelle (Kartverket, 3DEP, swissALTI3D, ArcticDEM) eine Zoomstufe feiner auswerten
  const fine = demSource() === "auto" && nearFineDem(line[0]);
  return (fine ? 14 : 13) + Number($<HTMLSelectElement>("opt-res").value);
}

/** Flusslauf zwischen zwei Punkten nachziehen (Satellit + OSM + Höhenmodell). */
export async function traceSection(from: LngLat, to: LngLat, id: number) {
  const res = Number($<HTMLSelectElement>("opt-res").value);
  const r = await traceRiver(from, to, {
    loader: compositeTileLoader(demSource(), undefined, undefined, false), // Flusslauf: ohne feine Regionalmodelle (viele Kacheln)
    water: $<HTMLInputElement>("opt-s2").checked ? sentinelWater : undefined,
    // OSM-Gewässer: zuerst schnelle Vektorkacheln (OpenFreeMap), sonst Overpass
    waterways: $<HTMLInputElement>("opt-osm").checked ? (bbox) => waterInBbox(bbox).catch(() => waterwaysInBbox(bbox)) : undefined,
    maxCells: res < 0 ? 1_500_000 : res > 0 ? 5_000_000 : 3_000_000,
    onProgress: progressFor(id),
  });
  const pct = (v: number) => `${Math.round(v * 100)} %`;
  const parts = r.sources.filter((s) => !s.startsWith("Elevation model"));
  const source = parts.length
    ? `${r.sources.join(" + ")}${r.shareOsm > 0 ? ` · ${pct(r.shareOsm)} on OSM` : ""}${r.shareWater > 0 ? ` · ${pct(r.shareWater)} on water/gravel bed` : ""}`
    : `${r.sources[0]} – valley floor only, bends may be cut`;
  // Weder OSM noch ein klares Satellitensignal: Verlauf kann Straßen oder Bahnlinien folgen
  const km = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${m} m`);
  const note = [
    r.shareOsm < 0.5 && r.shareWater < 0.5 ? "River course uncertain (no OSM waterways, weak satellite signal) – please check in the aerial image." : "",
    ...(r.adjusted ?? []).map((a) => `${a.end} was ${km(a.m)} off the ${a.river} – snapped to the river (drag the label to move it).`),
    ...(r.offWater ?? []).map((a) => `${a.end} is ${km(a.m)} from the nearest water – please click directly on the river.`),
  ].filter(Boolean).join(" ");
  return { line: r.line, source, note };
}
export function opts() {
  return {
    segmentLength: Number($<HTMLSelectElement>("opt-seg").value),
    hotspotThreshold: 30, // Hotspots werden nicht mehr angezeigt (Gefälle über die Abschnittsfarben)
    confinementRise: Number($<HTMLSelectElement>("opt-conf").value),
  };
}

/** Einstellungen, die das gespeicherte Analyse-Ergebnis beeinflussen (Schlüssel für den Zwischenspeicher) */
export function analysisSettings() {
  return { v: 3, // v3: Texte auf Englisch (25.12.2026) – alte deutsche Ergebnisse nicht wiederverwenden
    ...opts(), dem: demSource(), narrows: $<HTMLInputElement>("opt-narrows").checked, s2: $<HTMLInputElement>("opt-s2").checked, width: $<HTMLInputElement>("opt-width").checked };
}
export type CachedCur = Pick<Cur, "analysis" | "name" | "source" | "dem" | "literature" | "narrows">;

/** Führt die Analyse aus. Liefert true bei Erfolg. `note` wird nach Abschluss als Hinweis angezeigt. */
export async function runAnalysis(line: LngLat[], name: string, source: string, note = "", literature?: string): Promise<boolean> {
  const id = ++runId;
  lastSection = { line, name, source, literature };
  if (line.length < 2 || lineLength(line) < 100) {
    setStatus("Section too short (at least 100 m).", true);
    return false;
  }
  if (lineLength(line) > 200_000) {
    setStatus("Section longer than 200 km – please choose a shorter one.", true);
    return false;
  }
  const sampler = new ElevationSampler(compositeTileLoader(demSource()), analysisZoom(line));
  const before = { ...demStats };
  setBusy(true);
  try {
    const a = await analyzeRiver(line, (p, cb) => sampler.elevations(p, cb), opts(), progressFor(id));
    if (id !== runId) return false; // inzwischen neuer Vorgang gestartet
    const kv = demStats.kartverket - before.kartverket, gl = demStats.global - before.global;
    const err = demStats.kartverketErrors - before.kartverketErrors;
    // feine regionale Modelle (USA, Schweiz, Arktis): welche wurden genutzt, Störungen?
    const fineUsed = (["usgs", "swiss", "arcticdem"] as const).filter((k) => demStats[k] > before[k]);
    const fineN = fineUsed.reduce((acc, k) => acc + demStats[k] - before[k], 0);
    const fineErr = demStats.fineErrors - before.fineErrors;
    const fineSrc = fineSourceFor([line[0][0] - 0.01, line[0][1] - 0.01, line[0][0] + 0.01, line[0][1] + 0.01]);
    const dem =
      (kv > 0 && gl === 0 ? "Kartverket DTM (1 m)" : kv > 0 ? "Kartverket + global"
        : fineN > 0 ? `${fineUsed.map((k) => FINE_LABEL[k]).join(" + ")}${gl > 0 ? " + global" : ""}`
        : "global (SRTM/EU-DEM etc.)") +
      (err > 0 || (kv === 0 && demSource() === "auto" && nearNorway(line[0]) && kartverketBreaker.lastError)
        ? ` – Kartverket ${kv > 0 ? "partly " : ""}unreachable (${kartverketBreaker.lastError || "error"})`
        : "") +
      (fineErr > 0 && fineSrc && demSource() === "auto" ? ` – ${FINE_LABEL[fineSrc]} ${fineN > 0 ? "partly " : ""}unreachable (${breakers[fineSrc].lastError || "error"})` : "");
    current = { analysis: a, name, source, dem, literature };
    // Tour: neue Strecke als eigener Abschnitt, Bearbeitung/Parameter ersetzen den aktiven Abschnitt
    if (active >= 0 && trip[active]?.kind === "fluss") Object.assign(trip[active], { cur: current, edit: routeEdit, last: lastSection });
    else { trip.push({ kind: "fluss", cur: current, edit: routeEdit, last: lastSection }); active = trip.length - 1; }
    renderTour();
    selectedD = null;
    showResults();
    // Luftbild-Datum und Abfluss parallel laden (blockiert die übrige Analyse nicht)
    void track(loadFlowInfo(a, id), "loadFlowInfo");
    void loadOffRiver(current);
    void track(loadSat(a), "loadSat"); // neueste Sentinel-2-Szene: Schnee/Eis, Wasserfläche (ohne Abflusszahl)
    void loadOsm(a, id); // OSM-Stellen (Overpass, teils langsam): eigene Anzeige in der Liste, blockiert die Ladeanzeige nicht
    void track(loadTribs(a, id), "loadTribs");
    if ($<HTMLInputElement>("opt-narrows").checked) {
      // Querprofile: mit feinem Modell (Kartverket, 3DEP, swissALTI3D, ArcticDEM) fein (3 m), sonst 10 m
      const fine = (kv > 0 || fineN > 0) && gl <= (kv + fineN) * 0.1;
      const th = fine ? GORGE_FINE : GORGE_GLOBAL;
      // Kartverket: Querprofile auf Zoom 15; feine Regionalmodelle: dieselben Kacheln wie das Profil (Zoom 14 ≈ 2,4 m) – schneller
      const qs = fine && kv > 0 ? new ElevationSampler(compositeTileLoader(demSource()), 15) : sampler;
      const nr = await analyzeNarrows(a.profile, {
        elevations: (p, cb) => qs.elevations(p, cb),
        satellite: $<HTMLInputElement>("opt-s2").checked ? sentinelPoints : undefined,
        reportNarrows: $<HTMLInputElement>("opt-width").checked,
        ...th,
        onProgress: progressFor(id),
      });
      if (id !== runId) return false;
      current.narrows = nr;
      showResults();
    }
    // Ergebnis für schnelles Wiederherstellen beim Neuladen merken (Pegel/Luftbild/OSM werden dann frisch geladen)
    void cachePut<CachedCur>(cacheKey(line, analysisSettings()), { analysis: a, name, source, dem, literature, narrows: current.narrows });
    await runWhitewater(a, id);
    if (id !== runId) return false;
    const notes = [note, a.reversed ? "Flow direction was reversed based on elevation." : ""].filter(Boolean);
    setStatus(notes.length ? `Note: ${notes.join(" ")}` : "");
    return true;
  } catch (e) {
    if (id === runId && !isCancel(e)) setStatus(`Analysis failed: ${(e as Error).message}`, true);
    return false;
  } finally {
    if (id === runId) setBusy(false);
  }
}

export function showResults() {
  if (!current || endpointDragging) return;
  const { name, source } = current;
  const a = rated() ?? current.analysis;
  const rq = ratingQ();
  const mode = rateMode();
  $("rate-note").textContent =
    mode === "gradient"
      ? "Colours by gradient only."
      : rq.q === null
        ? `The power rating needs a flow (${rq.label}) – until then by gradient.`
        : `${mode === "power" ? "Colours by power" : "Colours by the harder rating of gradient and power"} · flow: ${rq.label} · stream power avg. ${Math.round(streamPower(rq.q, current.analysis.meanGradient))} W/m.`;

  src("section").setData({
    type: "FeatureCollection",
    features: a.segments.map((s) => ({
      type: "Feature",
      properties: { color: s.cls.color, gradient: s.gradient, label: s.cls.label, confined: s.confined, d0: s.d0, d1: s.d1, z0: s.z0, z1: s.z1 },
      geometry: { type: "LineString", coordinates: s.coords },
    })),
  });

  clearMarkers();
  endpointMarker(a.profile[0].p, "Put-in", "#2a9d8f", !!routeEdit);
  endpointMarker(a.profile[a.profile.length - 1].p, "Take-out", "#264653", !!routeEdit);
  renderEditHandles();
  renderHazards();

  // Engstellen, Schluchten, Klammen
  const nr = current.narrows;
  src("narrows").setData({
    type: "FeatureCollection",
    features: (nr?.features ?? []).map((f) => ({
      type: "Feature",
      properties: { color: NARROW_STYLE[f.kind].color, kind: f.kind },
      geometry: { type: "LineString", coordinates: a.profile.filter((p) => p.d >= f.d0 - 30 && p.d <= f.d1 + 30).map((p) => p.p) },
    })),
  });
  nr?.features.forEach((f, i) => {
    const st = NARROW_STYLE[f.kind];
    const el = document.createElement("button");
    el.className = "nr-marker";
    el.style.cssText = `background:${st.color};color:#fff;font:600 11px var(--font);width:24px;height:24px;border-radius:4px;border:2px solid #fff;box-shadow:0 1px 3px #0008;padding:0;cursor:pointer;transform:rotate(45deg)`;
    el.innerHTML = `<span style="display:inline-block;transform:rotate(-45deg)">${st.letter}</span>`;
    el.title = `${f.title} – ${f.detail}`;
    el.addEventListener("click", (ev) => { ev.stopPropagation(); focusNarrow(i); });
    markers.push(new maplibregl.Marker({ element: el }).setLngLat(f.center).addTo(map));
  });
  const nrList = $("narrows-list");
  nrList.innerHTML = "";
  if (!nr) nrList.innerHTML = `<li class="hint">${$<HTMLInputElement>("opt-narrows").checked ? "Calculating …" : "Switched off (analysis settings)."}</li>`;
  else if (nr.features.length === 0) nrList.innerHTML = `<li class="hint">No narrows, gorges or hidden sections found.</li>`;
  nr?.features.forEach((f, i) => {
    const st = NARROW_STYLE[f.kind];
    const li = document.createElement("li");
    const b = document.createElement("button");
    const short = f.detail.replace(/ · \d+ indications: [^·]+?(?= ·|$)/, "").replace(" · check portage/exit, scout first", " · scout");
    b.innerHTML = `<span class="id" style="color:${st.color === "#111111" ? "var(--fg)" : st.color}">${st.letter}</span><span>${f.title}</span><span class="meta">${short}</span>`;
    b.title = f.detail;
    b.addEventListener("click", () => focusNarrow(i));
    li.appendChild(b);
    nrList.appendChild(li);
  });
  const widths = nr?.sections.map((x) => x.width).filter((x): x is number => x !== null) ?? [];
  $("narrows-meta").textContent = nr
    ? `${nr.satellite ? `Sentinel-2 ${nr.satellite}: river bed visible in ${Math.round((widths.length / nr.sections.length) * 100)} % of cross-sections, typically ~${widths.length ? [...widths].sort((x, y) => x - y)[Math.floor(widths.length / 2)] : "–"} m wide. ` : "Without Sentinel-2: valley cross-sections only. "}` +
      `Valley cross-sections every 50 m, sampling ${nr.demStep} m${nr.demStep > 5 ? " (global elevation model – narrow slot canyons only detectable via the satellite image)" : " (Kartverket 1 m)"}.`
    : "";

  $("res-title").textContent = name;
  const warn = $("route-warn");
  warn.hidden = !current.offRiver;
  warn.textContent = current.offRiver ? `⚠ ${offRiverText(current.offRiver)}` : "";
  // Auf einen Blick nur das Wichtigste; Herkunft der Linie und Höhenmodell eingeklappt
  const steepest = a.segments.reduce((b, x) => (x.gradient > b.gradient ? x : b), a.segments[0]);
  const stats: [string, string][] = [
    ...(current.literature ? ([["Guidebook", current.literature]] as [string, string][]) : []),
    ["Length", fmtKm(a.length)],
    ["Elevation", `${a.zStart.toFixed(0)} → ${a.zEnd.toFixed(0)} m`],
    ["Elevation loss", `${a.drop.toFixed(0)} m`],
    ["Avg. gradient", `${a.meanGradient.toFixed(1)} m/km`],
    ["Steepest segment", steepest
      ? `<button class="linkish" id="go-steepest" title="Show on map">${a.maxSegmentGradient.toFixed(1)} m/km · km ${(steepest.d0 / 1000).toFixed(1)}–${(steepest.d1 / 1000).toFixed(1)}</button>`
      : `${a.maxSegmentGradient.toFixed(1)} m/km`],
  ];
  $("stats").innerHTML = stats.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("");
  if (steepest) $("go-steepest").addEventListener("click", () => jumpTo((steepest.d0 + steepest.d1) / 2));
  const more: [string, string][] = [
    ["River line", source],
    ["Elevation model", current.dem],
    ["Confined valley", a.confinedLength > 0 ? fmtKm(a.confinedLength) : "–"],
  ];
  $("stats-more").innerHTML = more.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("");

  $("classes").innerHTML = a.classShare
    .map(({ cls, length }) => {
      const pct = (length / a.length) * 100;
      return `<li style="opacity:${length > 0 ? 1 : 0.45}"><span class="sw" style="background:${cls.color}"></span>` +
        `<span><span class="t">${cls.label}</span><span class="h">${cls.hint}</span></span>` +
        `<span class="v">${length > 0 ? `${fmtKm(length)} · ${pct.toFixed(0)} %` : "–"}</span></li>`;
    })
    .join("") +
    `<li><span class="sw" style="background:repeating-linear-gradient(90deg,#888 0 3px,transparent 3px 6px)"></span>` +
    `<span><span class="t">dashed · confined valley</span><span class="h">steep slopes on both sides – possible gorge, difficult portage</span></span>` +
    `<span class="v">${a.confinedLength > 0 ? fmtKm(a.confinedLength) : "–"}</span></li>`;

  renderFlowInfo();
  renderWhitewater(a);
  renderOwnList();
  renderOsm();
  resetTourIndex();
  renderTourNav();
  $("results").hidden = false;
  $("profile-wrap").hidden = false;
  map.resize();
  requestAnimationFrame(drawChart);
}

// ---------- Gefahrenstellen (rote Welle) ----------
/** Gefahrenstelle (Vorgabe des Nutzers 11/2026) nur bei
 *  1. deutlichem Höhenverlust UND im Luftbild deutlicher Abbruchkante bzw. deutlichem Weißwasser (Kombination –
 *     schaltet Fehler im Höhenmodell wie Brücken, Talränder, Kiesbänke aus), oder
 *  2. Fluss wegen starker Verengung im Bild nicht mehr sichtbar (mögliche Klamm) und steil.
 *  Stufen nur im Höhenmodell sind keine Gefahrenstelle mehr. */
export interface Hazard { d: number; center: LngLat; kind: "kante" | "stufe-weiss" | "uneinsehbar" | "eigene"; title: string; text: string }
export const escapeHtml = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
export const wwAuto = () => $<HTMLInputElement>("opt-ww").checked;

export let labelPopup: maplibregl.Popup | null = null;
/** eigene Stellen ersetzen (Import, geteilte Tour) */
export function setWwLabels(l: WhitewaterLabel[]) {
  wwLabels = l;
}
export function setLabelPopup(p: maplibregl.Popup | null) {
  labelPopup = p;
}
/** Stelle, die mit „Verschieben“ auf den nächsten Kartenklick wartet */
export let movingLabel: WhitewaterLabel | null = null;
export function setMovingLabel(l: WhitewaterLabel | null) {
  movingLabel = l;
}

// „Save spots“ speichert immer als Datei (nie GitHub-Upload) unter passendem Namen (Prüfung 28.12.2026)
$("own-export").addEventListener("click", () => {
  if (!wwLabels.length) return setStatus("No spots saved.");
  download(`my-spots-${new Date().toISOString().slice(0, 10)}.json`, exportJson(wwLabels, wwParams, wwModels), "application/json");
  setStatus(`${wwLabels.length} spot${wwLabels.length === 1 ? "" : "s"} saved as a file – “Load spots” reads it back.`);
});
$("own-import").addEventListener("click", () => $("ww-import").click());
$("draw-btn").addEventListener("click", () => {
  if (busy) return;
  if (mode === "draw") return setMode("idle");
  drawPts = [];
  src("draft").setData(empty);
  setMode("draw");
});
$("hike-btn").addEventListener("click", () => {
  if (busy) return;
  hikeA = null;
  setMode(mode.startsWith("hike") ? "idle" : "hike-a");
});
map.on("click", "tribs-hit", (e) => {
  if (mode !== "idle" || busy) return;
  const f = e.features?.[0];
  if (!f) return;
  const pr = f.properties as { name: string; cx: number; cy: number };
  void analyzeTrib(pr.name, [e.lngLat.lng, e.lngLat.lat], [pr.cx, pr.cy]);
});
map.on("mouseenter", "tribs-hit", (e) => {
  if (mode !== "idle") return;
  map.getCanvas().style.cursor = "pointer";
  const name = (e.features?.[0]?.properties as { name?: string } | undefined)?.name;
  if (name) setStatus(`${name}: click = analyse from here to the confluence (added as another section of the trip).`);
});
map.on("mouseleave", "tribs-hit", () => { if (mode === "idle") map.getCanvas().style.cursor = ""; });
map.on("click", "tour-river-hit", (e) => {
  if (mode !== "idle" || busy) return;
  const i = (e.features?.[0]?.properties as { i?: number } | undefined)?.i;
  if (i !== undefined) activate(i);
});
map.on("click", "tour-hike-hit", (e) => {
  if (mode !== "idle" || busy) return;
  const pr = e.features?.[0]?.properties as { i?: number; k?: number } | undefined;
  if (pr?.i === undefined) return;
  // angezeigter Weg, gewählte Route: Wegpunkt einfügen; sonst Weg/Alternative auswählen
  if (pr.i === active && (pr.k ?? 0) === (trip[pr.i].sel ?? 0)) return insertPopup(e.lngLat, "<strong>Hike route</strong>");
  const t = trip[pr.i];
  t.sel = pr.k ?? 0;
  const r = t.hike?.[t.sel];
  if (r) t.edit = hikeEditOf(r);
  activate(pr.i);
});
$("own-btn").addEventListener("click", () => setMode(mode === "ww-label" ? "idle" : "ww-label"));
initWhitewaterControls(); // eingefroren (src/frozen/)
renderOwnMarkers();
renderOwnList();
// Export: mit GitHub-Schlüssel direkt ins Repo (daten/markierungen/), sonst – oder bei Fehler – als Datei
$("ww-export").addEventListener("click", async () => {
  const json = exportJson(wwLabels, wwParams, wwModels);
  const saveFile = () => download(`rapid-markers-${new Date().toISOString().slice(0, 10)}.json`, json, "application/json");
  const token = ghToken();
  if (!token) {
    saveFile();
    return setStatus("Saved as a file. For direct upload to the repo, enter the GitHub key under “Analysis settings”.");
  }
  setStatus(`Uploading ${wwLabels.length} markers to GitHub …`);
  try {
    const r = await uploadLabels(json, token, { count: wwLabels.length });
    showLearnResult(`✓ ${wwLabels.length} markers uploaded to <a href="${r.url}" target="_blank" rel="noopener">${r.path}</a> – ready for evaluation.`, true);
    setStatus(`✓ ${wwLabels.length} spots/markers uploaded to ${r.path}.`);
  } catch (e) {
    saveFile();
    setStatus(`Upload failed (${(e as Error).message}) – saved as a file instead.`, true);
  }
});
$("ww-clear").addEventListener("click", async () => {
  if (!wwLabels.length) return setStatus("No markers saved.");
  if (!(await askConfirm(`Delete all ${wwLabels.length} markers in this browser? The trained model is kept. Tip: “Export markers” first.`, "Delete", true))) return;
  wwLabels = [];
  wwHidden = [];
  saveHidden(wwHidden);
  afterLabelChange();
  setStatus("Markers deleted.");
});
$("ww-import").addEventListener("click", () => $<HTMLInputElement>("ww-file").click());
$("ww-file").addEventListener("change", async (e) => {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  try {
    const imp = parseImport(await file.text());
    wwLabels = mergeLabels(wwLabels, imp.labels);
    saveLabels(wwLabels);
    setWwLearned(imp.params, imp.models);
    if (current?.ww?.bins) current.ww.spots = computeSpots();
    if (current) showResults();
    else renderLabels();
    setStatus(`${imp.labels.length} markers imported${imp.models.length ? " (incl. trained models)" : imp.params ? " (incl. trained threshold)" : ""}.`);
  } catch (err) {
    setStatus(`Import failed: ${(err as Error).message}`, true);
  }
});
map.on("load", () => renderLabels());

/** im Profil angeklickte Stelle (bleibt auf der Karte markiert, bis die Maus wieder übers Profil fährt) */
export let selectedD: number | null = null;
export function setSelectedD(d: number | null) {
  selectedD = d;
}

$("rate-mode").addEventListener("change", () => current && showResults());

// NVE-Schlüssel (persönlich, kostenlos) – bleibt nur in diesem Browser gespeichert
$<HTMLInputElement>("nve-key").value = nveKey();
$("nve-key").addEventListener("change", () => {
  setNveKey($<HTMLInputElement>("nve-key").value);
  resetGaugeCache();
  if (current) void loadFlowInfo(current.analysis, runId);
});
$("q-src").addEventListener("change", () => {
  $("q-own").hidden = $<HTMLSelectElement>("q-src").value !== "own";
  if (current) showResults();
});
$("q-own").addEventListener("change", () => current && showResults());
$("tour-prev").addEventListener("click", () => tour(-1));
$("tour-next").addEventListener("click", () => tour(1));


// Profil neu zeichnen bei Größenänderung
new ResizeObserver(() => drawChart()).observe($("profile-wrap"));

// Parameter geändert → neu rechnen
// automatische Schwallstellen-Erkennung ist experimentell: standardmäßig aus, Wahl bleibt in diesem Browser
const WWAUTO_KEY = "packraft.wwAuto";
$<HTMLInputElement>("opt-ww").checked = false; // eingefroren und ausgeblendet (Nutzer 30.11.2026)
$("opt-ww").addEventListener("change", (e) => {
  try { localStorage.setItem(WWAUTO_KEY, (e.target as HTMLInputElement).checked ? "1" : "0"); } catch { /* privater Modus */ }
});
// Schalter Nebenflüsse / OSM-Stellen (der Flussname kommt weiter aus loadTribs – nur die Anzeige wird geschaltet)
function setToggle(id: string, on: boolean) {
  $(id).classList.toggle("on", on);
  $(id).setAttribute("aria-pressed", String(on));
}
function setTribsShown(on: boolean) {
  for (const l of ["tribs", "tribs-hit"]) if (map.getLayer(l)) map.setLayoutProperty(l, "visibility", on ? "visible" : "none");
  setToggle("tribs-btn", on);
  saveFlag(KEY_TRIBS, on);
}
function setOsmShown(on: boolean) {
  $<HTMLInputElement>("opt-osmplaces").checked = on;
  setToggle("osmp-btn", on);
  saveFlag(KEY_OSMP, on);
  if (current) void loadOsm(current.analysis, runId); // an: laden, aus: Liste + Marker leeren
}
setToggle("tribs-btn", flagOn(KEY_TRIBS));
$<HTMLInputElement>("opt-osmplaces").checked = flagOn(KEY_OSMP);
setToggle("osmp-btn", flagOn(KEY_OSMP));
$("tribs-btn").addEventListener("click", () => setTribsShown(!$("tribs-btn").classList.contains("on")));
$("osmp-btn").addEventListener("click", () => setOsmShown(!$("osmp-btn").classList.contains("on")));

["opt-seg", "opt-dem", "opt-res", "opt-conf", "opt-narrows", "opt-width", "opt-ww"].forEach((id) =>
  $(id).addEventListener("change", () => {
    if (lastSection && !busy) void runAnalysis(lastSection.line, lastSection.name, lastSection.source, "", lastSection.literature);
  }),
);

// Popup für Abschnitte
map.on("click", "section-hit", (e) => {
  if (mode !== "idle") return;
  const f = e.features?.[0];
  if (!f) return;
  const p = f.properties as Record<string, number | string | boolean>;
  // Handy: als Blatt unten (oben verdeckte die Hintergrund-Leiste die erste Zeile, Prüfung 28.12.2026)
  new maplibregl.Popup({ closeButton: true, ...(isNarrow() ? { className: "sheet", maxWidth: "none" } : {}) })
    .setLngLat(e.lngLat)
    .setHTML(
      `<strong>${Number(p.gradient).toFixed(1)} m/km</strong><br>${p.label}<br>` +
        `km ${(Number(p.d0) / 1000).toFixed(1)}–${(Number(p.d1) / 1000).toFixed(1)} · ${Number(p.z0).toFixed(0)} → ${Number(p.z1).toFixed(0)} m` +
        (p.confined === true || p.confined === "true" ? "<br>confined valley" : ""),
    )
    .addTo(map);
});
map.on("mouseenter", "section-hit", () => mode === "idle" && (map.getCanvas().style.cursor = "pointer"));
map.on("mouseleave", "section-hit", () => mode === "idle" && (map.getCanvas().style.cursor = ""));

// ---------- Modi ----------
document.querySelectorAll<HTMLButtonElement>(".modes button").forEach((b) =>
  b.addEventListener("click", () => {
    resetAll();
    const m = b.dataset.mode;
    setMode(m === "route" ? "route-in" : "draw");
  }),
);
$("reset").addEventListener("click", async () => {
  const own = wwLabels.filter((l) => l.show).length;
  if ((trip.length || own) && !(await askConfirm(`Clear the map completely?\n${trip.length} trip section${trip.length === 1 ? "" : "s"} and ${own} spot${own === 1 ? "" : "s"} will be deleted.\n(Can be undone.)`, "Reset", true))) return;
  if (trip.length || own) pushUndo();
  wwLabels = wwLabels.filter((l) => !l.show); // nur reine Lern-Markierungen der (eingefrorenen) Erkennung bleiben
  wwHidden = [];
  saveLabels(wwLabels);
  saveHidden(wwHidden);
  labelPopup?.remove();
  resetAll(true);
  renderOwnMarkers();
  renderOwnList();
  setMode("idle");
});
$("undo").addEventListener("click", undo);
$("own-clear").addEventListener("click", async () => {
  const n = wwLabels.filter((l) => l.show).length;
  if (!n) return setStatus("No spots saved.");
  if (!(await askConfirm(`Delete all ${n} spots? (Can be undone.)`, "Delete", true))) return;
  pushUndo();
  wwLabels = wwLabels.filter((l) => !l.show); // reine Lern-Markierungen der Erkennung bleiben
  afterLabelChange();
  setStatus(`${n} spots deleted.`);
});
$("cancel").addEventListener("click", () => {
  resetAll();
  setMode("idle");
  setStatus("Calculation cancelled. You can choose a new section right away.");
});

function updateDraft() {
  const features: GeoJSON.Feature[] = drawPts.map((p) => ({ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: p } }));
  if (drawPts.length > 1) features.push({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: drawPts } });
  src("draft").setData({ type: "FeatureCollection", features });
}

// ---------- Wellen messen ----------

function finishWave() {
  const pts = drawPts.filter((p, i) => i === 0 || p[0] !== drawPts[i - 1][0] || p[1] !== drawPts[i - 1][1]);
  if (pts.length < 3) return setStatus("Click at least three wave crests.", true);
  const gaps = pts.slice(1).map((p, i) => haversine(pts[i], p));
  const lambda = gaps.reduce((a, b) => a + b, 0) / gaps.length;
  const spread = Math.max(...gaps) - Math.min(...gaps);
  const vr = waveVelocityRange(lambda);
  const f1 = (x: number) => x.toFixed(1);
  const vTxt = vr.max - vr.min < 0.15 ? f1(vr.max) : `${f1(vr.min)}–${f1(vr.max)}`;
  const imgTxt = $("img-date").textContent ?? "";
  const img = /^Image: \d/.test(imgTxt) ? imgTxt.replace("Image: ", "") : ""; // nur mit Datum (nicht „loading …“/„unavailable“)
  // Abfluss am Aufnahmetag des Bildes an genau dieser Stelle (Bildstände wechseln entlang der Strecke)
  let imgFlow = "";
  if (current?.flow) {
    const prof = current.analysis.profile;
    const near = prof.reduce((b, q) => (haversine(q.p, pts[0]) < haversine(b.p, pts[0]) ? q : b));
    const st = current.flow.imagery.find((im) => near.d >= im.d0 && near.d <= im.d1);
    if (st && haversine(near.p, pts[0]) < 500) {
      const measuredQ = current.flow.gauge?.onDates.get(st.date);
      const c = current.flow.conditions.get(st.date);
      imgFlow =
        measuredQ !== undefined
          ? `flow on capture date ${current.flow.gauge!.gauge.estimate ? "≈" : ""} ${measuredQ.toFixed(measuredQ < 10 ? 1 : 0)} m³/s (${current.flow.gauge!.gauge.estimate ? "estimated from neighbouring gauges" : "measured"}, gauge ${current.flow.gauge!.gauge.name})`
          : c
            ? `no gauge reading on capture date – water level from weather/season: ${c.tendency}`
            : "";
    }
  }
  const html =
    `<strong>Wave spacing avg. ${lambda.toFixed(1)} m</strong> (${pts.length} crests, spread ${spread.toFixed(1)} m)<br>` +
    `→ current ≈ <b>${vTxt} m/s</b> (${(vr.min * 3.6).toFixed(0)}${vr.max - vr.min < 0.15 ? "" : `–${(vr.max * 3.6).toFixed(0)}`} km/h, depending on water depth ${f1(WAVE_DEPTHS[0])}–${f1(WAVE_DEPTHS[1])} m)<br>` +
    (vr.shallowMatters ? `<span style="color:var(--muted)">Long waves: in shallow water the current tends to be slower (lower value).</span><br>` : "") +
    `wave height at most ≈ ${(lambda / 7).toFixed(1)} m (steeper waves break)<br>` +
    `<span style="color:var(--muted)">Applies to standing waves, measured across the crests. ${img ? `Image ${img}` : ""}${imgFlow ? ` · ${imgFlow}` : ""}</span>`;
  new maplibregl.Popup({ maxWidth: "320px" }).setLngLat(pts[pts.length - 1]).setHTML(html).addTo(map);
  setStatus(`Waves: avg. ${f1(lambda)} m spacing → approx. ${vTxt} m/s current (depending on depth).`);
  drawPts = [];
  src("draft").setData(empty);
  setMode("idle");
}
$("wave-btn").addEventListener("click", () => {
  if (busy) return;
  if (mode === "wave") {
    drawPts = [];
    src("draft").setData(empty);
    return setMode("idle");
  }
  drawPts = [];
  src("draft").setData(empty);
  setMode("wave");
  if (map.getZoom() < 17) setStatus("Tip: zoom in far for the wave measurement (aerial image 0.25–0.5 m).");
});

async function finishDraw() {
  if (mode === "wave") return finishWave();
  // doppelte Punkte (z. B. durch Doppelklick) entfernen
  const line = drawPts.filter((p, i) => i === 0 || p[0] !== drawPts[i - 1][0] || p[1] !== drawPts[i - 1][1]);
  if (line.length < 2) return setStatus("Draw at least two points.", true);
  pushUndo();
  setMode("idle");
  drawPts = [];
  src("draft").setData(empty);
  // eigener Wandertrack (zu Fuß): gerade Teilstücke, Höhen aus dem Höhenmodell, danach Wegpunkte wie beim Verbindungsweg
  const edit: RouteEdit = { kind: "weg", anchors: line, parts: line.slice(1).map((p, i) => [line[i], p]), traced: line.slice(1).map(() => false), offTrail: line.slice(1).map(() => 1) };
  setBusy(true);
  try {
    const res = await hikeFromEdit(edit);
    setBusy(false);
    resetAll();
    trip.push({ kind: "weg", hike: [res], sel: 0, edit, own: true });
    activate(trip.length - 1, false); // gezeichnet wird im sichtbaren Ausschnitt – nicht springen
    setStatus("Own hiking track created – drag waypoints, click the line = insert waypoint.");
  } catch (e) {
    setBusy(false);
    setStatus(`Hiking track: ${(e as Error).message}`, true);
  }
}
$("finish-draw").addEventListener("click", () => void finishDraw());
$("undo-draw").addEventListener("click", () => {
  drawPts.pop();
  updateDraft();
});
map.on("dblclick", (e) => {
  if (mode !== "draw" && mode !== "wave") return;
  e.preventDefault();
  void finishDraw();
});
document.addEventListener("keydown", (e) => {
  if ((e.target as HTMLElement).closest("input, select, textarea")) return;
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z") {
    e.preventDefault();
    undo();
    return;
  }
  if (e.key === "Escape" && movingLabel) {
    movingLabel = null;
    map.getCanvas().style.cursor = mode === "idle" ? "" : "crosshair";
    setStatus("Move cancelled.");
    return;
  }
  if (e.key === "Escape" && mode === "wave") {
    drawPts = [];
    src("draft").setData(empty);
    setMode("idle");
  } else if (e.key === "Escape" && mode.startsWith("hike")) {
    hikeA = null;
    setMode("idle");
    if (current) showResults();
  } else if (e.key === "Escape" && mode === "ww-label") {
    // Markieren: erst Fenster schließen, dann Modus beenden – Analyse bleibt
    if (labelPopup?.isOpen()) { labelPopup.remove(); labelPopup = null; }
    else setMode("idle");
  } else if (e.key === "Escape" && mode !== "idle" && !busy) {
    resetAll();
    setMode("idle");
  } else if (e.key === "Backspace" && (mode === "draw" || mode === "wave")) {
    drawPts.pop();
    updateDraft();
  }
});

map.on("click", async (e) => {
  if (busy) return;
  const p: LngLat = [e.lngLat.lng, e.lngLat.lat];
  if (movingLabel) return moveLabelTo(movingLabel, p);
  switch (mode) {
    case "route-in":
      putIn = p;
      clearMarkers();
      endpointMarker(p, "Put-in", "#2a9d8f");
      setMode("route-out");
      break;
    case "route-out": {
      if (!putIn) return setMode("route-in");
      pushUndo();
      const from = putIn;
      const id = ++runId;
      setMode("idle");
      endpointMarker(p, "Take-out", "#264653");
      setBusy(true);
      let sec: { line: LngLat[]; source: string; note: string };
      try {
        sec = await traceSection(from, p, id);
      } catch (err) {
        if (id !== runId || isCancel(err)) return;
        setBusy(false);
        clearMarkers();
        putIn = null;
        setMode("route-in");
        setStatus(`${(err as Error).message} Please choose the put-in again.`, true);
        return;
      }
      if (id !== runId) return;
      setBusy(false);
      src("river").setData({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: sec.line } });
      setRouteEdit([sec.line[0], sec.line[sec.line.length - 1]], [sec.line], [true]);
      await runAnalysis(sec.line, "Your section", sec.source, sec.note);
      break;
    }
    case "hike-a":
      hikeA = p;
      clearMarkers();
      endpointMarker(p, "A", "#2e7d32");
      setMode("hike-b");
      break;
    case "hike-b": {
      if (!hikeA) return setMode("hike-a");
      const from = hikeA;
      hikeA = null;
      setMode("idle");
      endpointMarker(p, "B", "#2e7d32");
      await runHike(from, p);
      break;
    }
    case "ww-label":
      // Klick neben ein offenes Auswahlfenster schließt es nur (nicht direkt nach dem Ziehen eines Symbols)
      if (Date.now() - lastDragEnd < 400) break;
      if (labelPopup?.isOpen()) { labelPopup.remove(); labelPopup = null; break; }
      addLabelAt(p);
      break;
    case "draw":
    case "wave":
      drawPts.push(p);
      updateDraft();
      break;
  }
});

// Handy-Werkzeugleiste (src/ui/mobile.ts)
initMobileBar(() => mode, map);

// ---------- Favoriten (ersetzen die Referenzstrecken in der Oberfläche, Nutzer 02.12.2026) ----------
export type FavSrc = { name: string; line: LngLat[]; edit: RouteEdit | null; source: string; literature?: string };
$("fav-toggle").addEventListener("click", () => {
  const f = active >= 0 ? favSource(trip[active]) : null;
  if (f) toggleFavorite(f);
});
renderFavs();
initFavMenu();
initSatBase();

// ---------- Referenzstrecken ----------
const presetSel = $<HTMLSelectElement>("preset");
presetSel.innerHTML = PRESETS.map((p) => `<option value="${p.id}">${p.name}</option>`).join("");
const showPresetDesc = () => {
  const pr = PRESETS.find((p) => p.id === presetSel.value);
  $("preset-desc").textContent = pr ? `${pr.description}${pr.literature ? ` Literatur: ${pr.literature}.` : ""}` : "";
};
presetSel.addEventListener("change", showPresetDesc);
showPresetDesc();

// Seitenleiste einklappen (mehr Platz für die Karte), Wahl bleibt im Browser
const SIDEBAR_KEY = "packraft.sidebarCollapsed";
function setSidebarCollapsed(c: boolean) {
  $("app").classList.toggle("sidebar-collapsed", c);
  $("sidebar-toggle").setAttribute("aria-expanded", String(!c));
  try { localStorage.setItem(SIDEBAR_KEY, c ? "1" : "0"); } catch { /* privater Modus */ }
  map.resize();
  requestAnimationFrame(drawChart);
}
$("sidebar-toggle").addEventListener("click", () => setSidebarCollapsed(!$("app").classList.contains("sidebar-collapsed")));
try { if (localStorage.getItem(SIDEBAR_KEY) === "1") setSidebarCollapsed(true); } catch { /* privater Modus */ }

// Höhenprofil einklappen (mehr Platz für die Karte), Wahl bleibt im Browser
const PROFILE_KEY = "packraft.profileCollapsed";
function setProfileCollapsed(c: boolean, remember = true) {
  $("profile-wrap").classList.toggle("collapsed", c);
  $("profile-toggle").setAttribute("aria-expanded", String(!c));
  if (remember) try { localStorage.setItem(PROFILE_KEY, c ? "1" : "0"); } catch { /* privater Modus */ }
  map.resize();
  if (!c) requestAnimationFrame(drawChart);
}
$("profile-toggle").addEventListener("click", () => setProfileCollapsed(!$("profile-wrap").classList.contains("collapsed")));
// Höhe des Profils am oberen Rand ziehen (Nutzer 28.12.2026); je Ansicht (Handy/Desktop) gespeichert, Doppelklick = Standard
const profileHeightKey = () => `packraft.profileHeight.${isNarrow() ? "m" : "d"}`;
const MIN_PROFILE = 140, MIN_MAP = 140; // darunter wird die Höhenachse unlesbar
function applyProfileHeight(h: number | null) {
  const wrap = $("profile-wrap");
  if (h === null) wrap.style.removeProperty("height");
  else {
    // nie so hoch, dass die Karte verschwindet (auch nach Drehen/Fenster verkleinern)
    const max = Math.max(MIN_PROFILE, wrap.offsetHeight + $("map").clientHeight - MIN_MAP);
    wrap.style.height = `${Math.round(Math.min(max, Math.max(MIN_PROFILE, h)))}px`;
  }
  map.resize();
}
{
  const grip = $("profile-resize");
  let startY = 0, startH = 0, raf = 0, nextH = 0, lastTap = 0;
  grip.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    grip.setPointerCapture(e.pointerId);
    startY = e.clientY;
    startH = $("profile-wrap").offsetHeight;
    grip.classList.add("dragging");
    document.body.classList.add("resizing-profile");
  });
  grip.addEventListener("pointermove", (e) => {
    if (!grip.hasPointerCapture(e.pointerId)) return;
    nextH = startH + (startY - e.clientY);
    if (!raf) raf = requestAnimationFrame(() => { raf = 0; applyProfileHeight(nextH); });
  });
  const end = (e: PointerEvent) => {
    if (!grip.hasPointerCapture(e.pointerId)) return;
    grip.releasePointerCapture(e.pointerId);
    grip.classList.remove("dragging");
    document.body.classList.remove("resizing-profile");
    // Doppelklick/Doppeltippen selbst erkennen (preventDefault beim Drücken unterdrückt „dblclick“) → Standardhöhe
    if (Math.abs(e.clientY - startY) < 4) {
      const now = Date.now();
      if (now - lastTap < 400) {
        lastTap = 0;
        applyProfileHeight(null);
        try { localStorage.removeItem(profileHeightKey()); } catch { /* privater Modus */ }
        return;
      }
      lastTap = now;
      return; // reiner Klick ändert nichts
    }
    lastTap = 0;
    try { localStorage.setItem(profileHeightKey(), String($("profile-wrap").offsetHeight)); } catch { /* privater Modus */ }
  };
  grip.addEventListener("pointerup", end);
  grip.addEventListener("pointercancel", end);
  const restoreHeight = () => {
    let h: number | null = null;
    try { const v = Number(localStorage.getItem(profileHeightKey())); if (v > 0) h = v; } catch { /* privater Modus */ }
    if (h !== null || $("profile-wrap").style.height) applyProfileHeight(h);
  };
  restoreHeight();
  window.matchMedia("(max-width: 760px)").addEventListener("change", restoreHeight);
}
try { if (localStorage.getItem(PROFILE_KEY) === "1") setProfileCollapsed(true); } catch { /* privater Modus */ }
// Handy quer (Prüfung 28.12.2026): bei ~340 px Höhe ließ das Profil kaum Platz für die Karte → dort eingeklappt
// starten (per Knopf aufklappbar, gespeicherte Wahl bleibt); zurück ins Hochformat: gespeicherte Wahl
const shortLandscape = window.matchMedia("(max-height: 500px) and (orientation: landscape)");
const applyLandscape = () => {
  if (shortLandscape.matches) setProfileCollapsed(true, false);
  else { let c = false; try { c = localStorage.getItem(PROFILE_KEY) === "1"; } catch { /* privater Modus */ } setProfileCollapsed(c, false); }
};
if (shortLandscape.matches) applyLandscape();
shortLandscape.addEventListener("change", applyLandscape);

// beim Start: gespeicherte Tour wiederherstellen
// geteilte Tour (Link mit „#t=…“) hat Vorrang vor der gespeicherten
const startTour = async () => { if (!(await openSharedTour())) await restoreTrip(); };
if (map.loaded()) void startTour();
else map.once("load", () => void startTour());
initShare();
initReport();
initFirstHint();
initLicences();

$("load-preset").addEventListener("click", async () => {
  const pr = PRESETS.find((p) => p.id === presetSel.value);
  if (!pr) return;
  if (busy) return;
  pushUndo();
  resetAll();
  setMode("idle");
  const id = runId;
  map.flyTo({ center: pr.seed, zoom: pr.zoom });
  setBusy(true);
  try {
    const sec = await traceSection(pr.putIn, pr.takeOut, id);
    if (id !== runId) return;
    setBusy(false);
    src("river").setData({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: sec.line } });
    setRouteEdit([sec.line[0], sec.line[sec.line.length - 1]], [sec.line], [true]);
    fitLine(sec.line);
    await runAnalysis(sec.line, pr.name, sec.source, sec.note, pr.literature);
  } catch (e) {
    if (id !== runId || isCancel(e)) return;
    setBusy(false);
    setStatus(`Loading failed: ${(e as Error).message}`, true);
  }
});

// ---------- Suche ----------
$("search-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const q = $<HTMLInputElement>("search").value.trim();
  const list = $("search-results");
  list.innerHTML = "";
  if (!q) return;
  // Ladeanzeige + Zeitlimit (Prüfung 28.12.2026: sonst ~30 s nichts, dann nur „Failed to fetch“)
  list.innerHTML = `<li class="hint loading-inline"><span class="spin"></span> Searching …</li>`;
  try {
    const res = await withTimeout(geocode(q), 15000, null);
    list.innerHTML = "";
    if (res === null) throw new Error("timeout");
    if (res.length === 0) list.innerHTML = `<li class="hint">Nothing found.</li>`;
    for (const r of res) {
      const li = document.createElement("li");
      const b = document.createElement("button");
      b.textContent = r.name;
      b.type = "button";
      b.addEventListener("click", () => { map.flyTo({ center: r.p, zoom: 12 }); list.innerHTML = ""; });
      li.appendChild(b);
      list.appendChild(li);
    }
  } catch {
    list.innerHTML = `<li class="hint">Place search not reachable – please try again (or move the map there yourself).</li>`;
  }
});
// Export-Optionen merken (nur in diesem Browser)
for (const id of ["gpx-steep", "gpx-split", "gpx-km"]) {
  const box = $<HTMLInputElement>(id);
  try {
    const v = localStorage.getItem(`packraft.${id}`);
    if (v !== null) box.checked = v === "1";
  } catch { /* ohne Speicher: Standard */ }
  box.addEventListener("change", () => { try { localStorage.setItem(`packraft.${id}`, box.checked ? "1" : "0"); } catch { /* egal */ } });
}
$("exp-gpx").addEventListener("click", () => { const g = gpxText(); if (g) download(`${gpxFile()}.gpx`, g, "application/gpx+xml"); });
// Teilen-Menü (Handy, teils Desktop): an GPS-Apps (Gaia GPS, Garmin Explore …), Messenger oder Mail;
// ohne Teilen-Funktion wird die Datei heruntergeladen.
$("exp-share").hidden = false;
$("exp-share").addEventListener("click", async () => {
  if (!current) return;
  try {
    const ok = await shareFile(`${gpxFile()}.gpx`, gpxText(), "application/gpx+xml", current?.name ?? "Trip");
    if (!ok) {
      download(`${gpxFile()}.gpx`, gpxText(), "application/gpx+xml");
      setStatus("Sharing is not supported in this browser – the GPX was downloaded (open it in your GPS app via “Import”).");
    }
  } catch (e) {
    setStatus(`Sharing failed: ${(e as Error).message}`, true);
  }
});
$("exp-csv").addEventListener("click", () => current && download(`${fileBase()}.csv`, toCsv(current.analysis), "text/csv"));
$("exp-geojson").addEventListener("click", () => current && download(`${fileBase()}.geojson`, toGeoJson(current.analysis, current.name, current.narrows, current.ww?.spots.filter((s) => !s.own), hazards(), exportPlaces()), "application/geo+json"));
