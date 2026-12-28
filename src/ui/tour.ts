// Tour: Liste, Kartenebene, im Browser speichern und beim Neuladen wiederherstellen

import maplibregl from "maplibre-gl";
import { updateFavToggle, favSource, favs, toggleFavorite } from "./favoritesUi";
import { findFavorite } from "../favorites";
import { hikeEditOf, renderEditHandles } from "./edit";
import { drawChart } from "./chart";
import { campOn, scheduleCamp } from "./camp";
import { type LngLat, haversine } from "../geo";
import { simplifyLine, simplifyIdx, isQuotaError, usedBytes, QUOTA_BYTES, WARN_SHARE } from "../storage";
import { type HikeResult } from "../hike";
import { cleanNotes, NOTE_FIELDS, notesText, type Notes } from "../notes";
import { cacheGet, cacheKey } from "../resultCache";
import { uiIcon } from "../icons";
import { $, type CachedCur, type RouteEdit, type TourItem, activate, active, analysisSettings, current, fmtKm, map, pushUndo, removeItem, resetAll, routeEdit, runAnalysis, setRouteEditRaw, setStatus, src, trip } from "../main";

export const TOUR_COLORS = ["#2e7d32", "#8e44ad", "#0097a7", "#6d4c41"];

 // zu Fuß: grün (Nutzer 30.11.2026), Alternativen violett/türkis/braun
/** Standardnamen aus der früheren deutschen Oberfläche (gespeicherte Touren, Favoriten, Tour-Links) */
export const englishName = (n: string) => n === "Eigene Strecke" ? "Your section" : n === "Gezeichnete Strecke" ? "Drawn section" : n;
export const fmtH = (h: number) => `${Math.floor(h)}:${String(Math.round((h % 1) * 60)).padStart(2, "0")} h`;

export const fmtElev = (m: number) => `${Math.round(m)} m`.replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/** geschütztes Leerzeichen vor Einheiten – sonst stand „m“ allein in der nächsten Zeile (Prüfung 28.12.2026) */
const keepUnits = (s: string) => s.replace(/ (?=(?:km|m|h|m\/km)\b)/g, "\u00a0").replace(/([↑↓~]) /g, "$1\u00a0");

export function itemTitle(t: TourItem, i: number): { title: string; meta: string } {
  const r = itemTitleRaw(t, i);
  return { title: r.title, meta: keepUnits(r.meta) };
}

function itemTitleRaw(t: TourItem, i: number): { title: string; meta: string } {
  if (t.kind === "fluss" && t.cur) {
    const a = t.cur.analysis;
    return { title: `${i + 1} · ${t.cur.name}`, meta: `${fmtKm(a.length)} · ${Math.round(a.profile[0].z)} → ${Math.round(a.profile[a.profile.length - 1].z)} m · avg. ${a.meanGradient.toFixed(1)} m/km` };
  }
  if (t.kind === "fluss") return { title: `${i + 1} · ${t.last?.name ?? "River"}`, meta: "not loaded yet – click to analyse" };
  const r = t.hike?.[t.sel ?? 0];
  return { title: `${i + 1} · ${t.own ? "Own hiking track" : "Hike route"} (on foot)`, meta: r ? `${fmtKm(r.lengthM)} · ↑ ${Math.round(r.ascent)} m ↓ ${Math.round(r.descent)} m · ~${fmtH(r.hours)} · high point ${fmtElev(r.maxElev)}` : "" };
}

/** Karte: inaktive Abschnitte blass in Gefällefarben, Verbindungswege gestrichelt orange */
export function renderTourLayer() {
  const features: GeoJSON.Feature[] = [];
  trip.forEach((t, i) => {
    if (t.kind === "fluss" && t.cur && i !== active)
      for (const sg of t.cur.analysis.segments) features.push({ type: "Feature", properties: { i, kind: "fluss", color: sg.cls.color }, geometry: { type: "LineString", coordinates: sg.coords } });
    if (t.kind === "weg")
      (t.hike ?? []).forEach((r, k) => features.push({ type: "Feature", properties: { i, k, kind: "weg", sel: k === (t.sel ?? 0) && i === active ? 2 : k === (t.sel ?? 0) ? 1 : 0, color: TOUR_COLORS[k % TOUR_COLORS.length] }, geometry: { type: "LineString", coordinates: r.line } }));
  });
  src("tour").setData({ type: "FeatureCollection", features });
  hikeMarkers.forEach((m) => m.remove());
  hikeMarkers = [];
  // Nummern-Schild je Abschnitt (Klick = anzeigen)
  trip.forEach((t, i) => {
    const line = t.kind === "fluss" ? t.cur?.analysis.profile.map((q) => q.p) : t.hike?.[t.sel ?? 0]?.line;
    if (!line?.length || i === active) return;
    const el = document.createElement("button");
    el.className = "trip-tag";
    el.textContent = `${i + 1}${t.kind === "fluss" && t.cur ? ` ${t.cur.name}` : " ⇄"}`;
    el.title = "Show section";
    el.addEventListener("click", (ev) => { ev.stopPropagation(); activate(i); });
    hikeMarkers.push(new maplibregl.Marker({ element: el, anchor: "bottom" }).setLngLat(line[Math.floor(line.length / 2)]).addTo(map));
  });
}

