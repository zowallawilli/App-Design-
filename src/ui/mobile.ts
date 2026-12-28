// Handy-Werkzeugleiste (≤ 760 px, Nutzer 02.12.2026): spiegelt die Knöpfe der Seitenleiste (an/aus, gesperrt)
// und zeigt die Anleitung zum aktiven Werkzeug bzw. die letzte Meldung direkt unter der Karte.
// Nutzer 24.12.2026 (Handy-Prüfung): Kurzergebnis in der Leiste, Fadenkreuz + „Set here“ für genaues Setzen,
// Menü „⋯“ (Favoriten, GPX, Link, Bericht, Zeltplatz-Filter, Zurücksetzen), Texte „Tap“ statt „Click“.

import type maplibregl from "maplibre-gl";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

/** schmaler Bildschirm (Handy-Layout) */
export const isNarrow = () => window.matchMedia("(max-width: 760px)").matches;

/** Werkzeug-Modi, in denen ein Punkt in die Karte gesetzt wird (Fadenkreuz sinnvoll) */
const POINT_MODES = new Set(["route-in", "route-out", "hike-a", "hike-b", "draw", "ww-label"]);

/** Anleitung für Finger statt Maus: „Klicke“ → „Tippe“, Tastatur-Hinweise (Esc, Strg+Z, Doppelklick) weglassen */
export function touchText(t: string): string {
  return t
    .split(/(?<=[.!])\s+/)
    .filter((s) => !/\bEsc\b|Ctrl|⌘/.test(s))
    .join(" ")
    .replace(/Double-click or “(Done|Finish measurement)”/g, "“$1”")
    .replace(/\bclick (?:into|on) the map\b/g, "tap the map")
    .replace(/\bClick\b/g, "Tap")
    .replace(/\bclick\b/g, "tap")
    .trim();
}

/** Kurzergebnis aus der Kennzahlen-Liste (#stats): Fluss · Länge · Ø Gefälle · steilster Abschnitt */
export function summaryText(title: string, stats: [string, string][], warn: boolean): string {
  const v = (k: string) => stats.find(([a]) => a === k)?.[1];
  const steep = v("Steepest segment")?.split(" · ")[0];
  const parts = [title, v("Length"), v("Avg. gradient") && `avg. ${v("Avg. gradient")}`, steep && `max ${steep}`].filter(Boolean);
  return (warn ? "⚠ " : "") + parts.join(" · ");
}

