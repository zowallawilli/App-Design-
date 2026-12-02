// Tourbericht zum Drucken / als PDF (Nutzer 02.12.2026): eigene Druckansicht ohne Bibliothek. Übersichtskarte,
// je Abschnitt Kennzahlen, Höhenprofil, Gefahren/Schluchten/Stellen mit Google-Maps-Links, Pegel/Bilddatum, Checkliste.

import maplibregl from "maplibre-gl";
import type { LngLat } from "../geo";
import type { Analysis } from "../analysis";
import type { HikeResult } from "../hike";
import { osmPlaceText } from "../osmPlaces";
import { labelText } from "../whitewater";
import { NOTE_FIELDS, cleanNotes, type Notes } from "../notes";
import { $, current, escapeHtml as esc, fmtDate, fmtKm, map, setCurrent, setStatus, trip, wwLabels } from "../main";
import { hazards } from "./places";
import { ownOnRoute } from "./ownPlaces";
import { fmtElev, fmtH } from "./tour";
import { valueText } from "./flow";
import { satTexts } from "../satState";

const gm = (p: LngLat) => {
  const t = `${p[1].toFixed(5)}, ${p[0].toFixed(5)}`;
  return `<a href="https://www.google.com/maps/search/?api=1&query=${p[1].toFixed(5)},${p[0].toFixed(5)}">${t}</a>`;
};
const km = (d: number) => `km ${(d / 1000).toFixed(1).replace(".", ",")}`;
const dec = (v: number, n = 1) => v.toFixed(n).replace(".", ",");

/** schlichtes Höhenprofil als SVG; Fluss: Flächen in Gefällefarben je Abschnitt */
function profileSvg(pts: { d: number; z: number }[], fills: { d0: number; d1: number; color: string }[] = []): string {
  if (pts.length < 2) return "";
  const W = 700, H = 150, pad = 28;
  const dMax = pts[pts.length - 1].d || 1;
  const zs = pts.map((q) => q.z), zMin = Math.min(...zs), zMax = Math.max(...zs), zr = Math.max(10, zMax - zMin);
  const x = (d: number) => pad + ((W - pad - 6) * d) / dMax;
  const y = (z: number) => H - 18 - ((H - 30) * (z - zMin)) / zr;
  const step = Math.max(1, Math.floor(pts.length / 400));
  const line = pts.filter((_, i) => i % step === 0 || i === pts.length - 1).map((q) => `${x(q.d).toFixed(1)},${y(q.z).toFixed(1)}`).join(" ");
  const rects = fills.map((f) => `<rect x="${x(f.d0).toFixed(1)}" y="6" width="${Math.max(0.5, x(f.d1) - x(f.d0)).toFixed(1)}" height="${H - 24}" fill="${f.color}" opacity="0.45"/>`).join("");
  return `<svg class="rp-profile" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">${rects}` +
    `<polyline points="${line}" fill="none" stroke="#111" stroke-width="1.6"/>` +
    `<text x="2" y="${y(zMax) + 4}" font-size="10">${Math.round(zMax)} m</text><text x="2" y="${y(zMin)}" font-size="10">${Math.round(zMin)} m</text>` +
    `<text x="${pad}" y="${H - 3}" font-size="10">0</text><text x="${W - 50}" y="${H - 3}" font-size="10">${fmtKm(dMax)}</text></svg>`;
}

function notesHtml(n: Notes | undefined): string {
  const c = cleanNotes(n);
  if (!c) return "";
  return `<h4>Checkliste</h4><dl class="rp-notes">${NOTE_FIELDS.filter(([k]) => c[k]).map(([k, label]) => `<dt>${label}</dt><dd>${esc(c[k]!).replace(/\n/g, "<br>")}</dd>`).join("")}</dl>`;
}

