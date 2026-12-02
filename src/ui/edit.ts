// Wegpunkte: Ankerpunkte und Teilstücke von Fluss (Ein-/Ausstieg) und Fußwegen bearbeiten

import { type LngLat, haversine, locateOnLine } from "../geo";
import { type HikeResult, findHike, climb, dinHours } from "../hike";
import { compositeTileLoader, ElevationSampler } from "../dem";
import { hikeLayersInBbox } from "../vectorWater";
import { drawChart } from "./chart";
import maplibregl from "maplibre-gl";
import { $, type RouteEdit, active, busy, current, isCancel, lastSection, map, markDragEnd, mode, nextRunId, progressFor, pushUndo, routeEdit, runAnalysis, runId, setBusy, setStatus, showResults, src, traceSection, trip } from "../main";
import { renderTour } from "./tour";


let editMarkers: maplibregl.Marker[] = [];
export const joinParts = (parts: LngLat[][]) => parts.flatMap((q, i) => (i ? q.slice(1) : q));

/** bearbeitbare Wegpunkte eines Verbindungswegs (Start, Ziel; Zwischenpunkte kommen beim Bearbeiten dazu) */
export function hikeEditOf(r: HikeResult): RouteEdit {
  return { kind: "weg", anchors: [r.line[0], r.line[r.line.length - 1]], parts: [r.line.slice()], traced: [true], offTrail: [r.offTrail] };
}

export function nearestAnchor(p: LngLat): number {
  if (!routeEdit) return -1;
  let best = 0;
  routeEdit.anchors.forEach((a, i) => { if (haversine(a, p) < haversine(routeEdit!.anchors[best], p)) best = i; });
  return best;
}

export const editTrace = () => $<HTMLInputElement>("edit-trace").checked;

export async function partBetween(a: LngLat, b: LngLat, traced: boolean, id: number, kind: "fluss" | "weg" = "fluss"): Promise<{ line: LngLat[]; offTrail: number }> {
  if (!traced || haversine(a, b) < 30) return { line: [a, b], offTrail: 1 };
  if (kind === "weg") {
    // Verbindungsweg: zwischen den beiden Punkten erneut den Weg mit der kürzesten Gehzeit suchen
    const [r] = await findHike({ from: [[a]], to: [[b]], loader: compositeTileLoader("global"), layers: (bbox) => hikeLayersInBbox(bbox), alternatives: 0, onProgress: progressFor(id) }, a, b);
    return { line: [a, ...r.line, b], offTrail: r.offTrail };
  }
  const sec = await traceSection(a, b, id);
  // nachgezogene Linie an die gewählten Punkte anschließen (Snapping auf den Fluss)
  return { line: [a, ...sec.line, b], offTrail: 0 };
}

/** Verbindungsweg aus bearbeiteten Teilstücken neu beschreiben (Höhen, Länge, Auf-/Abstieg, Gehzeit) */
export async function hikeFromEdit(r: RouteEdit): Promise<HikeResult> {
  // lange gerade Stücke (eigener Wandertrack, „gerade Linie“) alle ~30 m unterteilen, sonst Höhen nur an den Klickpunkten
  const line: LngLat[] = [];
  for (const p of joinParts(r.parts)) {
    const q = line[line.length - 1];
    const n = q ? Math.floor(haversine(q, p) / 30) : 0;
    for (let k = 1; k <= n; k++) line.push([q[0] + ((p[0] - q[0]) * k) / (n + 1), q[1] + ((p[1] - q[1]) * k) / (n + 1)]);
    line.push(p);
  }
  const elev = (await new ElevationSampler(compositeTileLoader("global"), 13).elevations(line)).map((z) => (Number.isFinite(z) ? z : 0));
  const dist = [0];
  for (let i = 1; i < line.length; i++) dist.push(dist[i - 1] + haversine(line[i - 1], line[i]));
  const lengthM = dist[dist.length - 1];
  const { ascent, descent } = climb(elev);
  let mi = 0;
  elev.forEach((z, i) => { if (z > elev[mi]) mi = i; });
  const partLen = r.parts.map((q) => q.reduce((a2, p, i) => (i ? a2 + haversine(q[i - 1], p) : 0), 0));
  const off = partLen.reduce((a2, l, k) => a2 + l * (r.offTrail?.[k] ?? 1), 0) / Math.max(1, partLen.reduce((a2, l) => a2 + l, 0));
  const hours = dinHours(lengthM, ascent, descent);
  return { line, elev, dist, lengthM, ascent, descent, maxElev: elev[mi], pass: line[mi], hours, offTrail: off, costHours: hours };
}

/** Neu rechnen nach einer Änderung der Ankerpunkte (Teilstücke `changed` neu bestimmen) */
export async function applyEdit(r: RouteEdit, changed: number[]) {
  if (busy) return;
  const before = { anchors: r.anchors.slice(), parts: r.parts.slice(), traced: r.traced.slice(), offTrail: r.offTrail?.slice() };
  const id = nextRunId();
  setBusy(true);
  try {
    for (const k of changed) {
      if (k < 0 || k >= r.parts.length) continue;
      r.traced[k] = editTrace();
      const part = await partBetween(r.anchors[k], r.anchors[k + 1], r.traced[k], id, r.kind ?? "fluss");
      r.parts[k] = part.line;
      (r.offTrail ??= r.parts.map(() => 1))[k] = part.offTrail;
    }
    if (r.kind === "weg") {
      // Verbindungsweg: neue Linie übernehmen (Alternativen entfallen nach dem Bearbeiten), kein Neuanalysieren
      const res = await hikeFromEdit(r);
      if (id !== runId) return;
      setBusy(false);
      const t = trip[active];
      if (t?.kind === "weg") { t.hike = [res]; t.sel = 0; t.edit = r; }
      renderTour();
      renderEditHandles();
      requestAnimationFrame(drawChart);
      setStatus("Verbindungsweg angepasst.");
      return;
    }
  } catch (e) {
    Object.assign(r, before);
    if (id !== runId || isCancel(e)) return;
    setBusy(false);
    setStatus(`Neu berechnen fehlgeschlagen: ${(e as Error).message}`, true);
    if (current) showResults();
    return;
  }
  if (id !== runId) return;
  setBusy(false);
  const line = joinParts(r.parts);
  src("river").setData({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: line } });
  const ls = lastSection;
  const src0 = (ls?.source ?? "Eigene Linie + Höhenmodell").replace(/ · von Hand angepasst$/, "");
  await runAnalysis(line, current?.name ?? ls?.name ?? "Eigene Strecke", `${src0} · von Hand angepasst`, "", ls?.literature);
}

