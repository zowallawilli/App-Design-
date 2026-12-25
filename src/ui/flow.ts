// Pegel, Luftbild-Daten und Abfluss-Anzeige eines Flussabschnitts (aus main.ts ausgelagert)

import { type Analysis } from "../analysis";
import { imageryAlong } from "../imagery";
import { riverCell, seriesFor, officialGauges } from "../discharge";
import { riversInBbox, glacierAreaNearLines } from "../vectorWater";
import { catchmentFromRivers, type Catchment } from "../catchment";
import { matchGauge, type Gauge, type Reading, TIROL_ARCHIVE_START, hasHistory } from "../gauges";
import { type Glacier, type Basin, regimeOf, assess, captureNote } from "../weather";
import { type LngLat } from "../geo";
import { ElevationSampler, compositeTileLoader } from "../dem";
import { type RatingMode, rateAnalysis } from "../power";
import { icon } from "../icons";
import maplibregl from "maplibre-gl";
import { satelliteNow, satImage } from "../satNow";
import type { SatNow } from "../satState";
import { $, type FlowInfo, type Cur, current, empty, fmtDate, map, showResults, src, trip, updateImageDate } from "../main";
import { chart } from "./chart";
import { withTimeout } from "../net";


/** blaues Pegel-Symbol auf der Karte */
let gaugeMarker: maplibregl.Marker | null = null;
export function clearGaugeMarker() {
  gaugeMarker?.remove();
  gaugeMarker = null;
}
export const TENDENCY_COLOR: Record<string, string> = { "rather low": "#ef8a62", normal: "#4d9221", "slightly high": "#4393c3", "high": "#2166ac" };

