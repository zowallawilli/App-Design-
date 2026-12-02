import { describe, expect, it } from "vitest";
import { imageryAlong, imageryAt, imageryAtMany, inRings } from "../src/imagery";

/** Esri-Metadaten: grob (bis Stufe 13) ein Winterbild, fein (bis Stufe 20) ein Sommerbild */
const fake = (async (url: string) => {
  const body = /\?f=json$/.test(url)
    ? { services: [{ name: "World_Imagery_Metadata_2024_r01" }] }
    : /\/MapServer\/(\d+)\/query/.test(url)
      ? {
          features: Number(/\/MapServer\/(\d+)\//.exec(url)![1]) <= 4
            ? [{ attributes: { SRC_DATE: 20240806, SRC_RES: 0.3, NICE_NAME: "Vivid", NICE_DESC: "Vantor", MinMapLevel: 14, MaxMapLevel: 20, DrawOrder: 5 } }]
            : [{ attributes: { SRC_DATE: 20210315, SRC_RES: 10, NICE_NAME: "Sentinel", NICE_DESC: "Esri", MinMapLevel: 0, MaxMapLevel: 13, DrawOrder: 9 } }],
        }
      : {};
  return new Response(JSON.stringify(body));
}) as unknown as typeof fetch;

describe("Bild-Metadaten", () => {
  it("Referenz = Bild der feinsten Stufe (stärkste Vergrößerung), nicht das grobe Übersichtsbild", async () => {
    expect((await imageryAt([14.8, 66.7], "max", fake))?.date).toBe("2024-08-06");
    expect((await imageryAt([14.8, 66.7], 12, fake))?.date).toBe("2021-03-15");
  });

  it("Sammelabfrage: eine Anfrage je Ebene, Zuordnung über die Umrisse", async () => {
    const urls: string[] = [];
    const west = [[10, 47], [10.5, 47], [10.5, 47.5], [10, 47.5], [10, 47]];
    const east = [[10.5, 47], [11, 47], [11, 47.5], [10.5, 47.5], [10.5, 47]];
    const f = (async (url: string) => {
      urls.push(url);
      if (/\?f=json$/.test(url)) return new Response(JSON.stringify({ services: [{ name: "World_Imagery_Metadata_2024_r01" }] }));
      const a = (date: number, order: number) => ({ SRC_DATE: date, SRC_RES: 0.3, NICE_NAME: "N", NICE_DESC: "D", MinMapLevel: 14, MaxMapLevel: 20, DrawOrder: order });
      return new Response(JSON.stringify({ features: [{ attributes: a(20230907, 3), geometry: { rings: [west] } }, { attributes: a(20200501, 2), geometry: { rings: [east] } }] }));
    }) as unknown as typeof fetch;
    const r = await imageryAtMany([[10.2, 47.2], [10.8, 47.2], [12, 47]], f);
    expect(r.map((x) => x?.date ?? null)).toEqual(["2023-09-07", "2020-05-01", null]);
    expect(urls.filter((u) => /query/.test(u)).length).toBe(6);
    expect(inRings([10.2, 47.2], [west, [[10.1, 47.1], [10.3, 47.1], [10.3, 47.3], [10.1, 47.3], [10.1, 47.1]]])).toBe(false); // Loch
    // Strecke: zwei Bildabschnitte
    const pts = Array.from({ length: 41 }, (_, k) => ({ d: k * 1000, p: [10.1 + k * 0.02, 47.2] as [number, number] }));
    const st = await imageryAlong(pts, 1500, f);
    expect(st.map((x) => x.date)).toEqual(["2023-09-07", "2020-05-01"]);
  });

  it("fällt auf Einzelabfragen zurück, wenn der Dienst die Sammelabfrage ablehnt", async () => {
    const g = (async (url: string) => (/Multipoint/.test(decodeURIComponent(url)) ? new Response(JSON.stringify({ error: { code: 400 } })) : fake(url))) as unknown as typeof fetch;
    const st = await imageryAlong([{ d: 0, p: [14.8, 66.7] }, { d: 3000, p: [14.81, 66.7] }], 1500, g);
    expect(st[0]?.date).toBe("2024-08-06");
  });
});
