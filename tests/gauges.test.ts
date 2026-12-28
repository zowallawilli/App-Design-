import { describe, expect, it } from "vitest";
import { matchGauge, sameRiverName, titleCase, TIROL_MIRROR, resetGaugeCache } from "../src/gauges";
import { officialGauges } from "../src/discharge";

const SMHI = "https://opendata-download-hydroobs.smhi.se/api/version/1.0/parameter/1";
const days = (n: number) => Array.from({ length: n }, (_, i) => new Date(Date.now() - (n - i) * 864e5).toISOString().slice(0, 10));

/** Fake-SMHI: Station 1 = Bach, Station 2 = Fluss; der Dienst nennt bei beiden nur das Einzugsgebiet */
const smhiFetch = (async (url: string) => {
  const ok = (body: unknown, text = false) => new Response(text ? (body as string) : JSON.stringify(body), { status: 200 });
  if (url === `${SMHI}.json`)
    return ok({
      station: [
        { key: "1", name: "LISJÖBÄCKEN", latitude: 60.0005, longitude: 13.101, active: true, catchmentName: "KLARÄLVEN" },
        { key: "2", name: "EDSFORSEN", latitude: 60.001, longitude: 13.105, active: true, catchmentName: "KLARÄLVEN" },
      ],
    });
  const m = /station\/(\d)\/period\/(latest-day\/data\.json|corrected-archive\/data\.csv)/.exec(url);
  if (!m) return new Response("", { status: 404 });
  if (m[2].startsWith("latest")) return ok({ value: [{ date: Date.now(), value: m[1] === "1" ? 0.3 : 52 }] });
  return ok(`Datum;Vattenföring;Kvalitet\n2019-09-08;${m[1] === "1" ? 0.4 : 61.5};G;;`, true);
}) as unknown as typeof fetch;
const klar: [number, number][] = Array.from({ length: 41 }, (_, i) => [13.1, 59.99 + i * 0.0005]);
const osmKlar = async (p: [number, number]) => (p[0] > 13.103 ? "Klarälven" : "Lisjöbäcken");

describe("Pegel", () => {
  it("Namen Unicode-sicher in Titelschreibweise", () => {
    expect(titleCase("LISJÖBÄCKEN ÖVRE")).toBe("Lisjöbäcken Övre");
  });

  it("wählt den Pegel am Fluss (OSM-Name an der Station), nicht den näheren Bach", async () => {
    resetGaugeCache();
    const { match } = await matchGauge(klar, ["2019-09-08"], { rivers: ["Klarälven"], riverAt: osmKlar, fetchFn: smhiFetch });
    expect(match?.gauge.name).toBe("Edsforsen");
    expect(match?.gauge.river).toBe("Klarälven");
    expect(match?.others).toEqual([]); // der Bach erscheint auch nicht als weiterer Pegel
    expect(match?.unverified).toBe(false);
    expect(match?.onDates.get("2019-09-08")).toBe(61.5); // gemessen am Aufnahmetag
    expect(match?.latest?.q).toBe(52);
  });

  it("SMHI: Einzugsgebiet zählt nicht als Flussname", async () => {
    resetGaugeCache();
    const { match, errors } = await matchGauge(klar, [], { rivers: ["Klarälven"], riverAt: async () => "Lisjöbäcken", fetchFn: smhiFetch });
    expect(match).toBeNull();
    expect(errors.join()).toContain("another river");
  });

  it("ohne Flussnamen: nächster Pegel, als ungeprüft markiert", async () => {
    resetGaugeCache();
    const { match } = await matchGauge(klar, [], { riverAt: osmKlar, fetchFn: smhiFetch });
    expect(match?.gauge.name).toBe("Lisjöbäcken");
    expect(match?.unverified).toBe(true);
  });

  it("kein Pegel weiter als 1,5 km von der Linie", async () => {
    resetGaugeCache();
    const { match } = await matchGauge([[14.0, 61.0], [14.01, 61.0]], [], { fetchFn: smhiFetch });
    expect(match).toBeNull();
  });

  it("zweisprachige Flussnamen", () => {
    expect(sameRiverName("Eisack - Isarco", "Eisack")).toBe(true);
    expect(sameRiverName("L'Ubaye", "Ubaye")).toBe(true);
    expect(sameRiverName("Inn", "Innbach")).toBe(false);
    expect(sameRiverName(undefined, undefined)).toBe(false);
  });
});

