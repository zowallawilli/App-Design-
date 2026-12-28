// Gefahrenstellen, OSM-Stellen, Schluchten und Stellen-Tour ◀ ▶

import { breakText, focusWw } from "../frozen/whitewaterUi";
import { isHazardKind, labelText } from "../whitewater";
import maplibregl from "maplibre-gl";
import { type Analysis } from "../analysis";
import { loadOsmPlaces, type OsmPlace, OSM_KIND, osmPlaceText } from "../osmPlaces";
import { icon, OSM_ICON_NAME, uiIcon } from "../icons";
import { $, type Hazard, current, escapeHtml, map, markers, runId, showResults } from "../main";
import { OWN_HAZARD_OFF, WAVE_SVG, ownOnRoute } from "./ownPlaces";
import { chart } from "./chart";

export function hazards(): Hazard[] {
  if (!current) return [];
  const a = current.analysis;
  const ww = current.ww?.status === "done" ? current.ww : undefined;
  const out: Hazard[] = [];
  for (const b of ww?.breaks ?? [])
    out.push({ d: b.d, center: b.center, kind: "kante", title: "possible drop (waterfall, ledge, weir)", text: `${breakText(b)} · detection ${b.confidence} – scout before running` });
  // eigene Stelle „Gefahrenstelle“ bzw. „Holz / Baum“ gilt immer (weltweit, ohne Luftbild-Auswertung)
  for (const x of ownOnRoute(OWN_HAZARD_OFF)) {
    if (!isHazardKind(x.l.kind)) continue;
    out.push({ d: x.at.d, center: x.l.p, kind: "eigene", title: `my spot: ${labelText(x.l)}`, text: x.l.note ?? "marked by you" });
  }
  // 1b) Steilstufe im Höhenmodell, an der das Luftbild deutliches Weißwasser zeigt
  for (const st of a.steps) {
    if (out.some((h) => h.d >= st.d0 - 150 && h.d <= st.d1 + 150)) continue;
    const s = (ww?.spots ?? []).find((w) => w.strong && w.d1 >= st.d0 - 50 && w.d0 <= st.d1 + 50);
    if (!s) continue;
    out.push({
      d: s.dPeak, center: s.center, kind: "stufe-weiss", title: "drop with whitewater",
      text: `${st.drop.toFixed(0)} m elevation loss over ${Math.round(st.d1 - st.d0)} m in the elevation model and clear whitewater in the aerial image (${Math.round(s.peakFrac * 100)} % of the water surface) – possible cataract, waterfall or weir – scout first`,
    });
  }
  // 2) nicht einsehbar: mit offenem Orthofoto nur dort, wo auch das hochaufgelöste Bild kein Wasser zeigt
  const hiddenRuns = (d0: number, d1: number): [number, number][] => {
    const runs: [number, number][] = [];
    let r0 = -1;
    const bins = ww!.bins!.filter((b) => b.d >= d0 - 10 && b.d <= d1);
    bins.forEach((b, i) => {
      const hidden = b.coverage > 0.5 && b.width === null;
      if (hidden && r0 < 0) r0 = b.d;
      if ((!hidden || i === bins.length - 1) && r0 >= 0) { const e = hidden ? b.d + 10 : b.d; if (e - r0 >= 75) runs.push([r0, e]); r0 = -1; }
    });
    return runs;
  };
  for (const f of current.narrows?.features ?? []) {
    if (f.kind !== "klamm") continue;
    const parts = ww?.bins ? hiddenRuns(f.d0, f.d1) : [[f.d0, f.d1] as [number, number]];
    for (const [d0, d1] of parts) {
      if (out.some((h) => h.d >= d0 - 50 && h.d <= d1 + 50)) continue;
      const g = Math.max(0, ...a.segments.filter((sg) => sg.d1 >= d0 && sg.d0 <= d1).map((sg) => sg.gradient));
      const step = a.steps.find((st) => st.d1 >= d0 - 50 && st.d0 <= d1 + 50);
      if (g < 30 && !step) continue;
      const mid = (d0 + d1) / 2;
      const center = a.profile.reduce((b, q) => (Math.abs(q.d - mid) < Math.abs(b.d - mid) ? q : b)).p;
      out.push({
        d: mid, center, kind: "uneinsehbar", title: "not visible – possible slot canyon",
        text: `km ${(d0 / 1000).toFixed(2)}–${(d1 / 1000).toFixed(2)}: river not visible ${ww?.bins ? "even in the high-resolution aerial image" : "in the satellite image"}, valley narrow and steep on both sides, gradient up to ${g.toFixed(0)} m/km${step ? `, ${step.drop.toFixed(0)} m drop in the elevation model` : ""} – check course, runnability, exits and portages on site`,
      });
    }
  }
  return out.sort((x, y) => x.d - y.d);
}

