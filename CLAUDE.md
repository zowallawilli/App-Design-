# Trail to River (früher Packraft-Planer) – Projektkontext für Claude

Web-App für einen Packrafting-Expeditionsguide: Flussabschnitte auf Befahrbarkeit prüfen
(Gefälle aus Höhenmodellen, Luft-/Satellitenbilder mit Aufnahmedatum, Pegel/Abfluss am
Aufnahmetag und heute, Schluchten/Engstellen/Stufen, Wildwasser-Einschätzung).
Live: https://zowallawilli.github.io/App-Design-/ · Oberfläche und Texte auf **Englisch** (seit 25.12.2026, keine
deutsche Variante, kein i18n-Framework); Code-Kommentare, Doku, Antworten an den Nutzer bleiben **Deutsch**.
Ausführliche Doku (Datenquellen, Verfahren, Referenzvergleiche): `README.md`.

## Arbeitsweise (vom Nutzer so gewünscht)
1. Umsetzen → `npm test` (vitest) + `npx tsc --noEmit` → Browser-Test `npm run e2e` (Dev-Server
   vorher starten: `npx vite --port 5173 &`) → bei Datenänderungen Referenzflüsse prüfen.
2. Commit + Push auf den Entwicklungsbranch, PR gegen `main`, dann **fragen „Soll ich mergen?“**
   und erst nach Freigabe mergen. Nach dem Merge Pages-Deploy (Actions) prüfen.
3. Ergebnisse, die der Nutzer abgleichen will, als Screenshots schicken
   (`tests/e2e/screenshot.cjs`, Kopfkommentar zeigt den Aufruf).