describe("Pegel Tirol (Spiegel)", () => {
  const mirror = {
    fetched: new Date().toISOString(),
    stations: [
      { id: "202036", name: "Landeck Bruggen", river: "Sanna", lat: 47.14338, lon: 10.5628, q: 4.872, time: "2026-11-25T12:00:00.000Z", dayMean: 5.12, nnq: 1.88, nqt: 3.38, hhq: 491, level: "niedrig" },
      { id: "201319", name: "Imst (Bahnhof)", river: "Inn", lat: 47.1437, lon: 10.5528, q: null, time: null, dayMean: null, nnq: 2.44, nqt: 16.2, hhq: 1085, level: "niedrig" },
    ],
  };

  it("Sanna: Pegel Bruggen (Sanna), nicht der näher gelegene Pegel am Inn", async () => {
    resetGaugeCache();
    const st = [{ ...mirror.stations[0], lon: 10.565 }, { ...mirror.stations[1], name: "Landeck Perjen", lon: 10.5629, lat: 47.1435, q: 11.7, time: "2026-11-25T12:00:00.000Z" }];
    const g = (async (url: string) => new Response(JSON.stringify({ ...mirror, stations: st }), { status: url === TIROL_MIRROR ? 200 : 404 })) as unknown as typeof fetch;
    const { match } = await matchGauge([[10.54, 47.14], [10.5628, 47.1434]], [], { rivers: ["Sanna"], fetchFn: g });
    expect(match?.gauge.name).toBe("Landeck Bruggen");
    expect(match?.latest?.q).toBe(4.872);
    expect(match?.gauge.note).toContain("NQT 3.4 m³/s");
  });

  it("Pegel ohne Abfluss (nur Wasserstandsklasse) wird angezeigt, wenn kein anderer da ist", async () => {
    resetGaugeCache();
    const { match } = await matchGauge([[10.55, 47.1437], [10.553, 47.1437]], [], { fetchFn: (async (url: string) =>
      new Response(JSON.stringify({ ...mirror, stations: [mirror.stations[1]] }), { status: url === TIROL_MIRROR ? 200 : 404 })) as unknown as typeof fetch });
    expect(match?.gauge.name).toBe("Imst (Bahnhof)");
    expect(match?.latest).toBeNull();
    expect(match?.gauge.note).toContain("no flow published");
  });

  it("Länderlinks: Sanna (Tirol) zeigt Tirol und eHYD, nicht nur BAFU", () => {
    const labels = officialGauges([10.49, 47.12]).map((x) => x.label);
    expect(labels[0]).toBe("Hydrographic Service Tyrol");
    expect(labels).toContain("eHYD (Austria)");
    expect(officialGauges([7.5, 46.9]).map((x) => x.label)).toEqual(["FOEN hydrological data (Switzerland)"]);
  });
});

describe("Neue Quellen", () => {
  const days10 = days(12);
  it("Tirol: Tageswerte aus dem Archiv", async () => {
    resetGaugeCache();
    const st = { id: "202036", name: "Landeck Bruggen", river: "Sanna", lat: 47.14338, lon: 10.5628, area: 727, km: 0.1, alt: 775, q: 5, time: "2026-11-25T12:00:00.000Z", dayMean: 5, nnq: 1, nqt: 3, hhq: 491, level: "niedrig" };
    const arch = { dm: Object.fromEntries(days10.map((d, i) => [d, 4 + i * 0.5])), s: {} };
    const f = (async (url: string) =>
      url === TIROL_MIRROR ? new Response(JSON.stringify({ fetched: "", stations: [st] }))
        : url.endsWith("/tirol-archiv/202036.json") ? new Response(JSON.stringify(arch))
        : new Response("", { status: 404 })) as unknown as typeof fetch;
    const { match } = await matchGauge([[10.54, 47.14], [10.5628, 47.1434]], [days10[3]], { fetchFn: f });
    expect(match?.onDates.get(days10[3])).toBe(5.5);
  });

  it("Hub'Eau: l/s → m³/s, Tagesmittel QmnJ", async () => {
    resetGaugeCache();
    const H = "https://hubeau.eaufrance.fr/api/v2/hydrometrie";
    const f = (async (url: string) => {
      if (url.startsWith(`${H}/referentiel/stations`))
        return new Response(JSON.stringify({ data: [{ code_station: "V123521001", libelle_station: "Le Fier à Vallières", libelle_cours_eau: "Le Fier", longitude_station: 5.95, latitude_station: 45.9 }] }));
      if (url.startsWith(`${H}/observations_tr`)) return new Response(JSON.stringify({ data: [{ date_obs: "2026-11-25T15:30:00Z", resultat_obs: 2230 }] }));
      if (url.startsWith(`${H}/obs_elab`)) return new Response(JSON.stringify({ data: [{ date_obs_elab: "2019-07-01", resultat_obs_elab: 347 }] }));
      return new Response("", { status: 404 });
    }) as unknown as typeof fetch;
    const { match } = await matchGauge([[5.949, 45.9], [5.951, 45.9]], ["2019-07-01"], { fetchFn: f });
    expect(match?.gauge.provider).toBe("HUBEAU");
    expect(match?.latest?.q).toBeCloseTo(2.23);
    expect(match?.onDates.get("2019-07-01")).toBeCloseTo(0.347);
  });

  it("Südtirol: Stationen mit Q-Sensor, Fluss aus dem Namen, Tagesmittel aus 10-min-Werten", async () => {
    resetGaugeCache();
    const B = "https://geoservices.buergernetz.bz.it/services/meteo/v1";
    const rows = Array.from({ length: 144 }, (_, i) => ({ DATE: `2019-07-05T${String(Math.floor(i / 6)).padStart(2, "0")}:${String((i % 6) * 10).padStart(2, "0")}:00CEST`, VALUE: 130 }));
    const f = (async (url: string) => {
      if (url === `${B}/sensors?sensor_code=Q`) return new Response(JSON.stringify([{ SCODE: "19850PG", DATE: "2026-11-25T16:20:00CET", VALUE: 39.8 }]));
      if (url === `${B}/stations`)
        return new Response(JSON.stringify({ features: [
          { properties: { SCODE: "19850PG", NAME_D: "ETSCH BEI SPONDINIG", LAT: 46.64, LONG: 10.6 } },
          { properties: { SCODE: "00390SF", NAME_D: "SCHLANDERS", LAT: 46.62, LONG: 10.77 } },
        ] }));
      if (url.startsWith(`${B}/timeseries?station_code=19850PG`)) return new Response(JSON.stringify(rows));
      return new Response("", { status: 404 });
    }) as unknown as typeof fetch;
    const { match } = await matchGauge([[10.599, 46.64], [10.601, 46.64]], ["2019-07-05"], { fetchFn: f });
    expect(match?.gauge.provider).toBe("BZ");
    expect(match?.gauge.river).toBe("Etsch");
    expect(match?.latest).toEqual({ time: "2026-11-25T16:20:00+01:00", q: 39.8 });
    expect(match?.onDates.get("2019-07-05")).toBe(130);
  });
});

