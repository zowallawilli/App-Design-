// EINGEFROREN (Nutzer 26.11.2026): automatische Schwallstellen-Erkennung im offenen Orthofoto – Standard aus, nicht in der Oberfläche. Siehe src/frozen/README.md.

import { type WhitewaterSpot, type Breakline, orthoSourceFor, sampleStrip, whitewaterProfile, edgeCandidates, localProfile, findBreaklines, imageUsable, modelThreshold, type WhitewaterBin, modelProb, describeSpots, findSpots, applyLabels, typicalWidth, widthFactor } from "../whitewater";
import { type Analysis, monotoneDecreasing } from "../analysis";
import { browserDecoder } from "../whitewaterStore";
import { ElevationSampler, compositeTileLoader } from "../dem";
import { haversine } from "../geo";
import { type Conditions } from "../weather";
import { fmtQ1 } from "../ui/flow";
import maplibregl from "maplibre-gl";
import { $, type WwState, current, demSource, fmtDate, isCancel, markDragEnd, labelPopup, map, markers, mode, progressFor, runId, setStatus, showResults, wwHidden, wwMarkers } from "../main";
import { activeModel, effParams, wwSensitivity } from "./whitewaterControls";
import { WAVE_SVG, addLabelAt, fillLabelFeatures, labelsOnLine, moveSpot, renderLabels } from "../ui/ownPlaces";
import { chart } from "../ui/chart";
import { DETAIL_ZOOM } from "../ui/places";

// ---------- Schwallstellen: Weißwasser im offenen Orthofoto (experimentell) ----------
export const WW_STYLE = (s: WhitewaterSpot) => (s.hazard || s.own?.kind === "gefahr" ? "#d62828" : s.own && !s.area ? "#2a9d8f" : "#0077b6");

export const breakText = (b: Breakline) =>
  `Weißwasser/Gischt setzt schlagartig ein (${Math.round(b.above * 100)} % → ${Math.round(b.below * 100)} % der Flussmitte), Höhenmodell ${b.drop.toFixed(0)} m Höhenverlust`;

export const kmRange = (s: WhitewaterSpot) => `km ${(s.d0 / 1000).toFixed(2)}–${(s.d1 / 1000).toFixed(2)}`;

export const OPEN_SOURCES_TEXT = "Ausgewertet werden nur offen lizenzierte Orthofotos: Österreich (basemap.at), Slowenien (GURS DOF 2023), USA (NAIP), Island (NÁTT, nur Teile). Esri, Google, Apple u. a. dürfen nur angezeigt werden; Sentinel-2 ist für Stromschnellen zu grob.";

export const wwCache = new Map<string, WwState>();

