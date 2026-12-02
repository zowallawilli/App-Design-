// Browser-Speicher (localStorage, je nach Browser ~5 MB): Belegung messen, Linien ausdünnen, wenn es eng wird.
// Favoriten liegen unter eigenem Schlüssel und werden nie zugunsten der Tour gekürzt (Nutzer 02.12.2026).

import { haversine, type LngLat } from "./geo";

/** übliche Grenze des Browsers (Zeichen × 2 Byte) */
export const QUOTA_BYTES = 5 * 1024 * 1024;
/** ab diesem Anteil warnen */
export const WARN_SHARE = 0.8;

/** belegte Bytes aller Einträge (UTF-16: 2 Byte je Zeichen) */
export function usedBytes(store: Pick<Storage, "length" | "key" | "getItem"> | null): number {
  if (!store) return 0;
  let n = 0;
  try {
    for (let i = 0; i < store.length; i++) {
      const k = store.key(i) ?? "";
      n += (k.length + (store.getItem(k)?.length ?? 0)) * 2;
    }
  } catch {
    return 0;
  }
  return n;
}

export function isQuotaError(e: unknown): boolean {
  const x = e as { name?: string; code?: number };
  return x?.name === "QuotaExceededError" || x?.name === "NS_ERROR_DOM_QUOTA_REACHED" || x?.code === 22 || x?.code === 1014;
}

/** Abstand Punkt–Strecke in m (lokal eben genähert) */
function segDist(p: LngLat, a: LngLat, b: LngLat): number {
  const kx = Math.cos((p[1] * Math.PI) / 180) * 111320, ky = 110540;
  const ax = (a[0] - p[0]) * kx, ay = (a[1] - p[1]) * ky, bx = (b[0] - p[0]) * kx, by = (b[1] - p[1]) * ky;
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
  return Math.hypot(ax + t * dx, ay + t * dy);
}

/** Linie ausdünnen (Douglas-Peucker): Punkte weglassen, die höchstens `tolM` Meter von der Linie abweichen */
export function simplifyLine(line: LngLat[], tolM = 3): LngLat[] {
  return simplifyIdx(line, tolM).map((k) => line[k]);
}

/** wie `simplifyLine`, liefert die behaltenen Indizes (für parallele Höhen-Listen) */
export function simplifyIdx(line: LngLat[], tolM = 3): number[] {
  if (line.length < 3) return line.map((_, k) => k);
  const keep = new Uint8Array(line.length);
  keep[0] = keep[line.length - 1] = 1;
  const stack: [number, number][] = [[0, line.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop()!;
    let best = -1, dmax = tolM;
    for (let k = i + 1; k < j; k++) {
      const d = segDist(line[k], line[i], line[j]);
      if (d > dmax) { dmax = d; best = k; }
    }
    if (best > 0) { keep[best] = 1; stack.push([i, best], [best, j]); }
  }
  const out: number[] = [];
  keep.forEach((v, k) => { if (v) out.push(k); });
  return out;
}

/** Länge zweier Linien vergleichbar? (Kontrolle fürs Ausdünnen) */
export const lengthM = (l: LngLat[]) => l.reduce((s, p, i) => (i ? s + haversine(l[i - 1], p) : 0), 0);