function riverHtml(i: number, a: Analysis, name: string, t: (typeof trip)[number]): string {
  const cur = t.cur!;
  setCurrent(cur); // hazards()/ownOnRoute() beziehen sich auf den angezeigten Abschnitt
  const steep = a.segments.reduce((b, s) => (s.gradient > b.gradient ? s : b), a.segments[0]);
  const hz = hazards();
  const nr = cur.narrows?.features ?? [];
  const own = ownOnRoute();
  const osm = cur.osm?.status === "done" ? cur.osm.places : [];
  const f = cur.flow;
  const g = f?.gauge;
  const rows: string[] = [
    ...hz.map((h) => `<li><b>${km(h.d)}</b> ⚠ ${esc(h.title)} – ${gm(h.center)}</li>`),
    ...nr.map((x) => `<li><b>${km(x.d0)}–${(x.d1 / 1000).toFixed(1).replace(".", ",")}</b> ${esc(x.title)} – ${gm(x.center)}</li>`),
    ...own.map((x) => `<li><b>${km(x.at.d)}</b> Eigene Stelle: ${esc(labelText(x.l))}${x.l.note ? ` – ${esc(x.l.note)}` : ""} – ${gm(x.l.p)}</li>`),
    ...osm.map((o) => `<li><b>${km(o.d)}</b> OSM: ${esc(osmPlaceText(o))} – ${gm(o.p)}</li>`),
  ];
  return `<section class="rp-item"><h3>${i + 1}. ${esc(name)} <span class="rp-kind">Paddeln</span></h3>` +
    `<table class="rp-stats"><tr><td>Länge</td><td>${fmtKm(a.length)}</td><td>Höhe</td><td>${Math.round(a.zStart)} → ${Math.round(a.zEnd)} m</td></tr>` +
    `<tr><td>Höhenverlust</td><td>${Math.round(a.drop)} m</td><td>Ø Gefälle</td><td>${dec(a.meanGradient)} m/km</td></tr>` +
    `<tr><td>Steilster Abschnitt</td><td>${dec(steep.gradient)} m/km (${km(steep.d0)})</td><td>Literatur</td><td>${esc(cur.literature ?? "–")}</td></tr>` +
    `<tr><td>Einstieg</td><td>${gm(a.profile[0].p)}</td><td>Ausstieg</td><td>${gm(a.profile[a.profile.length - 1].p)}</td></tr></table>` +
    profileSvg(a.profile, a.segments.map((s) => ({ d0: s.d0, d1: s.d1, color: s.cls.color }))) +
    `<p class="rp-small">Pegel: ${g ? `${esc(g.gauge.name)} – ${valueText(g.gauge, g.latest, true)}` : "kein Pegel am selben Fluss gefunden"}` +
    `${f?.imagery?.length ? ` · Luftbild: ${f.imagery.map((s) => (s.date ? fmtDate(s.date) : "ohne Datum")).join(", ")}` : ""}` +
    `${f?.regime ? ` · ${esc(f.regime.text)}` : ""}</p>` +
    (cur.sat?.status === "done" && cur.sat.now ? `<p class="rp-small">Satellit aktuell (Sentinel-2 vom ${fmtDate(cur.sat.now.date)}): ${satTexts(cur.sat.now).map(esc).join(" ")}</p>` : "") +
    (rows.length ? `<h4>Stellen an der Strecke</h4><ul class="rp-list">${rows.join("")}</ul>` : `<p class="rp-small">Keine markierten Stellen.</p>`) +
    notesHtml(t.notes) + `</section>`;
}

function hikeHtml(i: number, r: HikeResult, own: boolean, notes: Notes | undefined): string {
  return `<section class="rp-item"><h3>${i + 1}. ${own ? "Eigener Wandertrack" : "Verbindungsweg"} <span class="rp-kind rp-hike">zu Fuß</span></h3>` +
    `<table class="rp-stats"><tr><td>Länge</td><td>${fmtKm(r.lengthM)}</td><td>Gehzeit</td><td>~${fmtH(r.hours)} (DIN 33466)</td></tr>` +
    `<tr><td>Aufstieg / Abstieg</td><td>↑ ${Math.round(r.ascent)} m ↓ ${Math.round(r.descent)} m</td><td>Höchster Punkt</td><td>${fmtElev(r.maxElev)}</td></tr>` +
    `<tr><td>Start</td><td>${gm(r.line[0])}</td><td>Ziel</td><td>${gm(r.line[r.line.length - 1])}</td></tr></table>` +
    profileSvg(r.line.map((_, k) => ({ d: r.dist[k] ?? 0, z: r.elev[k] }))) + notesHtml(notes) + `</section>`;
}

