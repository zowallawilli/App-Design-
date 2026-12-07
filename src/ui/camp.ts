// Zeltplatz-Filter: mögliche Lagerflächen als Fläche zum Drüberlegen (Nutzer 30.11./01.12.2026)

import { type LngLat } from "../geo";
import { campZones, CAMP } from "../camp";
import { compositeTileLoader } from "../dem";
import { campLayersInBbox } from "../vectorWater";
import { sentinelWater } from "../sentinel";
import { $, demSource, map, src, trip } from "../main";

// ---------- Zeltplatz-Filter (Nutzer 30.11.2026): mögliche Lagerflächen als Fläche zum Drüberlegen ----------
// Die App schlägt keine einzelnen Plätze vor – der Nutzer setzt seine Lagerplätze selbst (eigene Stelle „Lagerplatz“).
export let campOn = false;

export let campRun = 0;

export let campTimer = 0;

/** berechnete Flächen je Linie (Schlüssel aus Länge, Anfang, Ende) */
export const campCache = new Map<string, GeoJSON.Feature[]>();

export const campKey = (l: LngLat[]) => `${l.length}:${l[0].map((v) => v.toFixed(5))}:${l[l.length - 1].map((v) => v.toFixed(5))}`;

export function campLines(): { line: LngLat[]; river: boolean; name: string; z?: number[] }[] {
  return trip.flatMap((t, i): { line: LngLat[]; river: boolean; name: string; z?: number[] }[] => {
    if (t.kind === "fluss" && t.cur) return [{ line: t.cur.analysis.profile.map((q) => q.p), z: t.cur.analysis.profile.map((q) => q.z), river: true, name: `${i + 1} ${t.cur.name}` }];
    const r = t.hike?.[t.sel ?? 0];
    return r ? [{ line: r.line, river: false, name: `${i + 1} Verbindungsweg` }] : [];
  });
}

export function scheduleCamp() {
  clearTimeout(campTimer);
  campTimer = window.setTimeout(() => void updateCamp(), 400);
}

export async function updateCamp() {
  const id = ++campRun;
  const info = $("camp-info");
  const lines = campLines();
  const todo = lines.filter((l) => !campCache.has(campKey(l.line)));
  let failed = 0;
  for (const [k, l] of todo.entries()) {
    try {
      const f = await campZones(l.line, l.river, {
        loader: compositeTileLoader(demSource(), undefined, undefined, false),
        layers: (bb) => campLayersInBbox(bb),
        s2: (g) => sentinelWater(g),
        cancelled: () => id !== campRun || !campOn,
        onProgress: (d, n) => { if (id === campRun) { info.hidden = false; info.textContent = `Zeltplatz-Filter: ${l.name} (${k + 1}/${todo.length}) … ${Math.round((d / n) * 100)} %`; } },
      }, undefined, l.z);
      if (id !== campRun || !campOn) return;
      campCache.set(campKey(l.line), f);
    } catch {
      failed++;
    }
  }
  if (id !== campRun || !campOn) return;
  const features = lines.flatMap((l) => campCache.get(campKey(l.line)) ?? []);
  src("camp").setData({ type: "FeatureCollection", features });
  const n = new Set(features.map((f) => `${f.properties!.area}`)).size;
  info.hidden = false;
  info.innerHTML =
    `<span class="camp-sw" style="background:#38b000"></span> potenziell geeignete Zeltfläche – Hochwasser selbst prüfen<br>` +
    (features.length ? `${n} Fläche${n === 1 ? "" : "n"} gefunden. ` : "Keine geeignete Fläche gefunden. ") +
    `Eben (&lt; ${Math.round(CAMP.maxSlope * 100)} %), ≤ ${CAMP.maxWaterM} m zum Wasser, Platz für ≥ 5 Zelte, kein Wald/Gebüsch (OSM + Satellitenbild)/Sumpf, ≥ ${CAMP.roadM} m von Straßen und ${CAMP.buildingM} m von Gebäuden. ` +
    `Aus Höhenmodell und OSM – nicht geprüft, im Luftbild nachsehen. Lagerplatz über „Eigene Stellen“ setzen.` +
    (failed ? ` <b>${failed} Abschnitt${failed === 1 ? "" : "e"} konnte${failed === 1 ? "" : "n"} nicht geladen werden.</b>` : "");
}

export function setCamp(on: boolean) {
  campOn = on;
  $("camp-btn").classList.toggle("on", on);
  map.setLayoutProperty("camp-fill", "visibility", on ? "visible" : "none");
  if (on) void updateCamp();
  else { campRun++; $("camp-info").hidden = true; }
}