export async function runWhitewater(a: Analysis, id: number) {
  if (!current || current.analysis !== a) return;
  if (!$<HTMLInputElement>("opt-ww").checked) {
    current.ww = { status: "off", spots: [] };
    return showResults();
  }
  const line = a.profile.map((p) => p.p);
  const source = orthoSourceFor(line);
  if (!source) {
    current.ww = { status: "none", spots: [] };
    return showResults();
  }
  // gleiche Strecke (z. B. nur Parameter geändert) → Profil wiederverwenden, keine neuen Bildabrufe
  const key = `${source.id}|${line.length}|${line[0].join()}|${line[line.length - 1].join()}|${Math.round(a.length)}`;
  const cached = wwCache.get(key);
  if (cached) {
    current.ww = { ...cached, spots: [] };
    current.ww.spots = computeSpots();
    return showResults();
  }
  current.ww = { status: "loading", source, spots: [] };
  showResults();
  const progress = progressFor(id);
  try {
    const strip = await sampleStrip(line, source, browserDecoder, {
      maxTiles: 6000,
      onProgress: (done, total) => progress(`Weißwasser-Suche im Orthofoto: Bildkacheln ${done}/${total} …`),
    });
    if (id !== runId || current?.analysis !== a) return;
    progress("Weißwasser-Suche: Auswertung …");
    await new Promise((r) => setTimeout(r, 0));
    const prof = whitewaterProfile(strip);
    const zm = monotoneDecreasing(a.profile.map((p) => p.floor));
    const zAt = (d: number) => {
      let lo = 0, hi = a.profile.length - 1;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (a.profile[m].d <= d) lo = m; else hi = m; }
      return Math.abs(a.profile[lo].d - d) <= Math.abs(a.profile[hi].d - d) ? zm[lo] : zm[hi];
    };
    // Abbruchkanten: Kandidaten aus dem Bild, Höhenverlust dort mit feinerem Höhenmodell (Zoom 15)
    const cands = edgeCandidates(strip);
    const fine = new ElevationSampler(compositeTileLoader(demSource()), 15);
    const zf = new Map<number, (d: number) => number>();
    for (const c of cands) {
      progress(`Gefahrenstellen: Höhenverlust an möglicher Kante km ${(c.d / 1000).toFixed(2)} …`);
      zf.set(c.i, await localProfile(strip, c, (pts) => fine.elevations(pts)).catch(() => zAt));
    }
    const breaks = findBreaklines(strip, zAt, undefined, cands, (c, d) => (zf.get(c.i) ?? zAt)(d));
    current.ww = { status: "done", source, bins: prof.bins, track: { d: strip.d, p: strip.p }, coverage: prof.coverage, spots: [], breaks };
    wwCache.set(key, current.ww);
    if (wwCache.size > 6) wwCache.delete(wwCache.keys().next().value!);
    current.ww.spots = computeSpots();
    setStatus("");
  } catch (e) {
    if (isCancel(e)) throw e;
    if (current?.analysis === a) current.ww = { status: "error", source, message: (e as Error).message, spots: [] };
  }
  showResults();
}

/** Schwallstellen aus dem gespeicherten Weißwasserprofil (ohne neue Bildabrufe). */
export function computeSpots(): WhitewaterSpot[] {
  const ww = current?.ww;
  if (!current || !ww?.bins || !ww.track) return [];
  const a = current.analysis;
  const gradientAt = (d: number) => (a.segments.find((sg) => d >= sg.d0 && d <= sg.d1) ?? a.segments[a.segments.length - 1]).gradient;
  if (!imageUsable(ww.bins)) return [];
  fillLabelFeatures();
  const steps = (ww.breaks ?? []).map((b) => ({ d0: b.d - 20, d1: b.d + 20 }));
  const par = effParams(), m = activeModel(), thr = modelThreshold(wwSensitivity);
  const accept = m ? (b: WhitewaterBin) => b.width !== null && modelProb(m, b) >= thr : undefined;
  const found = describeSpots(findSpots(ww.bins, par, accept), ww.track, ww.bins, { gradientAt, steps });
  return applyLabels(found, labelsOnLine()).filter((s) => s.own || !wwHidden.some((h) => haversine(h, s.center) < 30));
}

/** Aufnahmetag des ausgewerteten Orthofotos an Stationierung d (über Esri-Metadaten desselben Bildflugs),
 *  dazu – ohne Modellzahlen – gemessener Pegelwert bzw. Tendenz aus Wetter/Jahreszeit. */
export function wwImageAt(d: number): { date: string; measured?: number; tendency?: Conditions["tendency"] } | null {
  const f = current?.flow, src0 = current?.ww?.source;
  if (!f || !src0) return null;
  const im = f.imagery.find((x) => d >= x.d0 - 1 && d <= x.d1 + 1 && src0.esriMatch.test(`${x.provider} ${x.name}`));
  return im ? { date: im.date, measured: f.gauge?.onDates.get(im.date), tendency: f.conditions.get(im.date)?.tendency } : null;
}