/** Kartenbild der ganzen Tour (danach Ansicht zurück) – null, wenn der Browser es nicht erlaubt */
async function overviewImage(): Promise<string | null> {
  const lines = trip.flatMap((t) => (t.kind === "fluss" ? (t.cur ? [t.cur.analysis.profile.map((q) => q.p)] : []) : t.hike?.[t.sel ?? 0] ? [t.hike[t.sel ?? 0].line] : []));
  if (!lines.length) return null;
  const view = { center: map.getCenter(), zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() };
  const b = new maplibregl.LngLatBounds(lines[0][0], lines[0][0]);
  lines.flat().forEach((p) => b.extend(p));
  map.fitBounds(b, { padding: 50, duration: 0, bearing: 0, pitch: 0 });
  await new Promise<void>((res) => { map.once("idle", () => res()); setTimeout(res, 8000); });
  const img = await new Promise<string | null>((res) => {
    map.once("render", () => { try { res(map.getCanvas().toDataURL("image/jpeg", 0.85)); } catch { res(null); } });
    map.triggerRepaint();
  });
  map.jumpTo(view);
  return img && img.length > 1000 ? img : null;
}

/** Bericht als HTML (auch für den Browser-Test) */
export async function buildReport(withMap = true): Promise<string> {
  const save = current;
  const parts: string[] = [];
  let sumKm = 0, sumH = 0;
  trip.forEach((t, i) => {
    if (t.kind === "fluss" && t.cur) { parts.push(riverHtml(i, t.cur.analysis, t.cur.name, t)); sumKm += t.cur.analysis.length; }
    else if (t.kind === "weg") { const r = t.hike?.[t.sel ?? 0]; if (r) { parts.push(hikeHtml(i, r, !!t.own, t.notes)); sumKm += r.lengthM; sumH += r.hours; } }
  });
  setCurrent(save);
  const free = wwLabels.filter((l) => l.show);
  const img = withMap ? await overviewImage() : null;
  const today = new Date().toISOString().slice(0, 10);
  return `<header class="rp-head"><h1>Packraft-Tour</h1><p>${trip.length} Abschnitt${trip.length === 1 ? "" : "e"} · gesamt ${fmtKm(sumKm)}${sumH ? ` · Fußwege ~${fmtH(sumH)}` : ""} · erstellt ${fmtDate(today)} mit Packraft-Planer</p></header>` +
    (img ? `<img class="rp-map" src="${img}" alt="Übersichtskarte der Tour">` : "") +
    parts.join("") +
    (free.length ? `<section class="rp-item"><h3>Alle eigenen Stellen</h3><ul class="rp-list">${free.map((l) => `<li>${esc(labelText(l))}${l.note ? ` – ${esc(l.note)}` : ""} – ${gm(l.p)}</li>`).join("")}</ul></section>` : "") +
    `<footer class="rp-foot">Planungshilfe (Prototyp): Gefälle, Gefahrenstellen und Pegel sind Indikatoren aus offenen Daten (Höhenmodelle, OpenStreetMap, Luftbilder, amtliche Pegel) – sie ersetzen keine Besichtigung vor Ort. Koordinaten: Breite, Länge (WGS84).</footer>`;
}

export function initReport() {
  $("exp-report").addEventListener("click", async () => {
    if (!trip.length) return setStatus("Noch keine Tour – zuerst einen Abschnitt analysieren.", true);
    setStatus("Tourbericht wird erstellt …");
    const el = $("report");
    el.innerHTML = await buildReport();
    setStatus("Tourbericht: im Druckfenster „Als PDF sichern“ wählen.");
    window.print();
  });
}
