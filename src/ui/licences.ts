// Seite „Data & licences“ (28.12.2026): Quellen, Lizenzen und vorgeschriebene Namensnennungen; Inhalt steht in index.html (#licences).

export function initLicences() {
  const dlg = document.getElementById("licences") as HTMLDialogElement | null;
  if (!dlg) return;
  document.getElementById("licences-year")!.textContent = String(new Date().getFullYear());
  document.getElementById("licences-open")?.addEventListener("click", () => {
    dlg.showModal();
    dlg.scrollTop = 0;
  });
  // Klick neben das Fenster schließt
  dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
}