export const WATER_HINT: Record<Conditions["tendency"], string> = {
  "eher niedrig": "Bild vermutlich bei eher niedrigem Wasserstand – bei mehr Wasser können weitere Schwälle entstehen, Blöcke liegen frei.",
  "unauffällig": "Wasserstand beim Bildflug laut Wetter und Jahreszeit unauffällig.",
  "eher erhöht": "Bild vermutlich bei eher erhöhtem Wasserstand – Weißwasser eher ausgeprägt.",
  "eher hoch": "Bild vermutlich bei hohem Wasserstand – Weißwasser stark ausgeprägt, bei Normalwasser ruhiger.",
};

export function renderWhitewater(a: Analysis) {
  renderSensitivity();
  const ww = current?.ww;
  $("ww-section").hidden = !ww || ww.status === "off";
  const list = $("ww-list"), meta = $("ww-meta");
  $<HTMLElement>("ww-sens").parentElement!.hidden = !(ww?.status === "done" && ww.bins && imageUsable(ww.bins));
  list.innerHTML = "";
  if (!ww || ww.status === "loading") {
    list.innerHTML = `<li class="hint">${ww ? `Wird im Orthofoto (${ww.source?.name}) gesucht …` : "Wird berechnet …"}</li>`;
    meta.textContent = "";
  } else if (ww.status === "off") {
    list.innerHTML = `<li class="hint">Ausgeschaltet (Analyse-Parameter).</li>`;
    meta.textContent = "";
  } else if (ww.status === "none") {
    list.innerHTML = `<li class="hint ww-noimg"><b>Kein auswertbares Luftbild für diese Region</b> – Schwälle bitte selbst im Luftbild prüfen (◀ ▶, „Schärfer ↗“).</li>`;
    meta.textContent = `Das angezeigte Luftbild darf nur angezeigt, nicht ausgewertet werden; Gefälle und Schluchten bleiben als Indikatoren. ${OPEN_SOURCES_TEXT}`;
  } else if (ww.status === "error") {
    list.innerHTML = `<li class="hint">Weißwasser-Suche fehlgeschlagen: ${ww.message}</li>`;
    meta.textContent = "";
  } else if (ww.bins && !imageUsable(ww.bins)) {
    list.innerHTML = `<li class="hint ww-noimg"><b>Offenes Luftbild deckt diese Strecke nicht ab</b> – Schwälle bitte selbst im Luftbild prüfen (◀ ▶, „Schärfer ↗“).</li>`;
    meta.textContent = `${ww.source?.name ?? "Bildquelle"}: ohne Bilddaten an dieser Strecke (z. B. außerhalb des Mosaiks). ${OPEN_SOURCES_TEXT}`;
  } else {
    if (!ww.spots.length) list.innerHTML = `<li class="hint">Keine Stellen über der Schwelle (${effParams().spotDensity.toFixed(1).replace(".", ",")} m² Weißwasser je Flussmeter, Empfindlichkeit ${wwSensitivity}).</li>`;
    ww.spots.forEach((s, i) => {
      const li = document.createElement("li");
      const b = document.createElement("button");
      b.innerHTML =
        `<span class="id ww-id" style="background:${WW_STYLE(s)}">${WAVE_SVG("#fff", 14)}</span><span>${s.hazard || s.own?.kind === "gefahr" ? "Gefahrenstelle" : "Schwallstelle"} · ${kmRange(s)}${s.own ? " ✓" : ""}</span>` +
        `<span class="meta">${s.area ? `${Math.round(s.area)} m² Weißwasser · ${Math.round(s.peakFrac * 100)} % der Wasserfläche` : "nur eigene Markierung"}${s.notes.length ? ` · ${s.notes.map((n) => n.replace(/ \(~?\d+ % der üblichen Breite\)/, "")).join(" · ")}` : ""}</span>`;
      b.addEventListener("click", () => focusWw(i));
      li.appendChild(b);
      list.appendChild(li);
    });
    const img = wwImageAt(a.length / 2) ?? wwImageAt(0);
    meta.innerHTML =
      `Quelle: ${ww.source!.name} (${ww.source!.license}, ${ww.source!.attribution}), Bilddaten für ${Math.round((ww.coverage ?? 0) * 100)} % der Strecke. ` +
      (img
        ? `Aufnahmetag ${fmtDate(img.date)} (laut Metadaten desselben Bildflugs)${img.measured !== undefined ? `, am Pegel gemessen ${fmtQ1(img.measured)} m³/s` : ""}. ` +
          (img.tendency ? `${WATER_HINT[img.tendency]} ` : "")
        : current?.flow ? "Aufnahmetag unbekannt – Wasserstand beim Bildflug nicht bestimmbar. " : "") +
      `Weißwasser hängt stark vom Abfluss ab; markiert werden helle, körnige Flächen im Wasser (auch Wehre). Ein Indikator, keine Schwierigkeitsbewertung – Stellen vor Ort besichtigen.`;
  }
  // Marker (im Modus „Stellen markieren“ verschieb- und bearbeitbar)
  wwMarkers.length = 0; // Liste wird in main.ts geteilt – leeren statt neu zuweisen
  ww?.spots.forEach((s, i) => {
    if (s.hazard || s.own) return; // dort steht schon die rote Welle (Gefahrenstelle) bzw. das Symbol der eigenen Stelle
    const el = document.createElement("button");
    el.className = "ww-marker";
    el.style.cssText = `background:${WW_STYLE(s)};width:24px;height:24px;border-radius:50%;border:2px solid #fff;box-shadow:0 1px 3px #0008;padding:0;cursor:pointer;display:grid;place-items:center`;
    el.innerHTML = WAVE_SVG("#fff", 15);
    el.setAttribute("aria-label", s.hazard ? "Gefahrenstelle" : "Schwallstelle");
    el.title = `${s.hazard ? "Gefahrenstelle" : "Schwallstelle"} ${kmRange(s)}: Weißwasser im Luftbild ${Math.round(s.area)} m²${s.notes.length ? `, ${s.notes.join(", ")}` : ""}`;
    const mk = new maplibregl.Marker({ element: el, draggable: mode === "ww-label" }).setLngLat(s.center).addTo(map);
    let dragged = false;
    el.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (dragged) { dragged = false; return; }
      if (mode === "ww-label") return addLabelAt(s.own ? s.own.p : s.center, { detected: true });
      focusWw(i);
    });
    mk.on("dragstart", () => { dragged = true; labelPopup?.remove(); });
    mk.on("dragend", () => { markDragEnd(); moveSpot(s, [mk.getLngLat().lng, mk.getLngLat().lat]); });
    markers.push(mk);
    wwMarkers.push(mk);
  });
  renderLabels();
}