export let hikeMarkers: maplibregl.Marker[] = [];

export function renderTour() {
  renderTourLayer();
  const panel = $("tour-panel");
  panel.hidden = trip.length === 0;
  $("export-panel").hidden = trip.length === 0 && !current;
  // ausgegraut mit Erklärung (Prüfung 28.12.2026)
  for (const [id, what] of [["exp-csv", "Elevation profile of the selected river section as a table (CSV)"], ["exp-geojson", "Selected river section with spots as GeoJSON"]]) {
    const b = $<HTMLButtonElement>(id);
    b.disabled = !current;
    b.title = current ? what : "Select a river section of the trip for CSV/GeoJSON (the GPX contains the whole trip)";
  }
  saveTrip();
  updateFavToggle();
  const list = $("tour-list");
  list.innerHTML = "";
  let sumKm = 0, sumH = 0;
  trip.forEach((t, i) => {
    const li = document.createElement("li");
    li.className = i === active ? "active" : "";
    const { title, meta } = itemTitle(t, i);
    const b = document.createElement("button");
    b.className = `tour-item ghost kind-${t.kind}`;
    b.innerHTML = `<span><b>${title}</b></span><span class="meta">${meta}</span>`;
    b.addEventListener("click", () => activate(i));
    const del = document.createElement("button");
    del.className = "ghost tour-del icon-btn";
    del.title = "Remove from trip";
    del.innerHTML = uiIcon("close");
    del.setAttribute("aria-label", "Remove from trip");
    del.addEventListener("click", () => removeItem(i));
    // ☆/★: Flussabschnitt zu den Favoriten (Verbindungswege nicht)
    const fs = favSource(t);
    const star = document.createElement(fs ? "button" : "span");
    if (fs) {
      const on = !!findFavorite(favs, fs.line);
      star.className = `ghost fav-star icon-btn${on ? " on" : ""}`;
      star.innerHTML = uiIcon("star", on ? "full" : "");
      star.setAttribute("aria-pressed", String(on));
      star.setAttribute("aria-label", "Favourite");
      star.title = on ? "Remove from favourites" : "Add to favourites";
      star.addEventListener("click", () => toggleFavorite(fs));
    }
    li.append(b, star, del);
    if (i === active) li.appendChild(checklistEl(t));
    if (t.kind === "weg" && t.hike && i === active) {
      const alts = document.createElement("ol");
      alts.className = "hike-alts";
      t.hike.forEach((r, k) => {
        const ab = document.createElement("button");
        ab.className = `ghost${k === (t.sel ?? 0) ? " sel" : ""}`;
        ab.innerHTML = `<span class="sw" style="background:${TOUR_COLORS[k % TOUR_COLORS.length]}"></span> ${k ? `Alternative ${k}` : "Best route"}: ${fmtKm(r.lengthM)}, ↑ ${Math.round(r.ascent)} m ↓ ${Math.round(r.descent)} m, ~${fmtH(r.hours)}, high point ${fmtElev(r.maxElev)}, ${Math.round(r.offTrail * 100)} % off-trail${r.steep ? " · <b>only possible across steep terrain (> 33°)</b>" : ""}${r.noPaths ? " · no OSM paths in the area" : ""}${r.crossesWater ? " · <b>crosses river/lake without a bridge</b> (no alternative found)" : ""}`;
        ab.addEventListener("click", () => { t.sel = k; t.edit = hikeEditOf(r); setRouteEditRaw(t.edit); renderTour(); renderEditHandles(); requestAnimationFrame(drawChart); });
        const al = document.createElement("li");
        al.appendChild(ab);
        alts.appendChild(al);
      });
      li.appendChild(alts);
      if (t.hike.length > 1) {
        const keep = document.createElement("button");
        keep.className = "ghost keep-route";
        keep.textContent = "Keep only the selected route";
        keep.title = "Delete alternatives – only the selected hike route stays (can be undone)";
        keep.addEventListener("click", () => {
          pushUndo();
          const r = t.hike![t.sel ?? 0];
          t.hike = [r];
          t.sel = 0;
          t.edit = hikeEditOf(r);
          setRouteEditRaw(t.edit);
          renderTour();
          renderEditHandles();
          requestAnimationFrame(drawChart);
          setStatus("Alternatives deleted – only the selected route stays.");
        });
        li.appendChild(keep);
      }
    }
    list.appendChild(li);
    if (t.kind === "fluss" && t.cur) sumKm += t.cur.analysis.length;
    const r = t.hike?.[t.sel ?? 0];
    if (r) { sumKm += r.lengthM; sumH += r.hours; }
  });
  if (campOn) scheduleCamp();
  $("tour-sum").textContent = trip.length ? `Total ${fmtKm(sumKm)}${sumH ? ` · on foot ~${fmtH(sumH)} (DIN 33466, without breaks or extra for luggage)` : ""}` : "";
}

