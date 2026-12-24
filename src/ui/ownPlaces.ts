// Eigene Stellen (Planungswerkzeug, weltweit): Marker, Liste, Auswahlfenster, Verschieben

import { isNarrow } from "./mobile";
import { type WhitewaterLabel, isHazardKind, labelText, isPlanKind, gradeName, type LabelKind, type Grade, imageUsable, binFeat, LABEL_KINDS, GRADES, type WhitewaterSpot } from "../whitewater";
import { icon, KIND_ICON } from "../icons";
import { locateOnLine, type LngLat, haversine } from "../geo";
import maplibregl from "maplibre-gl";
import { chart } from "./chart";
import { kmTxt } from "./places";
import { type PlaceOut } from "../export";
import { OSM_KIND, osmPlaceText } from "../osmPlaces";
import { saveHidden, saveLabels } from "../whitewaterStore";
import { computeSpots } from "../frozen/whitewaterUi";
import { $, current, escapeHtml, fmtDate, labelPopup, map, markDragEnd, mode, pushUndo, setLabelPopup, setMovingLabel, setStatus, showResults, src, wwAuto, wwHidden, wwLabels } from "../main";
import { activeModel, effParams, wwMinGrade, wwSensitivity } from "../frozen/whitewaterControls";

// ---------- Eigene Stellen (Planungswerkzeug, weltweit) ----------
/** eigene Stellen gelten bis zu diesem Abstand als Teil der Strecke (Lager, Zugänge liegen am Ufer) bzw. als Gefahrenstelle */

export let ownMarkers: maplibregl.Marker[] = [];
export const OWN_ROUTE_OFF = 500, OWN_HAZARD_OFF = 100;

export const OWN_COLOR = (l: WhitewaterLabel) =>
  isHazardKind(l.kind) ? "#d62828" : l.schwall ? "#0077b6"
    : ({ umtragen: "#6d597a", zugang: "#2a9d8f", lager: "#606c38", notiz: "#5c677d" } as Record<string, string>)[l.kind ?? ""] ?? "#8d99ae";

/** Symbol statt Buchstabe (sprachunabhängig); Grad als kleines Schild */
export const OWN_ICON = (l: WhitewaterLabel, size = 14) =>
  icon(KIND_ICON[l.kind ?? (l.schwall ? "schwall" : "sonstiges")] ?? "notiz", size) + (l.grade && isGraded(l.kind ?? (l.schwall ? "schwall" : undefined)) ? `<span class="badge">${l.grade}</span>` : "");

export const OWN_SYM: Record<string, string> = { gefahr: "Danger Area", holz: "Danger Area", umtragen: "Trail Head", zugang: "Boat Ramp", lager: "Campground", notiz: "Flag, Blue" };

/** angezeigte eigene Stellen an der aktuellen Strecke (mit Stationierung), flussabwärts sortiert */
export function ownOnRoute(maxOff = OWN_ROUTE_OFF): { l: WhitewaterLabel; at: { d: number; offset: number } }[] {
  if (!current) return [];
  const line = current.analysis.profile.map((q) => q.p);
  return wwLabels
    .filter((l) => l.show)
    .map((l) => ({ l, at: locateOnLine(line, l.p) }))
    .filter((x) => x.at.offset <= maxOff)
    .sort((x, y) => x.at.d - y.at.d);
}

/** Symbole aller angezeigten eigenen Stellen – unabhängig von einer Analyse, überall auf der Welt */
export function renderOwnMarkers() {
  ownMarkers.forEach((m) => m.remove());
  ownMarkers = [];
  for (const l of wwLabels) {
    if (!l.show) continue;
    const el = document.createElement("button");
    el.className = "own-marker";
    el.style.background = OWN_COLOR(l);
    el.innerHTML = OWN_ICON(l);
    el.setAttribute("aria-label", `Eigene Stelle: ${labelText(l)}`);
    el.title = `Eigene Stelle: ${labelText(l)}${l.note ? ` – ${l.note}` : ""} (anklicken = bearbeiten)`;
    const mk = new maplibregl.Marker({ element: el, draggable: mode === "ww-label" }).setLngLat(l.p).addTo(map);
    let dragged = false;
    el.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (dragged) { dragged = false; return; }
      addLabelAt(l.p, { edit: l });
    });
    mk.on("dragstart", () => { dragged = true; labelPopup?.remove(); });
    mk.on("dragend", () => {
      markDragEnd();
      const i = wwLabels.indexOf(l);
      if (i < 0) return;
      pushUndo();
      const to: LngLat = [mk.getLngLat().lng, mk.getLngLat().lat];
      wwLabels[i] = { ...l, p: to, feat: undefined, src: undefined, ...(isPlanKind(l.kind) ? {} : featAt(to)) };
      afterLabelChange();
      addLabelAt(to, { edit: wwLabels[i] });
    });
    ownMarkers.push(mk);
  }
}

