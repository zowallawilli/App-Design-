// Favoriten-Liste und ☆/★ (Nutzer 02.12.2026)

import { type Favorite, loadFavorites, findFavorite, removeFavorite, addFavorite, saveFavorites, renameFavorite } from "../favorites";
import { placeName, sectionName } from "../osm";
import { $, active, busy, escapeHtml, fitLine, fmtKm, pushUndo, resetAll, runAnalysis, setMode, setRouteEditRaw, setStatus, src, trip, type FavSrc, type TourItem } from "../main";
import { renderTour } from "./tour";
import { askConfirm, askText } from "./dialog";
import { uiIcon } from "../icons";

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
  if (!saveFavorites(favs)) setStatus("Favourites could not be saved in the browser (private mode / storage full).", true);
  else setStatus(old ? `“${f.name}” removed from favourites.` : `“${f.name}” added to favourites.`);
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
  btn.setAttribute("aria-pressed", String(on));
  btn.innerHTML = uiIcon("star", on ? "full" : "");
  btn.title = on ? "Remove from favourites" : "Add to favourites";
}

/** Aufklappmenü der Favoriten öffnen/schließen */
export function setFavMenu(open: boolean) {
  $("fav-list").hidden = !open;
  $("fav-open").setAttribute("aria-expanded", String(open));
  $("fav-menu").classList.toggle("open", open);
}

/** Verdrahtung des Menüs (aus main aufgerufen, keine Top-Level-Seiteneffekte) */
export function initFavMenu() {
  $("fav-open").addEventListener("click", () => setFavMenu($("fav-list").hidden));
  // Klick außerhalb oder Esc schließt
  document.addEventListener("pointerdown", (e) => {
    const t = e.target as Element;
    if (!$("fav-menu").contains(t) && !t.closest?.("dialog")) setFavMenu(false); // Rückfrage „löschen?“ lässt das Menü offen
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("fav-list").hidden) setFavMenu(false); });
}

export function renderFavs() {
  const list = $("fav-list");
  list.innerHTML = "";
  $("fav-count").textContent = favs.length ? String(favs.length) : "";
  $("fav-open").title = favs.length ? `${favs.length} favourite${favs.length === 1 ? "" : "s"} – click to choose` : "No favourites yet – add an analysed section with the star";
  if (!favs.length) {
    list.innerHTML = `<li class="hint">No favourites yet – add an analysed section with ${uiIcon("star")}</li>`;
  }
  for (const f of favs) {
    const li = document.createElement("li");
    const b = document.createElement("button");
    b.className = "ghost fav-load";
    b.title = "Re-analyse the section and append it to the trip";
    b.innerHTML = `<b>${escapeHtml(f.name)}</b><span class="meta">${fmtKm(f.lengthM)}${f.literature ? ` · ${escapeHtml(f.literature)}` : ""} · analyse again</span>`;
    b.addEventListener("click", () => { setFavMenu(false); void loadFavorite(f); });
    const ren = document.createElement("button");
    ren.className = "ghost fav-ren icon-btn";
    ren.title = "Rename";
    ren.innerHTML = uiIcon("edit");
    ren.setAttribute("aria-label", "Rename");
    ren.addEventListener("click", async () => {
      const n = await askText("Favourite name:", f.name);
      if (n === null || !n.trim()) return;
      favs = renameFavorite(favs, f.id, n);
      saveFavorites(favs);
      renderFavs();
    });
    const del = document.createElement("button");
    del.className = "ghost fav-del icon-btn";
    del.title = "Delete from favourites";
    del.innerHTML = uiIcon("close");
    del.setAttribute("aria-label", "Delete from favourites");
    del.addEventListener("click", async () => {
      if (!(await askConfirm(`Delete “${f.name}” from favourites?`, "Delete", true))) return;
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