export function initMobileBar(getMode: () => string, map: maplibregl.Map) {
  const bar = $("mobile-bar");
  const pairs: [HTMLButtonElement, HTMLButtonElement][] = [];
  const more = $("mobile-more"), moreBtn = $<HTMLButtonElement>("mobile-more-btn");
  const closeMore = () => { more.hidden = true; moreBtn.setAttribute("aria-expanded", "false"); moreBtn.classList.remove("on"); };
  bar.querySelectorAll<HTMLButtonElement>("button[data-proxy]").forEach((mb) => {
    const t = document.querySelector<HTMLButtonElement>(mb.dataset.proxy!);
    if (!t) return;
    pairs.push([mb, t]);
    mb.addEventListener("click", () => { closeMore(); t.click(); });
  });
  bar.querySelectorAll<HTMLButtonElement>("button[data-scroll]").forEach((mb) =>
    mb.addEventListener("click", () => {
      closeMore();
      const el = document.querySelector<HTMLElement>(mb.dataset.scroll!);
      el?.scrollIntoView({ behavior: "smooth", block: "center" });
      if (el instanceof HTMLInputElement) el.focus({ preventScroll: true });
    }),
  );
  // „★ Favourites“: zum Menü in der Seitenleiste springen und es aufklappen
  bar.querySelector<HTMLButtonElement>("button[data-favmenu]")?.addEventListener("click", () => {
    closeMore();
    $("fav-menu").scrollIntoView({ behavior: "smooth", block: "start" });
    if ($("fav-list").hidden) $("fav-open").click(); // kein Import aus favoritesUi (mobile.ts bleibt ohne main.ts testbar)
  });
  // Knöpfe im Menü nur zeigen, wenn das Original sichtbar ist (z. B. GPX erst mit Tour)
  const sync = () => pairs.forEach(([mb, t]) => {
    mb.classList.toggle("on", t.classList.contains("on"));
    mb.disabled = t.disabled;
    if (mb.hasAttribute("data-more") || mb.classList.contains("mb-finish")) mb.hidden = !!t.closest("[hidden]");
  });
  const mo = new MutationObserver(sync);
  pairs.forEach(([, t]) => mo.observe(t, { attributes: true, attributeFilter: ["class", "disabled", "hidden"] }));
  sync();
  moreBtn.addEventListener("click", () => {
    sync();
    more.hidden = !more.hidden;
    moreBtn.setAttribute("aria-expanded", String(!more.hidden));
    moreBtn.classList.toggle("on", !more.hidden);
  });

  // Kurzergebnis direkt unter der Karte (das ausführliche Ergebnis liegt weiter unten)
  const sum = $("mobile-sum");
  const updSum = () => {
    const res = $("results");
    const dts = [...$("stats").querySelectorAll("dt")];
    const stats = dts.map((dt) => [dt.textContent ?? "", dt.nextElementSibling?.textContent?.trim() ?? ""] as [string, string]);
    sum.hidden = res.hidden || !stats.length;
    $("mobile-sum-text").textContent = summaryText($("res-title").textContent?.trim() ?? "", stats, !$("route-warn").hidden);
  };
  const mo3 = new MutationObserver(updSum);
  mo3.observe($("results"), { attributes: true, attributeFilter: ["hidden"] });
  mo3.observe($("stats"), { childList: true });
  mo3.observe($("route-warn"), { attributes: true, attributeFilter: ["hidden"] });
  // Flussname kommt oft erst nach dem Ergebnis (tribs.ts) – sonst stand bis zum Pegel-Laden „Your section“ (Prüfung 28.12.2026)
  mo3.observe($("res-title"), { childList: true, characterData: true, subtree: true });
  $("mobile-sum-go").addEventListener("click", () => $("results").scrollIntoView({ behavior: "smooth", block: "start" }));

  // Fadenkreuz + „Hier setzen“: Karte unter den Punkt schieben statt mit dem Finger zu zielen (Finger verdeckt die Stelle)
  const cross = $("crosshair"), setRow = $("mobile-set-row");
  map.getContainer().appendChild(cross);
  $("mobile-set").addEventListener("click", () => {
    const c = map.getContainer();
    const point = { x: c.clientWidth / 2, y: c.clientHeight / 2 } as maplibregl.Point;
    const lngLat = map.unproject([point.x, point.y]);
    map.fire("click", { lngLat, point, originalEvent: new MouseEvent("click") });
  });

  // Anleitung zum aktiven Modus bzw. letzte Meldung direkt unter der Karte (die Seitenleiste liegt auf dem Handy weit unten)
  const help = $("mobile-help");
  const upd = () => {
    const m = getMode();
    const st = $("status").textContent?.trim() ?? "";
    const txt = m !== "idle" ? $("mode-help").textContent?.trim() ?? "" : st;
    help.textContent = touchText(txt);
    help.hidden = !txt;
    const point = POINT_MODES.has(m) && isNarrow();
    cross.hidden = !point;
    setRow.hidden = !point;
    if (point) closeMore();
    sync();
  };
  const mo2 = new MutationObserver(upd);
  for (const id of ["mode-help", "status"]) mo2.observe($(id), { childList: true, characterData: true, subtree: true });
  new MutationObserver(upd).observe(document.body, { attributes: true, attributeFilter: ["data-mode"] });
  upd();
  updSum();

  // Bildquellen-Zeile auf dem Handy eingeklappt (ⓘ), sonst verdeckt sie den unteren Kartenrand
  const fold = () => document.querySelector(".maplibregl-ctrl-attrib")?.classList.remove("maplibregl-compact-show");
  if (isNarrow()) map.once("idle", fold);
}
