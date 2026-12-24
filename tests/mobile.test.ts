import { describe, expect, it } from "vitest";
import { summaryText, touchText } from "../src/ui/mobile";

describe("Handy-Texte", () => {
  it("ersetzt Klicke durch Tippe und lässt Tastatur-Hinweise weg", () => {
    const t = touchText("Eigener Wandertrack: Punkt für Punkt in die Karte klicken. Doppelklick oder „Fertig“ schließt ab, Esc bricht ab.");
    expect(t).toBe("Eigener Wandertrack: Punkt für Punkt in die Karte tippen.");
    expect(touchText("Klicke auf den Einstieg am Fluss.")).toBe("Tippe auf den Einstieg am Fluss.");
    expect(touchText("Stelle anklicken = bearbeiten. Esc oder erneut „Eigene Stellen“ beendet.")).toBe("Stelle antippen = bearbeiten.");
  });
  it("baut das Kurzergebnis aus den Kennzahlen", () => {
    const stats: [string, string][] = [["Länge", "7.15 km"], ["Höhe", "876 → 776 m"], ["Ø Gefälle", "14.0 m/km"], ["Steilster Abschnitt", "23.6 m/km · km 0.0–0.5"]];
    expect(summaryText("Sanna", stats, false)).toBe("Sanna · 7.15 km · Ø 14.0 m/km · max 23.6 m/km");
    expect(summaryText("Soča", stats, true).startsWith("⚠ Soča")).toBe(true);
  });
});
