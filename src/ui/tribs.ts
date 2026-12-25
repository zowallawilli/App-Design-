// Nebenflüsse (blau gestrichelt, anklicken = analysieren) und Flussname

import { type LngLat, haversine, locateOnLine } from "../geo";
import { type Analysis } from "../analysis";
import { riversInBbox } from "../vectorWater";
import { $, type Cur, busy, current, isCancel, pushUndo, resetAll, runAnalysis, runId, setBusy, setRouteEdit, setStatus, src, traceSection, trip } from "../main";
import { renderTour } from "./tour";

// ---------- Nebenflüsse: blau gestrichelt, anklicken = analysieren ----------
export const latTile = (lat: number, z: number) => { const r = (lat * Math.PI) / 180; return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z); };

/** benannte Flüsse, die die Strecke berühren (Nebenflüsse bzw. der Fluss, in den sie mündet) */
/** Eigene Strecke: Flussname übernehmen (Titel, Tour-Liste, Dateiname beim Export) – nur solange kein Name bekannt ist */
export function setRiverName(owner: Cur, name: string) {
  if (!name || !/^(Eigene|Gezeichnete) Strecke$|^(Your|Drawn) section$/.test(owner.name)) return;
  owner.name = name;
  const t = trip.find((x) => x.cur === owner);
  if (t?.last) t.last.name = name;
  if (current === owner) $("res-title").textContent = name;
  renderTour();
}