export function renderHazards() {
  const list = $("hz-list");
  const hz = hazards();
  list.innerHTML = hz.length ? "" : `<li class="hint">No hazards found.</li>`;
  hz.forEach((h, i) => {
    const li = document.createElement("li");
    const b = document.createElement("button");
    b.innerHTML = `<span class="id ww-id" style="background:#d62828">${WAVE_SVG("#fff", 14)}</span><span>Hazard · ${h.title} · km ${(h.d / 1000).toFixed(2)}</span><span class="meta">${h.text}</span>`;
    b.addEventListener("click", () => focusHazard(i));
    li.appendChild(b);
    list.appendChild(li);
    if (h.kind === "eigene") return; // dort steht schon das Symbol der eigenen Stelle
    const el = document.createElement("button");
    el.className = "hz-marker";
    el.style.cssText = "background:#d62828;width:26px;height:26px;border-radius:50%;border:2px solid #fff;box-shadow:0 0 0 2px #d62828,0 1px 4px #0009;padding:0;cursor:pointer;display:grid;place-items:center";
    el.innerHTML = WAVE_SVG("#fff", 16);
    el.setAttribute("aria-label", "Hazard");
    el.title = `Hazard km ${(h.d / 1000).toFixed(2)}: ${h.title} – ${h.text}`;
    el.addEventListener("click", (ev) => { ev.stopPropagation(); focusHazard(i); });
    markers.push(new maplibregl.Marker({ element: el }).setLngLat(h.center).addTo(map));
  });
}

export function focusHazard(i: number) {
  const h = hazards()[i];
  if (!h) return;
  map.flyTo({ center: h.center, zoom: DETAIL_ZOOM, duration: 900 });
  chart?.highlight(h.d);
}

// ---------- Stellen aus OpenStreetMap (nicht geprüft) ----------
export async function loadOsm(a: Analysis, id: number) {
  if (!current || current.analysis !== a) return;
  if (!$<HTMLInputElement>("opt-osmplaces").checked) {
    const wasShown = !!current.osm?.places.length;
    current.osm = { status: "off", places: [] };
    return wasShown ? showResults() : renderOsm(); // ausgeschaltet: OSM-Marker von der Karte nehmen
  }
  current.osm = { status: "loading", places: [] };
  renderOsm();
  try {
    const places = await loadOsmPlaces(a.profile.map((q) => q.p));
    if (id !== runId || current?.analysis !== a) return;
    current.osm = { status: "done", places };
  } catch (e) {
    if (id !== runId || current?.analysis !== a) return;
    current.osm = { status: "error", places: [], message: (e as Error).message };
  }
  showResults();
}

export const OSM_ICON = (o: OsmPlace, size = 14) => icon(OSM_ICON_NAME[o.kind], size) + (o.grade ? `<span class="badge">${o.grade}</span>` : "");

export const kmTxt = (d: number) => `km ${(d / 1000).toFixed(2)}`;

