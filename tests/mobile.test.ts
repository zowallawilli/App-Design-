import { describe, expect, it } from "vitest";
import { summaryText, touchText } from "../src/ui/mobile";

describe("Handy-Texte", () => {
  it("ersetzt Click durch Tap und lässt Tastatur-Hinweise weg", () => {
    const t = touchText("Own hiking track: click on the map point by point. Double-click or “Done” finishes. Esc cancels.");
    expect(t).toBe("Own hiking track: tap the map point by point. “Done” finishes.");
    expect(touchText("Click the put-in on the river.")).toBe("Tap the put-in on the river.");
    expect(touchText("Click a spot = edit/delete. Esc or “My spots” again ends the mode.")).toBe("Tap a spot = edit/delete.");
  });
  it("ist wiederholt anwendbar (Seitenleiste und Leiste unter der Karte)", () => {
    const once = touchText("Own hiking track: click on the map point by point. Double-click or “Done” finishes. Esc cancels.");
    expect(touchText(once)).toBe(once);
  });
  it("baut das Kurzergebnis aus den Kennzahlen", () => {
    const stats: [string, string][] = [["Length", "7.15 km"], ["Elevation", "876 → 776 m"], ["Avg. gradient", "14.0 m/km"], ["Steepest segment", "23.6 m/km · km 0.0–0.5"]];
    expect(summaryText("Sanna", stats, false)).toBe("Sanna · 7.15 km · avg. 14.0 m/km · max 23.6 m/km");
    expect(summaryText("Soča", stats, true).startsWith("⚠ Soča")).toBe(true);
  });
});
