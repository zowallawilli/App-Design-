// Aktuelles Satellitenbild (Nutzer 02.12.2026): Szenenwahl über die Szenenklassen – nur Wolken zählen, **keine Deutung**.
// Szenenklassen (SCL, ESA L2A): 0 keine Daten, 1 defekt, 2 dunkle Fläche, 3 Wolkenschatten, 4 Vegetation, 5 offener Boden,
// 6 Wasser, 7 unklassifiziert, 8/9 Wolke, 10 Zirren, 11 Schnee/Eis. Angezeigt werden nur Datum und Bild.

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

// Bewusst keine Aussagen aus dem Bild (Nutzer 02.12.2026): Wassermenge (NDWI-Breite im Winter unzuverlässig: Inn bei Imst
// „mehr als im August“, Salzach milchig ≈ 0) und Schnee/Eis (20-m-Pixel enthalten Ufer) wurden getestet und verworfen.

export interface SatNow {
  date: string;
  /** Wolkenanteil der Szene laut Katalog (%) */
  sceneCloud: number;
  /** Anteil wolkenfreier Pixel entlang des Flusses (0–1) */
  clear: number;
  /** zum Einblenden des Echtfarbenbilds */
  scene: { id: string; visual: string; epsg: number };
}