export function renderOsm() {
  const list = $("osm-list");
  const o = current?.osm;
  list.innerHTML = "";
  if (!o || o.status === "loading") list.innerHTML = `<li class="hint loading-inline"><span class="spin"></span> Loading from OpenStreetMap …</li>`;
  else if (o.status === "off") list.innerHTML = `<li class="hint">Switched off – turn on with “OSM spots” (Paddle).</li>`;
  else if (o.status === "error") {
    list.innerHTML = `<li class="hint">${o.message ?? "OpenStreetMap unreachable"} <button class="ghost osm-retry">Reload</button></li>`;
    list.querySelector(".osm-retry")?.addEventListener("click", () => current && void loadOsm(current.analysis, runId));
  }
  else if (!o.places.length) list.innerHTML = `<li class="hint">Nothing is mapped in OSM along this route (rapid, weir, waterfall, access point) – that does not mean there is nothing there.</li>`;
  o?.places.forEach((q, i) => {
    const st = OSM_KIND[q.kind];
    const li = document.createElement("li");
    const b = document.createElement("button");
    b.innerHTML = `<span class="id ww-id" style="background:${st.color};border-radius:4px;color:#fff">${OSM_ICON(q)}</span><span>${osmPlaceText(q)} · ${kmTxt(q.d)}</span>` +
      `<span class="meta">from OSM, unverified${q.note ? ` · ${escapeHtml(q.note)}` : ""}${q.offset > 60 ? ` · ${Math.round(q.offset)} m off the river` : ""}</span>`;
    b.addEventListener("click", () => focusOsm(i));
    li.appendChild(b);
    const ln = document.createElement("a");
    ln.href = `https://www.openstreetmap.org/${q.id}`;
    ln.target = "_blank";
    ln.rel = "noopener";
    ln.className = "hint osm-link";
    ln.innerHTML = `view in OSM ${uiIcon("external")}`;
    li.appendChild(ln);
    list.appendChild(li);
    const el = document.createElement("button");
    el.className = "osm-marker";
    el.style.background = st.color;
    el.innerHTML = OSM_ICON(q);
    el.setAttribute("aria-label", `${st.text} from OpenStreetMap`);
    el.title = `${osmPlaceText(q)} · ${kmTxt(q.d)} – from OpenStreetMap, unverified${q.note ? ` (${q.note})` : ""}`;
    el.addEventListener("click", (ev) => { ev.stopPropagation(); focusOsm(i); });
    markers.push(new maplibregl.Marker({ element: el }).setLngLat(q.p).addTo(map));
  });
}

export function focusOsm(i: number) {
  const q = current?.osm?.places[i];
  if (!q) return;
  map.flyTo({ center: q.p, zoom: DETAIL_ZOOM, duration: 900 });
  chart?.highlight(q.d);
}

/** Zoom für die Detailansicht einzelner Stellen im Luftbild (Blöcke, Stufen erkennbar). */
export const DETAIL_ZOOM = 17.5;

/** Alle markierten Stellen (Gefahren-, Schwallstellen, Engstellen, Schluchten) entlang der Strecke zum Durchblättern. */
export let tourIndex = -1;
export function resetTourIndex() {
  tourIndex = -1;
}

export function tourStops() {
  if (!current) return [];
  const stops = [
    ...hazards().map((h, i) => ({ d: h.d, label: `Hazard · ${h.title}`, go: () => focusHazard(i) })),
    ...(current.narrows?.features ?? []).map((f, i) => ({ d: (f.d0 + f.d1) / 2, label: f.title, go: () => focusNarrow(i) })),
    ...(current.ww?.spots ?? []).flatMap((w, i) => (w.hazard || w.own ? [] : [{ d: w.dPeak, label: "Rapid", go: () => focusWw(i) }])),
    ...ownOnRoute().flatMap((x) => (isHazardKind(x.l.kind) && x.at.offset <= OWN_HAZARD_OFF ? [] : [{ d: x.at.d, label: `My spot · ${labelText(x.l)}`, go: () => { map.flyTo({ center: x.l.p, zoom: DETAIL_ZOOM, duration: 900 }); chart?.highlight(x.at.d); } }])),
    ...(current.osm?.places ?? []).map((o, i) => ({ d: o.d, label: `${osmPlaceText(o)} (OSM, unverified)`, go: () => focusOsm(i) })),
  ];
  return stops.sort((x, y) => x.d - y.d);
}

/** Knöpfe und Text der Stellen-Tour: ohne Stellen gesperrt statt „View 0 marked spots“ */
export function renderTourNav() {
  const n = tourStops().length;
  $<HTMLButtonElement>("tour-prev").disabled = $<HTMLButtonElement>("tour-next").disabled = !n;
  $("tour-label").textContent = n ? `View ${n} marked spot${n === 1 ? "" : "s"} in the aerial image` : "No marked spots on this route";
}

export function tour(step: number) {
  const stops = tourStops();
  if (!stops.length) return;
  tourIndex = (tourIndex + step + stops.length) % stops.length;
  const s = stops[tourIndex];
  const base = document.querySelector<HTMLButtonElement>('#basemap button[data-base="esri"]');
  if (map.getLayoutProperty("base-esri", "visibility") === "none") base?.click();
  s.go();
  $("tour-label").textContent = `${tourIndex + 1}/${stops.length} · km ${(s.d / 1000).toFixed(1)} · ${s.label}`;
}

export function focusNarrow(i: number) {
  const f = current?.narrows?.features[i];
  if (!f) return;
  map.flyTo({ center: f.center, zoom: DETAIL_ZOOM, duration: 900 });
  chart?.highlight((f.d0 + f.d1) / 2);
}
