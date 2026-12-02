// Favoriten-Liste und ☆/★ (Nutzer 02.12.2026)

import { type Favorite, loadFavorites, findFavorite, removeFavorite, addFavorite, saveFavorites, renameFavorite } from "../favorites";
import { placeName, sectionName } from "../osm";
import { $, active, busy, escapeHtml, fitLine, fmtKm, pushUndo, resetAll, runAnalysis, setMode, setRouteEditRaw, setStatus, src, trip, type FavSrc, type TourItem } from "../main";
import { renderTour } from "./tour";

/** Favoriten (früh deklariert: renderTour greift beim Start darauf zu) */
export let favs: Favorite[] = loadFavorites();

/** Daten eines Flussabschnitts der Tour für die Favoriten */
export function favSource(t: TourItem | undefined): FavSrc | null {
  const sec = t?.last;
  if (!t || t.kind !== "fluss" || !sec) return null;
  return { name: t.cur?.name ?? sec.name, line: sec.line, edit: t.edit ?? null, source: sec.source, literature: sec.literature };
}

export function toggleFavorite(f: FavSrc) {
  const old = findFavorite(favs, f.line);
  favs = old ? removeFavorite(favs, old.id) : addFavorite(favs, { name: f.name, line: f.line, edit: f.edit, source: f.source, literature: f.literature });
  if (!saveFavorites(favs)) setStatus("Favoriten konnten im Browser nicht gespeichert werden (privater Modus/Speicher voll).", true);
  else setStatus(old ? `„${f.name}“ aus den Favoriten entfernt.` : `„${f.name}“ zu den Favoriten hinzugefügt.`);
  renderFavs();
  renderTour();
  // eindeutiger Name: Ein- und Ausstiegsort dazu (Referenznamen mit „·“ haben sie schon)
  if (!old && !f.name.includes(" · ")) void nameFromPlaces(f);
}

export async function nameFromPlaces(f: FavSrc) {
  try {
    const from = await placeName(f.line[0]);
    const to = await placeName(f.line[f.line.length - 1]);
    const fav = findFavorite(favs, f.line);
    const name = sectionName(f.name, from, to);
    if (!fav || name === fav.name) return;
    favs = renameFavorite(favs, fav.id, name, false);
    saveFavorites(favs);
    renderFavs();
  } catch { /* ohne Ortsnamen bleibt der Flussname */ }
}

export function updateFavToggle() {
  const btn = $<HTMLButtonElement>("fav-toggle");
  const f = active >= 0 ? favSource(trip[active]) : null;
  btn.hidden = !f;
  const on = !!f && !!findFavorite(favs, f.line);
  btn.classList.toggle("on", on);
  btn.textContent = on ? "★" : "☆";
  btn.title = on ? "Aus den Favoriten entfernen" : "Zu den Favoriten hinzufügen";
}

export function renderFavs() {
  const list = $("fav-list");
  list.innerHTML = "";
  if (!favs.length) {
    list.innerHTML = `<li class="hint">Noch keine Favoriten – analysierten Abschnitt mit ☆ hinzufügen.</li>`;
  }
  for (const f of favs) {
    const li = document.createElement("li");
    const b = document.createElement("button");
    b.className = "ghost fav-load";
    b.title = "Abschnitt neu analysieren und an die Tour anhängen";
    b.innerHTML = `<b>${escapeHtml(f.name)}</b><span class="meta">${fmtKm(f.lengthM)}${f.literature ? ` · ${escapeHtml(f.literature)}` : ""} · ▶ analysieren</span>`;
    b.addEventListener("click", () => void loadFavorite(f));
    const ren = document.createElement("button");
    ren.className = "ghost fav-ren";
    ren.title = "Umbenennen";
    ren.textContent = "✎";
    ren.addEventListener("click", () => {
      const n = prompt("Name des Favoriten:", f.name);
      if (n === null || !n.trim()) return;
      favs = renameFavorite(favs, f.id, n);
      saveFavorites(favs);
      renderFavs();
    });
    const del = document.createElement("button");
    del.className = "ghost fav-del";
    del.title = "Aus den Favoriten löschen";
    del.textContent = "✕";
    del.addEventListener("click", () => {
      if (!confirm(`„${f.name}“ aus den Favoriten löschen?`)) return;
      favs = removeFavorite(favs, f.id);
      saveFavorites(favs);
      renderFavs();
      renderTour();
    });
    li.append(b, ren, del);
    list.appendChild(li);
  }
  updateFavToggle();
}

/** Favorit abrufen: neu analysieren (aktueller Pegel, Luftbild) und als weiteren Abschnitt an die Tour hängen */
export async function loadFavorite(f: Favorite) {
  if (busy) return;
  pushUndo();
  resetAll();
  setMode("idle");
  setRouteEditRaw(f.edit ? { kind: "fluss", anchors: f.edit.anchors, parts: f.edit.parts, traced: f.edit.traced } : null);
  src("river").setData({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: f.line } });
  fitLine(f.line);
  await runAnalysis(f.line, f.name, f.source, "", f.literature);
}
