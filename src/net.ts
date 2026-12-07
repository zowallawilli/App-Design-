// Zeitlimits für Netzabfragen (Prüfung 07.12.2026): eine hängende Anfrage hielt die Pegel-/Bildanzeige 2 Minuten auf.

/** Ergebnis von `p` oder nach `ms` den Ersatzwert (die Anfrage selbst läuft im Hintergrund aus) */
export function withTimeout<T, F>(p: Promise<T>, ms: number, fallback: F): Promise<T | F> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const t = new Promise<F>((res) => { timer = setTimeout(() => res(fallback), ms); });
  return Promise.race([p.catch(() => fallback), t]).finally(() => clearTimeout(timer));
}

/** fetch mit Abbruch nach `ms` (AbortController) */
export function timedFetch(ms: number, fetchFn: typeof fetch = fetch): typeof fetch {
  return (input, init) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), ms);
    init?.signal?.addEventListener("abort", () => ctrl.abort());
    return fetchFn(input, { ...init, signal: ctrl.signal }).finally(() => clearTimeout(timer));
  };
}
