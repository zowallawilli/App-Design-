// Tour als Link teilen (Nutzer 02.12.2026): ganze Tour + eigene Stellen + Checklisten stecken komprimiert im Link.
// Wer den Link öffnet, wird gefragt, ob die Tour übernommen werden soll (ersetzt die eigene, rückgängig mit ↶).

import { decodeShare, encodeShare, LINK_PREFIX, MAX_LINK_CHARS, shareCodeFrom } from "../shareLink";
import { mergeLabels, saveLabels } from "../whitewaterStore";
import type { WhitewaterLabel } from "../whitewater";
import { $, pushUndo, resetAll, setStatus, setWwLabels, trip, wwLabels } from "../main";
import { restoreTrip, tripData, type SavedTrip } from "./tour";
import { afterLabelChange } from "./ownPlaces";
import { askConfirm } from "./dialog";

interface SharePayload {
  v: 1;
  trip: SavedTrip;
  /** eigene Stellen, die angezeigt werden (ohne Lern-Merkmale) */
  labels: Pick<WhitewaterLabel, "p" | "schwall" | "kind" | "grade" | "note" | "date" | "show">[];
}

const r5 = (v: number) => Math.round(v * 1e5) / 1e5;

/** Link der aktuellen Tour; `null`, wenn es nichts zu teilen gibt */
export async function tourLink(): Promise<string | null> {
  if (!trip.length && !wwLabels.some((l) => l.show)) return null;
  const payload: SharePayload = {
    v: 1,
    trip: tripData(true), // Linien ausgedünnt (≤ 3 m Abweichung) – hält den Link kurz
    labels: wwLabels.filter((l) => l.show).map((l) => ({ p: [r5(l.p[0]), r5(l.p[1])], schwall: l.schwall, kind: l.kind, grade: l.grade, note: l.note, date: l.date, show: true })),
  };
  return `${location.origin}${location.pathname}${LINK_PREFIX}${await encodeShare(payload)}`;
}

export function initShare() {
  $("exp-link").addEventListener("click", async () => {
    const url = await tourLink();
    const out = $<HTMLInputElement>("share-link-out");
    if (!url) return setStatus("Nothing to share yet – analyse a section or add spots first.", true);
    out.value = url;
    out.hidden = false;
    out.select();
    if (url.length > MAX_LINK_CHARS) {
      setStatus(`The trip link is very long (${Math.round(url.length / 1000)},000 characters) – some messengers truncate it. Safer: share the GPX.`, true);
      return;
    }
    let how = "";
    try {
      if (navigator.share && matchMedia("(pointer: coarse)").matches) { await navigator.share({ title: "Packraft trip", url }); how = "shared"; }
      else { await navigator.clipboard.writeText(url); how = "copied to the clipboard"; }
    } catch { how = ""; }
    setStatus(`Trip link ${how || "created – select and copy it below"} (${trip.length} section${trip.length === 1 ? "" : "s"}, ${url.length.toLocaleString("en")} characters). Anyone who opens it sees this trip with your spots.`);
  });
}

/** Beim Start: Tour aus dem Link übernehmen (mit Rückfrage). Liefert true, wenn ein Link verarbeitet wurde. */
export async function openSharedTour(): Promise<boolean> {
  const code = shareCodeFrom(location.hash);
  if (!code) return false;
  history.replaceState(null, "", location.pathname + location.search); // Link nicht beim Neuladen erneut auswerten
  let data: SharePayload;
  try {
    data = await decodeShare<SharePayload>(code);
    if (data?.v !== 1 || !Array.isArray(data.trip?.items)) throw new Error("unknown format");
  } catch (e) {
    setStatus(`The trip link could not be read (${(e as Error).message}) – copied incompletely?`, true);
    return false;
  }
  const n = data.trip.items.length, nl = data.labels?.length ?? 0;
  const ok = await askConfirm(`Open the shared trip? (${n} section${n === 1 ? "" : "s"}${nl ? `, ${nl} spots` : ""})\nYour current trip will be replaced – can be undone with ↶.`, "Open trip");
  if (!ok) return false;
  pushUndo();
  resetAll(true);
  if (nl) {
    setWwLabels(mergeLabels(wwLabels, data.labels as WhitewaterLabel[]));
    saveLabels(wwLabels);
    afterLabelChange();
  }
  await restoreTrip(data.trip, "Shared trip opened");
  return true;
}