export async function loadFlowInfo(a: Analysis, _id: number) {
  const pts = a.profile.map((p) => ({ d: p.d, p: p.p }));
  const line = a.profile.map((p) => p.p);
  let info: FlowInfo;
  try {
    // GloFAS-Modell nur noch intern: hilft beim Auswählen des richtigen Pegels (gleicher Fluss,
    // kein Seitenbach) – angezeigt wird es nicht, dafür ist es zu ungenau.
    const [imagery, cell] = await Promise.all([withTimeout(imageryAlong(pts), 45000, [] as Awaited<ReturnType<typeof imageryAlong>>), withTimeout(riverCell(line), 15000, null)]);
    const series = cell ? await withTimeout(seriesFor(cell), 15000, null) : null;
    const dates = [...new Set(imagery.map((im) => im.date))];
    const today = new Date().toISOString().slice(0, 10);
    // Wetter im Einzugsgebiet oberhalb des Einstiegs: Fluss + Zubringer flussaufwärts verfolgen
    const p0 = line[0];
    const catchment = await withTimeout(riversInBbox([p0[0] - 0.9, p0[1] - 0.6, p0[0] + 0.9, p0[1] + 0.6]), 20000, null)
      .then((r) => (r ? catchmentFromRivers(line, r.rivers, r.waterNames) : catchmentFromRivers(line, [])))
      .catch(() => catchmentFromRivers(line, []));
    // Wetterabfrage eingefroren (Nutzer 26.11.2026): Hinweise nur aus Jahreszeit, Aufnahmedatum und Regime
    // Wetterabfrage eingefroren (Nutzer 26.11.2026): Hinweise nur aus Jahreszeit, Aufnahmedatum und Regime.
    // (Einzugsgebiet-Anzeige auf Nutzerwunsch 27.11.2026 entfernt – Regime grob aus Gletschern und Höhe oberhalb.)
    const [{ match: gauge0, errors: gaugeErrors }, iceKm2, maxElev] = await Promise.all([
      withTimeout(matchGauge(line, series, dates, fetch, catchment.fallback ? undefined : catchment.river).catch((e) => ({ match: null, errors: [String(e)] })), 30000, { match: null, errors: ["gauge query: timeout (30 s)"] }),
      // nur Gletscher an den flussaufwärts verfolgten Flussläufen (nicht im Umkreis – sonst zählen Nachbartäler mit)
      catchment.fallback ? Promise.resolve(0) : withTimeout(glacierAreaNearLines([...catchment.lines, line.slice(0, 1)], 5), 15000, undefined),
      withTimeout(catchmentMaxElevation(line, catchment), 15000, undefined),
    ]);
    // Pegel nur mit gemessenem Wert am selben Fluss – keine Schätzungen aus Nachbarpegeln
    const sameRiver = (r?: string) => !r || !catchment.river || catchment.fallback || norm(r) === norm(catchment.river) || norm(r).includes(norm(catchment.river)) || norm(catchment.river).includes(norm(r));
    const gauge = gauge0 && !gauge0.gauge.estimate && !(gauge0.unverified && !sameRiver(gauge0.gauge.river)) ? gauge0 : null;
    // Gletschereinfluss: Stammdaten des Pegels (Tirol: vergletscherter Anteil), sonst Gletscher im Gebiet
    const pct = gauge?.gauge.glacierPct ?? gauge?.others.find((o) => o.glacierPct !== undefined)?.glacierPct;
    const glacier: Glacier = pct !== undefined
      ? { pct }
      : iceKm2 !== undefined && !catchment.fallback && catchment.areaKm2 > 0
        ? { pct: (iceKm2 / catchment.areaKm2) * 100, areaKm2: iceKm2 }
        : { areaKm2: iceKm2 };
    // Fläche: Pegel-Stammdaten, sonst aus der Flusslänge geschätzt; Speicher/Ausleitungen oberhalb
    const regulated = [...catchment.reservoirs, ...(gauge?.gauge.note && /Kraftwerksausleitung|Restwasser/.test(gauge.gauge.note) ? ["Ausleitung"] : [])];
    const basin: Basin = { areaKm2: gauge?.gauge.areaKm2 ?? (catchment.fallback ? undefined : catchment.areaKm2), regulated };
    const regime = regimeOf(glacier, maxElev, p0[1]);
    info = { imagery, gauge, gaugeErrors, conditions: new Map([...dates, today].map((d) => [d, assess(d, p0, null, glacier, basin, regime.kind)])), today, glacier, regime, catchment, basin };
  } catch (e) {
    info = { imagery: [], gauge: null, gaugeErrors: [], conditions: new Map(), today: new Date().toISOString().slice(0, 10), error: (e as Error).message };
  }
  // auch für Abschnitte, die inzwischen nicht mehr angezeigt werden (Tour): Pegel und Flussname übernehmen
  const owner = current?.analysis === a ? current : trip.find((t) => t.cur?.analysis === a)?.cur;
  if (!owner) return;
  owner.flow = info;
  // Eigene Strecke: Flussname aus OpenStreetMap übernehmen (Titel, Dateiname beim Export)
  // (Flussname kommt aus loadTribs: Fluss, der am meisten entlang der Strecke liegt – das Einzugsgebiet
  // nennt an Mündungen oft den aufnehmenden Fluss)
  if (current !== owner) return;
  updateQOptions();
  showResults(); // neu einfärben (Wucht-Bewertung braucht den Abfluss)
  void updateImageDate(); // Kartenkopf: Tendenz zum Bilddatum
}

export const norm = (t: string) => t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z]/g, "");

/** höchster Punkt im Einzugsgebiet oberhalb (verfolgte Flussläufe, sonst Umkreis) – grobes Höhenmodell genügt */
export async function catchmentMaxElevation(line: LngLat[], c: Catchment): Promise<number | undefined> {
  const pts = [...c.lines.flat(), ...c.points, line[0]];
  if (!pts.length) return undefined;
  const step = Math.max(1, Math.floor(pts.length / 150));
  const sample = pts.filter((_, i) => i % step === 0);
  const z = await new ElevationSampler(compositeTileLoader("global"), 10).elevations(sample);
  const ok = z.filter((v) => Number.isFinite(v));
  // Flussläufe enden unterhalb der Gipfel: Talschluss + ~400 m als grober Gebietshöchstwert
  return ok.length ? Math.max(...ok) + 400 : undefined;
}

