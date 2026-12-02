import { describe, expect, it } from "vitest";
import { toFullTourGpx } from "../src/export";

const trk = (n: string) => `  <trk>\n    <name>${n}</name>\n    <trkseg>\n    </trkseg>\n  </trk>`;

describe("Tour-GPX", () => {
  it("Tracks in Tour-Reihenfolge (Verbindungsweg zwischen den Flüssen), Steilstrecken beim Fluss", () => {
    const g = toFullTourGpx(
      [{ parts: { wpts: [], trks: [trk("1 Sanna"), trk("Steil km 2")] }, order: 0 }, { parts: { wpts: [], trks: [trk("3 Inn")] }, order: 2 }],
      [{ name: "2 Verbindungsweg", pts: [{ p: [10.5, 47.1], z: 900 }, { p: [10.51, 47.11], z: 950 }], order: 1 }],
      [{ p: [10.5, 47.1], name: "Lager", desc: "x", sym: "Campground", type: "Eigene Stelle" }],
    );
    const names = [...g.matchAll(/<trk>\s*<name>([^<]+)<\/name>/g)].map((m) => m[1]);
    expect(names).toEqual(["1 Sanna", "Steil km 2", "2 Verbindungsweg", "3 Inn"]);
    expect(g).toMatch(/<wpt[^>]*>\s*<name>Lager<\/name>/);
    expect((g.match(/<gpx /g) || []).length).toBe(1);
  });
});
