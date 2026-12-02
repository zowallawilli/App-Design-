// Favoriten: gemerkte Flussabschnitte (nur in diesem Browser, localStorage) – ersetzen die festen Referenzstrecken
// (Nutzer 02.12.2026). Gespeichert wird die Flusslinie samt Wegpunkten; beim Abrufen wird neu analysiert.

import { haversine, lineLength, type LngLat } from "./geo";

export interface FavoriteEdit {
  anchors: LngLat[];
  parts: LngLat[][];
  traced: boolean[];
}

export interface Favorite {
  id: string;
  name: string;
  line: LngLat[];
  edit?: FavoriteEdit | null;
  source: string;
  literature?: string;
  /** Länge in m (für die Liste) */
  lengthM: number;
  /** Datum des Hinzufügens (JJJJ-MM-TT) */
  added: string;
  /** vom Nutzer umbenannt – automatische Ortsnamen überschreiben ihn dann nicht */
  renamed?: boolean;
}

export const FAV_KEY = "packraft.favorites";
/** Gleicher Abschnitt, wenn Anfang und Ende jeweils näher als das beieinander liegen (m) */
export const SAME_M = 30;

const r5 = (p: LngLat): LngLat => [Math.round(p[0] * 1e5) / 1e5, Math.round(p[1] * 1e5) / 1e5];

/** Gleicher Abschnitt (Anfang und Ende stimmen überein) */
export function sameSection(a: LngLat[], b: LngLat[]): boolean {
  if (a.length < 2 || b.length < 2) return false;
  return haversine(a[0], b[0]) < SAME_M && haversine(a[a.length - 1], b[b.length - 1]) < SAME_M;
}

export function findFavorite(list: Favorite[], line: LngLat[]): Favorite | undefined {
  return list.find((f) => sameSection(f.line, line));
}

/** Favorit anlegen (Linie gerundet); gibt es den Abschnitt schon, wird er ersetzt statt verdoppelt */
export function addFavorite(
  list: Favorite[],
  f: { name: string; line: LngLat[]; edit?: FavoriteEdit | null; source: string; literature?: string },
  today = new Date().toISOString().slice(0, 10),
): Favorite[] {
  const old = findFavorite(list, f.line);
  const fav: Favorite = {
    id: old?.id ?? `f${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    name: old?.renamed ? old.name : f.name,
    ...(old?.renamed ? { renamed: true } : {}),
    line: f.line.map(r5),
    edit: f.edit ? { anchors: f.edit.anchors.map(r5), parts: f.edit.parts.map((q) => q.map(r5)), traced: f.edit.traced.slice() } : null,
    source: f.source,
    literature: f.literature,
    lengthM: Math.round(lineLength(f.line)),
    added: old?.added ?? today,
  };
  return old ? list.map((x) => (x === old ? fav : x)) : [...list, fav];
}

/** Umbenennen; `byUser` schützt den Namen vor späterer automatischer Benennung */
export function renameFavorite(list: Favorite[], id: string, name: string, byUser = true): Favorite[] {
  const n = name.trim();
  if (!n) return list;
  return list.map((f) => (f.id !== id || (!byUser && f.renamed) ? f : { ...f, name: n, ...(byUser ? { renamed: true } : {}) }));
}

export function removeFavorite(list: Favorite[], id: string): Favorite[] {
  return list.filter((f) => f.id !== id);
}

function valid(f: unknown): f is Favorite {
  const x = f as Favorite;
  return !!x && typeof x.id === "string" && typeof x.name === "string" && Array.isArray(x.line) && x.line.length >= 2;
}

/** Browser-Speicher; der Zugriff selbst kann werfen (gesperrte Website-Daten, manche private Fenster) */
function browserStore(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export function loadFavorites(store?: Pick<Storage, "getItem"> | null): Favorite[] {
  try {
    const raw = (store === undefined ? browserStore() : store)?.getItem(FAV_KEY);
    const arr = raw ? (JSON.parse(raw) as unknown[]) : [];
    return Array.isArray(arr) ? arr.filter(valid) : [];
  } catch {
    return []; // privater Modus / beschädigter Eintrag
  }
}

export function saveFavorites(list: Favorite[], store?: Pick<Storage, "setItem"> | null): boolean {
  try {
    const st = store === undefined ? browserStore() : store;
    if (!st) return false;
    st.setItem(FAV_KEY, JSON.stringify(list));
    return true;
  } catch {
    return false; // Speicher voll / gesperrt
  }
}
