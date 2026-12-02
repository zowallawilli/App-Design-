// Hinweis beim ersten Öffnen (Nutzer 02.12.2026): Planungshilfe, ersetzt keine Besichtigung. Einmal je Browser.

const KEY = "packraft.hintSeen";

export function initFirstHint() {
  const box = document.getElementById("first-hint");
  if (!box) return;
  let seen = false;
  try { seen = localStorage.getItem(KEY) === "1"; } catch { /* gesperrt: Hinweis jedes Mal */ }
  if (seen) return;
  box.hidden = false;
  document.getElementById("first-hint-ok")?.addEventListener("click", () => {
    box.hidden = true;
    try { localStorage.setItem(KEY, "1"); } catch { /* gesperrt */ }
  });
}
