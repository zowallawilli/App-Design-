// Eigene Rückfragen statt confirm()/prompt(): Deren Knöpfe beschriftet der Browser in seiner Sprache
// („Abbrechen“ in deutschen Browsern), die Oberfläche ist aber englisch (Nutzer 28.12.2026).
// Kein Top-Level-Seiteneffekt: das <dialog> entsteht beim ersten Aufruf.

let dlg: HTMLDialogElement | null = null;

function ensure(): HTMLDialogElement {
  if (dlg) return dlg;
  dlg = document.createElement("dialog");
  dlg.className = "app-dialog";
  dlg.innerHTML =
    `<form method="dialog"><p class="app-dialog-msg"></p><input class="app-dialog-input" type="text" hidden />` +
    `<div class="app-dialog-btns"><button value="cancel" class="ghost" data-cancel>Cancel</button><button value="ok" data-ok>OK</button></div></form>`;
  document.body.appendChild(dlg);
  return dlg;
}

function open(message: string, okLabel: string, input: string | null, danger: boolean): Promise<string | null> {
  const d = ensure();
  const msg = d.querySelector<HTMLElement>(".app-dialog-msg")!;
  const inp = d.querySelector<HTMLInputElement>(".app-dialog-input")!;
  const ok = d.querySelector<HTMLButtonElement>("[data-ok]")!;
  msg.textContent = message; // Zeilenumbrüche über CSS (white-space: pre-line)
  ok.textContent = okLabel;
  ok.classList.toggle("danger", danger);
  inp.hidden = input === null;
  inp.value = input ?? "";
  d.returnValue = "";
  return new Promise((resolve) => {
    d.addEventListener("close", () => resolve(d.returnValue === "ok" ? (input === null ? "" : inp.value) : null), { once: true });
    d.showModal();
    if (input !== null) { inp.focus(); inp.select(); } else ok.focus();
  });
}

/** Ja/Nein-Rückfrage; `okLabel` z. B. „Delete“ (`danger` färbt rot). */
export async function askConfirm(message: string, okLabel = "OK", danger = false): Promise<boolean> {
  return (await open(message, okLabel, null, danger)) !== null;
}

/** Texteingabe; null = abgebrochen. */
export function askText(message: string, value = "", okLabel = "Save"): Promise<string | null> {
  return open(message, okLabel, value, false);
}
