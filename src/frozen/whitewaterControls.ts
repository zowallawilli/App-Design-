// EINGEFROREN: Zustand und Bedienelemente der Schwallstellen-Erkennung (Regler, Lernen, Zurücksetzen, GitHub-Schlüssel) – nicht in der Oberfläche.

import { DEFAULT_PARAMS, SENSITIVITY_DEFAULT, SENSITIVITY_MAX, SENSITIVITY_MIN, type WhitewaterParams, type WwModel, gradeName, isPlanKind, modelUsable, trainGradeModels, tunedParams, typicalWidth } from "../whitewater";
import { loadModels, loadParams, saveLabels, saveModels, saveParams } from "../whitewaterStore";
import { $, current, setStatus, showResults, wwLabels } from "../main";
import { computeSpots, renderSensitivity, showLearnResult } from "./whitewaterUi";
import { featAt, renderLabels } from "../ui/ownPlaces";
import { ghToken, setGhToken } from "../githubUpload";

export let wwParams: WhitewaterParams = loadParams();

/** aus eigenen Markierungen gelerntes Modell (ersetzt die festen Schwellen, sobald genug Markierungen) */
export let wwModels: WwModel[] = loadModels();

/** „Schwälle anzeigen ab …“ (1 = alle, 2 = ab WW II …), nur in diesem Browser */
export const MINGRADE_KEY = "packraft.wwMinGrade";

export let wwMinGrade = (() => { try { const v = Number(localStorage.getItem(MINGRADE_KEY)); return v >= 1 && v <= 4 ? v : 1; } catch { return 1; } })();

/** Modell für die gewählte Stufe – nur wenn es nachweislich besser ist als die feste Schwelle */
export const activeModel = (): WwModel | null => wwModels.find((m) => (m.minGrade ?? 1) === wwMinGrade && modelUsable(m)) ?? null;

/** Empfindlichkeit der Schwallstellen-Suche (Regler 1–9, nur in diesem Browser) */
export const SENS_KEY = "packraft.wwSensitivity";

export let wwSensitivity = (() => { try { const v = Number(localStorage.getItem(SENS_KEY)); return v >= SENSITIVITY_MIN && v <= SENSITIVITY_MAX ? v : SENSITIVITY_DEFAULT; } catch { return SENSITIVITY_DEFAULT; } })();

/** wirksame Schwellen: gelernte/Standard-Schwelle × Regler × Flussbreite */
export const effParams = (): WhitewaterParams => tunedParams(wwParams, wwSensitivity, current?.ww?.bins ? typicalWidth(current.ww.bins) : null);

/** Bedienelemente der (eingefrorenen) Schwallstellen-Erkennung verdrahten – Aufruf einmal beim Start aus main.ts */
export function initWhitewaterControls() {
  $<HTMLSelectElement>("ww-mingrade").value = String(wwMinGrade);
  $("ww-mingrade").addEventListener("change", (e) => {
    wwMinGrade = Number((e.target as HTMLSelectElement).value);
    try { localStorage.setItem(MINGRADE_KEY, String(wwMinGrade)); } catch { /* privater Modus */ }
    if (current?.ww?.bins) { current.ww.spots = computeSpots(); showResults(); }
    else renderLabels();
  });
  $("ww-sens").addEventListener("input", (e) => {
    wwSensitivity = Number((e.target as HTMLInputElement).value);
    try { localStorage.setItem(SENS_KEY, String(wwSensitivity)); } catch { /* privater Modus */ }
    if (current?.ww?.bins) { current.ww.spots = computeSpots(); showResults(); }
    renderSensitivity();
  });
  renderSensitivity();
  $("ww-learn").addEventListener("click", () => {
    // Merkmale für Markierungen der aktuellen Strecke nachtragen (falls beim Markieren noch keine Analyse lief)
    for (const l of wwLabels) if (!l.feat && !isPlanKind(l.kind)) Object.assign(l, featAt(l.p));
    saveLabels(wwLabels);
    const withF = wwLabels.filter((l) => l.feat);
    const res = trainGradeModels(wwLabels);
    wwModels = res.map((r) => r.model).filter((m): m is WwModel => !!m);
    saveModels(wwModels);
    if (current?.ww?.bins) { current.ww.spots = computeSpots(); showResults(); }
    else renderLabels();
    const graded = withF.filter((l) => l.schwall && l.grade).length, ungraded = withF.filter((l) => l.schwall && !l.grade).length;
    const rows = res.map((r) => {
      const m = r.model;
      const head = `<b>${gradeName(r.k)}</b>: ${r.pos} ${r.k === 1 ? "Schwall" : "ab diesem Grad"} / ${r.neg} ${r.k === 1 ? "kein Schwall" : "darunter oder kein Schwall"}`;
      if (!m) return `${head} – zu wenige (je 5 nötig), feste Schwelle`;
      return `${head} – Modell ${Math.round(m.acc * 100)} %, feste Schwelle ${Math.round((m.accFixed ?? 0) * 100)} % → ${modelUsable(m) ? "<b>Modell wird verwendet</b>" : "feste Schwelle bleibt"}`;
    });
    const ok = wwModels.some((m) => modelUsable(m));
    showLearnResult(
      `${ok ? "✓" : "✗"} Verarbeitet: ${withF.length} von ${wwLabels.length} Markierungen mit Luftbild-Merkmalen (${graded} Schwälle mit Grad, ${ungraded} ohne Grad – zählen nur bei „alle Schwälle“).<br>` +
        rows.join("<br>") +
        (wwLabels.length > withF.length ? `<br>${wwLabels.length - withF.length} Markierungen noch ohne Merkmale – die zugehörige Strecke auswerten und erneut lernen.` : "") +
        `<br>Tipp: kleine, unwichtige Schwälle als „Stromschnelle WW I“ markieren statt „kein Schwall“ – dann lernt die App die Stärke.`,
      ok,
    );
    setStatus(ok ? "Modell(e) gelernt – Details unter den Schwallstellen." : "Gelernt, aber noch kein Modell besser als die feste Schwelle – Details unter den Schwallstellen.", !ok);
  });
  $("ww-reset").addEventListener("click", () => {
    wwParams = { ...DEFAULT_PARAMS };
    saveParams(wwParams);
    wwModels = [];
    saveModels(wwModels);
    if (current?.ww?.bins) current.ww.spots = computeSpots();
    if (current) showResults();
    else renderLabels();
  });
  $<HTMLInputElement>("gh-token").value = ghToken();
  $("gh-token").addEventListener("change", () => setGhToken($<HTMLInputElement>("gh-token").value));
}

/** Gelernte Schwelle/Modelle aus einer importierten Datei übernehmen (Import „Stellen laden“) */
export function setWwLearned(params: WhitewaterParams | null | undefined, models: WwModel[]) {
  if (params) { wwParams = params; saveParams(wwParams); }
  if (models.length) { wwModels = models; saveModels(wwModels); }
}