/** Liste aller eigenen Stellen in der linken Leiste (auch ohne Analyse): an der Strecke mit km, sonst „abseits“; ✕ löscht */
export function renderOwnList() {
  const list = $("own-list");
  const on = ownOnRoute();
  const shown = wwLabels.filter((l) => l.show);
  $("own-panel").hidden = shown.length === 0;
  const rest = shown.filter((l) => !on.some((x) => x.l === l));
  list.innerHTML = "";
  const item = (l: WhitewaterLabel, where: string, d?: number) => {
    const li = document.createElement("li");
    const b = document.createElement("button");
    b.className = "ghost";
    b.innerHTML = `<span class="id ww-id" style="background:${OWN_COLOR(l)};font-size:9px;color:#fff">${OWN_ICON(l)}</span><span>${labelText(l)}${where ? ` · ${where}` : ""}</span>` +
      `<span class="meta">${l.note ? escapeHtml(l.note) : "eigene Stelle"}</span>`;
    b.addEventListener("click", () => { map.flyTo({ center: l.p, zoom: Math.max(map.getZoom(), 15), duration: 900 }); if (d !== undefined) chart?.highlight(d); });
    const del = document.createElement("button");
    del.className = "ghost own-del";
    del.title = "Diese Stelle löschen (rückgängig mit ↶)";
    del.textContent = "✕";
    del.addEventListener("click", () => {
      const i = wwLabels.indexOf(l);
      if (i < 0) return;
      pushUndo();
      wwLabels.splice(i, 1);
      afterLabelChange();
    });
    li.append(b, del);
    list.appendChild(li);
  };
  on.forEach((x) => item(x.l, kmTxt(x.at.d), x.at.d));
  rest.forEach((l) => item(l, current ? "abseits der Strecke" : ""));
  $("own-info").textContent = `${shown.length} eigene Stelle${shown.length === 1 ? "" : "n"}${current ? `, ${on.length} an dieser Strecke` : ""}. Gespeichert in diesem Browser – zur Sicherung „Stellen sichern“.`;
}

/** eigene (ohne die als Gefahrenstelle exportierten) und OSM-Stellen als Wegpunkte */
export function exportPlaces(): PlaceOut[] {
  if (!current) return [];
  const own: PlaceOut[] = ownOnRoute()
    .filter((x) => !(isHazardKind(x.l.kind) && x.at.offset <= OWN_HAZARD_OFF))
    .map((x) => ({
      d: x.at.d, center: x.l.p, title: `${labelText(x.l)} ${kmTxt(x.at.d)}`,
      text: `Eigene Stelle: ${labelText(x.l)}${x.l.note ? ` – ${x.l.note}` : ""}`,
      sym: OWN_SYM[x.l.kind ?? ""] ?? "Caution", type: "Eigene Stelle", source: "eigene", kind: x.l.kind ?? (x.l.schwall ? "schwall" : "sonstiges"),
    }));
  const osm: PlaceOut[] = (current.osm?.places ?? []).map((o) => ({
    d: o.d, center: o.p, title: `${OSM_KIND[o.kind].text}${o.grade ? ` WW ${o.grade}` : ""} ${kmTxt(o.d)} (OSM)`,
    text: `${osmPlaceText(o)} – aus OpenStreetMap, nicht geprüft${o.note ? ` (${o.note})` : ""}. Vor Ort prüfen.`,
    sym: OSM_KIND[o.kind].sym, type: "OSM, nicht geprüft", source: "osm", kind: o.kind,
  }));
  return [...own, ...osm].sort((x, y) => x.d - y.d);
}

/** Wellensymbol (bewusst ohne Nummer/Stufe – keine Schwierigkeitsangabe) */
export const WAVE_SVG = (color = "#fff", size = 16) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2.6" stroke-linecap="round" aria-hidden="true">` +
  `<path d="M2 9c2.5-3 5-3 7.5 0s5 3 7.5 0 3.5-2 5-1"/><path d="M2 16c2.5-3 5-3 7.5 0s5 3 7.5 0 3.5-2 5-1"/></svg>`;