// ---------- Wucht-Bewertung ----------
export const rateMode = () => $<HTMLSelectElement>("rate-mode").value as RatingMode;

/** Abfluss für die Wucht-Bewertung: nur gemessene (oder aus Pegeln geschätzte) bzw. selbst eingetragene Werte. */
export function ratingQ(): { q: number | null; label: string } {
  const f = current?.flow;
  const src = $<HTMLSelectElement>("q-src").value;
  if (src === "own") {
    const v = Number($<HTMLInputElement>("q-own").value.replace(",", "."));
    return v > 0 ? { q: v, label: `own value ${v} m³/s` } : { q: null, label: "enter your own flow" };
  }
  const g = f?.gauge;
  if (src === "image" && g) {
    const im = f!.imagery.find((x) => g.onDates.has(x.date));
    if (im) {
      const q = g.onDates.get(im.date)!;
      return { q, label: `on capture date ${fmtDate(im.date)} ${g.gauge.estimate ? "≈" : "measured"} ${fmtQ1(q)} m³/s (gauge ${g.gauge.name})` };
    }
    return { q: null, label: "no gauge reading on capture date" };
  }
  if (g?.latest)
    return {
      q: g.latest.q,
      label: g.gauge.estimate
        ? `today ≈ ${fmtQ1(g.latest.q)} m³/s at gauge ${g.gauge.name} (${g.gauge.estimate.label})`
        : `today measured at gauge ${g.gauge.name}: ${fmtQ1(g.latest.q)} m³/s`,
    };
  return { q: null, label: f ? "no gauge – enter your own flow" : "searching gauges" };
}

export function fmtQ1(q: number) {
  return q >= 10 ? q.toFixed(0) : q.toFixed(1);
}

export function updateQOptions() {
  const opt = $<HTMLSelectElement>("q-src").querySelector<HTMLOptionElement>('option[value="image"]');
  const g = current?.flow?.gauge;
  if (opt) opt.hidden = !(g && current!.flow!.imagery.some((im) => g.onDates.has(im.date)));
}

/** Analyse mit der gewählten Bewertung (Gefälle / Wucht / kombiniert). */
export function rated(): Analysis | null {
  if (!current) return null;
  return rateAnalysis(current.analysis, rateMode(), ratingQ().q);
}

