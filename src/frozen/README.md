# Eingefrorene Funktionen

Vom Nutzer abgeschaltet, aber **nicht gelöscht** (Entscheidung 26.11./30.11./02.12.2026): Der Code bleibt lauffähig
und wird nicht mehr aus der Oberfläche angesteuert. Wieder einschalten = Bedienelement in `index.html` sichtbar machen
(sie stehen versteckt im Block `<div hidden>` bzw. in `#ww-section`) und den jeweiligen Schalter setzen.

| Funktion | Code | Schalter |
|---|---|---|
| Schwallstellen im offenen Orthofoto (Weißwasser, Abbruchkanten-Anzeige, Lernen, Empfindlichkeit) | `whitewaterUi.ts`, `whitewaterControls.ts`, Kern in `../whitewater.ts` | `#opt-ww` (localStorage `packraft.wwAuto` wird ignoriert) |
| Upload eigener Markierungen nach GitHub | `../githubUpload.ts`, Export in `main.ts` | `#gh-token` (Schlüssel nur im Browser) |
| Sentinel-2-Engstellen (Flussbreite) | `../narrows.ts` (`reportNarrows`) | `#opt-width` |
| Wetterabfrage Open-Meteo | `../weather.ts` | – (nur Hinweise aus Jahreszeit/Regime aktiv) |
| NVE-Schlüssel (Norwegen, Pegel mit Abfluss) | `../gauges.ts` | `#nve-key` |

Die Gefahrenstelle „Abbruchkante“ (`findBreaklines`) und eigene Stellen nutzen Teile davon weiter.