/** eigene Markierungen, die höchstens 60 m neben der aktuellen Flusslinie liegen, mit Stationierung */
export function labelsOnLine(): { label: WhitewaterLabel; d: number; p: LngLat }[] {
  if (!current) return [];
  const line = current.analysis.profile.map((q) => q.p);
  return wwLabels.map((label) => ({ label, at: locateOnLine(line, label.p) })).filter((x) => x.at.offset < 60).map((x) => ({ label: x.label, d: x.at.d, p: x.label.p }));
}

// --- eigene Markierungen ---
export function renderLabels() {
  src("ww-labels").setData({
    type: "FeatureCollection",
    features: wwLabels.flatMap((l, i) => (l.show ? [] : [{ type: "Feature" as const, properties: { i, schwall: l.schwall, gefahr: l.kind === "gefahr", show: false, text: l.schwall ? (l.grade ?? "") : "✕" }, geometry: { type: "Point" as const, coordinates: l.p } }])),
  });
  const learn = wwLabels.filter((l) => !isPlanKind(l.kind));
  const pos = learn.filter((l) => l.schwall).length, withF = learn.filter((l) => l.feat).length, shown = learn.filter((l) => l.show).length;
  $("ww-learn-info").textContent =
    `${learn.length} eigene Markierung${learn.length === 1 ? "" : "en"} (${pos} Schwall, ${learn.length - pos} kein Schwall; ${withF} mit Luftbild-Merkmalen; ${shown} auch in der Karte angezeigt, übrige nur zum Lernen) · ` +
    (activeModel()
      ? `Erkennung „${gradeName(wwMinGrade)}“ mit gelerntem Modell (${activeModel()!.pos + activeModel()!.neg} Markierungen, Trefferquote ${Math.round(activeModel()!.acc * 100)} % statt ${Math.round((activeModel()!.accFixed ?? 0) * 100)} % mit fester Schwelle, ${fmtDate(activeModel()!.date)}), Empfindlichkeit ${wwSensitivity}. `
      : wwMinGrade > 1 ? `Für „${gradeName(wwMinGrade)}“ gibt es noch kein brauchbares Modell – angezeigt werden alle erkannten Schwälle (feste Schwelle ${effParams().spotDensity.toFixed(1).replace(".", ",")} m²/m). `
      : `Feste Schwelle ${effParams().spotDensity.toFixed(1).replace(".", ",")} m² Weißwasser je Flussmeter (Empfindlichkeit ${wwSensitivity}, Flussbreite); ein gelerntes Modell ersetzt sie erst, wenn es nachweislich besser trifft. `) +
    `Markierungen nur zum Lernen sind nur im Modus „Eigene Stellen“ als Punkte sichtbar; die mit Häkchen „anzeigen“ erscheinen als eigene Stelle bzw. blenden Erkennungen aus. Gespeichert nur in diesem Browser – zur Sicherung exportieren.`;
}

/** Grad gibt es nur bei Stromschnelle und Walze (Wehr, Gefahrenstelle: ohne Grad) */
export const isGraded = (k?: LabelKind) => k === "schwall" || k === "walze";

/** Fenster ganz in den Kartenausschnitt holen (unten liegt das Höhenprofil, oben die Kopfleiste) */
export function keepPopupVisible(p: maplibregl.Popup) {
  requestAnimationFrame(() => {
    const el = p.getElement();
    if (!el) return;
    // Handy: Fenster liegt als Blatt am unteren Bildschirmrand (CSS .sheet) → Stelle selbst darüber sichtbar halten
    if (el.classList.contains("sheet") && isNarrow()) {
      const m = map.getContainer().getBoundingClientRect();
      const q = map.project(p.getLngLat());
      const y = m.top + q.y, limit = el.getBoundingClientRect().top - 40, top = Math.max(0, m.top) + 70;
      const target = limit > top ? (top + limit) / 2 : top;
      if (y > limit || y < top) map.panBy([0, y - target], { duration: 300 });
      return;
    }
    const r = el.getBoundingClientRect(), m = map.getContainer().getBoundingClientRect();
    const top = m.top + 60, bottom = m.bottom - 10;
    const dy = r.bottom > bottom ? r.bottom - bottom : r.top < top ? r.top - top : 0;
    if (dy) map.panBy([0, dy], { duration: 300 });
  });
}

