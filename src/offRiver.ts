// Plausibilität der Flusslinie (Prüfung 07.12.2026): Ein-/Ausstieg weit neben dem Fluss ließ die Linie einem Bach den
// Hang hinauf (Soča, 603 m/km) bzw. quer über eine Terrasse (Isar) folgen – Gefälle unbrauchbar. Dann deutlich warnen.

import type { LngLat } from "./geo";
import { distToWater, OFF_LINE_M, offWaterStretches, type WaterFeatureIn } from "./route";

export interface OffRiver {
  /** Teilstücke neben jedem Gewässer (m ab Einstieg) mit mittlerem Gefälle (m/km, Betrag) */
  stretches: { d0: number; d1: number; grad: number }[];
  /** Ein-/Ausstieg > 100 m neben jedem Gewässer (m) */
  ends: { end: "Einstieg" | "Ausstieg"; m: number }[];
}

const fmtKm = (d: number) => (d / 1000).toFixed(1).replace(".", ",");

/** Profil (d, z, p) gegen OSM-Gewässer prüfen; null = unauffällig oder keine Gewässer bekannt */
export function checkOffRiver(profile: { d: number; z: number; p: LngLat }[], ways: WaterFeatureIn[]): OffRiver | null {
  if (profile.length < 2 || !ways.length) return null;
  const line = profile.map((q) => q.p);
  const zAt = (d: number) => {
    let i = 0;
    while (i < profile.length - 1 && profile[i + 1].d < d) i++;
    return profile[i].z;
  };
  const stretches = offWaterStretches(line, ways).map((s) => ({ ...s, grad: (Math.abs(zAt(s.d1) - zAt(s.d0)) / Math.max(1, s.d1 - s.d0)) * 1000 }));
  const ends = ([["Einstieg", line[0]], ["Ausstieg", line[line.length - 1]]] as const)
    .map(([end, p]) => ({ end, m: Math.round(distToWater(p, ways)) }))
    .filter((e) => e.m > OFF_LINE_M);
  return stretches.length || ends.length ? { stretches, ends } : null;
}

export function offRiverText(o: OffRiver): string {
  const parts = [
    ...o.stretches.map((s) => `km ${fmtKm(s.d0)}–${fmtKm(s.d1)} liegt neben jedem Gewässer (Ø ${Math.round(s.grad)} m/km)`),
    ...o.ends.map((e) => `${e.end} liegt ${e.m >= 1000 ? `${fmtKm(e.m)} km` : `${e.m} m`} neben dem nächsten Gewässer`),
  ];
  return `Strecke verlässt vermutlich den Fluss: ${parts.join("; ")}. Gefälle dort nicht aussagekräftig – Ein-/Ausstieg direkt auf den Fluss setzen (Schild ziehen).`;
}