export function focusWw(i: number) {
  const s = current?.ww?.spots[i];
  if (!s) return;
  map.flyTo({ center: s.center, zoom: DETAIL_ZOOM, duration: 900 });
  chart?.highlight(s.dPeak);
}

export const SENS_TEXT = (v: number) => (v <= 2 ? "nur große Schwälle" : v <= 4 ? "eher große" : v === 5 ? "Standard" : v <= 7 ? "auch kleinere" : "auch kleine");

export function renderSensitivity() {
  $<HTMLInputElement>("ww-sens").value = String(wwSensitivity);
  const w = current?.ww?.bins ? typicalWidth(current.ww.bins) : null;
  $("ww-sens-out").textContent = `${SENS_TEXT(wwSensitivity)}${w ? ` · Fluss ~${Math.round(w)} m breit${Math.abs(widthFactor(w) - 1) > 0.02 ? ` (Schwelle ×${widthFactor(w).toFixed(2).replace(".", ",")})` : ""}` : ""}`;
}

/** sichtbare Rückmeldung zu Lernen/Upload (bleibt stehen, bis zur nächsten Aktion) */
export function showLearnResult(html: string, ok: boolean) {
  const el = $("ww-learn-result");
  el.innerHTML = html;
  el.classList.toggle("bad", !ok);
  el.hidden = false;
}
