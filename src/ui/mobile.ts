// Handy-Werkzeugleiste (≤ 760 px, Nutzer 02.12.2026): spiegelt die Knöpfe der Seitenleiste (an/aus, gesperrt)
// und zeigt die Anleitung zum aktiven Werkzeug bzw. die letzte Meldung direkt unter der Karte.

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

export function initMobileBar(getMode: () => string) {
  const bar = $("mobile-bar");
  const pairs: [HTMLButtonElement, HTMLButtonElement][] = [];
  bar.querySelectorAll<HTMLButtonElement>("button[data-proxy]").forEach((mb) => {
    const t = document.querySelector<HTMLButtonElement>(mb.dataset.proxy!);
    if (!t) return;
    pairs.push([mb, t]);
    mb.addEventListener("click", () => t.click());
  });
  bar.querySelectorAll<HTMLButtonElement>("button[data-scroll]").forEach((mb) =>
    mb.addEventListener("click", () => document.querySelector(mb.dataset.scroll!)?.scrollIntoView({ behavior: "smooth", block: "center" })),
  );
  const sync = () => pairs.forEach(([mb, t]) => { mb.classList.toggle("on", t.classList.contains("on")); mb.disabled = t.disabled; });
  const mo = new MutationObserver(sync);
  pairs.forEach(([, t]) => mo.observe(t, { attributes: true, attributeFilter: ["class", "disabled"] }));
  sync();
  // Anleitung zum aktiven Modus bzw. letzte Meldung direkt unter der Karte (die Seitenleiste liegt auf dem Handy weit unten)
  const help = $("mobile-help");
  const upd = () => {
    const st = $("status").textContent?.trim() ?? "";
    const txt = getMode() !== "idle" ? $("mode-help").textContent?.trim() ?? "" : st;
    help.textContent = txt;
    help.hidden = !txt;
  };
  const mo2 = new MutationObserver(upd);
  for (const id of ["mode-help", "status"]) mo2.observe($(id), { childList: true, characterData: true, subtree: true });
}