/** verschobene Stelle übernehmen */
export function moveLabelTo(l: WhitewaterLabel, to: LngLat) {
  const i = wwLabels.indexOf(l);
  setMovingLabel(null);
  map.getCanvas().style.cursor = mode === "idle" ? "" : "crosshair";
  if (i < 0) return;
  pushUndo();
  wwLabels[i] = { ...l, p: to, feat: undefined, src: undefined, ...(isPlanKind(l.kind) ? {} : featAt(to)) };
  afterLabelChange();
  setStatus("Stelle verschoben.");
}

/** zuletzt gewählter Schwierigkeitsgrad bleibt für die nächste Markierung vorausgewählt */
export let lastGrade: Grade | undefined;

/** Bildmerkmale an einer Stelle der aktuellen Analyse (für das lernende Modell) */
export function featAt(p: LngLat) {
  const ww = current?.ww;
  if (!current || ww?.status !== "done" || !ww.bins || !imageUsable(ww.bins)) return {};
  const at = locateOnLine(current.analysis.profile.map((q) => q.p), p);
  if (at.offset > 60) return {};
  return { src: ww.source?.id, feat: binFeat(ww.bins, at.d) ?? undefined };
}

export function addLabelAt(p: LngLat, opts: { detected?: boolean; edit?: WhitewaterLabel } = {}) {
  const auto = wwAuto();
  // vorhandene Stelle in der Nähe → bearbeiten statt doppelt anlegen (ohne Erkennung nur angezeigte eigene Stellen)
  const near = opts.edit
    ? wwLabels.indexOf(opts.edit)
    : wwLabels.findIndex((l) => (auto || l.show) && haversine(l.p, p) < 12 * 2 ** (17 - Math.min(17, map.getZoom())));
  const old = near >= 0 ? wwLabels[near] : undefined;
  const at = old ? old.p : p;
  let grade = old?.grade ?? lastGrade;
  labelPopup?.remove();
  const box = document.createElement("div");
  box.className = "ww-popup";
  const btn = (k: (typeof LABEL_KINDS)[number]) =>
    `<button data-k="${k.id}" class="${k.schwall ? "" : "ghost"}${old?.kind === k.id ? " sel" : ""}" title="${k.text}">${icon(KIND_ICON[k.id], 14, "currentColor")} ${k.text}</button>`;
  const learnKinds = LABEL_KINDS.filter((k) => !k.schwall && !k.plan);
  box.innerHTML =
    `<b>${old ? `Markiert: ${labelText(old)} – ändern` : "Eigene Stelle: Was ist hier?"}</b>` +
    `<div class="lbl-sec">Wildwasser · Grad <span class="lbl-grades">${GRADES.map((g) => `<button data-g="${g}" class="g${grade === g ? " sel" : ""}">${g}</button>`).join("")}</span></div>` +
    `<div class="row wrap">${LABEL_KINDS.filter((k) => k.schwall && isGraded(k.id) && k.id !== "walze").map(btn).join("")}</div>` + // „Walze / Loch“ ausgeblendet (Nutzer 30.11.2026), alte Markierungen bleiben lesbar
    `<div class="lbl-sec">Planung <span class="hint">(ohne Grad)</span></div><div class="row wrap lbl-plan">${LABEL_KINDS.filter((k) => k.plan || (k.schwall && !isGraded(k.id))).map(btn).join("")}</div>` +
    (auto
      ? `<div class="lbl-sec">kein Schwall <span class="hint">(zum Lernen der Erkennung)</span></div><div class="row wrap">${learnKinds.map(btn).join("")}</div>` +
        `<label class="lbl-show"><input type="checkbox" class="lbl-show-cb"${!old || old.show ? " checked" : ""}> in der Karte anzeigen <span class="hint">(sonst nur zum Lernen)</span></label>`
      : "") +
    `<input class="lbl-note" maxlength="200" placeholder="Notiz (optional, Enter speichert)" value="${escapeHtml(old?.note ?? "")}">` +
    (old ? `<div class="row"><button data-move class="ghost move" title="Danach die neue Position in der Karte anklicken">Verschieben</button><button data-del class="ghost danger">Stelle löschen</button></div>` : "") +
    (opts.detected && !old ? `<div class="row"><button data-hide class="ghost danger" title="Erkannte Stelle aus der Karte entfernen (ohne Bewertung fürs Lernen)">Erkannte Stelle löschen</button></div><p class="hint" style="margin:4px 0 0">Verschieben: Symbol mit der Maus ziehen.</p>` : "");
  box.querySelectorAll<HTMLButtonElement>("button[data-g]").forEach((b) =>
    b.addEventListener("click", () => {
      grade = grade === b.dataset.g ? undefined : (b.dataset.g as Grade);
      lastGrade = grade;
      box.querySelectorAll<HTMLButtonElement>("button[data-g]").forEach((x) => x.classList.toggle("sel", x.dataset.g === grade));
    }),
  );
  const commit = (id: LabelKind) => {
    pushUndo();
    const k = LABEL_KINDS.find((x) => x.id === id)!;
    const note = box.querySelector<HTMLInputElement>(".lbl-note")!.value.trim() || undefined;
    const cb = box.querySelector<HTMLInputElement>(".lbl-show-cb");
    const keepFeat = old?.feat && !k.plan ? { src: old.src, feat: old.feat } : undefined;
    const label: WhitewaterLabel = {
      p: at, schwall: k.schwall, kind: k.id, grade: isGraded(k.id) ? grade : undefined, note,
      show: k.plan || !cb || cb.checked || undefined,
      date: new Date().toISOString().slice(0, 10), ...(k.plan ? {} : keepFeat ?? featAt(at)),
    };
    if (old) wwLabels[near] = label;
    else wwLabels.push(label);
    afterLabelChange();
    labelPopup?.remove();
  };
  box.querySelectorAll<HTMLButtonElement>("button[data-k]").forEach((b) => b.addEventListener("click", () => commit(b.dataset.k as LabelKind)));
  box.querySelector<HTMLInputElement>(".lbl-note")!.addEventListener("keydown", (e) => {
    if (e.key === "Enter") commit(old?.kind ?? (old?.schwall ? "schwall" : "notiz"));
  });
  box.querySelector("button[data-del]")?.addEventListener("click", () => {
    pushUndo();
    wwLabels.splice(near, 1);
    afterLabelChange();
    labelPopup?.remove();
  });
  box.querySelector("button[data-move]")?.addEventListener("click", () => {
    setMovingLabel(old ?? null);
    labelPopup?.remove();
    map.getCanvas().style.cursor = "crosshair";
    setStatus("Stelle verschieben: neue Position in der Karte anklicken (Esc bricht ab).");
  });
  box.querySelector("button[data-hide]")?.addEventListener("click", () => {
    pushUndo();
    wwHidden.push(at);
    saveHidden(wwHidden);
    afterLabelChange();
    labelPopup?.remove();
  });
  const lp = new maplibregl.Popup({ closeButton: true, closeOnClick: false, maxWidth: "300px", className: "sheet" }).setLngLat(at).setDOMContent(box).addTo(map);
  setLabelPopup(lp);
  keepPopupVisible(lp);
}

