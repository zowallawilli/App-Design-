// GPX der ganzen Tour (ein Knopf), Dateinamen

import { toGpx, gpxParts, toFullTourGpx } from "../export";
import { hazards } from "./places";
import { type WhitewaterLabel, labelText } from "../whitewater";
import { $, current, fmtKm, setCurrent, trip, wwLabels } from "../main";
import { fmtH } from "./tour";
import { notesText } from "../notes";

const xmlEsc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
import { OWN_SYM, exportPlaces, ownOnRoute } from "./ownPlaces";

// ---------- Export ----------
// Nur ASCII im Dateinamen: Browser verwerfen Namen mit Sonderzeichen (z. B. „č“) teilweise
export const fileBase = () =>
  (current?.name ?? "strecke")
    .replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "strecke";

export const gpxOpts = () => ({
  steep: $<HTMLInputElement>("gpx-steep").checked,
  split: $<HTMLInputElement>("gpx-split").checked,
  kmMarks: $<HTMLInputElement>("gpx-km").checked,
});

/** Ein GPX für die ganze Tour: Flussabschnitte mit allen Details (Steilstrecken, Gefahren, Schluchten, Stellen an der
 *  Strecke), Wanderwege/-tracks, übrige eigene Stellen. Ohne Tour: nur der angezeigte Abschnitt. */
export function gpxText(): string {
  if (!trip.length) return current ? toGpx(current.analysis, current.name, current.narrows, current.ww?.spots.filter((s) => !s.own), hazards(), gpxOpts(), exportPlaces()) : "";
  const save = current;
  const used = new Set<WhitewaterLabel>();
  const rivers: { parts: ReturnType<typeof gpxParts>; order: number }[] = [];
  trip.forEach((t, i) => {
    if (t.kind !== "fluss" || !t.cur) return;
    setCurrent(t.cur); // hazards()/exportPlaces()/ownOnRoute() beziehen sich auf `current`
    ownOnRoute().forEach((x) => used.add(x.l));
    const parts = gpxParts(t.cur.analysis, `${i + 1} ${t.cur.name}`, t.cur.narrows, t.cur.ww?.spots.filter((s) => !s.own), hazards(), gpxOpts(), exportPlaces());
    // Checkliste in die Beschreibung des Haupttracks
    const nt = notesText(t.notes);
    if (nt && parts.trks[0]) parts.trks[0] = parts.trks[0].replace("</desc>", ` · Checkliste: ${xmlEsc(nt)}</desc>`);
    rivers.push({ parts, order: i });
  });
  setCurrent(save);
  const hikes = trip.flatMap((t, i) => {
    const r = t.kind === "weg" ? t.hike?.[t.sel ?? 0] : undefined;
    return r ? [{ order: i, name: `${i + 1} ${t.own ? "Wandertrack" : "Verbindungsweg"}`, pts: r.line.map((p, k) => ({ p, z: r.elev[k] })), desc: `${fmtKm(r.lengthM)}, Aufstieg ${Math.round(r.ascent)} m, Abstieg ${Math.round(r.descent)} m, ca. ${fmtH(r.hours)} (DIN 33466)${notesText(t.notes) ? `. Checkliste: ${notesText(t.notes)}` : ""}` }] : [];
  });
  const rest = wwLabels.filter((l) => l.show && !used.has(l)).map((l) => ({ p: l.p, name: labelText(l), desc: `Eigene Stelle: ${labelText(l)}${l.note ? ` – ${l.note}` : ""}`, sym: OWN_SYM[l.kind ?? ""] ?? "Caution", type: "Eigene Stelle" }));
  return toFullTourGpx(rivers, hikes, rest, trip.length > 1 ? "Tour" : current?.name ?? "Tour");
}

export const gpxFile = () => (trip.length > 1 || !current ? `tour-${new Date().toISOString().slice(0, 10)}` : fileBase());
