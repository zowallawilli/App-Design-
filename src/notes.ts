// Checkliste je Tour-Abschnitt (Nutzer 02.12.2026): Organisatorisches zur Planung – gespeichert in der Tour,
// im Tour-Link, im GPX (Beschreibung des Tracks) und im Tourbericht.

export const NOTE_FIELDS = [
  ["permit", "Genehmigung", "z. B. Befahrungsregeln, Permit, Schonzeiten"],
  ["shuttle", "Shuttle / Anreise", "Fahrzeug, Taxi, Bus, Treffpunkt"],
  ["exits", "Notausstiege", "wo man den Fluss verlassen kann"],
  ["cell", "Mobilfunk / Notruf", "Netz, Satellit, Notrufnummer"],
  ["lit", "Literatur / Quellen", "Führer, Website, Kontakt vor Ort"],
  ["note", "Notiz", "alles andere"],
] as const;

export type NoteKey = (typeof NOTE_FIELDS)[number][0];
export type Notes = Partial<Record<NoteKey, string>>;

/** nur ausgefüllte Felder, getrimmt; leer → undefined */
export function cleanNotes(n: Notes | undefined | null): Notes | undefined {
  if (!n) return undefined;
  const out: Notes = {};
  for (const [k] of NOTE_FIELDS) {
    const v = n[k]?.trim();
    if (v) out[k] = v.slice(0, 2000);
  }
  return Object.keys(out).length ? out : undefined;
}

/** einzeilig für GPX-Beschreibung/Kurzansicht: „Genehmigung: …; Shuttle / Anreise: …“ */
export function notesText(n: Notes | undefined | null): string {
  const c = cleanNotes(n);
  return c ? NOTE_FIELDS.filter(([k]) => c[k]).map(([k, label]) => `${label}: ${c[k]!.replace(/\s+/g, " ")}`).join("; ") : "";
}
