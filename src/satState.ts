// Aktueller Zustand aus der neuesten Sentinel-2-Szene (Nutzer 02.12.2026) – reine Auswertung, ohne Netz.
// Szenenklassen (SCL, ESA L2A): 0 keine Daten, 1 defekt, 2 dunkle Fläche, 3 Wolkenschatten, 4 Vegetation, 5 offener Boden,
// 6 Wasser, 7 unklassifiziert, 8/9 Wolke, 10 Zirren, 11 Schnee/Eis. Ergebnis: Hinweise **ohne Abflusszahl**.

export const SCL = { NODATA: 0, DEFECT: 1, DARK: 2, SHADOW: 3, VEG: 4, SOIL: 5, WATER: 6, UNCL: 7, CLOUD_MED: 8, CLOUD_HIGH: 9, CIRRUS: 10, SNOW: 11 } as const;

export interface ClassStats {
  /** Pixel mit Daten */
  valid: number;
  /** Anteil (0–1) ohne Wolke/Schatten an den Pixeln mit Daten */
  clear: number;
  /** Anteil Schnee/Eis an den klaren Pixeln */
  snow: number;
  /** Anteil Wasser an den klaren Pixeln */
  water: number;
}

/** Klassen zählen; `mask` (optional, gleiche Länge) wählt Pixel aus, z. B. nur oberhalb einer Höhe */
export function classStats(scl: ArrayLike<number>, mask?: ArrayLike<number | boolean>): ClassStats {
  let valid = 0, clear = 0, snow = 0, water = 0;
  for (let i = 0; i < scl.length; i++) {
    if (mask && !mask[i]) continue;
    const c = scl[i];
    if (c === SCL.NODATA || c === SCL.DEFECT) continue;
    valid++;
    if (c === SCL.SHADOW || c === SCL.CLOUD_MED || c === SCL.CLOUD_HIGH || c === SCL.CIRRUS) continue;
    clear++;
    if (c === SCL.SNOW) snow++;
    else if (c === SCL.WATER) water++;
  }
  return { valid, clear: valid ? clear / valid : 0, snow: clear ? snow / clear : 0, water: clear ? water / clear : 0 };
}

// Wasserfläche/-breite aus dem 10-m-Bild wurde getestet und verworfen (02.12.2026): im Winter erscheinen Schatten,
// nasse Ufer und Schnee als Wasser (Inn bei Imst: „mehr als im August“ bei deutlich weniger Abfluss), milchige
// Gletscherflüsse dagegen kaum (Salzach). Daher keine Aussage zur Wassermenge – nur Schnee/Eis, Wolken und das Bild.

/** Schmelzzeit: Nordhalbkugel März–Juli, Südhalbkugel September–Januar */
export function meltSeason(date: string, lat: number): boolean {
  const m = Number(date.slice(5, 7));
  return lat >= 0 ? m >= 3 && m <= 7 : m >= 9 || m === 1;
}

/** Schnee-Anteil als Wort */
export const snowWord = (share: number) => (share >= 0.4 ? "viel Schnee" : share >= 0.1 ? "etwas Schnee" : share >= 0.02 ? "wenig Schnee" : "kein Schnee");

export interface SatNow {
  date: string;
  /** Breite der Strecke (für die Schmelzzeit Nord/Süd) */
  lat?: number;
  /** Wolkenanteil der Szene laut Katalog (%) */
  sceneCloud: number;
  /** Flusskorridor: klar-Anteil, Schnee/Eis */
  corridor: ClassStats;
  /** Umkreis oberhalb der Streckenhöhe (Schnee, der noch schmelzen kann) */
  above: ClassStats | null;
  /** ganzer Umkreis */
  area: ClassStats;
  /** zum Einblenden des Echtfarbenbilds */
  scene: { id: string; visual: string; epsg: number };
}

/** Kurztexte für die Anzeige (ohne Abflusszahl) */
export function satTexts(s: SatNow): string[] {
  const out: string[] = [];
  const pct = (x: number) => `${Math.round(x * 100)} %`;
  if (s.corridor.clear < 0.6) out.push(`Fluss großteils unter Wolken (${pct(1 - s.corridor.clear)}) – Zustand nicht sicher erkennbar.`);
  else if (s.corridor.snow >= 0.25) out.push(`Fluss/Ufer zu ${pct(s.corridor.snow)} schnee- oder eisbedeckt.`);
  const up = s.above && s.above.valid > 50 ? s.above : null;
  const melt = meltSeason(s.date, s.lat ?? 45);
  const meltNote = (share: number) => (share < 0.1 ? "" : melt ? " – Schmelze kann den Wasserstand heben" : " – bleibt in dieser Jahreszeit meist liegen");
  if (up && up.clear >= 0.3) out.push(`Oberhalb der Strecke ${snowWord(up.snow)} (${pct(up.snow)} der wolkenfreien Fläche)${meltNote(up.snow)}.`);
  else if (s.area.clear >= 0.3) out.push(`Im Umkreis ${snowWord(s.area.snow)} (${pct(s.area.snow)})${meltNote(s.area.snow)}.`);
  out.push("Wassermenge lässt sich aus dem Satellitenbild nicht verlässlich ablesen – Bild einblenden und selbst ansehen.");
  return out;
}
