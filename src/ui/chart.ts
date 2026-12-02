// Höhenprofil unten (Fluss und Verbindungsweg), Sprung zur Stelle

import { renderHikeProfile, renderProfile } from "../profileChart";
import { rated, IMG_COLORS, focusImageStretch } from "./flow";
import { isHazardKind } from "../whitewater";
import { $, active, current, empty, fmtDate, map, selectedD, setSelectedD, src, trip } from "../main";
import { OWN_HAZARD_OFF, ownOnRoute } from "./ownPlaces";
import { DETAIL_ZOOM, hazards, tourStops } from "./places";

/** Höhenprofil des aktiven Verbindungswegs (Steigung farbig, Hover zeigt die Stelle auf der Karte) */

/** Höhenprofil-Diagramm (zum Hervorheben einer Stelle) */
export let chart: { highlight: (d: number | null) => void } | null = null;
export function drawHikeChart() {
  const t = trip[active];
  const r = t?.kind === "weg" ? t.hike?.[t.sel ?? 0] : undefined;
  if (!r || $("profile-wrap").hidden || $("profile-wrap").classList.contains("collapsed")) return;
  const at = (d: number) => { let b = 0; for (let i = 0; i < r.dist.length; i++) if (Math.abs(r.dist[i] - d) < Math.abs(r.dist[b] - d)) b = i; return r.line[b]; };
  chart = renderHikeProfile(
    $("profile"), r.dist, r.elev,
    (d) => src("cursor").setData(d === null ? empty : { type: "Feature", properties: {}, geometry: { type: "Point", coordinates: at(d) } }),
    (d) => map.flyTo({ center: at(d), zoom: Math.max(map.getZoom(), 15), duration: 800 }),
  );
}

export function drawChart() {
  if (!current) return drawHikeChart();
  if ($("profile-wrap").hidden || $("profile-wrap").classList.contains("collapsed")) return;
  const a = rated() ?? current.analysis;
  const pointAt = (d: number) => a.profile.reduce((b, q) => (Math.abs(q.d - d) < Math.abs(b.d - d) ? q : b)).p;
  const showCursor = (d: number | null) =>
    src("cursor").setData(d === null ? empty : { type: "Feature", properties: {}, geometry: { type: "Point", coordinates: pointAt(d) } });
  const f = current.flow;
  const stretches = (f?.imagery ?? []).map((im, k) => {
    const c = f!.conditions.get(im.date);
    const date = fmtDate(im.date);
    return {
      d0: im.d0, d1: im.d1, color: IMG_COLORS[k % IMG_COLORS.length],
      label: `B${k + 1} · ${date}${c ? ` · ${c.tendency}` : ""}`,
      title: `Luftbild B${k + 1}: aufgenommen ${date}, km ${(im.d0 / 1000).toFixed(1)}–${(im.d1 / 1000).toFixed(1)}` +
        `${c ? ` · Wasserstand laut Wetter/Jahreszeit ${c.tendency}${c.hints.length ? ` (${c.hints.map((h) => h.text).join("; ")})` : ""}` : ""}` +
        " – Klick: Abschnitt auf der Karte und Hinweise zeigen",
    };
  });
  chart = renderProfile($("profile"), a, current.narrows, (d) => showCursor(d ?? selectedD),
    [
      ...(current.ww?.spots ?? []).filter((w) => !w.hazard && !w.own),
      ...ownOnRoute(OWN_HAZARD_OFF).filter((x) => x.l.schwall && !isHazardKind(x.l.kind)).map((x) => ({ d0: x.at.d - 15, d1: x.at.d + 15, strong: false })),
      ...hazards().map((h) => ({ d0: h.d - 20, d1: h.d + 20, strong: true, hazard: true })),
    ],
    {
      stretches,
      onStretch: (k) => {
        setSelectedD(null);
        focusImageStretch(k);
        document.querySelector(`#flow-info .day[data-sec="${k}"]`)?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      },
      onSelect: (d) => jumpTo(d),
    });
}

/** Klick ins Höhenprofil: Karte springt zu dieser Stelle der Strecke. Liegt dort eine markierte Stelle
 *  (Gefahren-, Schwallstelle, Schlucht), wird so weit hineingezoomt, dass sie im Luftbild erkennbar ist. */
export function jumpTo(d: number) {
  if (!current) return;
  const a = current.analysis;
  setSelectedD(d);
  const p = a.profile.reduce((b, q) => (Math.abs(q.d - d) < Math.abs(b.d - d) ? q : b)).p;
  src("cursor").setData({ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: p } });
  const tol = Math.max(60, a.length / 150); // ~ein paar Pixel im Profil
  const marked = tourStops().some((s) => Math.abs(s.d - d) <= tol) ||
    (current.narrows?.features ?? []).some((f) => d >= f.d0 - tol && d <= f.d1 + tol);
  const zoom = marked ? DETAIL_ZOOM : Math.max(map.getZoom(), 15.5);
  map.flyTo({ center: p, zoom, duration: 800 });
}