/** Stand eines Pegelwerts (Ortszeit) und ob er veraltet ist (> 26 h) */
export function stamp(time: string) {
  const t = Date.parse(time);
  if (!Number.isFinite(t)) return { text: time, stale: false };
  const d = new Date(t);
  const text = `${d.getDate()} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getMonth()]} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  return { text, stale: Date.now() - t > 26 * 3600e3 };
}

/** Aktueller Pegelwert als Text: Abfluss, sonst Wasserstand in cm; veraltete Werte markiert */
export function valueText(g: Gauge, r: Reading | null, withTime = false): string {
  const fmt = (q: number) => (q >= 10 ? q.toFixed(0) : q.toFixed(1));
  const st = (time: string) => {
    const s = stamp(time);
    return s.stale ? ` <span class="stale">outdated, as of ${s.text}</span>` : withTime ? ` <span class="hint">(${s.text})</span>` : "";
  };
  if (r) return `${g.estimate ? "≈ " : ""}<b>${fmt(r.q)} m³/s</b>${st(r.time)}`;
  if (g.levelCm) return `<b>${fmt(g.levelCm.cm)} cm</b> <span class="hint">water level, no flow published</span>${st(g.levelCm.time)}`;
  return `<span class="hint">no current value</span>`;
}

export function renderFlowInfo() {
  const el = $("flow-info");
  const f = current?.flow;
  if (!current || !f) {
    el.innerHTML = `<p class="hint">Loading …</p>`;
    return;
  }
  const fmtQ = (q: number) => (q >= 10 ? q.toFixed(0) : q.toFixed(1));
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const gm = f.gauge;
  const est = gm?.gauge.estimate;
  const estHint = est ? `<br><span class="hint">${{ oberhalb: "estimated from gauges upstream", unterhalb: "estimated from the gauge downstream", zwischen: "estimated from gauges up- and downstream" }[est.method]}</span>` : "";
  const measured = (d: string) => {
    const q = gm?.onDates.get(d);
    if (q !== undefined) return `${est ? "≈ " : ""}<b>${fmtQ(q)} m³/s</b>${estHint}`;
    if (!gm) return `<span class="hint">no gauge</span>`;
    if (gm.gauge.provider === "TIROL") return `<span class="hint">no value (Tyrol archive only from ${fmtDate(TIROL_ARCHIVE_START)})</span>`;
    return `<span class="hint">${hasHistory(gm.gauge.provider) ? "no value for this day" : "provider has no historical values"}</span>`;
  };
  const hints = (d: string) => {
    const c = f.conditions.get(d);
    if (!c) return `<span class="hint">no notes</span>`;
    return (
      `<span class="lvl" style="background:${TENDENCY_COLOR[c.tendency]}">${c.tendency}</span>` +
      `<ul class="wx">${c.hints.map((h) => `<li>${h.effect > 0 ? "▲" : h.effect < 0 ? "▼" : "•"} ${esc(h.text)}</li>`).join("")}` +
      `</ul>`
    );
  };
  const day = (title: string, sub: string, gauge: string, d: string, k?: number) =>
    `<div class="day"${k !== undefined ? ` data-sec="${k}" title="Show on map"` : ""}><div class="day-head">` +
    `${k !== undefined ? `<span class="sec-chip" style="background:${IMG_COLORS[k % IMG_COLORS.length]}">B${k + 1}</span> ` : ""}<b>${title}</b> <span class="hint">${sub}</span></div>` +
    `<div class="day-row"><span class="k">Gauge</span><span class="q">${gauge}</span></div>` +
    `<div class="day-row"><span class="k">Notes</span><span>${hints(d)}</span></div></div>`;
  const rows = f.imagery
    .map((im, k) =>
      day(
        `Aerial image ${fmtDate(im.date)}`,
        `km ${(im.d0 / 1000).toFixed(1)}–${(im.d1 / 1000).toFixed(1)} · ${esc(captureNote(im.provider, im.name))} · ${esc(im.provider)} · ${im.resolution} m`,
        measured(im.date),
        im.date,
        k,
      ),
    )
    .join("");
  const today = day(
    `Today ${fmtDate(f.today)}`,
    "",
    gm ? `${valueText(gm.gauge, gm.latest, true)}${gm.latest ? estHint : ""}` : `<span class="hint">no gauge</span>`,
    f.today,
  );
  // Verhältnis heute ÷ Aufnahmetag nur aus gemessenen Werten
  const measuredFirst = f.imagery.map((im) => ({ im, q: gm?.onDates.get(im.date) })).find((x) => x.q !== undefined);
  const ratio =
    measuredFirst && gm?.latest
      ? `<p class="hint">According to the gauge, about <b>${(gm.latest.q / measuredFirst.q!).toFixed(1)}×</b> as much water flows today as on the capture date of the aerial image (${fmtDate(measuredFirst.im.date)}: ${fmtQ(measuredFirst.q!)} m³/s ${est ? "estimated from neighbouring gauges" : "measured"}).</p>`
      : "";
  const PROVIDER_LABEL: Record<string, string> = { SMHI: "SMHI (Sweden)", SYKE: "SYKE (Finland)", NVE: "NVE (Norway)", PEGELONLINE: "PEGELONLINE (WSV, Germany)", BAFU: "FOEN/BAFU (Switzerland)", ARSO: "ARSO (Slovenia)", TIROL: "Hydrographic Service Tyrol (Austria)", HUBEAU: "Hub'Eau (France)", BZ: "Hydrographic Office South Tyrol (Italy)" };
  const cal = gm
    ? `<p class="hint"><b>Official gauge:</b> <a href="${gm.gauge.url}" target="_blank" rel="noopener">${esc(gm.gauge.name)}</a>${gm.gauge.river ? ` (${esc(gm.gauge.river)})` : ""} · ${PROVIDER_LABEL[gm.gauge.provider]} · ${gm.gauge.distanceKm < 0.1 ? "on the route" : `${gm.gauge.distanceKm.toFixed(1)} km from the line`}` +
      `${gm.gauge.note ? ` · ${esc(gm.gauge.note)}` : ""}.` +
      (gm.unverified ? ` <span class="stale">river assignment unverified (comparison data unavailable) – check the river name.</span>` : "") +
      (!gm.latest ? " This gauge publishes no flow (only the water level class) – for the power rating please enter your own value." : "") +
      `${gm.others.length ? ` Other gauges on the route: ${gm.others.map((o, i) => `<a href="${o.url}" target="_blank" rel="noopener">${esc(o.name)}</a>${o.river && o.river !== gm.gauge.river ? ` (${esc(o.river)})` : ""} ${valueText(o, gm.othersLatest[i])}`).join(", ")}.` : ""}</p>`
    : `<p class="hint">No official gauge with flow found on this route. The water level can then only be roughly estimated from season and regime (“Notes”).</p>`;
  const links = (gm ? [] : officialGauges(current.analysis.profile[0].p))
    .map((g) => `<a href="${g.url}" target="_blank" rel="noopener">${g.label}</a>`)
    .join(" · ");
  el.innerHTML =
    (f.regime ? `<p class="regime"><b>Flow regime:</b> ${esc(f.regime.text)}</p>` : "") +
    (!gm ? satHtml(current) : "") + // ohne Pegel: Satellit gleich oben
    (f.imagery.length || gm
      ? `<div class="days">${rows}${today}</div>`
      : `<p class="hint">No image data available${f.error ? ` (${esc(f.error)})` : ""}.</p>`) +
    ratio +
    (gm ? satHtml(current) : "") + // mit Pegel: Satellit nach den Messwerten
    // kurz sichtbar: welcher Pegel (bzw. keiner) und Warnungen; alles Weitere eingeklappt
    `<p class="hint">${gm
      ? `Gauge: <a href="${gm.gauge.url}" target="_blank" rel="noopener">${esc(gm.gauge.name)}</a>${gm.others.length ? ` + ${gm.others.length} more` : ""}` +
        (gm.unverified ? ` · <span class="stale">river assignment unverified</span>` : "") +
        (!gm.latest ? " · publishes no flow" : "")
      : `No gauge with a measured value on this river – notes from season, capture date and regime`}.</p>` +
    `<details class="more"${f.catchOpen ? " open" : ""}><summary>Gauges &amp; sources</summary>` +
    cal +
    `<p class="hint">Aerial image: date and notes refer to the <b>detail image at the highest zoom</b>; when zooming out Esri sometimes shows other images (e.g. with snow) – the header then warns you. ` +
    `Gauges: only measured values from official stations on the same river (no estimates). ` +
    `Notes: typical season of the region on the capture date and today, plus the regime roughly from glaciers and elevation upstream (${catchText(f)}); a tendency, not a flow measurement. ` +
    `${links ? ` Look up local gauges: ${links}.` : ""}</p></details>`;
  el.querySelector("details.more")?.addEventListener("toggle", (e) => (f.catchOpen = (e.target as HTMLDetailsElement).open));
  const satN = current.sat?.status === "done" ? current.sat.now : null;
  if (satN) el.querySelector("#sat-toggle")?.addEventListener("click", () => void toggleSatImage(satN));
  // Abschnittskarten anklicken → Abschnitt auf der Karte zeigen
  el.querySelectorAll<HTMLElement>(".day[data-sec]").forEach((d) => d.addEventListener("click", () => focusImageStretch(Number(d.dataset.sec))));
  drawImageStretches();
  // Pegel als eigenes Symbol (Messlatte + „Pegel“), nicht mehr als großer roter Punkt (wirkte wie eine Warnung)
  gaugeMarker?.remove();
  gaugeMarker = null;
  if (gm) {
    const el = document.createElement("button");
    el.className = "gauge-marker";
    el.innerHTML = `${icon("pegel", 13, "#fff")}<span>Gauge</span>`;
    el.title = `Official gauge ${gm.gauge.name}${gm.latest ? ` – ${fmtQ(gm.latest.q)} m³/s` : ""}`;
    el.addEventListener("click", (ev) => {
      ev.stopPropagation();
      new maplibregl.Popup({ closeButton: true }).setLngLat([gm.gauge.lon, gm.gauge.lat])
        .setHTML(`<strong>Gauge ${esc(gm.gauge.name)}</strong>${gm.gauge.river ? `<br>${esc(gm.gauge.river)}` : ""}<br>${valueText(gm.gauge, gm.latest, true)}<br><a href="${gm.gauge.url}" target="_blank" rel="noopener">view at provider ↗</a>`)
        .addTo(map);
    });
    // unterhalb des Punkts, damit Ein-/Ausstieg-Schilder (oberhalb) das Symbol nicht verdecken
    gaugeMarker = new maplibregl.Marker({ element: el, anchor: "top", offset: [0, 6] }).setLngLat([gm.gauge.lon, gm.gauge.lat]).addTo(map);
  }
  src("gauge").setData(empty);
}

/** Farben der Bildabschnitte B1, B2 … (Karte und Panel) */
export const IMG_COLORS = ["#e76f51", "#2a9d8f", "#e9c46a", "#9b5de5", "#f15bb5", "#00bbf9"];

/** Wo gilt das Wetter? Kurzer Text für die Fußnote. */
export function catchText(f: FlowInfo): string {
  const c = f.catchment;
  if (!c || c.fallback) return "radius of ~15 km around the put-in, river could not be traced further";
  const parts = [c.river, ...c.tributaries].filter(Boolean).join(", ");
  return `catchment above the put-in: ${parts}`;
}

export let imgMarkers: maplibregl.Marker[] = [];

export function clearImgMarkers() {
  imgMarkers.forEach((m) => m.remove());
  imgMarkers = [];
}

/** Bildabschnitte: nur ein kleines Schild „B1 · Datum“ auf der Karte (keine eigene Linie mehr –
 *  die Ausdehnung zeigt die Leiste unter dem Höhenprofil, Klick dort springt zum Abschnitt). */
export function drawImageStretches() {
  clearImgMarkers();
  const f = current?.flow;
  if (!current || !f) return;
  const prof = current.analysis.profile;
  f.imagery.forEach((im, k) => {
    // Schild in der Mitte des Abschnitts (am Beginn läge es auf dem Einstieg-Schild)
    const start = prof.find((p) => p.d >= (im.d0 + im.d1) / 2)?.p;
    if (!start) return;
    const el = document.createElement("div");
    el.className = "img-marker";
    el.style.background = IMG_COLORS[k % IMG_COLORS.length];
    const c = f.conditions.get(im.date);
    el.textContent = `B${k + 1} · ${fmtDate(im.date)}${c ? ` · ${c.tendency}` : ""}`;
    el.title = "Image section – click to show the notes";
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      document.querySelector(`#flow-info .day[data-sec="${k}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" });
      focusImageStretch(k);
    });
    imgMarkers.push(new maplibregl.Marker({ element: el, anchor: "bottom-left", offset: [4, -4] }).setLngLat(start).addTo(map));
  });
}