/** Checkliste des aktiven Abschnitts (aufklappbar); Eingaben werden sofort gespeichert, ohne die Liste neu zu bauen */
function checklistEl(t: TourItem): HTMLElement {
  const d = document.createElement("details");
  d.className = "checklist";
  const filled = notesText(t.notes);
  d.open = checklistOpen;
  d.addEventListener("toggle", () => (checklistOpen = d.open));
  d.innerHTML = `<summary>Checklist${filled ? ` <span class="hint">(${Object.keys(cleanNotes(t.notes) ?? {}).length} filled in)</span>` : ""}</summary>`;
  for (const [k, label, ph] of NOTE_FIELDS) {
    const lab = document.createElement("label");
    lab.className = "note-field";
    lab.innerHTML = `<span>${label}</span>`;
    const ta = document.createElement("textarea");
    ta.rows = k === "note" ? 2 : 1;
    ta.placeholder = ph;
    ta.dataset.note = k;
    ta.value = t.notes?.[k] ?? "";
    ta.addEventListener("input", () => {
      t.notes = { ...(t.notes ?? {}), [k]: ta.value };
      saveTrip();
    });
    lab.appendChild(ta);
    d.appendChild(lab);
  }
  return d;
}
let checklistOpen = false;

// ---------- Tour im Browser speichern und beim Neustart wiederherstellen ----------
export const TRIP_KEY = "packraft.trip";

/** ~1 m genau – reicht für gespeicherte Linien, spart Platz */
export const r5 = (p: LngLat): LngLat => [Math.round(p[0] * 1e5) / 1e5, Math.round(p[1] * 1e5) / 1e5];

export let restoring = false;

export function tripPayload(thin: boolean) {
  return JSON.stringify(tripData(thin));
}
/** Tour als Daten (für Speicher und Tour-Link) */
export function tripData(thin: boolean): SavedTrip {
  // ausgedünnt (nur wenn der Speicher voll ist): gerade Stücke ohne Zwischenpunkte, Abweichung ≤ 3 m
  const L = (l: LngLat[]) => (thin ? simplifyLine(l, 3) : l).map(r5);
  const items = trip.flatMap((t): unknown[] => {
    if (t.kind === "fluss") {
      const sec = t.last ?? (t.cur ? { line: t.cur.analysis.profile.map((q) => q.p), name: t.cur.name, source: t.cur.source, literature: t.cur.literature } : null);
      if (!sec) return [];
      return [{ kind: "fluss", name: t.cur?.name ?? sec.name, source: sec.source, literature: sec.literature, line: L(sec.line), notes: cleanNotes(t.notes),
        edit: t.edit ? { anchors: t.edit.anchors.map(r5), parts: t.edit.parts.map(L), traced: t.edit.traced } : null }];
    }
    return [{ kind: "weg", own: t.own, sel: t.sel ?? 0, notes: cleanNotes(t.notes), hike: (t.hike ?? []).map((h) => {
      const idx = thin ? simplifyIdx(h.line, 3) : h.line.map((_, k) => k);
      return { ...h, line: idx.map((k) => r5(h.line[k])), dist: [], elev: idx.map((k) => Math.round(h.elev[k])) };
    }),
      edit: t.edit ? { kind: "weg", anchors: t.edit.anchors.map(r5), parts: t.edit.parts.map(L), traced: t.edit.traced, offTrail: t.edit.offTrail } : null }];
  });
  return { v: 1, active, items: items as SavedTrip["items"] };
}