/** Rückfall, wenn die Vektorkacheln fehlen: Nominatim nennt am Flusspunkt meist das Gewässer */
export async function riverNameFromNominatim(owner: Cur, p: LngLat) {
  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=json&zoom=17&lat=${p[1].toFixed(5)}&lon=${p[0].toFixed(5)}`;
    const r = (await (await fetch(url, { headers: { "Accept-Language": "en" } })).json()) as { category?: string; class?: string; name?: string };
    if ((r.category ?? r.class) === "waterway" && r.name) setRiverName(owner, r.name);
  } catch { /* bleibt „Eigene Strecke“ */ }
}

export async function loadTribs(a: Analysis, id: number) {
  const line = a.profile.map((q) => q.p);
  const lons = line.map((p) => p[0]), lats = line.map((p) => p[1]);
  const pad = 0.06;
  const bb: [number, number, number, number] = [Math.min(...lons) - pad * 1.5, Math.min(...lats) - pad, Math.max(...lons) + pad * 1.5, Math.max(...lats) + pad];
  // möglichst feine Kacheln (Bäche enthalten die Kacheln erst ab Zoom 13), höchstens ~300 kleine Kacheln
  const tiles = (z: number) => { const n = 2 ** z; return (Math.floor(((bb[2] + 180) / 360) * n) - Math.floor(((bb[0] + 180) / 360) * n) + 1) * (latTile(bb[1], z) - latTile(bb[3], z) + 1); };
  const zoom = tiles(13) <= 300 ? 13 : tiles(12) <= 160 ? 12 : 11;
  // Länge je Name in einem größeren Ausschnitt (Zuflüsse reichen weit über den Streckenausschnitt hinaus)
  const big: [number, number, number, number] = [bb[0] - 0.35, bb[1] - 0.22, bb[2] + 0.35, bb[3] + 0.22];
  const [raw, wide] = await Promise.all([
    riversInBbox(bb, fetch, zoom, true).then((r) => r.rivers).catch(() => []),
    riversInBbox(big, fetch, 10).then((r) => r.rivers).catch(() => []),
  ]);
  const rivers = raw;
  const kmOf = (l: LngLat[]) => l.reduce((acc, p, i) => (i ? acc + haversine(l[i - 1], p) : 0), 0) / 1000;
  const nameKm = new Map<string, number>();
  for (const r of wide) if (r.name) nameKm.set(baseName(r.name), (nameKm.get(baseName(r.name)) ?? 0) + kmOf(r.coords));
  const owner = current?.analysis === a ? current : trip.find((t) => t.cur?.analysis === a)?.cur;
  if (!owner) return;
  const step = Math.max(1, Math.floor(line.length / 400));
  const coarse = line.filter((_, i) => i % step === 0);
  const near = (p: LngLat, m: number) => coarse.some((q) => haversine(p, q) < m);
  // Name des analysierten Flusses: die Linie, die am meisten an der Strecke liegt
  const share = new Map<string, number>();
  for (const r of rivers) if (r.name) share.set(r.name, (share.get(r.name) ?? 0) + r.coords.filter((p) => near(p, 120)).length);
  const main = [...share.entries()].sort((x, y) => y[1] - x[1])[0]?.[0];
  // Eigene Strecke: Flussname aus OpenStreetMap übernehmen (Titel, Tour-Liste, Dateiname beim Export)
  if (main && (share.get(main) ?? 0) >= 3) setRiverName(owner, main);
  // ohne Kacheln (OpenFreeMap nicht erreichbar): Name über Nominatim an der Streckenmitte
  else if (!raw.length) void riverNameFromNominatim(owner, line[Math.floor(line.length / 2)]);
  if (id !== runId || current !== owner) return;
  src("tribs").setData({ type: "FeatureCollection", features: tribFeatures(line, rivers, main, near, nameKm) });
}

/** Zuflüsse (benannt oder ohne Namen), die die Strecke berühren (≤ 500 m), als Kartenlinien mit Mündungspunkt */
/** Nur paddelbare Zuflüsse (Nutzer 30.11.2026): **benannt** und insgesamt ≥ 10 km lang (Beispiele: Koritnica, Trollåga,
 *  Hahnenbach); unbenannte Gewässer nie. Länge = größerer Wert aus dem Streckenausschnitt und dem weiten Ausschnitt. */
export const TRIB_MIN_KM = 10;

/** Namensvarianten zusammenfassen: „Stallogropelva - Stálloråggejåhkå“ / „Nadiža / Natisone“ → erster Teil */
export const baseName = (n: string) => n.split(/\s+[-–\/]\s+|\s*\/\s*/)[0].trim();

export function tribFeatures(line: LngLat[], rivers: { name: string; kind?: string; coords: LngLat[] }[], main: string | undefined, near: (p: LngLat, m: number) => boolean, nameKm = new Map<string, number>()): GeoJSON.Feature[] {
  const byName = new Map<string, LngLat[][]>();
  const lenKm = (l: LngLat[]) => l.reduce((a, p, i) => (i ? a + haversine(l[i - 1], p) : 0), 0) / 1000;
  const label = new Map<string, string>();
  for (const r of rivers) {
    if (!r.name || (main && baseName(r.name) === baseName(main))) continue;
    // Nebenarme/Ufer-Linien entlang der Strecke sind keine Zuflüsse
    if (r.coords.filter((p) => near(p, 80)).length > r.coords.length * 0.5) continue;
    const key = baseName(r.name);
    byName.set(key, [...(byName.get(key) ?? []), r.coords]);
    if ((label.get(key)?.length ?? 0) < r.name.length) label.set(key, r.name); // ausführlichster Name zur Anzeige
  }
  for (const [n, parts] of [...byName]) if (Math.max(nameKm.get(n) ?? 0, parts.reduce((a, q) => a + lenKm(q), 0)) < TRIB_MIN_KM) byName.delete(n);
  const features: GeoJSON.Feature[] = [];
  for (const [name, parts] of byName) {
    // berührt die Strecke? (Mündung bzw. Zusammenfluss – auch über einen kurzen See/Mündungsbereich)
    let contact: LngLat | null = null, best = Infinity;
    for (const l of parts) for (const p of l) { const at = locateOnLine(line, p); if (at.offset < best) { best = at.offset; contact = at.point; } }
    if (!contact || best > TRIB_CONTACT_M) continue;
    for (const l of parts) features.push({ type: "Feature", properties: { name: label.get(name) ?? name, cx: contact[0], cy: contact[1] }, geometry: { type: "LineString", coordinates: l } });
  }
  return features;
}

export const TRIB_CONTACT_M = 500;

/** Klick auf einen Nebenfluss: Einstieg an der Klickstelle, Ausstieg an der Mündung → neuer Abschnitt der Tour */
export async function analyzeTrib(name: string, at: LngLat, contact: LngLat) {
  if (busy) return;
  pushUndo();
  resetAll();
  const id = runId;
  setBusy(true);
  setStatus(`${name}: tracing the river to the confluence …`);
  try {
    const sec = await traceSection(at, contact, id);
    if (id !== runId) return;
    setBusy(false);
    src("river").setData({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: sec.line } });
    setRouteEdit([sec.line[0], sec.line[sec.line.length - 1]], [sec.line], [true]);
    await runAnalysis(sec.line, name, sec.source, sec.note);
  } catch (e) {
    if (id !== runId || isCancel(e)) return;
    setBusy(false);
    setStatus(`${name}: ${(e as Error).message}`, true);
  }
}