export function focusImageStretch(k: number) {
  const im = current?.flow?.imagery[k];
  if (!current || !im) return;
  const pts = current.analysis.profile.filter((p) => p.d >= im.d0 && p.d <= im.d1).map((p) => p.p);
  if (pts.length < 2) return;
  const b = pts.reduce((bb, p) => bb.extend(p), new maplibregl.LngLatBounds(pts[0], pts[0]));
  map.fitBounds(b, { padding: 60, duration: 800, maxZoom: 15 });
  document.querySelectorAll("#flow-info .day").forEach((d) => d.classList.toggle("active", d.getAttribute("data-sec") === String(k)));
  chart?.highlight((im.d0 + im.d1) / 2);
}

// ---------- Satellit aktuell (Nutzer 02.12.2026): neueste wolkenarme Sentinel-2-Szene ----------
/** im Hintergrund laden; Ergebnis am Abschnitt merken (auch wenn inzwischen ein anderer angezeigt wird) */
export async function loadSat(a: Analysis) {
  const owner: Cur | undefined = current?.analysis === a ? current : trip.find((t) => t.cur?.analysis === a)?.cur;
  if (!owner) return;
  try {
    const now = await satelliteNow(a.profile);
    owner.sat = { status: "done", now };
    if (import.meta.env.DEV) (window as unknown as { __sat?: unknown }).__sat = now;
  } catch (e) {
    owner.sat = { status: "error", message: (e as Error).message };
  }
  if (current === owner) renderFlowInfo();
}