export async function moveAnchor(i: number, p: LngLat) {
  const r = routeEdit;
  if (!r || i < 0) return;
  if (busy) { if (current) showResults(); renderEditHandles(); return; }
  pushUndo();
  r.anchors[i] = p;
  await applyEdit(r, [i - 1, i]);
}

/** Zwischenpunkt auf der Strecke einfügen (ohne Neuberechnung – erst beim Ziehen) */
export function insertAnchor(p: LngLat) {
  const r = routeEdit;
  if (!r) return;
  pushUndo();
  let best = { k: -1, off: Infinity, d: 0, point: p };
  r.parts.forEach((q, k) => {
    const at = locateOnLine(q, p);
    if (at.offset < best.off) best = { k, off: at.offset, d: at.d, point: at.point };
  });
  if (best.k < 0) return;
  const q = r.parts[best.k];
  const cum: number[] = [0];
  for (let i = 1; i < q.length; i++) cum.push(cum[i - 1] + haversine(q[i - 1], q[i]));
  const j = cum.findIndex((c) => c > best.d);
  const cut = j < 0 ? q.length - 1 : j;
  r.parts.splice(best.k, 1, [...q.slice(0, cut), best.point], [best.point, ...q.slice(cut)]);
  r.traced.splice(best.k, 1, r.traced[best.k], r.traced[best.k]);
  if (r.offTrail) r.offTrail.splice(best.k, 1, r.offTrail[best.k], r.offTrail[best.k]);
  r.anchors.splice(best.k + 1, 0, best.point);
  renderEditHandles();
  setStatus("Wegpunkt eingefügt – jetzt ziehen, um die Strecke anzupassen.");
}

export async function deleteAnchor(i: number) {
  const r = routeEdit;
  if (!r || i <= 0 || i >= r.anchors.length - 1) return;
  pushUndo();
  r.anchors.splice(i, 1);
  r.parts.splice(i - 1, 2, [r.anchors[i - 1], r.anchors[i]]);
  r.traced.splice(i - 1, 2, editTrace());
  if (r.offTrail) r.offTrail.splice(i - 1, 2, 1);
  await applyEdit(r, [i - 1]);
}

/** Wegpunkte als ziehbare Punkte – immer am angezeigten Abschnitt (Fluss: Zwischenpunkte, Ein-/Ausstieg haben eigene
 *  Schilder; Verbindungsweg: alle Punkte). Ziehen = verschieben, Klick = Menü „Wegpunkt löschen“. */
export function renderEditHandles() {
  editMarkers.forEach((m) => m.remove());
  editMarkers = [];
  const r = routeEdit;
  // Wegpunkte nur beim Zu-Fuß-Teil (Verbindungsweg, eigener Wandertrack); Fluss: nur Ein-/Ausstieg-Schilder
  if (!r || r.kind !== "weg" || (mode !== "idle" && mode !== "ww-label")) return;
  const weg = true;
  r.anchors.forEach((a, i) => {
    const end = i === 0 || i === r.anchors.length - 1;
    if (end && !weg) return;
    const el = document.createElement("div");
    el.className = `route-handle${weg ? " weg" : ""}`;
    el.title = end ? (i === 0 ? "Start: ziehen = verschieben" : "Ziel: ziehen = verschieben") : "Wegpunkt: ziehen = verschieben, Klick = löschen";
    const mk = new maplibregl.Marker({ element: el, draggable: true }).setLngLat(a).addTo(map);
    let dragged = false;
    mk.on("dragstart", () => (dragged = true));
    mk.on("dragend", () => { markDragEnd(); void moveAnchor(i, [mk.getLngLat().lng, mk.getLngLat().lat]); });
    el.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (dragged) { dragged = false; return; }
      if (end) return;
      const box = document.createElement("div");
      box.className = "ww-popup";
      box.innerHTML = `<button class="ghost danger" data-del>Wegpunkt löschen</button>`;
      const pop = new maplibregl.Popup({ closeButton: true, maxWidth: "220px" }).setLngLat(a).setDOMContent(box).addTo(map);
      box.querySelector("button")!.addEventListener("click", () => { pop.remove(); void deleteAnchor(i); });
    });
    editMarkers.push(mk);
  });
}

/** Klick auf die Linie: Info und „Wegpunkt hier einfügen“ */
export function insertPopup(at: maplibregl.LngLat, html: string) {
  const box = document.createElement("div");
  box.innerHTML = `${html}<div class="row" style="margin-top:6px"><button class="ghost" data-ins>Wegpunkt hier einfügen</button></div>`;
  const pop = new maplibregl.Popup({ closeButton: true, maxWidth: "260px" }).setLngLat(at).setDOMContent(box).addTo(map);
  box.querySelector("button[data-ins]")!.addEventListener("click", () => { pop.remove(); insertAnchor([at.lng, at.lat]); });
}