describe("Pegel abseits der Strecke", () => {
  const PO = "https://www.pegelonline.wsv.de/webservices/rest-api/v2/stations";
  const mk = (stations: { uuid: string; name: string; water: string; lon: number; q: number }[]) =>
    (async (url: string) => {
      if (url.startsWith(`${PO}.json`))
        return new Response(JSON.stringify(stations.map((s) => ({ uuid: s.uuid, shortname: s.name, latitude: 50.0, longitude: s.lon, water: { longname: s.water }, timeseries: [{ shortname: "Q" }] }))));
      const m = /stations\/([^/]+)\/Q\/currentmeasurement/.exec(url);
      if (m) return new Response(JSON.stringify({ timestamp: "2026-11-25T12:00:00+01:00", value: stations.find((s) => s.uuid === m[1])!.q }));
      return new Response("[]");
    }) as unknown as typeof fetch;
  // Strecke 8,00–8,10 °O (~7 km) auf 50° N, flussabwärts nach Osten
  const line: [number, number][] = Array.from({ length: 11 }, (_, i) => [8.0 + i * 0.01, 50.0]);

  it("Pegel ober- und unterhalb am selben Fluss → nach Lage interpoliert", async () => {
    resetGaugeCache();
    const f = mk([
      { uuid: "a", name: "Oben", water: "LAHN", lon: 7.97, q: 10 }, // ~2,1 km oberhalb
      { uuid: "b", name: "Unten", water: "LAHN", lon: 8.14, q: 20 }, // ~2,9 km unterhalb
    ]);
    const { match } = await matchGauge(line, [], { rivers: ["Lahn"], fetchFn: f });
    expect(match?.gauge.estimate?.method).toBe("zwischen");
    const L = 7.15, u = 2.14, d = 2.86, wd = (u + L / 2) / (u + L + d);
    expect(match?.latest?.q).toBeCloseTo(10 * (1 - wd) + 20 * wd, 0);
  });

  it("einzelner Pegel abseits nur am gleichen Fluss", async () => {
    resetGaugeCache();
    const f = mk([{ uuid: "c", name: "Bach", water: "KLEINBACH", lon: 7.97, q: 0.4 }]);
    expect((await matchGauge(line, [], { rivers: ["Lahn"], fetchFn: f })).match).toBeNull();
    resetGaugeCache();
    const g = mk([{ uuid: "c", name: "Oben", water: "LAHN", lon: 7.97, q: 25 }]);
    expect((await matchGauge(line, [], { rivers: ["Lahn"], fetchFn: g })).match?.gauge.note).toContain("above the put-in");
    resetGaugeCache();
    expect((await matchGauge(line, [], { fetchFn: g })).match).toBeNull(); // Flussname unbekannt → kein Pegel abseits
  });
});
