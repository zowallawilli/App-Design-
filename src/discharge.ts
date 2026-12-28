// Links zu offiziellen Pegeln je Land. (Die Abfrage des Abflussmodells GloFAS über Open-Meteo wurde 12/2026 entfernt:
// frei nur für nicht-kommerzielle Nutzung, und der Flussname ordnet Pegel zuverlässiger zu – siehe gauges.ts.)

import type { LngLat } from "./geo";

/** Links zu offiziellen Pegeln (gemessene Werte) je Land. */
export function officialGauges(p: LngLat): { label: string; url: string }[] {
  const [lon, lat] = p;
  if (lat > 63 && lat < 67 && lon > -25 && lon < -13) return [{ label: "Veðurstofa Íslands (gauges Iceland)", url: "https://en.vedur.is/hydrology/stations/" }];
  if (lat > 55 && lon > 4 && lon < 31.6)
    return [
      { label: "NVE Sildre (Norway)", url: "https://sildre.nve.no/" },
      { label: "SMHI Vattenwebb (Sweden)", url: "https://vattenwebb.smhi.se/" },
      { label: "SYKE (Finland)", url: "https://wwwi2.ymparisto.fi/i2/index_en.html" },
    ];
  if (lat > 45.4 && lat < 46.9 && lon > 13.3 && lon < 16.6) return [{ label: "ARSO gauges (Slovenia)", url: "https://www.arso.gov.si/vode/podatki/" }];
  // Schweiz und Österreich überlappen im Rechteck (Graubünden ↔ Vorarlberg/Tirol): beide Links zeigen
  const out: { label: string; url: string }[] = [];
  const at = lat > 46.3 && lat < 49.1 && lon > 9.5 && lon < 17.2;
  const ch = lat > 45.8 && lat < 47.9 && lon > 5.9 && lon < 10.5;
  if (at && lon > 10.0 && lon < 12.97 && lat > 46.6 && lat < 47.75) out.push({ label: "Hydrographic Service Tyrol", url: "https://hydro.tirol.gv.at/" });
  if (at) out.push({ label: "eHYD (Austria)", url: "https://ehyd.gv.at/" });
  if (ch) out.push({ label: "FOEN hydrological data (Switzerland)", url: "https://www.hydrodaten.admin.ch/" });
  if (lat > 46.2 && lat < 47.1 && lon > 10.38 && lon < 12.48) out.push({ label: "Hydrographic Office South Tyrol", url: "https://weather.province.bz.it/en/gauging-stations/" });
  if (lat > 47.25 && lat < 50.6 && lon > 8.95 && lon < 13.9) out.push({ label: "GKD Bavaria", url: "https://www.gkd.bayern.de/de/fluesse/abfluss" });
  if (lat > 41.3 && lat < 51.1 && lon > -5.2 && lon < 7.7 && !ch) out.push({ label: "Hydroportail (France)", url: "https://www.hydro.eaufrance.fr/" });
  return out;
}
