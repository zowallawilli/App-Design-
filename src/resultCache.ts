// Zwischenspeicher für Analyse-Ergebnisse (IndexedDB, nur in diesem Browser): Beim Neuladen der Seite wird die Tour
// sofort aus dem letzten Ergebnis aufgebaut, statt jeden Abschnitt neu zu rechnen (Nutzer 02.12.2026). Pegel,
// Luftbild-Daten und OSM-Stellen werden weiterhin frisch geladen. Höhenprofil und Schluchten ändern sich nicht.

import type { LngLat } from "./geo";

const DB = "packraft-cache";
const STORE = "analysen";
/** Einträge älter als das werden verworfen (Tage) */
export const MAX_AGE_DAYS = 60;
/** höchstens so viele Abschnitte behalten (älteste fliegen raus) */
export const MAX_ENTRIES = 40;

/** Schlüssel: Analyse-Einstellungen + Abschnitt (Anfang, Mitte, Ende, Punktzahl) – robust gegen Rundung beim Speichern */
export function cacheKey(line: LngLat[], settings: unknown): string {
  const r = (p: LngLat, d = 5) => `${p[0].toFixed(d)},${p[1].toFixed(d)}`;
  return `${JSON.stringify(settings)}|${r(line[0])}|${r(line[Math.floor(line.length / 2)], 4)}|${r(line[line.length - 1])}|${line.length}`;
}

let dbp: Promise<IDBDatabase | null> | null = null;
function db(): Promise<IDBDatabase | null> {
  if (!dbp) {
    dbp = new Promise((res) => {
      try {
        const rq = indexedDB.open(DB, 1);
        rq.onupgradeneeded = () => rq.result.createObjectStore(STORE);
        rq.onsuccess = () => res(rq.result);
        rq.onerror = () => res(null);
        rq.onblocked = () => res(null);
      } catch {
        res(null); // gesperrt / nicht vorhanden
      }
    });
  }
  return dbp;
}

interface Entry<T> { saved: number; value: T }

export async function cacheGet<T>(key: string): Promise<T | null> {
  const d = await db();
  if (!d) return null;
  return new Promise((res) => {
    try {
      const rq = d.transaction(STORE, "readonly").objectStore(STORE).get(key);
      rq.onsuccess = () => {
        const e = rq.result as Entry<T> | undefined;
        res(e && Date.now() - e.saved < MAX_AGE_DAYS * 864e5 ? e.value : null);
      };
      rq.onerror = () => res(null);
    } catch {
      res(null);
    }
  });
}

export async function cachePut<T>(key: string, value: T): Promise<boolean> {
  const d = await db();
  if (!d) return false;
  return new Promise((res) => {
    try {
      const tx = d.transaction(STORE, "readwrite");
      const st = tx.objectStore(STORE);
      st.put({ saved: Date.now(), value } satisfies Entry<T>, key);
      // aufräumen: zu alte und überzählige Einträge löschen
      const all = st.getAll();
      const keys = st.getAllKeys();
      all.onsuccess = () => {
        keys.onsuccess = () => {
          const list = (all.result as Entry<T>[]).map((e, i) => ({ k: keys.result[i], t: e.saved }));
          list.sort((a, b) => b.t - a.t);
          list.forEach((e, i) => { if (i >= MAX_ENTRIES || Date.now() - e.t > MAX_AGE_DAYS * 864e5) st.delete(e.k); });
        };
      };
      tx.oncomplete = () => res(true);
      tx.onerror = () => res(false);
      tx.onabort = () => res(false);
    } catch {
      res(false); // z. B. nicht klonbar oder Speicher voll
    }
  });
}
