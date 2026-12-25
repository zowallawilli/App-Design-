import { describe, expect, it } from "vitest";
import { addFavorite, FAV_KEY, findFavorite, loadFavorites, removeFavorite, renameFavorite, saveFavorites, type Favorite } from "../src/favorites";
import { sectionName } from "../src/osm";
import type { LngLat } from "../src/geo";

const line: LngLat[] = [[10.0, 47.0], [10.01, 47.001], [10.02, 47.002]];

function memStore() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
}

describe("Favoriten", () => {
  it("legt an, rundet die Linie und speichert die Länge", () => {
    const l = addFavorite([], { name: "Sanna", line: [[10.0000012, 47.0000049], ...line.slice(1)], source: "OSM" }, "2026-12-02");
    expect(l).toHaveLength(1);
    expect(l[0].line[0]).toEqual([10, 47]);
    expect(l[0].lengthM).toBeGreaterThan(1500);
    expect(l[0].added).toBe("2026-12-02");
  });

  it("verdoppelt denselben Abschnitt nicht (Anfang/Ende < 30 m), sondern ersetzt ihn", () => {
    let l = addFavorite([], { name: "A", line, source: "OSM" }, "2026-12-01");
    const id = l[0].id;
    l = addFavorite(l, { name: "A neu", line: [[10.0001, 47.0001], line[1], [10.0201, 47.002]], source: "OSM" }, "2026-12-02");
    expect(l).toHaveLength(1);
    expect(l[0]).toMatchObject({ id, name: "A neu", added: "2026-12-01" });
    l = addFavorite(l, { name: "B", line: [[11, 47], [11.01, 47]], source: "OSM" });
    expect(l).toHaveLength(2);
    expect(findFavorite(l, line)?.name).toBe("A neu");
    expect(removeFavorite(l, id).map((f) => f.name)).toEqual(["B"]);
  });

  it("speichert und lädt; Unsinn im Speicher wird ignoriert", () => {
    const s = memStore();
    const l = addFavorite([], { name: "A", line, source: "OSM", edit: { anchors: [line[0], line[2]], parts: [line], traced: [true] } });
    expect(saveFavorites(l, s)).toBe(true);
    const back = loadFavorites(s) as Favorite[];
    expect(back[0].name).toBe("A");
    expect(back[0].edit?.anchors).toHaveLength(2);
    s.m.set(FAV_KEY, "{kaputt");
    expect(loadFavorites(s)).toEqual([]);
    s.m.set(FAV_KEY, JSON.stringify([{ id: "x" }, back[0]]));
    expect(loadFavorites(s)).toHaveLength(1);
  });

  it("stürzt nicht ab, wenn schon der Zugriff auf den Browser-Speicher wirft (gesperrte Website-Daten)", () => {
    const d = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", { configurable: true, get() { throw new Error("SecurityError"); } });
    try {
      expect(loadFavorites()).toEqual([]);
      expect(saveFavorites([])).toBe(false);
    } finally {
      if (d) Object.defineProperty(globalThis, "localStorage", d);
      else delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  });

  it("Umbenennen durch den Nutzer bleibt erhalten (auch gegen automatische Ortsnamen)", () => {
    let l = addFavorite([], { name: "Sanna", line, source: "OSM" });
    const id = l[0].id;
    l = renameFavorite(l, id, "Sanna · Pians – Landeck", false);
    expect(l[0]).toMatchObject({ name: "Sanna · Pians – Landeck" });
    expect(l[0].renamed).toBeUndefined();
    l = renameFavorite(l, id, "  Meine Sanna ");
    expect(l[0]).toMatchObject({ name: "Meine Sanna", renamed: true });
    expect(renameFavorite(l, id, "Auto", false)[0].name).toBe("Meine Sanna");
    expect(addFavorite(l, { name: "Sanna", line, source: "OSM" })[0].name).toBe("Meine Sanna");
    expect(renameFavorite(l, id, "   ")[0].name).toBe("Meine Sanna");
  });

  it("Name aus Ein- und Ausstiegsort", () => {
    expect(sectionName("Sanna", "Pians", "Landeck")).toBe("Sanna · Pians – Landeck");
    expect(sectionName("Sanna", "Landeck", "Landeck")).toBe("Sanna near Landeck");
    expect(sectionName("Sanna", null, null)).toBe("Sanna");
  });
});