4. Kontingent schonen: Arbeit bündeln, lange Testläufe nur wenn nötig.
5. Koordinaten in Antworten immer als direkt klickbaren Google-Maps-Link ausgeben, z. B.
   [47.13441, 10.51223](https://www.google.com/maps/search/?api=1&query=47.13441,10.51223) (Breite, Länge).

## Feste Vorgaben
- **Keine Modell-Abflusszahlen anzeigen** (Nutzerentscheidung 25.11.2026): nur gemessene Pegelwerte bzw. klar
  gekennzeichnete Schätzungen aus Nachbarpegeln; sonst Hinweise aus Wetter/Jahreszeit ohne Zahl zum Abfluss.
  Begründung: GloFAS-Abgleich an 223 Pegeln – meist um ein Mehrfaches daneben (README).
- **Keine Kosten:** kein eigener Server, keine kostenpflichtigen APIs. Statische App auf GitHub
  Pages; Hilfsjobs nur als GitHub Actions (öffentliches Repo → kostenlos).
- **Schlüssel nie ins Repo oder in die Umgebung:** NVE-HydAPI-Schlüssel ist persönlich und liegt
  nur im Browser (localStorage `packraft.nveKey`).
- **Nur offizielle/dokumentierte Schnittstellen** (z. B. nicht sildre-api.nve.no).
- Gefälle ist ein **Indikator**, keine Schwierigkeitsbewertung – in Texten so formulieren.

Aktueller Arbeitsauftrag mit allen Nutzeranforderungen zu Pegeln/Wetter: `docs/ANFORDERUNGEN-PEGEL.md`.

## Englische Oberfläche (Nutzer 25.12.2026)
- Nur Englisch, Texte direkt im Code. Grade **Class I–VI** (statt WW), Datum **„7 Sep 2023“** (`fmtDate` in main.ts,
  Pegelzeit „24 Dec 01:30“), Dezimalpunkt, Tausender mit Komma, Einheiten metrisch („m a.s.l.“).
- Glossar: Einstieg/Ausstieg = put-in/take-out · Gefälle = gradient · Höhenprofil = elevation profile · Höhenverlust =
  elevation loss · Pegel = gauge · Abfluss = flow · Wasserstand = water level · Schlucht/Klamm = gorge/slot canyon ·
  Talenge = confined valley · Engstelle = narrows (Marker N, Schlucht G) · Stromschnelle/Schwall = rapid · Walze = hole ·
  Wehr = weir · Umtragen = portage · Holz/Baum = wood/strainer · Gefahrenstelle = hazard · Lagerplatz = campsite ·
  Zeltplatz-Filter = campsite filter · Zahmwasser = flatwater · Wucht = power (stream power) · Luftbild = aerial image ·
  Aufnahmedatum = capture date · Paddeln/Zu Fuß = Paddle/On foot · Verbindungsweg = hike route · eigener Wandertrack =
  own hiking track · Wegpunkte setzen = draw track · Eigene Stellen = my spots · Favoriten = favourites · Tour = trip ·
  Tourbericht = trip report · Tour-Link = trip link · Zurücksetzen = reset · Rückgängig = undo · App = „Trail to River“ (seit 28.12.2026, vorher „Packraft Planner“).
- Interne Kennungen bleiben deutsch (z. B. `kind: "fluss" | "weg"`, `LabelKind` „schwall“, Tendenz-Schlüssel sind jetzt
  englisch: „rather low / normal / slightly high / high“). Gespeicherte alte Namen „Eigene Strecke“ → `englishName` (tour.ts).
  Ergebnis-Zwischenspeicher: `analysisSettings().v = 3` (alte deutsche Ergebnisse werden neu berechnet).
- Handy-Texte: `touchText` macht aus „Click“ „Tap“ und lässt Sätze mit Esc/Ctrl weg → Tastatur-Hinweise als eigenen Satz schreiben.

## Technik
Vite + TypeScript + MapLibre GL, vitest, Playwright (vorinstalliert, `require('playwright')`).
Im Dev-Modus ist die Karte als `window.__map` erreichbar (für e2e-Klicks).

| Datei | Inhalt |
|---|---|
| `src/main.ts` | Karte, Zustand (`current`, `trip`, `routeEdit` … + Setter), Modi, Analyse-Ablauf, Ereignis-Verdrahtung (~1.400 Zeilen, seit 02.12.2026 aufgeteilt) |
| `src/ui/*.ts` | aus main.ts ausgelagert: `flow` (Pegel/Luftbild-Anzeige, Wucht), `tour` (Liste, Speichern/Wiederherstellen), `edit` (Wegpunkte), `ownPlaces` (eigene Stellen), `places` (Gefahren, OSM, Stellen-Tour), `chart` (Höhenprofil), `tribs` (Nebenflüsse, Flussname), `camp`, `favoritesUi`, `exportUi`, `mobile` |
| `src/satNow.ts`, `src/satState.ts` | Aktuelles Satellitenbild (neueste wolkenfreie Sentinel-2-Szene, nur Datum + Bild, keine Deutung) |
| `src/shareLink.ts`, `src/notes.ts` | Tour-Link kodieren/dekodieren; Checklisten-Felder |
| `src/frozen/` | eingefrorene Funktionen (Schwallstellen-Erkennung/Lernen, GitHub-Upload, Engstellen, NVE, Wetter) – siehe `src/frozen/README.md` |
| `src/hike.ts` | Verbindungswege zu Fuß: Dijkstra über Gehzeit (Tobler, weglos/Wasser/Gletscher-Faktoren), Fluss→Fluss (Mehrfachstart), Alternativen, DIN-33466-Zeit |
| `src/icons.ts` | Strich-Symbole für eigene und OSM-Stellen (sprachunabhängig, keine Buchstaben) |
| `src/route.ts` | Flusslauf zwischen Ein-/Ausstieg: Least-Cost-Pfad aus OSM + Sentinel-2 (NDWI) + Höhenmodell |
| `src/analysis.ts` | Profil (isoton, geglättet), Gefälleklassen, Hotspots, Steilstufen (≥ 8 m / 100 m) |
| `src/narrows.ts` | Schluchten (Talquerschnitt), verdeckte Klammen, optionale Sentinel-Engstellen |
| `src/power.ts` | Wucht = Strömungsleistung Ω = ρ·g·Q·S, kombinierte Bewertung, Wellen → Fließgeschwindigkeit |
| `src/discharge.ts` | Länderlinks zu offiziellen Pegeln (GloFAS-Abfrage 28.12.2026 entfernt) |
| `src/catchment.ts` | Einzugsgebiet oberhalb (Fluss + Zubringer flussaufwärts verfolgen, Bezugspunkte fürs Wetter, Fläche, Speicher) |
| `src/weather.ts` | Hinweise ohne Pegel: Jahreszeit + Abflussregime (`regimeOf`: Gletscher / Schneeschmelze / Regen) → Tendenz. Wetterabfrage (Open-Meteo) **eingefroren** seit 26.11.2026, Code bleibt |
| `src/gauges.ts` | Offizielle Pegel: SMHI, SYKE, NVE, PEGELONLINE, BAFU, ARSO, HD Tirol, Hub'Eau (FR), Südtirol; `matchGauge` (Zuordnung über den Flussnamen, am gleichen Fluss auch bis 8 km ober-/unterhalb) |
| `src/estimate.ts` | Abfluss für Pegel ohne Q aus Nachbarpegeln (Einzugsgebiet, Flusskilometer, Ausleitungs-Erkennung) |
| `src/dem.ts` | Höhen: AWS Terrarium global, Kartverket 1 m für Norwegen (WCS, ohne INTERPOLATION-Parameter!); feine Regionalmodelle über `demSources.ts` |
| `src/demSources.ts` | USGS 3DEP (USA), swissALTI3D (CH, STAC), ArcticDEM v4.1 (nur baumlos: IS, GL, Svalbard, Arktis-Kanada) als Web-Mercator-Kacheln, Schutzschalter je Quelle |
| `src/vectorWater.ts` | OSM-Gewässer aus OpenFreeMap-Vektorkacheln (Overpass nur Fallback) |
| `src/imagery.ts` | Esri-World-Imagery-Metadaten: Aufnahmedatum/Auflösung/feinste Stufe je Abschnitt |
| `src/esriTiles.ts` | Protokoll `esri://`: fehlende feine Esri-Stufen aus gröberer Kachel vergrößern (Tilemap), statt grauer Platzhalter |
| `src/profileChart.ts` | Höhenprofil (SVG): Klick → Karte springt zur Stelle; Leiste Bildabschnitte B1… (Datum, Tendenz) |
| `src/export.ts` | GPX (Track mit Höhen, Ein-/Ausstieg, Stellen als Wegpunkte), CSV, GeoJSON, Teilen-Menü (Gaia GPS) |
| `src/favorites.ts` | Favoriten (gemerkte Flussabschnitte, localStorage, Dubletten über Anfang/Ende ±30 m) |
| `src/resultCache.ts` | Zwischenspeicher der Analyse-Ergebnisse (IndexedDB) fürs schnelle Wiederherstellen der Tour |
| `src/storage.ts` | Browser-Speicher: Belegung, Speicher-voll-Erkennung, Linien ausdünnen |
| `src/camp.ts` | Zeltplatz-Filter: Lagerflächen (≤ 100 m Wasser, < 8 %, kein Wald/Sumpf, Abstand Straße/Gebäude, ≥ 5 Zelte) als Fläche; Lagerplatz setzt der Nutzer selbst |
| `src/osmPlaces.ts` | OSM-Stellen (whitewater=*, waterway=waterfall/weir/dam/lock_gate) entlang der Strecke, „aus OSM, nicht geprüft“ |
| `src/whitewater.ts` | (experimentell, Standard aus) Schwallstellen: Weißwasser im offenen Orthofoto (basemap.at, GURS DOF 2023, NÁTT Island), Streifenbild, Textur, Lernen; Abbruchkanten (`findBreaklines`) |
| `src/whitewaterStore.ts` | eigene Markierungen + gelernte Schwelle (localStorage, JSON-Export/-Import), Browser-Dekoder |
| `scripts/breakline-eval.mts` | Messung Gefahrenstellen gegen `tests/fixtures/abbruchkanten.json` |
| `scripts/whitewater-eval.mts` | Messung gegen `tests/fixtures/schwallstellen.json`, Kontrollbilder (Fluss gerade gezogen) |
| `scripts/tirol-mirror.mjs` + `.github/workflows/pegel-tirol.yml` | Tirol-Pegel (kein CORS) alle 30 min in Branch `pegeldaten` spiegeln, Archiv der Tagesmittel `tirol-archiv/` (≤ 400 Tage, Branch = 1 Commit) |
| `tests/*.test.ts`, `tests/e2e/` | Unit-Tests, Browser-Test (~68 Prüfungen), Screenshot-Skript |

Netzwerk in der Cloud-Umgebung „Packraft-Planer“: erlaubte Hosts sind dort hinterlegt; neue
Datenquellen brauchen ggf. einen weiteren Host. Node-`fetch` braucht dort
`NODE_USE_ENV_PROXY=1 NODE_EXTRA_CA_CERTS=/root/.ccr/ca-bundle.crt` (curl geht direkt).

## Kalibrierung durch den Nutzer
Gefälleklassen: < 3 m/km Zahmwasser · 3–8 WW I · 8–15 WW II · 15–30 WW II–III · 30–60 WW III–IV · > 60 WW IV+.
Wucht-Grenzen (W/m): 300 / 1000 / 2500 / 6000 / 15000. Großvolumige Flüsse (Wuchtwasser) dürfen
nicht zu leicht eingestuft werden – deshalb „kombiniert“ (schwierigere aus Gefälle und Wucht) als Standard.

## Bedienung (Nutzerwünsche 26.11.2026)
- Kein Hintergrund „Orthofoto AT“ (nur Österreich; App dient v. a. Expeditionen) – basemap.at bleibt nur für die Auswertung.
- Kein farbiges Band neben der Strecke für Bildabschnitte; Zuordnung über Profil-Leiste + kleines Schild.
- Höhere Auflösung nur als Anzeige/Link (Google Maps/Earth, Apple); keine kostenpflichtigen Kachel-APIs.
- Ergebnisseite knapp: oben nur Länge, Höhe, Höhenverlust, Ø Gefälle, steilster Abschnitt (Titel = Flussname);
  Herleitung, Pegel-Details, Bildquellen, Erkennungsregeln eingeklappt (`details.more`).
- GPX: Steilstrecken (≥ 15 m/km) als eigene Tracks + Wegpunkt (Standard), Teilung nach Gefälle und km-Punkte optional;
  Gaia liest keine Farben. Teilen-Knopf = allgemeines Teilen-Menü (Gaia erschien dort beim Nutzer nicht → Hinweistext).

## Referenzflüsse und bekannte Ergebnisse
- **Soča (SI)** Srpenica–Trnovo, Soča-Dorf: Hauptreferenz, Literatur WW II–III+.
- **Koritnica (SI)**: Mäander/Schlucht, Einstieg am Ende der Kluže-Schlucht – Testfall fürs Tracking.
- **Sjoa (NO)**: Ridderspranget, Åsengjuvet, Playrun, Åmot – Kartverket 1 m.
- **Nahe Kirn–Monzingen (DE)**: max. WW II, meist WW I; Testfall „Route nicht auf Straße/Bahn“.
- **Markarfljót (IS)**: Wuchtwasser, großer Wasserfall am Schluchtbeginn; Island hat keine offene Pegel-API.
- **Oulankajoki (FI)**: Modell 4–15× zu niedrig, SYKE-Pegel maßgeblich. **Piteälven (SE)**, **Lahn/Isar (DE)**.
- **Sanna (AT)** Einstieg [10.4910, 47.1176] → Landeck [10.5630, 47.1436]: Pegel Landeck Bruggen
  (~5 m³/s im Nov.), GloFAS ~10× zu hoch.
- **Inn, Imster Schlucht (AT)** [10.7450, 47.2164] → [10.8976, 47.2642] (Screenshot-Zoom 12.2):
  Pegel Imst/Magerbach veröffentlichen öffentlich nur die Wasserstandsklasse; RiverApp zeigt Magerbach 25.11. ~74 m³/s,
  190 cm (eigener Datenzugang). App-Schätzung Magerbach 64–75 m³/s (Schwall).
- **Salzach Taxenbach – Lend (AT)** [12.9640, 47.2925] → [13.0480, 47.2990]: breiter, milchiger Fluss; Nutzer meldete
  fehlende Schwallstellen → relatives Weißwasser-Kriterium + ±45-m-Streifen (3/6 sichtbare Schwälle, vorher 0/6).
- **Charyn/Şarın (KZ)** [79.1009, 43.3599] → [79.1631, 43.4215] (Zoom 12.6): Esri 0,34 m, aber nur bis Stufe 17 → Testfall Vergrößerung/„Schärfer ↗“.
- **Ötztaler Ache (AT)** Tumpen [10.9111, 47.1610] → Ötz [10.8930, 47.2050] (Zoom 12.7): Gletscherfluss (9,3 %).

## Umbau 26.11.2026 (zweite Runde, Nutzerentscheidung)
- „Fluss aus OSM“ entfernt (lud zu lange). Strecke: Ein-/Ausstieg, Zeichnen, Referenz; Ein-/Ausstieg-Schilder ziehbar,
  Modus „Strecke bearbeiten“ (`routeEdit`: Ankerpunkte + Teilstücke, nachgezogen oder gerade).
- Keine konkreten Wetterdaten; Hinweise aus Jahreszeit, Aufnahmedatum, Regime. **Einzugsgebiet-Anzeige entfernt**
  (Nutzer 27.11.2026: unzuverlässig, kaum Nutzen) – nicht wieder einbauen.
- Pegel nur gemessen und selber Fluss (keine Schätzungen anzeigen, `estimate.ts` bleibt im Code).
- Eigene/OSM-Stellen mit Symbolen statt Buchstaben (`src/icons.ts`).
- Tour (`trip`, `active` in main.ts): mehrere Abschnitte + Verbindungswege, Klick wechselt, „Zurücksetzen“ löscht alles,
  Tour-GPX. Nebenflüsse blau gestrichelt (`loadTribs`), Klick → Abschnitt bis zur Mündung. Verbindungsweg (`#hike-btn`):
  Fluss → Fluss oder Punkt → Punkt, Ziel kürzeste Gehzeit, bis zu 2 Alternativen.
- Nutzer 27.11.2026: Verbindungswege dürfen nicht über zu steile Hänge (auch hochalpin, Test Neuseeland Südinsel)
  und keine Flüsse queren, wenn es Alternativen gibt; vorhandene Wege bevorzugen (`HIKE` in hike.ts).
  Eigene Stellen: Wehr/Gefahrenstelle ohne Grad (unter „Planung“), „Verschieben“-Knopf, Fenster nie vom Höhenprofil
  verdeckt (`keepPopupVisible`), aktive Werkzeug-Knöpfe hervorgehoben. 3D-Rundflug: Klick-Handler nur auf
  `#basemap button[data-base]` (sonst blenden ⟲ ⟳ N Rundflug alle Hintergründe aus).

- Nutzer 27.11.2026 (2): Tour wird gespeichert (`packraft.trip`, `saveTrip`/`restoreTrip`) und beim Neuladen
  wiederhergestellt; Löschen nur bewusst (✕, „Zurücksetzen“ mit Rückfrage, „Alle löschen“ bei eigenen Stellen).
  Tour-Feld ab dem ersten Fluss, frühere Flüsse kräftig + Nummern-Schild. Marker-CSS nie `position: relative`
  (sonst verrutschen Symbole beim Zoomen).

- Nutzer 27.11.2026 (3): Höhenprofil einklappbar (`#profile-toggle`), eigene Stellen als Liste in der linken Leiste
  (`#own-panel`, ✕ je Stelle), Rückgängig ↶ / Strg+Z (`pushUndo`/`undo`), „Zurücksetzen“ leert alles (Tour + eigene Stellen,
  mit Rückfrage). Nebenflüsse: Zoom-13-Kacheln + Overpass, auch unbenannte, Mündung ≤ 500 m (Lainioälven).
  Tour-GPX ohne Pfeil-Sonderzeichen (Gaia hing beim Import), mit Ein-/Ausstieg-Wegpunkten.
- Nutzer 27.11.2026 (4): Gaia liest das Tour-GPX jetzt. Tour-GPX enthält alle eigenen Stellen + OSM-Stellen als
  Wegpunkte, **keinen** „höchsten Punkt“ (auch nicht auf der Karte). Nebenflüsse nur relevante Größe (Fluss-Klasse,
  benannte Bäche ≥ 4 km). Overpass-Abfragen laufen nacheinander (Warteschlange, bei 429 ein zweiter Versuch) – parallele
  Abfragen ließen die OSM-Wasserfälle (Tollåga) ausfallen; „Erneut laden“-Knopf bei OSM-Fehler.
- Verbindungsweg anklicken → Höhenprofil unten (`renderHikeProfile`, Steigung in % farbig, Hover/Klick wie beim Fluss).
- Bildbezug: Pegel/Wasserstand gelten für das **Detailbild der feinsten Esri-Stufe** (`imageryAt(p, "max")`), weil der
  Nutzer immer stark vergrößert prüft. Kopfzeile fragt die gerade sichtbare Stufe ab (alle Metadaten-Ebenen bis 150 m) und
  warnt „anderes Bild als die Detailansicht“ (Tollåga: grobes Bild mit Schnee, Detailbild 06.08.2024 ohne).

- Nutzer 30.11.2026: Blöcke Paddeln (blau) / Zu Fuß (orange); Seitenleiste + Höhenprofil einklappbar (Knöpfe groß/mittig);
  „Strecke bearbeiten“ entfernt → Wegpunkte immer direkt (`renderEditHandles`, Popup „Wegpunkt hier einfügen/löschen“,
  `routeEdit.kind` fluss/weg, Weg: `hikeFromEdit`); „Zeichnen“ = „Wegpunkte setzen“; Verbindungsweg nur Punkt → Punkt,
  Sumpf (Art 5) meiden, Wasser ×2000, „Nur die gewählte Route behalten“; Zuflüsse benannt ≥ 10 km (`baseName`);
  Walze im Auswahlfenster ausgeblendet; Hinweise gekürzt (Gaia/OSM/Tour-Text weg); Tour-GPX auch unten.
  Regime: `glacierAreaNearLines` (5 km, anteilig) + `isGlacial` ≥ 2 % und ≥ 5 km².
- Nutzer 30.11.2026 (2): „Wegpunkte setzen“ gehört zu **Zu Fuß** (`#draw-btn`, eigener Wandertrack `own: true`, Teilstücke gerade);
  am Fluss **nur Ein-/Ausstieg ziehbar** (keine Zwischen-Wegpunkte). Zu Fuß **grün** (#2e7d32) statt orange. Aus der Oberfläche
  entfernt (Code bleibt, Eingaben versteckt): NVE-Schlüssel, Schwallstellen-Erkennung + GitHub-Schlüssel, Engstellen (`opt-width`).
  Ladeanzeige (`#map-loading`, `#loading`, Zähler `track()`). **Ein GPX-Knopf** unten (`#export-panel`, `gpxText()` = ganze Tour).
  Pegel = blaues Symbol „Pegel“ (`.gauge-marker`), kein roter Punkt mehr.
- Nutzer 30.11.2026 (2): **Zeltplatz-Filter** (`#camp-btn`, `src/camp.ts`) = nur Fläche zum Drüberlegen, ein-/ausschaltbar,
  keine Einzelvorschläge – finale Plätze setzt der Nutzer **nur über „Eigene Stellen“** (Flächenklick löst nichts aus, Nutzer
  01.12.2026). Alle Flächen **nur grün** (keine Gelb-Stufe, Modell zu grob); Hochwasser nie ausschließen. Wald bestmöglich ausschließen (OSM + Sentinel-2), Straßen/Gebäude
  ausschließen, Hang bis 8 %, Platz für ≥ 5 Zelte. Gilt auch für Verbindungswege (Wasser = jedes Gewässer ≤ 100 m).
- Nutzer 02.12.2026: **Favoriten** ersetzen die Referenzstrecke in der Oberfläche (`src/favorites.ts`, localStorage
  `packraft.favorites`, nur dieses Gerät, kein Export): ☆/★ am Ergebnistitel (`#fav-toggle`) und je Flussabschnitt der Tour;
  Liste im Block Paddeln (`#fav-list`): Klick = neu analysieren und **an die Tour anhängen**, ✕ = löschen (Rückfrage).
  Referenzstrecken (`PRESETS`, `#preset`/`#load-preset`) nur noch versteckt für den Browser-Test. Zu-Fuß-Knöpfe im Stil
  von „Ein-/Ausstieg“ (hell), aktiv grün.
- Nutzer 02.12.2026 (2) – Prüfung umgesetzt: Esri-Bilddaten als **Sammelabfrage** (`imageryAtMany`: 1 Anfrage je Ebene,
  Zuordnung über Umrisse; Kopfzeile zwischengespeichert + 0,5 s verzögert) → 6 statt ~130 Anfragen; OSM-Stellen (Overpass)
  blockieren die Ladeanzeige nicht mehr (Zeitlimit 30 s). **Ergebnis-Zwischenspeicher** (`src/resultCache.ts`, IndexedDB,
  Schlüssel = Einstellungen + Linie, 60 Tage/40 Einträge): Tour beim Neuladen sofort, nur Pegel/Luftbild/OSM frisch.
  Favoriten-Name „Fluss · Einstiegsort – Ausstiegsort“ (Nominatim-Rückwärtssuche `placeName`), ✎ umbenennen (`renamed`).
  Handy (≤ 760 px): Werkzeugleiste `#mobile-bar` unter Karte/Profil spiegelt die Knöpfe + Anleitung, kein ‹-Pfeil.
  Flussname ohne Kacheln über Nominatim (`riverNameFromNominatim`). Speicher (`src/storage.ts`): Linien auf ~1 m (r5),
  bei vollem Speicher ausgedünnt (Douglas-Peucker 3 m), Warnung `#storage-warn`, Favoriten nie gekürzt.
  e2e: externe Quellen (Island NÁTT, Esri-Datum) einmal wiederholt, Liste „WIEDERHOLT“ am Ende.

- Umbau 02.12.2026 (Nutzer: D → C → B): main.ts aufgeteilt. Module importieren Zustand aus `main.ts` (zyklisch, daher
  **keine Top-Level-Seiteneffekte in ui/*-Modulen**, nur Funktionen/Konstanten; Verdrahtung über `init…()` aus main).
  Zuweisen nur über Setter (`setCurrent`, `setRouteEditRaw`, `setSelectedD`, `setLabelPopup`, `setMovingLabel`,
  `nextRunId`, `markDragEnd`).

- Nutzer 02.12.2026 (Schritt C): **Tour-Link** (`src/shareLink.ts`, `src/ui/share.ts`): Tour (Linien ausgedünnt ≤ 3 m),
  angezeigte eigene Stellen, Checklisten → JSON → deflate-raw → Base64url hinter `#t=`; Öffnen mit Rückfrage, ersetzt die Tour
  (↶ möglich), Hash wird danach entfernt; > 60 000 Zeichen → Hinweis „GPX teilen“. **Checkliste** je Abschnitt
  (`src/notes.ts`: Genehmigung, Shuttle, Notausstiege, Mobilfunk, Literatur, Notiz) im Tour-Eintrag, gespeichert, im Link,
  im GPX (`<desc>` „Checkliste: …“), im Bericht. **Tourbericht** (`src/ui/report.ts`, `#report` + `@media print`,
  `window.print()` → „Als PDF sichern“): Kartenbild, Kennzahlen, Profil-SVG, Stellen mit Google-Maps-Links, Pegel, Checkliste.
  **Hinweis beim ersten Öffnen** (`#first-hint`, localStorage `packraft.hintSeen`): Planungshilfe, ersetzt keine Besichtigung.

- Nutzer 02.12.2026 (Schritt B1): **Aktuelles Satellitenbild** (`src/satNow.ts`, Anzeige `loadSat`/`satHtml` in `ui/flow.ts`):
  neueste Sentinel-2-Szene (60 Tage, Fluss ≥ 60 % wolkenfrei laut SCL) → nur Datum + „Bild einblenden“ (Echtfarben-COG als
  `image`-Ebene). **Keine Deutung des Bildes** (Nutzer: keine Aussagen zu Schnee/Eis/Vereisung/Wassermenge) – nicht wieder einbauen.
- 6-Fluss-Prüfung 02.12.2026 → behoben: Ein-/Ausstieg > 60 m neben jedem Gewässer wird auf den Hauptfluss gesetzt
  (`snapEndsToRiver` in route.ts, Hinweis in der Statuszeile; Klick auf einen Bach bleibt); Pegel am gleichen Fluss
  (`matchGauge(..., riverName)`, Flussname aus `catchment.river`) gilt ohne Modellprüfung, solange Faktor 0,05–20, bis 8 km
  jenseits der Enden; Stollen/Kanal/Ausleitung im Stationsnamen zurückgestuft (Ubaye: „tunnel“ 55 l/s, richtig Roche-Rousse
  12,9 m³/s); Hub'Eau-Stationen nur im Ausschnitt (`bboxQuery`, 8 s → ~1 s); GPX-Tracks in Tour-Reihenfolge.

- Prüfung an 6 neuen Flüssen 07.12.2026 (Hvítá, Inn Engadin, Arkansas, Soča, Isar, Kawarau) → behoben: findet sich kein Fluss nahe
  **beider** Enden, wird jedes Ende einzeln auf den nächsten benannten Fluss gesetzt (`snapEndsToRiver`); verlässt die Linie trotzdem
  das Wasser (Teilstück ≥ 300 m > 100 m neben jedem OSM-Gewässer oder Ende > 100 m daneben), roter Warnkasten `#route-warn`
  (`src/offRiver.ts`, `offWaterStretches`/`distToWater` in route.ts) – vorher Soča 603 m/km ohne Warnung. Zeitlimits in
  `loadFlowInfo` (`src/net.ts`: `withTimeout`, Vektorkacheln 15 s je Anfrage); Esri-Bildinfo einmal wiederholt, Kopfzeile ohne
  Treffer nicht zwischengespeichert und beim Ortswechsel geleert.
- Nutzer 24.12.2026 – **Handy-Prüfung** (iPhone-Emulation, alle Vorschläge A–D umgesetzt, `src/ui/mobile.ts`, CSS-Block
  „Handy-Prüfung“): Fadenkreuz + „Hier setzen“ (`#crosshair`, `#mobile-set` → `map.fire("click")` in Kartenmitte) in
  Punkt-Modi; Trefferzonen `section-hit`, `tour-river-hit`, `tour-hike-hit` (28 px, unsichtbar – Klick-Handler hängen dort);
  `body.tool-active` / `data-mode` → Schilder ohne Tipps; Kurzergebnis `#mobile-sum`; Menü `#mobile-more`; Popup
  „Eigene Stelle“ mit `className: "sheet"` = Blatt unten; Profil: „m ü. M.“ oben, Tooltip zweizeilig; Handy-Texte über
  `touchText`. Desktop unverändert. Prüfskript-Muster: Playwright `devices['iPhone 13']`, `page.touchscreen.tap`.
- Prüfung Desktop + Handy 28.12.2026 → behoben: deutsche Reste („Talenge“, „Ausleitung“) und Ausleitungs-Erkennung auf englische
  Pegel-Notizen umgestellt (`/residual-flow|diversion/` in `ui/flow.ts` – nach Übersetzungen Text-Regex prüfen!); Handy-Kurzergebnis
  beobachtet `#res-title`; Esri-Bildinfo mit Zeitlimit (`timedFetch` 12/15 s in imagery.ts, Kopfzeile „capture date unavailable“);
  Orthofoto-Kacheln mit Zeitlimit, erste Runde ohne Antwort → „… not reachable“; Handy quer (`max-height: 500px`) Profil eingeklappt
  ohne die gespeicherte Wahl zu ändern; Strecken-Popup am Handy als Blatt; „Save spots“ = immer Datei `my-spots-…json` (nie Upload);
  Ortssuche mit „Searching …“ + 15 s; `#mode-help` am Handy über `touchText`; `#panel > * { flex-shrink: 0 }` (Statuszeile lief über);
  Einheiten in der Tour-Liste mit geschütztem Leerzeichen; Tippflächen ≥ 32 px für kleine Links; CSV/GeoJSON-Knöpfe mit Erklärung.
- Nutzer 28.12.2026 (2): App heißt **„Trail to River“** (Titel, GPX `creator`, Bericht; interne Schlüssel `packraft.*` bleiben).
  Rückfragen nie mit `confirm()`/`prompt()` (Knöpfe in Browsersprache, z. B. „Abbrechen“) → `askConfirm`/`askText` in
  `src/ui/dialog.ts`; e2e bestätigt sie per `AUTO_OK` und meldet jeden Browser-Dialog als Fehler. Höhenprofil am oberen Rand
  ziehbar (`#profile-resize`, je Ansicht `packraft.profileHeight.d`/`.m`, Doppelklick = Standard, Profil ≥ 140 px, Karte ≥ 140 px).
- Nutzer 28.12.2026 (3): **Markenkit** umgesetzt – Farben als CSS-Variablen in `style.css` (`--accent` Tanne #34432F, `--river`
  Gletscherblau #6496A3, `--river-ink` #46727E für Flächen mit weißer Schrift, `--foot` Tanne; dunkel: Grund #1b211e, Akzent
  #6E9FAB, Zu Fuß Flechte #DDE0CC), Schrift „Avenir Next“. Logo einzeilig inline in `index.html` (`.logo`, Farben über
  `--logo-*`), Zeichen für den Bericht in `src/logo.ts`, Icons in `public/` (favicon.svg = Kleinzeichnung, app-icon.svg,
  apple-touch-icon/icon-192/512.png, manifest.webmanifest). **Kartenfarben unverändert** (Gefälle-Farben, Verbindungsweg grün,
  Marker) – Sichtbarkeit auf dem Luftbild.
- Nutzer 28.12.2026 (4): **Namen über dem Luftbild** (OpenFreeMap-Ebenen `names-*`, Schalter „Names“ `#names-on`, localStorage
  `packraft.names`, bei Topo ausgeblendet); Unterzeile „Gradient analysis … prototype“ entfernt; **Favoriten als Aufklappmenü**
  (`#fav-open` + `#fav-list`, `setFavMenu`/`initFavMenu`, Handy-Menü öffnet es); Verbindungsweg: Wege-Bonus schwächer
  (`HIKE.offTrail` 2,5 → 1,6). **Flusslauf übers Gebirge** (Soča Bovec → Tolmin lief über Drežnica, +700 m): Ausschnitt wird
  vergrößert, wenn der Weg in Fließrichtung > 80 m steigt (`maxClimb`, `CLIMB_MAX_M`), Verfeinerungsstücke schließen den groben
  Verlauf ein (vorher schnitten sie den Bogen bei Srpenica ab). **Nebenflüsse und OSM-Stellen standardmäßig aus**: Knöpfe
  `#tribs-btn`/`#osmp-btn` im Block Paddle (localStorage `packraft.showTribs`/`.showOsmPlaces`); der Flussname kommt weiter aus `loadTribs`.
- Nutzer 28.12.2026 (5): **Feinschliff der Oberfläche** (nur Aussehen, keine Funktion). Skalen als Variablen in `style.css`: Schrift
  `--fs-xs…xl` (11/12/14/16/18 px), Strichstärken 400/500/600, Radien `--r-s/m/l` (4/8/12 px), Abstände im 4-px-Raster, Knöpfe/Felder
  `--control` 36 px – neue Regeln darauf aufbauen, keine Einzelwerte. **Symbole statt Schriftzeichen** (★ ✕ ▾ ↶ …): Vorlagen
  `<symbol id="i-…">` in `index.html`, in TypeScript `uiIcon()` aus `src/icons.ts`; Paddle/On foot tragen Fluss/Berg aus dem Logo.
  Favoriten-Sterne: Zustand über `aria-pressed`. Stellen-Tour ohne Stellen gesperrt (`renderTourNav`). Kartenfarben unverändert.
- Nutzer 28.12.2026 (6): Hintergrund **„Sentinel-2“ = nur das aktuelle Bild** (EOX-Mosaik 2023 entfernt): neueste Szene der letzten
  60 Tage, im Kartenausschnitt ≥ 60 % wolkenfrei laut SCL (`latestViewImage` in `satNow.ts`), als Bild-Ebene `s2-now`
  (`src/ui/satBase.ts`), lädt erst bei Auswahl und nach Verschieben/Vergrößern neu, unter Zoom 10 nur Hinweis; Datum in `#img-date`.
  Keine Deutung (Winter: Talnebel erscheint weiß, SCL hält ihn oft für Schnee). Knopf Esri heißt **„Satellite“** (vorher „Aerial“);
  übrige Texte „aerial image“ bleiben.
- Nutzer 28.12.2026 (7): **Karte stufenlos drehen** (`src/ui/rotate.ts`): MapLibre dreht schon mit zwei Fingern (Touch),
  rechter Maustaste/Strg + Ziehen; ergänzt Trackpad-Drehgeste in Safari (GestureEvent, dreht + zoomt um den Fingerpunkt, nur bei
  `pointer: fine`) und Alt/Option + Scrollen (Chrome/Firefox haben keine Drehgeste). Knöpfe ⟲ ⟳ N bleiben (3D).
- Nutzer 28.12.2026 (8): **Ländergrenzen** (weiß strichpunktiert) und Ländernamen (bis Zoom 9) über Satellite/Sentinel-2, OSM-Vektorkacheln,
  Ebenen `names-border*`/`names-country`, geschaltet mit „Names“; liegen unter Strecke und Tour.
- Nutzer 28.12.2026 (7): **Quellen und Lizenzen** – Seite „Data & licences“ (`#licences` in `index.html`,
  `src/ui/licences.ts`, Link in der Fußzeile): **jede neue Datenquelle dort mit Lizenz und Pflichtnennung eintragen.** Open-Meteo wird
  nicht mehr abgefragt (frei nur nicht-kommerziell; `weather.ts` bleibt eingefroren) – nicht wieder einbauen. Pegelauswahl jetzt über
  den **Flussnamen** (`matchGauge` mit `rivers`/`riverAt`, `riverNameAt`/`riverNamesAlong` in `vectorWater.ts`): Anbietername oder
  OSM-Name an der Station; SMHI/SYKE nennen nur das Einzugsgebiet, zählt nicht. Pegel an anderen Flüssen entfallen ganz.
- Schritt 4 (02.12.2026): **feinere Höhenmodelle** je Region (`src/demSources.ts`, `fineSourceFor`): 3DEP, swissALTI3D, ArcticDEM
  (Oberflächenmodell → nur baumlose Gebiete; Oulankajoki/Wald verworfen). Flusslauf-Nachziehen und Zeltplatz-Filter ohne feine
  Modelle (`compositeTileLoader(..., fine=false)`, sonst zu viele Kacheln). Analyse-Zoom 14 in diesen Regionen, Querprofile auf
  denselben Kacheln. Cloud-Umgebung: Hosts `elevation.nationalmap.gov`, `data.geo.admin.ch` freigegeben (02.12.2026).
  Vergleichstabelle in README.

## Eigene Stellen / OSM (Nutzerentscheidung 26.11.2026)
- Automatische Schwallstellen-Erkennung **eingefroren**: Standard aus (`opt-ww`, localStorage `packraft.wwAuto`), nur unter
  „Analyse-Parameter“ als experimentell; Regler/Grad/Lernen eingeklappt (`#ww-tune`). Code nicht löschen.
- „Eigene Stellen“ (Knopf `#own-btn`, Modus `ww-label`): Planungswerkzeug weltweit, auch ohne Analyse; Arten aus
  `LABEL_KINDS` (Planungsarten `plan: true` zählen nie fürs Lernen), Standard „in der Karte anzeigen“, verschieben/löschen, im GPX.
- Ohne Luftbild-Auswertung keine Gefahrenstellen „Abbruchkante“/„Stufe mit Weißwasser“ – nur „nicht einsehbare Klamm“
  und eigene Gefahrenstelle/Holz; Steilstrecken zeigt die Gefälle-Farbe.
- Nächste Schwerpunkte: weltweit Wirksames (OSM-Stellen ✓, Pegel weiterer Länder, Qualität Gefälle/Steilstufen/Schluchten).
  Wanderverbindungen zwischen Flüssen: siehe „Umbau 26.11.2026“ (PR B).

## Schwallstellen (Weißwasser) – Vorgaben des Nutzers (Funktion experimentell)
- Nur markieren, nicht einschätzen; Schwallstellen mit Wellensymbol ohne Nummer. Wehre ebenfalls markieren.
- Gefahrenstelle = **rote Welle** (einziges Gefahrensymbol, `hazards()` in main.ts). **Nutzerregel 11/2026:** nur
  (1) deutlicher Höhenverlust **und** im Luftbild Abbruchkante (`findBreaklines`) oder deutliches Weißwasser
  (Steilstufe + starke Schwallstelle), oder (2) Fluss wegen Verengung nicht sichtbar (Klamm, steil; mit Orthofoto
  nur wo auch dieses kein Wasser zeigt). **Keine** Gefahrenstelle aus dem Höhenmodell allein (Brücken, Kiesbänke).
  Referenzbilder des Nutzers: Desktop-Ordner „Gefahrenstellen“ und „Stromschnellen“ (nur über Remote Control erreichbar). Keine ▼- und K-Marker
  mehr (Klammen erscheinen als Schlucht S). Abbruchkanten
  trainiert an Selfoss/Dettifoss/Hafragilsfoss (NÁTT); Messung `scripts/breakline-eval.mts` (3/5, 0 Fehlalarme seit
  „Gischt muss glatt sein“; Krimml im Schatten nicht erkannt). NAIP (USA) seit 11/2026 als Bildquelle. Hotspot-Marker entfernt (Gefälle zeigen die Abschnittsfarben).
- Sanna-Referenz (vom Nutzer bestätigt): Schiefes Eck (WW III, 90°-Rechtskurve bzw. kurz davor),
  Pianser Schwall (stärkster Weißwasseranteil), Wehr Landeck; Oberlauf an der Straßengalerie WW II–III = neutral.
- Empfindlichkeits-Regler 1–9 (`tunedParams`: Regler × Flussbreite, localStorage `packraft.wwSensitivity`).
  Ohne auswertbares Luftbild **keine** Schwallstellen, nur deutlicher Hinweis (Nutzerwunsch).
- Eigene Markierungen (Art + Grad + Notiz, Bildmerkmale) überstimmen die Erkennung (`applyLabels`); Modell
  `trainGradeModels` (logistische Regression je Stufe „alle / ab WW II / III / IV“, je ≥ 5 Beispiele) ersetzt die
  feste Schwelle nur, wenn nachweislich besser (`modelUsable`); Auswahl „Schwälle ab …“ (localStorage `packraft.wwMinGrade`). Teilen mit anderen Nutzern:
  GitHub-Konto als Hürde abgelehnt – später gemeinsam brainstormen.
- Markierungen des Nutzers: Upload aus der App nach `daten/markierungen/*.json` (GitHub-Schlüssel nur im Browser,
  localStorage `packraft.ghToken`) → dort auswerten, Grundmodell daraus bauen.
- Referenzbilder des Nutzers kommen per Upload ins Repo (Ordner „Gefahrenstellen“/„Stromschnellen“) und werden ergänzt.
- Nur offene Orthofotos auswerten (Esri/Google/Apple nur Anzeige). Sentinel-2 ist dafür zu grob.
  Zielregionen für später: Island, Skandinavien, Nordamerika, Zentralasien, Neuseeland (Recherche im README).
- Kostenlose Schlüssel (MML Finnland, LINZ) erst später, wenn der Nutzer es will.

## Offene Punkte / Ideen
- **Später (Nutzer 26.11.2026, noch nicht umsetzen):** Gaia importiert die Route als einen zusammenhängenden Track –
  Abschnitte (z. B. nach Gefälle) sollen in Gaia getrennt erscheinen. Export zu Gaia funktioniert sonst sehr gut.
- Prüfauftrag für einen neuen Chat (Funktionstest, Fehler, Risiken, Optimierungen, 80/20-Fazit): `docs/PRUEFAUFTRAG.md`.
- Weißwasser: Kalkblöcke am Ufer vs. Schaum, Weißwasser im Schatten; weitere offene Orthofotos;
  Abbruchkanten im Schatten/als Kaskade (Krimml); Markarfljót, sobald das NÁTT-Mosaik dort Bilder hat.
- Tirol: Archiv der Tagesmittel erst ab 24.11.2026 → Eichung ab ~10 Tagen, Aufnahmetage älterer Luftbilder
  bleiben ohne Messwert (eHYD-Jahrbuch nur bis Vorjahr−1, kein dokumentierter Endpunkt).
- Inn bei Imst/Magerbach: geschätzt aus Innsbruck (unterhalb), weil Landeck Perjen in der Restwasserstrecke liegt
  (Perjen enthält die Sanna – nie zu Bruggen addieren). Imst ~61, Magerbach ~75 m³/s am 25.11.2026.
- Weitere Regionen: Bayern GKD (keine API, blockt Abrufe), Vorarlberg/Salzburg/Aosta (keine offene API), Zentralasien, weltweit.
- Tests mit lokalem Tirol-Spiegel: `TIROL_DIR=<ordner> SHOT=flow node tests/e2e/screenshot.cjs …` (siehe Kopf des Skripts).
- GitHub pausiert die Tirol-Action nach 60 Tagen ohne Commit → in Actions wieder aktivieren.