function satHtml(c: Cur): string {
  const s = c.sat;
  const head = `<b>Latest satellite image</b>`;
  if (!s) return `<div class="sat-now">${head} <span class="hint">searching …</span></div>`;
  if (s.status === "error") return `<div class="sat-now">${head} <span class="hint">not available (${s.message.replace(/</g, "&lt;")})</span></div>`;
  if (!s.now) return `<div class="sat-now">${head} <span class="hint">no cloud-free Sentinel-2 image over the river in the last 60 days</span></div>`;
  return `<div class="sat-now">${head} <span class="hint">Sentinel-2 of ${fmtDate(s.now.date)} · 10 m</span> ` +
    `<button class="ghost sat-btn" id="sat-toggle" type="button">${satShown ? "Hide image" : "Show image"}</button></div>`;
}
let satShown = false;
let satFor: SatNow | null = null;
/** Echtfarbenbild der Szene als Ebene unter der Strecke ein-/ausblenden */
async function toggleSatImage(n: SatNow) {
  if (satShown && satFor === n) {
    map.setLayoutProperty("sat-now", "visibility", "none");
    satShown = false;
    return renderFlowInfo();
  }
  const line = current!.analysis.profile.map((q) => q.p);
  const lons = line.map((p) => p[0]), lats = line.map((p) => p[1]);
  const pad = 0.02;
  const img = await satImage(n.scene, [Math.min(...lons) - pad * 1.5, Math.min(...lats) - pad, Math.max(...lons) + pad * 1.5, Math.max(...lats) + pad]).catch(() => null);
  if (!img) return;
  const srcSat = map.getSource("sat-now") as maplibregl.ImageSource | undefined;
  if (srcSat) srcSat.updateImage({ url: img.url, coordinates: img.coordinates });
  else {
    map.addSource("sat-now", { type: "image", url: img.url, coordinates: img.coordinates });
    map.addLayer({ id: "sat-now", type: "raster", source: "sat-now", paint: { "raster-opacity": 0.95 } }, map.getLayer("camp-fill") ? "camp-fill" : undefined);
  }
  map.setLayoutProperty("sat-now", "visibility", "visible");
  satShown = true;
  satFor = n;
  renderFlowInfo();
}
/** beim Wechsel/Zurücksetzen das Bild entfernen */
export function hideSatImage() {
  if (map.getLayer("sat-now")) map.setLayoutProperty("sat-now", "visibility", "none");
  satShown = false;
  satFor = null;
}