/** Markierungen ohne Bildmerkmale (ältere Version, oder vor der Analyse gesetzt) an der aktuellen Strecke ergänzen –
 *  bei jeder Auswertung automatisch, damit sie fürs Lernen zählen. */
export function fillLabelFeatures() {
  let n = 0;
  for (const l of wwLabels) {
    if (l.feat || isPlanKind(l.kind)) continue;
    const f = featAt(l.p);
    if (f.feat) { Object.assign(l, f); n++; }
  }
  if (n) saveLabels(wwLabels);
}

/** Stelle verschieben: eigene Markierung wandert mit; eine erkannte Stelle wird ausgeblendet und als eigene,
 *  angezeigte Markierung an der neuen Stelle übernommen (danach Auswahlfenster zum Anpassen). */
export function moveSpot(s: WhitewaterSpot, to: LngLat) {
  pushUndo();
  const i = s.own ? wwLabels.indexOf(s.own) : -1;
  if (i >= 0) {
    wwLabels[i] = { ...wwLabels[i], p: to, feat: undefined, src: undefined };
    Object.assign(wwLabels[i], featAt(to));
  } else {
    wwHidden.push(s.center);
    saveHidden(wwHidden);
    wwLabels.push({ p: to, schwall: true, kind: "schwall", grade: lastGrade, show: true, date: new Date().toISOString().slice(0, 10), ...featAt(to) });
  }
  afterLabelChange();
  addLabelAt(to);
}

export function afterLabelChange() {
  saveLabels(wwLabels);
  renderOwnMarkers();
  renderOwnList();
  if (current) {
    if (current.ww?.bins) current.ww.spots = computeSpots();
    showResults();
  } else renderLabels();
}