export function saveTrip() {
  if (restoring) return;
  let st: Storage;
  try { st = localStorage; } catch { return; } // gesperrt
  try {
    st.setItem(TRIP_KEY, tripPayload(false));
  } catch (e) {
    if (!isQuotaError(e)) return;
    // Speicher voll: Tour ausgedünnt speichern; Favoriten (eigener Schlüssel) bleiben unangetastet
    try {
      st.removeItem(TRIP_KEY);
      st.setItem(TRIP_KEY, tripPayload(true));
      storageWarn("Browser storage almost full – trip saved in simplified form (lines thinned). Favourites are kept; delete sections or spots you no longer need.");
    } catch {
      storageWarn("Browser storage full – the trip could not be saved (favourites are kept). Please delete sections or spots, or save as GPX.");
    }
    return;
  }
  const used = usedBytes(st);
  storageWarn(used > QUOTA_BYTES * WARN_SHARE ? `Browser storage ${Math.round((used / QUOTA_BYTES) * 100)} % full – delete sections or spots you no longer need, or save as GPX.` : "");
}

/** dauerhafte Speicher-Warnung im Tour-Feld (Statuszeile wird von anderen Meldungen überschrieben) */
export function storageWarn(text: string) {
  const el = $("storage-warn");
  el.textContent = text;
  el.hidden = !text;
}

/** gespeicherte Tour neu aufbauen: Flüsse neu analysieren (Höhen/Pegel aktuell), Verbindungswege direkt */
export type SavedTrip = { v?: number; active: number; items: ({ kind: "fluss"; name: string; source: string; literature?: string; line: LngLat[]; edit: RouteEdit | null; notes?: Notes } | { kind: "weg"; own?: boolean; sel: number; hike: HikeResult[]; edit?: RouteEdit | null; notes?: Notes })[] };

/** Tour aufbauen – aus dem Browser-Speicher oder (Tour-Link) aus übergebenen Daten */
export async function restoreTrip(given?: SavedTrip, label = "Trip restored") {
  let saved: SavedTrip | null = given ?? null;
  if (!given) try { saved = JSON.parse(localStorage.getItem(TRIP_KEY) ?? "null"); } catch { saved = null; }
  if (!saved?.items?.length) return;
  restoring = true;
  let fromCache = 0;
  try {
    for (const [k, it] of saved.items.entries()) {
      if (it.kind === "fluss") it.name = englishName(it.name);
      setStatus(`Restoring trip (${k + 1}/${saved.items.length}) …`);
      if (it.kind === "weg") {
        const withDist = (h: HikeResult): HikeResult => {
          const dist = [0];
          for (let i = 1; i < h.line.length; i++) dist.push(dist[i - 1] + haversine(h.line[i - 1], h.line[i]));
          return { ...h, dist };
        };
        trip.push({ kind: "weg", own: it.own, sel: it.sel, hike: it.hike.map(withDist), edit: it.edit ?? undefined, notes: cleanNotes(it.notes) });
        continue;
      }
      // schnell: letztes Ergebnis aus dem Zwischenspeicher (nicht mit der experimentellen Schwallstellen-Suche)
      const edit: RouteEdit | null = it.edit ? { kind: "fluss", anchors: it.edit.anchors, parts: it.edit.parts, traced: it.edit.traced } : null;
      const hit = $<HTMLInputElement>("opt-ww").checked ? null : await cacheGet<CachedCur>(cacheKey(it.line, analysisSettings()));
      if (hit?.analysis?.profile?.length) {
        trip.push({ kind: "fluss", cur: { ...hit, name: it.name }, edit, last: { line: it.line, name: it.name, source: it.source, literature: it.literature }, notes: cleanNotes(it.notes) });
        fromCache++;
        continue;
      }
      resetAll();
      setRouteEditRaw(edit);
      src("river").setData({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: it.line } });
      const n0 = trip.length;
      const ok = await runAnalysis(it.line, it.name, it.source, "", it.literature);
      if (!ok) trip.push({ kind: "fluss", last: { line: it.line, name: it.name, source: it.source, literature: it.literature }, edit: routeEdit }); // später erneut versuchen
      if (trip.length > n0) trip[trip.length - 1].notes = cleanNotes(it.notes);
    }
  } finally {
    restoring = false;
  }
  const a = Math.min(Math.max(0, saved.active), trip.length - 1);
  if (trip[a]?.cur || trip[a]?.kind === "weg") activate(a);
  else renderTour();
  setStatus(`${label}: ${trip.length} section${trip.length === 1 ? "" : "s"}${fromCache ? ` (${fromCache} from cache, gauges/aerial images up to date)` : ""}. “Reset” deletes it.`);
}
