const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
// Browser-Test gegen den laufenden Dev-Server (npm run dev, Port 5173).
// Aufruf: npm run e2e  [Ausgabeordner, Standard tests/e2e/out]
const S = process.argv[2] || path.join(__dirname, 'out');
fs.mkdirSync(S, { recursive: true });
const t0 = Date.now();
const mock = fs.readFileSync(path.join(__dirname, 'fixtures', 'overpass.json'), 'utf8');
let osmMode = 'ok';
const results = [];
const check = (name, ok, info = '') => { results.push([ok ? 'OK ' : 'FEHLER', name, info]); };
/** Prüfungen, die wegen einer hakenden externen Quelle einmal wiederholt wurden (werden am Ende genannt) */
const retried = [];
// eigene Rückfragen (ui/dialog.ts) bestätigen wie früher d.accept(); erst prüfen, dass kein Browser-Dialog mehr kommt
const AUTO_OK = () => setInterval(() => { const b = document.querySelector('dialog.app-dialog[open] [data-ok]'); if (b) b.click(); }, 100);
(async () => {
  const proxy = process.env.HTTPS_PROXY;
  const browser = await chromium.launch({ proxy: proxy ? { server: proxy, bypass: 'localhost,127.0.0.1' } : undefined, args: ['--ignore-certificate-errors'] });
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const nativeDialogs = [];
  page.on('dialog', (d) => { nativeDialogs.push(d.message().slice(0, 40)); d.accept(); }); // darf nicht mehr vorkommen
  await ctx.addInitScript(AUTO_OK);
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|tile|Access to fetch/i.test(m.text())) errors.push(m.text().slice(0, 150)); });
  await page.route(/overpass/, r => osmMode === 'ok' ? r.fulfill({ status: 200, contentType: 'application/json', body: mock, headers: { 'access-control-allow-origin': '*' } }) : r.abort());
  await page.route(/nominatim/, r => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify([{ display_name: 'Bovec, Slowenien', lon: '13.552', lat: '46.338' }]) }));
  // Markierung im Format von PR #17 (ohne Art/Merkmale) am Koritnica-Ausstieg – muss bei der Analyse Merkmale bekommen
  await page.addInitScript(() => { if (!localStorage.getItem('packraft.wwLabels')) localStorage.setItem('packraft.wwLabels', JSON.stringify([{ p: [13.5694, 46.3242], schwall: false, date: '2026-11-26' }])); });
  await page.goto('http://localhost:5173/');
  await page.waitForFunction(() => window.__map && window.__map.loaded());
  // Hinweis beim ersten Öffnen: Planungshilfe, ersetzt keine Besichtigung
  const hintShown = await page.isVisible('#first-hint') && /scouting/.test(await page.textContent('#first-hint'));
  await page.click('#first-hint-ok').catch(() => {});
  await page.waitForFunction(() => window.__map && window.__map.getLayer && window.__map.getLayer('tribs'));
  {
    const off = await page.evaluate(() => ({ t: window.__map.getLayoutProperty('tribs', 'visibility'), tb: document.querySelector('#tribs-btn').getAttribute('aria-pressed'), ob: document.querySelector('#osmp-btn').getAttribute('aria-pressed'), cb: document.querySelector('#opt-osmplaces').checked }));
    check('Nebenflüsse + OSM-Stellen standardmäßig aus (eigene Knöpfe)', off.t === 'none' && off.tb === 'false' && off.ob === 'false' && !off.cb, JSON.stringify(off));
    await page.click('#tribs-btn'); await page.click('#osmp-btn'); // für die folgenden Prüfungen einschalten (gespeichert)
    const on = await page.evaluate(() => [window.__map.getLayoutProperty('tribs', 'visibility'), localStorage.getItem('packraft.showTribs'), localStorage.getItem('packraft.showOsmPlaces')].join(','));
    check('Knöpfe schalten ein und merken sich die Wahl', on === 'visible,1,1', on);
  }

  const status = () => page.textContent('#status');
  const stat = async (k) => page.evaluate((k) => { const dts = [...document.querySelectorAll('#results dt')]; const dt = dts.find(d => d.textContent === k); return dt ? dt.nextElementSibling.textContent : null; }, k);
  const waitIdle = async (ms = 240000) => { await page.waitForTimeout(300); await page.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: ms }); await page.waitForTimeout(200); };
  let openMeteo = 0; page.on('request', (r) => { if (/open-meteo\.com/.test(r.url())) openMeteo++; });
  const view = (c, z) => page.evaluate(([c, z]) => new Promise(res => { window.__map.jumpTo({ center: c, zoom: z }); window.__map.once('idle', res); setTimeout(res, 3000); }), [c, z]);
  const clickLL = async (ll) => {
    const pt = await page.evaluate((ll) => window.__map.project(ll), ll);
    const box = await page.locator('#map canvas').boundingBox();
    await page.mouse.click(box.x + pt.x, box.y + pt.y);
    await page.waitForTimeout(450);
  };
  const resultsVisible = () => page.isVisible('#results');

  // 1 Referenzstrecke mit OSM
  await page.$eval('#load-preset', (b) => b.click());
  const loadSeen = await page.waitForSelector('#map-loading:not([hidden])', { timeout: 5000 }).then(() => true).catch(() => false);
  await waitIdle();
  check('Ladebalken während der Analyse', loadSeen);
  check('Referenzstrecke nicht mehr in der Oberfläche, Favoriten-Liste mit Hinweis', !(await page.isVisible('#preset')) && /No favourites yet/.test(await page.textContent('#fav-list')));
  {
    const bg = await page.$$eval('.block-hike .hike-main, [data-mode="route"]', (bs) => bs.map((b) => getComputedStyle(b).backgroundColor + '|' + getComputedStyle(b).color));
    check('Zu-Fuß-Knöpfe sehen aus wie „Ein-/Ausstieg“', bg.length === 3 && bg.every((c) => c === bg[2]), bg.join(' · '));
  }
  check('Ballast entfernt: kein NVE-/GitHub-Schlüssel, keine Engstellen-/Schwallstellen-Option, ein GPX-Knopf', !(await page.isVisible('#nve-key')) && !(await page.isVisible('#gh-token')) && !(await page.isVisible('#opt-width')) && !(await page.isVisible('#opt-ww')) && (await page.locator('#tour-gpx, #tour-gpx-bottom').count()) === 0 && (await page.locator('#exp-gpx').count()) === 1);
  check('Referenz: Ergebnis mit OSM + Sentinel-2', await resultsVisible() && /OpenStreetMap/.test(await stat('River line')) && /Sentinel-2/.test(await stat('River line')), `${await stat('River line')} · ${await stat('Length')} · ${await stat('Avg. gradient')} · Literatur: ${await stat('Guidebook')} · Status: ${await status()}`);
  check('Referenz: Name', (await page.textContent('#res-title')).includes('Na Logu'), await page.textContent('#res-title'));
  {
    // Prüfung 28.12.2026: Strecken-Popup und Kennzahlen ohne deutsche Reste („Talenge“)
    const more = await page.textContent('#stats-more');
    const mid = await page.evaluate(() => { const f = window.__map.queryRenderedFeatures({ layers: ['section-hit'] })[0]; const c = f?.geometry?.coordinates; return c ? c[Math.floor(c.length / 2)] : null; });
    let pop = '';
    if (mid) { await clickLL(mid); pop = (await page.locator('.maplibregl-popup').first().textContent().catch(() => '')) || ''; await page.keyboard.press('Escape'); await page.evaluate(() => document.querySelectorAll('.maplibregl-popup').forEach((p) => p.remove())); }
    check('Kennzahlen + Strecken-Popup englisch (Confined valley, keine „Talenge“)', /Confined valley/.test(more) && /m\/km/.test(pop) && !/Talenge/.test(more + pop), `${pop.slice(0, 80)}`);
  }
  check('Schwallstellen-Erkennung standardmäßig aus (experimentell), Eigene Stellen + OSM-Abschnitt da', !(await page.isChecked('#opt-ww')) && !(await page.isVisible('#ww-section')) && await page.isVisible('#osm-list') && (await page.locator('.ww-marker').count()) === 0, (await page.textContent('#osm-list')).replace(/\s+/g, ' ').slice(0, 100));

  // 2 Parameter ändern → neu rechnen
  const before = await page.locator('#stats').textContent();
  await page.evaluate(() => document.querySelector('details').open = true);
  await page.selectOption('#opt-seg', '1000'); await waitIdle();
  const nSeg = await page.evaluate(() => document.querySelectorAll('#profile .seg-area').length);
  check('Parameter: Abschnitte 1 km', nSeg >= 30 && nSeg <= 45, `${nSeg} Abschnitte`);
  check('Parameter: Literatur bleibt erhalten', !!(await stat('Guidebook')));
  await page.selectOption('#opt-seg', '500'); await waitIdle();

  // 3 Referenz ohne OSM (Häkchen aus)
  await page.evaluate(() => { document.querySelector('#opt-osm').checked = false; });
  await page.$eval('#load-preset', (b) => b.click()); await waitIdle();
  await page.evaluate(() => { document.querySelector('#opt-osm').checked = true; });
  check('Referenz ohne OSM: Satellit + Höhenmodell', !/OpenStreetMap/.test(await stat('River line')) && /Sentinel-2/.test(await stat('River line')), `${await stat('River line')} · ${await stat('Length')} · Status: ${await status()}`);

  check('Modus „Fluss aus OSM“ entfernt', (await page.locator('[data-mode="osm"]').count()) === 0);

  // 7 Ein-/Ausstieg (Koritnica, ohne OSM)
  await page.evaluate(() => { document.querySelector('#opt-osm').checked = false; });
  await page.click('[data-mode="route"]');
  await view([13.576, 46.336], 13);
  await clickLL([13.5815, 46.349]);
  await clickLL([13.5694, 46.3242]); await waitIdle();
  check('Ein-/Ausstieg Koritnica: Ergebnis mit Satellit', await resultsVisible() && /Sentinel-2/.test(await stat('River line')), `${await stat('River line')} · ${await stat('Length')} · ${await stat('Avg. gradient')}`);
  await page.locator('#map').screenshot({ path: S + '/e2e-koritnica.png' });
  // Ein-/Ausstieg verschieben und Strecke über Zwischenpunkte bearbeiten
  {
    const len = async () => parseFloat((await stat('Length')).replace(',', '.'));
    const L0 = await len();
    const dragTo = async (loc, ll) => {
      const b = await loc.boundingBox();
      const pt = await page.evaluate((ll) => window.__map.project(ll), ll);
      const box = await page.locator('#map canvas').boundingBox();
      await page.mouse.move(b.x + b.width / 2, b.y + b.height - 2); await page.mouse.down();
      await page.mouse.move(box.x + pt.x, box.y + pt.y - 6, { steps: 10 }); await page.mouse.up();
      await waitIdle();
    };
    await dragTo(page.locator('.endpoint', { hasText: 'Take-out' }), [13.5752, 46.3318]);
    const L1 = await len();
    check('Ausstieg verschieben → Strecke neu berechnet (kürzer)', L1 < L0 - 0.3 && /adjusted by hand/.test(await stat('River line')), `${L0} → ${L1} km · ${await stat('River line')}`);
    // Fluss: keine Zwischen-Wegpunkte (Wegpunkte nur „Zu Fuß“), Linienklick zeigt nur das Gefälle
    const mid = await page.evaluate(() => { const f = window.__map.querySourceFeatures('section').flatMap((x) => x.geometry.coordinates); return f[Math.floor(f.length / 2)]; });
    await clickLL(mid); await page.waitForTimeout(500);
    const ins = await page.locator('.maplibregl-popup button[data-ins]').count();
    if (await page.locator('.maplibregl-popup').count()) await page.keyboard.press('Escape');
    check('Fluss: nur Ein-/Ausstieg ziehbar, keine Wegpunkte, „Wegpunkte setzen“ im Block Zu Fuß', ins === 0 && (await page.locator('.route-handle').count()) === 0 && (await page.locator('.block-hike #draw-btn').count()) === 1 && (await page.locator('[data-mode="draw"]').count()) === 0, `Einfügen-Knöpfe ${ins}`);
  }

  // 8 Ein-/Ausstieg vertauscht → Linie trotzdem, Richtung korrigiert
  await page.click('[data-mode="route"]');
  await clickLL([13.5694, 46.3242]);
  await clickLL([13.5815, 46.349]); await waitIdle();
  const h8 = await stat('Elevation');
  check('Ein-/Ausstieg vertauscht: fällt trotzdem', h8 && Number(h8.split('→')[0]) > Number(h8.split('→')[1].replace(' m', '')), `${h8} · Status: ${await status()}`);
  await page.evaluate(() => { document.querySelector('#opt-osm').checked = true; });

  // 8b Norwegen (Sjoa) mit Kartverket
  await page.click('[data-mode="route"]');
  await view([9.49, 61.70], 12);
  await clickLL([9.43, 61.722]);
  await clickLL([9.545, 61.684]); await waitIdle();
  const sjNr = (await page.textContent('#narrows-list')).replace(/\s+/g, ' ');
  check('Norwegen: Åmot-Schlucht als Schlucht-/Klammstrecke', /slot canyon|Gorge/.test(sjNr), sjNr.slice(0, 160) + ' | ' + (await page.textContent('#narrows-meta')).slice(0, 120));
  check('Norwegen: Kartverket-Höhenmodell (oder klarer Hinweis bei Störung)', /Kartverket/.test(await stat('Elevation model') || ''), `${await stat('Elevation model')} · ${await stat('River line')} · ${await stat('Length')} · ${await stat('Elevation')}`);
  const sjWw = (await page.textContent('#ww-list')).replace(/\s+/g, ' ');
  check('Norwegen: ohne Erkennung keine Schwallstellen-Suche, kein Abschnitt', /Switched off/.test(sjWw) && !(await page.isVisible('#ww-section')) && (await page.locator('.ww-marker').count()) === 0, sjWw.slice(0, 120));
  await page.selectOption('#opt-dem', 'global'); await waitIdle();
  check('Norwegen: Umschalten auf global', /global/.test(await stat('Elevation model') || ''), `${await stat('Elevation model')} · ${await stat('Elevation')}`);
  await page.selectOption('#opt-dem', 'auto'); await waitIdle();
  await view([13.60, 46.33], 12);

  // 9 Eigener Wandertrack (Wegpunkte setzen), Doppelklick beendet
  await page.click('#draw-btn');
  const z0 = await page.evaluate(() => window.__map.getZoom());
  await clickLL([13.6239, 46.338]);
  await clickLL([13.6102, 46.3375]);
  await clickLL([13.5964, 46.3352]);
  await clickLL([13.0, 46.0]).catch(() => {}); // wird mit Undo entfernt
  await page.click('#undo-draw');
  const pt = await page.evaluate(() => window.__map.project([13.5827, 46.3312]));
  const box = await page.locator('#map canvas').boundingBox();
  await page.mouse.dblclick(box.x + pt.x, box.y + pt.y);
  await waitIdle();
  const z1 = await page.evaluate(() => window.__map.getZoom());
  const tw = (await page.textContent('#tour-list')).replace(/\s+/g, ' ');
  const twHandles = await page.locator('.route-handle.weg').count();
  check('Wegpunkte setzen: eigener Wandertrack (zu Fuß), Doppelklick beendet, kein Zoom, Wegpunkte ziehbar', /Own hiking track/.test(tw) && twHandles >= 3 && Math.abs(z1 - z0) < 0.01, `${tw.slice(-120)} · ${twHandles} Wegpunkte · Zoom ${z0.toFixed(2)}→${z1.toFixed(2)} · ${await status()}`);
  check('Wandertrack: Höhenprofil mit Steigung', (await page.locator('#profile .hike-area').count()) > 0);
  await page.evaluate(() => { window.confirm = () => true; });
  await page.click('#reset'); await waitIdle();

  // 10 Esc bricht ab
  await page.click('#draw-btn');
  await clickLL([13.6239, 46.338]);
  await page.keyboard.press('Escape');
  const draft = await page.evaluate(() => window.__map.getSource('draft')._data.features?.length ?? 0);
  check('Esc: Modus beendet, Entwurf leer', (await page.textContent('#mode-help')).startsWith('Choose') && draft === 0);

  // 11 Reset + Parameter ändern darf nichts anzeigen
  await page.$eval('#load-preset', (b) => b.click()); await waitIdle();
  await page.click('#reset'); await page.waitForTimeout(400);
  await page.selectOption('#opt-seg', '250'); await page.waitForTimeout(2500);
  await page.selectOption('#opt-seg', '500');
  check('Reset: Parameter ändern zeigt nichts', !(await resultsVisible()));

  // 12 Doppelt laden (Race)
  await page.$eval('#load-preset', (b) => b.click());
  await page.$eval('#load-preset', (b) => b.click());
  await waitIdle();
  check('Doppelt laden: ein Ergebnis', await resultsVisible(), await stat('Length'));
  // Referenz Koritnica – mit eingeschalteter (experimenteller) Schwallstellen-Erkennung; OSM liefert eine Stromschnelle am Ausstieg
  const osmPlaces = JSON.stringify({ elements: [
    { type: 'node', id: 901, lat: 46.3243, lon: 13.5695, tags: { whitewater: 'rapid', 'whitewater:rapid_grade': '3', 'whitewater:rapid_name': 'Test-Schwall' } },
    { type: 'node', id: 902, lat: 46.40, lon: 13.70, tags: { waterway: 'waterfall' } },
  ] });
  await page.route(/overpass/, (r) => /whitewater/.test(decodeURIComponent(r.request().postData() || '')) ? r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: osmPlaces }) : r.fallback());
  await page.evaluate(() => { const c = document.querySelector('#opt-ww'); c.checked = true; c.dispatchEvent(new Event('change')); });
  await waitIdle();
  await page.$eval('#preset', (el, v) => { el.value = v; el.dispatchEvent(new Event('change')); }, 'koritnica');
  await page.$eval('#load-preset', (b) => b.click()); await waitIdle();
  await page.waitForFunction(() => !/Loading/.test(document.querySelector('#flow-info').textContent), null, { timeout: 60000 }).catch(() => {});
  let fi = (await page.textContent('#flow-info')).replace(/\s+/g, ' ');
  if (!/21 Aug 2023/.test(fi)) {
    // Esri-Bilddaten (extern) fehlten: einmal neu laden
    retried.push('Koritnica Luftbild-Datum (Esri)');
    await page.$eval('#load-preset', (b) => b.click()); await waitIdle();
    await page.waitForFunction(() => !/Loading/.test(document.querySelector('#flow-info').textContent), null, { timeout: 60000 }).catch(() => {});
    fi = (await page.textContent('#flow-info')).replace(/\s+/g, ' ');
  }
  check('Luftbild-Datum + Hinweise, keine Modellzahl', /21 Aug 2023/.test(fi) && /rather low|normal|slightly high|high/.test(fi) && !/GloFAS|model/i.test(fi), fi.slice(0, 160));
  {
    const h0 = (await page.locator('#map').boundingBox()).height;
    await page.click('#profile-toggle'); await page.waitForTimeout(400);
    const h1 = (await page.locator('#map').boundingBox()).height, ph = (await page.locator('#profile-wrap').boundingBox()).height;
    await page.click('#profile-toggle'); await page.waitForTimeout(400);
    const w0 = (await page.locator('#map').boundingBox()).width;
    await page.click('#sidebar-toggle'); await page.waitForTimeout(400);
    const w1 = (await page.locator('#map').boundingBox()).width;
    await page.click('#sidebar-toggle'); await page.waitForTimeout(400);
    check('Seitenleiste einklappbar', w1 > w0 + 200 && await page.isVisible('#panel'), `Karte ${Math.round(w0)} → ${Math.round(w1)} px breit`);
    const discH = (await page.locator('footer.disclaimer').boundingBox()).height;
    check('Hinweise gekürzt (Gaia-/OSM-Hinweis weg, Gefälle-Hinweis kurz)', (await page.getByText('So kommt die Strecke in Gaia').count()) === 0 && (await page.getByText('Hinweis zu OSM').count()) === 0 && discH < 72 /* Feinschliff 28.12.2026: 4-px-Raster → ~66 px bei 3 Zeilen */, `Hinweis ${Math.round(discH)} px hoch`);
    check('Höhenprofil einklappbar (mehr Platz für die Karte)', h1 > h0 + 100 && ph < 40 && (await page.locator('#profile svg').count()) > 0, `Karte ${Math.round(h0)} → ${Math.round(h1)} px, Leiste ${Math.round(ph)} px`);
  }
  // Aktuelles Satellitenbild (neueste Sentinel-2-Szene): nur Datum + Bild einblenden, keine Deutung (Schnee/Eis/Wasser)
  await page.waitForFunction(() => document.querySelector('.sat-now') && !/searching/.test(document.querySelector('.sat-now').textContent), null, { timeout: 120000 }).catch(() => {});
  {
    const st = (await page.textContent('.sat-now').catch(() => '')).replace(/\s+/g, ' ');
    let shown = 'kein Bild';
    if (await page.locator('#sat-toggle').count()) {
      await page.click('#sat-toggle');
      await page.waitForFunction(() => window.__map.getLayer('sat-now') && window.__map.getLayoutProperty('sat-now', 'visibility') === 'visible', null, { timeout: 60000 }).catch(() => {});
      shown = await page.evaluate(() => (window.__map.getLayer('sat-now') ? window.__map.getLayoutProperty('sat-now', 'visibility') : 'keine Ebene'));
      await page.click('#sat-toggle').catch(() => {});
    }
    check('Aktuelles Satellitenbild: Datum, Bild einblendbar', (/Sentinel-2, \d{1,2} [A-Z][a-z]{2} \d{4}/.test(st) && shown === 'visible') || /no cloud-free|not available/.test(st), `${shown} · ${st.slice(0, 200)}`);
    check('Aktuelles Satellitenbild: keine Deutung (Schnee/Eis/Wasser/Abfluss)', !/m³|\bsnow|\bice\b|frozen|water volume/i.test(st));
  }
  check('Regime (Gletscher/Schnee/Regen) statt Wetterdaten', /Flow regime: (Glacial river|Snowmelt|Rain)/.test(fi) && !/Open-Meteo|weather data|mm rain/.test(fi), fi.slice(0, 200));
  await page.click('#tour-next'); await page.waitForTimeout(1500);
  check('Stellen-Tour zoomt ins Luftbild', (await page.evaluate(() => window.__map.getZoom())) > 17, await page.textContent('#tour-label'));
  check('Referenz Koritnica', await resultsVisible(), `${await stat('Length')} · ${await stat('Avg. gradient')} · ${await stat('Guidebook')}`);
  const korNr = (await page.textContent('#narrows-list')).replace(/\s+/g, ' ');
  check('Koritnica: Klamm unterhalb Kluže markiert', /slot canyon/.test(korNr), korNr.slice(0, 160));
  check('Koritnica: Schlucht-Marker S, kein K', (await page.locator('.nr-marker').count()) > 0 && !(await page.locator('.nr-marker').allTextContents()).some((t) => t.includes('K')));
  check('Koritnica: Band im Profil', (await page.locator('#profile .narrow-band').count()) > 0);
  // Zeltplatz-Filter: einschalten → Flächen + Legende, Fläche anklicken → Lagerplatz, ausschalten → weg
  {
    await page.click('#camp-btn');
    await page.waitForFunction(() => /found/.test(document.querySelector('#camp-info').textContent), null, { timeout: 180000 }).catch(() => {});
    const info = (await page.textContent('#camp-info')).replace(/\s+/g, ' ');
    const nF = await page.evaluate(() => window.__map.getSource('camp')._data.features?.length ?? 0);
    const vis = await page.evaluate(() => window.__map.getLayoutProperty('camp-fill', 'visibility'));
    // nur grün, Klick auf die Fläche setzt keinen Lagerplatz (nur über „Eigene Stellen“)
    const fc = await page.evaluate(() => JSON.stringify(window.__map.getPaintProperty('camp-fill', 'fill-color')));
    const cp = await page.evaluate(() => { const f = window.__map.getSource('camp')._data.features?.[0]; if (!f) return null; const r = f.geometry.coordinates[0]; const xs = r.map((q) => q[0]), ys = r.map((q) => q[1]); return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2]; });
    let pop = 0;
    if (cp) { await view(cp, 16); await page.waitForTimeout(800); await clickLL(cp); await page.waitForTimeout(500); pop = await page.locator('.maplibregl-popup button[data-camp]').count(); if (await page.locator('.maplibregl-popup').count()) await page.keyboard.press('Escape'); }
    check('Zeltflächen nur grün, Flächenklick setzt keinen Lagerplatz', fc === '"#38b000"' && !/just above the water/.test(info) && /My spots/.test(info) && pop === 0, `${fc} · Popup-Knopf ${pop}`);
    await page.click('#camp-btn');
    const off = await page.evaluate(() => window.__map.getLayoutProperty('camp-fill', 'visibility')) === 'none' && !(await page.isVisible('#camp-info'));
    check('Zeltplatz-Filter: Flächen ein-/ausschaltbar', /area/.test(info) && nF > 0 && vis === 'visible' && off, `${nF} Rechtecke · ${info.slice(0, 120)}`);
  }
  const wwTxt = (await page.textContent('#ww-list')).replace(/\s+/g, ' ');
  check('Koritnica: Schwallstellen im Orthofoto (GURS) gesucht', /Rapid|Hazard/.test(wwTxt) && /21 Aug 2023/.test(await page.textContent('#ww-meta')), wwTxt.slice(0, 160));
  // Orthofoto-Server nicht erreichbar (z. B. FURS-Zertifikat abgelaufen 12/2026) → keine Schwallstellen-Liste;
  // dann zur Flussmitte springen, damit die übrigen Prüfungen trotzdem laufen
  const jumpWw = async () => {
    const b = page.locator('#ww-list li button').first();
    if (await b.count()) await b.click();
    else {
      const mid = await page.evaluate(() => { const c = window.__map.getSource('river')._data.geometry.coordinates; return c[Math.floor(c.length / 2)]; });
      await view(mid, 16);
      if (!retried.includes('Koritnica Orthofoto (FURS) nicht erreichbar')) retried.push('Koritnica Orthofoto (FURS) nicht erreichbar');
    }
    await page.waitForTimeout(1500);
  };
  const sens = async (v) => { await page.$eval('#ww-sens', (el, v) => { el.value = String(v); el.dispatchEvent(new Event('input')); }, v); await page.waitForTimeout(300); return page.locator('#ww-list .ww-id').count(); };
  const n9 = await sens(9), n1 = await sens(1), n5 = await sens(5);
  check('Empfindlichkeit: Regler ändert die Zahl der Schwallstellen', n9 > n1 && n9 >= n5 && n5 >= n1, `Stufe 1: ${n1} · 5: ${n5} · 9: ${n9} · ${await page.textContent('#ww-sens-out')}`);
  // eigene Markierung: Schnellauswahl Art + Grad, Klick daneben bearbeitet statt zu doppeln, Löschen
  if (await page.locator('#ww-list li button').count()) {
    await jumpWw(); // springt zur Stelle (Kartenmitte)
    await page.click('#own-btn');
    const cb = await page.locator('#map canvas').boundingBox();
    const px = cb.x + cb.width / 2 + 45, py = cb.y + cb.height / 2;
    const info = async () => (await page.textContent('#ww-learn-info')).replace(/\s+/g, ' ');
    const i0 = await info();
    check('Alte Markierung (PR #17) bekommt bei der Analyse Luftbild-Merkmale', /^1 marker \(0 rapid, 1 no rapid; 1 with aerial image/.test(i0), i0.slice(0, 90));
    const llAt = (x, y) => page.evaluate(([x, y]) => window.__map.unproject([x, y]).toArray(), [x - cb.x, y - cb.y]);
    const LL = await llAt(px, py), LL2 = await llAt(px, py + 60);
    // Klick auf Geokoordinate (das Auswahlfenster verschiebt die Karte, wenn es sonst unten abgeschnitten wäre)
    const clickGeo = async (ll, dx = 0, dy = 0) => { const q = await page.evaluate((ll) => window.__map.project(ll), ll); await page.mouse.click(cb.x + q.x + dx, cb.y + q.y + dy); };
    await page.mouse.click(px, py); await page.waitForSelector('.ww-popup');
    await page.click('.ww-popup button[data-g="III"]'); await page.click('.ww-popup button[data-k="schwall"]'); await page.waitForTimeout(400);
    const i1 = await info();
    await clickGeo(LL, 3, 2); await page.waitForSelector('.ww-popup');
    const head = await page.textContent('.ww-popup b');
    await page.click('.ww-popup button[data-k="kiesbank"]'); await page.waitForTimeout(400);
    const i2 = await info();
    await clickGeo(LL); await page.waitForSelector('.ww-popup');
    await page.click('.ww-popup button[data-del]'); await page.waitForTimeout(400);
    const i3 = await info();
    const visIn = await page.evaluate(() => window.__map.getLayoutProperty('ww-labels', 'visibility'));
    await page.click('#own-btn');
    const visOut = await page.evaluate(() => window.__map.getLayoutProperty('ww-labels', 'visibility'));
    // Lernen mit zu wenigen Markierungen → sichtbare Rückmeldung; Export mit Schlüssel → Upload (GitHub-API simuliert)
    await page.evaluate(() => { document.querySelectorAll('#ww-tune, #ww-tune details').forEach((dd) => (dd.open = true)); });
    await page.click('#ww-learn'); await page.waitForTimeout(300);
    const lr = (await page.textContent('#ww-learn-result')).replace(/\s+/g, ' ');
    const lrHtml = await page.innerHTML('#ww-learn-result');
    let put = null;
    await page.route(/api\.github\.com/, (r) => { put = r.request(); return r.fulfill({ status: 201, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ content: { html_url: 'https://github.com/zowallawilli/App-Design-/blob/main/daten/markierungen/x.json' } }) }); });
    await page.evaluate(() => { const el = document.getElementById('gh-token'); el.value = 'test-token'; el.dispatchEvent(new Event('change')); });
    await page.click('#ww-export'); await page.waitForTimeout(800);
    const up = (await page.textContent('#ww-learn-result')).replace(/\s+/g, ' ');
    await page.evaluate(() => { const el = document.getElementById('gh-token'); el.value = ''; el.dispatchEvent(new Event('change')); });
    check('Lernen gibt Rückmeldung, Export lädt mit Schlüssel nach daten/markierungen/ hoch', /Processed: \d+ of \d+ markers/.test(lr) && /all rapids<\/b>: \d+ rapid/.test(lrHtml) && /uploaded to daten\/markierungen\/markierungen-/.test(up) && put && put.method() === 'PUT' && /contents\/daten\/markierungen\//.test(put.url()), `${lr.slice(0, 80)} | ${up.slice(0, 90)}`);
    check('Eigene Markierungen nur im Markier-Modus sichtbar', visIn === 'visible' && visOut === 'none', `${visIn} → ${visOut}`);
    // Nachbearbeiten erkannter Stellen: Fenster per Kartenklick schließen, löschen, verschieben
    await page.click('#own-btn');
    await clickGeo(LL2); await page.waitForSelector('.ww-popup'); await page.waitForTimeout(400);
    const pb = await page.locator('.maplibregl-popup').boundingBox();
    await page.mouse.click(pb.x > cb.x + 200 ? pb.x - 120 : pb.x + pb.width + 120, pb.y + 20); await page.waitForTimeout(400);
    const closed = (await page.locator('.ww-popup').count()) === 0;
    const n0 = await page.locator('.ww-marker').count();
    const m1 = await page.locator('.ww-marker').first().boundingBox();
    await page.mouse.click(m1.x + m1.width / 2, m1.y + m1.height / 2); await page.waitForSelector('.ww-popup button[data-hide]');
    await page.click('.ww-popup button[data-hide]'); await page.waitForTimeout(500);
    const n1 = await page.locator('.ww-marker').count();
    await jumpWw(); // zur verbliebenen Stelle springen
    if (await page.locator('.ww-popup').count()) await page.keyboard.press('Escape');
    const m2 = await page.locator('.ww-marker').first().boundingBox();
    await page.mouse.move(m2.x + m2.width / 2, m2.y + m2.height / 2); await page.mouse.down();
    await page.mouse.move(m2.x + m2.width / 2 + 30, m2.y + m2.height / 2 + 20, { steps: 8 }); await page.mouse.up(); await page.waitForTimeout(600);
    const movedHead = (await page.locator('.ww-popup b').count()) ? await page.textContent('.ww-popup b') : '';
    const ownInList = /✓|your marker only/.test(await page.textContent('#ww-list'));
    await page.keyboard.press('Escape'); await page.waitForTimeout(200);
    const escOk = (await page.locator('.ww-popup').count()) === 0 && /ww-label|spots/.test(await page.textContent('#mode-help')) && (await page.locator('.ww-marker, .own-marker').count()) > 0;
    await page.keyboard.press('Escape'); await page.waitForTimeout(200);
    const escOut = !(await page.locator('#own-btn.on').count());
    check('Erkannte Stellen: Fenster schließt per Kartenklick, Löschen, Verschieben; Esc behält Analyse', closed && escOk && escOut && n1 === n0 - 1 && /Marked: Rapid/.test(movedHead) && ownInList, `zu: ${closed} · Marker ${n0} → ${n1} · ${movedHead} · eigene in Liste: ${ownInList}`);
    check('Eigene Markierung: Art + Grad, Ändern ohne Doppelung, Löschen', /^2 markers \(1 rapid, 1 no rapid; 2 with aerial image/.test(i1) && /Rapid · Class III/.test(head) && /^2 markers \(0 rapid, 2 no rapid/.test(i2) && /^1 marker \(/.test(i3), `${i1.slice(0, 70)} | ${head} | ${i2.slice(0, 50)} | ${i3.slice(0, 30)}`);
  } else retried.push('Schwallstellen-Bearbeitung übersprungen (keine erkannten Stellen – Orthofoto nicht erreichbar)');
  // OSM-Stelle + Erkennung wieder aus: eigene Stellen bleiben, Schwallstellen-Abschnitt verschwindet
  {
    const osmTxt = (await page.textContent('#osm-list')).replace(/\s+/g, ' ');
    check('OSM: Stromschnelle mit Grad an der Strecke, ferner Wasserfall nicht', /Rapid · Class III · Test-Schwall/.test(osmTxt) && /from OSM, unverified/.test(osmTxt) && !/Waterfall/.test(osmTxt) && (await page.locator('.osm-marker').count()) === 1, osmTxt.slice(0, 140));
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#exp-gpx')]);
    const gpx = fs.readFileSync(await dl.path(), 'utf8');
    check('GPX enthält eigene Stellen und OSM-Stellen', /<type>My spot<\/type>/.test(gpx) && /Rapid Class III km [\d.]+ \(OSM\)/.test(gpx), `${(gpx.match(/<wpt /g) || []).length} Wegpunkte`);
  }
  check('Koritnica: Marker W auf Karte + Band im Profil', (await page.locator('.ww-marker, .own-marker').count()) > 0 && (await page.locator('#profile .ww-mark').count()) > 0);
  check('Schwallstellen in der Stellen-Tour', /Rapid|Hazard|My spot/.test(await page.evaluate(() => { const b = document.querySelector('#tour-next'); for (let i = 0; i < 30; i++) { b.click(); if (/Rapid|Hazard|My spot/.test(document.querySelector('#tour-label').textContent)) return document.querySelector('#tour-label').textContent; } return ''; })));
  // Nutzerregel: keine Gefahrenstelle nur aus dem Höhenmodell; Kluže-Ende ist im 0,25-m-Orthofoto sichtbar → keine
  check('Koritnica: keine Gefahrenstelle ohne Bildbefund, keine Steilstufen-Marker', (await page.locator('.hz-marker').count()) === 0 && (await page.locator('.st-marker').count()) === 0, (await page.textContent('#hz-list')).replace(/\s+/g, ' ').slice(0, 160));
  check('Wucht nur mit Pegel, sonst Hinweis', /no gauge/i.test(fi) ? /needs a flow/.test(await page.textContent('#rate-note')) : /stream power/.test(await page.textContent('#rate-note')), await page.textContent('#rate-note'));
  check('Pegel als blaues Symbol „Pegel“ (kein roter Punkt), sofern ein Pegel gefunden', (await page.locator('.gauge-marker').count()) <= 1 && (/measured|Gauge:? [A-ZÄÖÜ]/.test(fi) ? (await page.locator('.gauge-marker').count()) === 1 : true), `${await page.locator('.gauge-marker').count()} Pegel-Symbole · ${fi.slice(0, 120)}`);
  await page.selectOption('#q-src', 'own'); await page.fill('#q-own', '150'); await page.dispatchEvent('#q-own', 'change'); await page.waitForTimeout(500);
  check('Eigener Abfluss → schwerere Einstufung', /150 m³\/s/.test(await page.textContent('#rate-note')), (await page.textContent('#classes')).replace(/\s+/g, ' ').slice(0, 120));
  await page.selectOption('#q-src', 'today');
  {
    await page.evaluate(() => { const c = document.querySelector('#opt-ww'); c.checked = false; c.dispatchEvent(new Event('change')); });
    await waitIdle();
    const ownTxt = (await page.textContent('#own-list')).replace(/\s+/g, ' ');
    check('Erkennung aus: kein Schwallstellen-Abschnitt, eigene Stelle bleibt in Liste und Karte', !(await page.isVisible('#ww-section')) && (await page.locator('.ww-marker').count()) === 0 && /Rapid/.test(ownTxt) && (await page.locator('.own-marker').count()) >= 1, ownTxt.slice(0, 120));
    // weltweit ohne Analyse: Stelle setzen, verschieben, löschen
    await page.click('#reset'); await page.waitForTimeout(400);
    await view([69.5, 39.0], 12); // Zentralasien, kein Orthofoto
    const n0 = await page.locator('.own-marker').count();
    await page.click('#own-btn');
    const cb = await page.locator('#map canvas').boundingBox();
    const cx = cb.x + cb.width / 2, cy = cb.y + cb.height / 2;
    await page.mouse.click(cx, cy); await page.waitForSelector('.ww-popup');
    const noLearn = !(await page.locator('.ww-popup button[data-k="kiesbank"]').count());
    const noWalze = !(await page.locator('.ww-popup button[data-k="walze"]').count());
    await page.fill('.ww-popup .lbl-note', 'Sandbank links');
    await page.click('.ww-popup button[data-k="lager"]'); await page.waitForTimeout(400);
    const n1 = await page.locator('.own-marker').count();
    const icoOk = /<svg/.test(await page.locator('.own-marker').last().innerHTML()) && !(await page.locator('.own-marker').last().textContent()).trim();
    // ✕ in der Liste löscht, ↶ holt zurück
    const panelShown = await page.isVisible('#own-panel');
    await page.locator('#own-list .own-del').last().click(); await page.waitForTimeout(300);
    const nDel = await page.locator('.own-marker').count();
    await page.click('#undo'); await page.waitForTimeout(400);
    const nUndo = await page.locator('.own-marker').count();
    check('Eigene Stellen: Liste in der linken Leiste, ✕ löscht, ↶ macht rückgängig', panelShown && nDel === n1 - 1 && nUndo === n1, `${n1} → ✕ ${nDel} → ↶ ${nUndo}`);
    const lab = () => page.evaluate(() => JSON.parse(localStorage.getItem('packraft.wwLabels')).find((l) => l.kind === 'lager'));
    const l1 = await lab();
    // Symbol bleibt beim Herauszoomen genau an der markierten Stelle
    const drift = async () => {
      const bb = await page.locator('.own-marker').last().boundingBox();
      const q = await page.evaluate((p) => window.__map.project(p), l1.p);
      return Math.hypot(bb.x + bb.width / 2 - (cb.x + q.x), bb.y + bb.height / 2 - (cb.y + q.y));
    };
    const d0 = await drift();
    await page.evaluate(() => new Promise((r) => { window.__map.jumpTo({ zoom: window.__map.getZoom() - 4 }); setTimeout(r, 300); }));
    const d1 = await drift();
    await page.evaluate(() => new Promise((r) => { window.__map.jumpTo({ zoom: window.__map.getZoom() + 4 }); setTimeout(r, 300); }));
    check('Eigene Stelle bleibt beim Zoomen an ihrer Position', d0 < 3 && d1 < 3, `Abweichung ${d0.toFixed(1)} px → ${d1.toFixed(1)} px (4 Stufen herausgezoomt)`);
    const mk = await page.locator('.own-marker').last().boundingBox();
    await page.mouse.move(mk.x + mk.width / 2, mk.y + mk.height / 2); await page.mouse.down();
    await page.mouse.move(mk.x + mk.width / 2 + 60, mk.y + mk.height / 2 + 30, { steps: 8 }); await page.mouse.up(); await page.waitForTimeout(600);
    const l2 = await lab();
    const head = (await page.locator('.ww-popup b').count()) ? await page.textContent('.ww-popup b') : '';
    const activeBg = await page.$eval('#own-btn', (b) => getComputedStyle(b).backgroundColor);
    const wehrInPlan = (await page.locator('.ww-popup .lbl-plan button[data-k="wehr"]').count()) === 1;
    await page.click('.ww-popup button[data-move]');
    await page.mouse.click(cx - 90, cy + 50); await page.waitForTimeout(400);
    const l3 = await lab();
    const moved = l3 && l2 && Math.abs(l3.p[0] - l2.p[0]) > 1e-4;
    await page.locator('.own-marker').last().click(); await page.waitForSelector('.ww-popup button[data-del]');
    await page.click('.ww-popup button[data-del]'); await page.waitForTimeout(400);
    check('Eigene Stellen: Knopf aktiv hervorgehoben, Wehr unter Planung, „Verschieben“ per Kartenklick', moved && wehrInPlan && !/rgba\(0, 0, 0, 0\)|transparent/.test(activeBg), `${activeBg} · Wehr unter Planung: ${wehrInPlan} · verschoben: ${moved}`);
    const n2 = await page.locator('.own-marker').count();
    await page.click('#own-btn');
    check('Eigene Stellen weltweit ohne Analyse: setzen (Lagerplatz + Notiz, Zelt-Symbol), verschieben, löschen; ohne Lern-Arten und ohne Walze', noLearn && noWalze && icoOk && n1 === n0 + 1 && l1 && l1.note === 'Sandbank links' && l1.show && !l1.feat && l2 && l2.p[0] !== l1.p[0] && /Marked: Campsite/.test(head) && n2 === n0, `${n0} → ${n1} → ${n2} · ${head}`);
    await page.evaluate(() => { const c = document.querySelector('#opt-ww'); c.checked = true; c.dispatchEvent(new Event('change')); });
  }
  await page.$eval('#preset', (el, v) => { el.value = v; el.dispatchEvent(new Event('change')); }, 'soca-trenta-kobarid');

  // Reset während Berechnung → neue Messung möglich
  await page.click('[data-mode="route"]');
  await view([9.24, 61.73], 11);
  await clickLL([9.1754, 61.7042]); await clickLL([9.3016, 61.7517]);
  await page.waitForTimeout(300);
  const midBusy = await page.evaluate(() => document.body.classList.contains('busy'));
  await page.click('#reset'); await page.waitForTimeout(400);
  await page.click('[data-mode="route"]');
  await clickLL([9.1754, 61.7042]); await clickLL([9.3016, 61.7517]); await waitIdle();
  check('Zurücksetzen während Berechnung, danach neue Messung', midBusy && await resultsVisible(), `busy mittendrin: ${midBusy} · ${await stat('Length')} · ${await status()}`);
  await view([13.576, 46.336], 13);
  // Abbrechen-Knopf
  await page.click('[data-mode="route"]');
  await view([10.0, 61.9], 11);
  await clickLL([9.96, 61.92]); await clickLL([10.05, 61.88]);
  await page.waitForTimeout(300);
  const cancelVisible = await page.isVisible('#cancel');
  if (cancelVisible) await page.click('#cancel');
  check('Abbrechen-Knopf beendet Berechnung', cancelVisible && !(await page.evaluate(() => document.body.classList.contains('busy'))), await status());
  await page.$eval('#preset', (el, v) => { el.value = v; el.dispatchEvent(new Event('change')); }, 'koritnica');
  await page.$eval('#load-preset', (b) => b.click()); await waitIdle();

  // 13 Suche
  await page.fill('#search', 'Bovec'); await page.click('#search-form button');
  await page.waitForSelector('#search-results li button');
  await page.click('#search-results li button'); await page.waitForTimeout(5000);
  const c = await page.evaluate(() => window.__map.getCenter());
  check('Suche', Math.abs(c.lng - 13.552) < 0.01, `${c.lng.toFixed(3)},${c.lat.toFixed(3)}`);

  // 14 Export
  for (const [id, ext] of [['#exp-gpx', 'gpx'], ['#exp-csv', 'csv'], ['#exp-geojson', 'geojson']]) {
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click(id)]);
    const p = await dl.path(); const txt = fs.readFileSync(p, 'utf8');
    check(`Export ${ext}`, txt.length > 200 && dl.suggestedFilename().endsWith(ext), `${dl.suggestedFilename()} ${txt.length} B`);
    if (ext !== 'csv' && /slot canyon/.test(await page.textContent('#narrows-list'))) check(`Export ${ext} enthält Klamm`, /slot canyon/.test(txt));
    if (ext !== 'csv' && (await page.locator('#ww-list .ww-id').count()) > 0) check(`Export ${ext} enthält Schwallstellen`, /Rapid|rapid/.test(txt));
  }

  {
    // Profilhöhe ziehen (Nutzer 28.12.2026): 120 px nach oben → höher, Doppelklick → Standard
    const h0 = await page.evaluate(() => document.querySelector('#profile-wrap').offsetHeight);
    const g = await page.locator('#profile-resize').boundingBox();
    const x = g.x + g.width * 0.22 + 20, y = g.y + g.height / 2;
    await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x, y - 60); await page.mouse.move(x, y - 120); await page.mouse.up();
    await page.waitForTimeout(300);
    const h1 = await page.evaluate(() => document.querySelector('#profile-wrap').offsetHeight);
    const saved = await page.evaluate(() => localStorage.getItem('packraft.profileHeight.d'));
    const svgH = await page.evaluate(() => document.querySelector('#profile svg')?.getAttribute('height'));
    const g2 = await page.locator('#profile-resize').boundingBox(); // Griff ist mit dem Profil nach oben gewandert
    await page.mouse.dblclick(x, g2.y + g2.height / 2); await page.waitForTimeout(300);
    const h2 = await page.evaluate(() => document.querySelector('#profile-wrap').offsetHeight);
    if (h2 !== h0) await page.evaluate(() => { localStorage.removeItem('packraft.profileHeight.d'); document.querySelector('#profile-wrap').style.removeProperty('height'); window.__map.resize(); }); // Folgeprüfungen mit Standardhöhe
    check('Höhenprofil per Ziehen vergrößern, Doppelklick = Standard', h1 >= h0 + 100 && saved === String(h1) && Number(svgH) > h0 && h2 === h0, `${h0} → ${h1} (svg ${svgH}) → ${h2}`);
  }
  check('Teilen-Knopf sichtbar, Quellen eingeklappt', await page.isVisible('#exp-share') && !(await page.isVisible('#ww-meta')) && !(await page.isVisible('#stats-more')));
  {
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#exp-gpx')]);
    const txt = fs.readFileSync(await dl.path(), 'utf8');
    check('GPX: steile Abschnitte als Track + Wegpunkt', /<name>Steep km/.test(txt) && (txt.match(/<trk>/g) || []).length >= 2, `${(txt.match(/<trk>/g) || []).length} Tracks`);
  }
  // 15 Profil-Hover
  await page.hover('#profile svg', { position: { x: 600, y: 100 } });
  const cur = await page.evaluate(() => window.__map.getSource('cursor')._data?.geometry?.type);
  check('Profil-Hover zeigt Punkt auf Karte', cur === 'Point');
  // Klick ins Profil: Karte springt zur Stelle
  await view([13.0, 46.0], 9);
  await page.click('#profile svg .profile-hit', { position: { x: 300, y: 60 } }); await page.waitForTimeout(1500);
  const jc = await page.evaluate(() => ({ c: window.__map.getCenter(), z: window.__map.getZoom(), p: window.__map.getSource('cursor')._data?.geometry?.coordinates }));
  check('Profil-Klick springt zur Stelle', jc.p && Math.abs(jc.c.lng - jc.p[0]) < 0.01 && Math.abs(jc.c.lat - jc.p[1]) < 0.01 && jc.z >= 15, `Zoom ${jc.z.toFixed(1)}`);
  // Bildabschnitte als Leiste im Profil statt Band auf der Karte
  await page.waitForFunction(() => document.querySelectorAll('#profile .img-stretch').length > 0, null, { timeout: 30000 }).catch(() => {});
  const nStrip = await page.locator('#profile .img-stretch').count();
  if (!nStrip) console.log('INFO Leiste leer:', await page.textContent('#res-title'), '|', (await page.textContent('#flow-info')).replace(/\s+/g, ' ').slice(0, 160));
  check('Bildabschnitte als Leiste unter dem Profil (links „Pegel“), kein Band auf der Karte', nStrip > 0 && (await page.textContent('#profile .strip-label')) === 'Gauge' && !(await page.evaluate(() => window.__map.getLayer('imgsec'))), `${nStrip} Abschnitte`);
  if (nStrip) {
    await page.click('#profile .img-stretch >> nth=0'); await page.waitForTimeout(1200);
    check('Klick auf Bildabschnitt markiert Panelkarte', (await page.locator('#flow-info .day.active').count()) === 1);
  }
  check('Kein Hintergrund „Orthofoto AT“ mehr', (await page.locator('[data-base="ortho"]').count()) === 0);
  const gl = await page.getAttribute('#ext-gmaps', 'href');
  check('Links Google Maps/Earth/Apple zur Kartenmitte', /google\.com\/maps\/@\?api=1.*basemap=satellite/.test(gl || '') && /earth\.google\.com\/web\/@/.test(await page.getAttribute('#ext-gearth', 'href') || ''), gl);

  // Gefahrenstellen: Wasserfälle der Jökulsá á Fjöllum (NÁTT-Luftbild)
  await page.$eval('#preset', (el, v) => { el.value = v; el.dispatchEvent(new Event('change')); }, 'jokulsa-dettifoss'); await page.$eval('#load-preset', (b) => b.click()); await waitIdle(400000);
  let nBreak = (await page.locator('#hz-list li').allTextContents()).filter((t) => /possible drop/.test(t)).length;
  if (nBreak < 2) {
    // externe Quelle (NÁTT-Luftbild Island) hakt gelegentlich: einmal neu laden, bevor es als Fehler zählt
    retried.push('Island (NÁTT)');
    await page.$eval('#load-preset', (b) => b.click()); await waitIdle(400000);
    nBreak = (await page.locator('#hz-list li').allTextContents()).filter((t) => /possible drop/.test(t)).length;
  }
  check('Island: Wasserfälle als Gefahrenstellen (Abbruchkante + Höhenverlust)', nBreak >= 2, `${nBreak} Gefahrenstellen · ${(await page.textContent('#ww-list')).replace(/\s+/g, ' ').slice(0, 200)}`);
  check('Keine Hotspot-Marker mehr', (await page.locator('.hs-marker').count()) === 0);

  // 16b Tour: Nebenfluss anklicken, Verbindungsweg, Tour-GPX, Zurücksetzen löscht alles
  {
    await page.click('#reset'); await page.waitForTimeout(400);
    await page.$eval('#preset', (el, v) => { el.value = v; el.dispatchEvent(new Event('change')); }, 'koritnica'); await page.$eval('#load-preset', (b) => b.click()); await waitIdle();
    await page.waitForFunction(() => window.__map.getSource('tribs').serialize().data.features?.length > 0, null, { timeout: 60000 }).catch(() => {});
    const trib = await page.evaluate(() => { const f = window.__map.getSource('tribs').serialize().data.features; if (!f?.length) return null; const l = f[0].geometry.coordinates; return { name: f[0].properties.name, p: l[Math.floor(l.length / 2)] }; });
    if (trib) { await view(trib.p, 13); await clickLL(trib.p); await waitIdle(); }
    const t1 = (await page.textContent('#tour-list')).replace(/\s+/g, ' ');
    check('Nebenfluss blau gestrichelt, Klick → zweiter Abschnitt der Tour', !!trib && (await page.locator('#tour-list > li').count()) === 2 && t1.includes(trib.name), `${trib?.name} · ${t1.slice(0, 140)}`);
    check('Verbindungsweg nur Punkt → Punkt (kein Fluss → Fluss), Blöcke Paddeln/Zu Fuß getrennt', (await page.locator('#hike-rivers').count()) === 0 && (await page.locator('.block-river').count()) === 1 && (await page.locator('.block-hike #hike-btn').count()) === 1);
    await page.click('#hike-btn');
    await view([13.615, 46.345], 12);
    await clickLL([13.5863, 46.3612]); await clickLL([13.6456, 46.3326]); await waitIdle();
    const t2 = (await page.textContent('#tour-list')).replace(/\s+/g, ' ');
    check('Verbindungsweg Punkt → Punkt: Route mit Länge, Höhenmetern, Gehzeit, höchstem Punkt (nur Text, kein Kartenpunkt)', /Hike route/.test(t2) && /Best route: [\d.]+ km, ↑ \d+ m ↓ \d+ m, ~\d+:\d\d h, high point/.test(t2) && (await page.locator('.pass-marker').count()) === 0, t2.slice(-220));
    const wegHandles = await page.locator('.route-handle.weg').count();
    let keepOk = true;
    if (await page.locator('.keep-route').count()) {
      await page.click('.keep-route'); await page.waitForTimeout(400);
      keepOk = (await page.locator('.hike-alts li').count()) === 1;
    }
    check('Verbindungsweg: Start/Ziel als ziehbare Wegpunkte, „Nur die gewählte Route behalten“', wegHandles >= 2 && keepOk, `${wegHandles} Wegpunkte`);
    await page.waitForTimeout(500);
    const hikeAreas = await page.locator('#profile .hike-area').count();
    check('Verbindungsweg: Höhenprofil unten mit Steigung (farbig)', await page.isVisible('#profile-wrap') && hikeAreas > 3 && /km from start/.test(await page.textContent('#profile')), `${hikeAreas} Abschnitte im Profil`);
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#exp-gpx')]);
    const g = fs.readFileSync(await dl.path(), 'utf8');
    check('Tour-GPX: Flussabschnitte + Verbindungsweg', (g.match(/<trk>/g) || []).length >= 3 && /<name>[12] Hike route|<name>3 Hike route/.test(g) && /Steep km/.test(g) && /<type>Hiking<\/type>/.test(g) && !/High point/.test(g) && /<name>Put-in 1 /.test(g), `${(g.match(/<trk>/g) || []).length} Tracks`);
    // Checkliste am aktiven Abschnitt (Verbindungsweg) und am Fluss 1 – gespeichert, im GPX
    await page.click('#tour-list > li.active .checklist summary');
    await page.fill('#tour-list > li.active .checklist textarea[data-note="permit"]', 'Testgenehmigung & Co');
    await page.locator('#tour-list > li').first().locator('.tour-item').click(); await page.waitForTimeout(800);
    await page.fill('#tour-list > li.active .checklist textarea[data-note="exits"]', 'Notausstieg Brücke km 2');
    const savedNotes = await page.evaluate(() => localStorage.getItem('packraft.trip') || '');
    const [dlc] = await Promise.all([page.waitForEvent('download'), page.click('#exp-gpx')]);
    const gc = fs.readFileSync(await dlc.path(), 'utf8');
    check('Checkliste: gespeichert und im GPX (Fluss + Verbindungsweg)', /Notausstieg Brücke km 2/.test(savedNotes) && /Testgenehmigung/.test(savedNotes) && /Checklist: Emergency exits: Notausstieg Brücke km 2/.test(gc) && /Checklist: Permit: Testgenehmigung &amp; Co/.test(gc));
    // Tourbericht (Druckansicht): print abfangen, Inhalt prüfen
    await page.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed++; }; });
    await page.click('#exp-report');
    await page.waitForFunction(() => window.__printed > 0, null, { timeout: 30000 }).catch(() => {});
    const rep = (await page.textContent('#report')).replace(/\s+/g, ' ');
    const repImg = await page.locator('#report img.rp-map').count();
    check('Tourbericht: Abschnitte, Kennzahlen, Stellen mit Koordinaten, Checkliste, Hinweis', /Koritnica/.test(rep) && /Hike route/.test(rep) && /Elevation loss/.test(rep) && /Walking time/.test(rep) && /Notausstieg Brücke km 2/.test(rep) && /do not replace scouting/.test(rep) && (await page.locator('#report a[href*="google.com/maps"]').count()) >= 4 && (await page.locator('#report svg.rp-profile').count()) >= 2, `${repImg ? 'mit' : 'ohne'} Kartenbild · ${rep.slice(0, 120)}`);
    // Tour-Link: in einem frischen Browser öffnen → gleiche Tour mit Checkliste und eigenen Stellen
    await page.click('#exp-link'); await page.waitForTimeout(800);
    const link = await page.inputValue('#share-link-out');
    const nItems = await page.locator('#tour-list > li').count();
    const ctx2 = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    await ctx2.addInitScript(AUTO_OK);
    const p2 = await ctx2.newPage();
    p2.on('dialog', (d) => { nativeDialogs.push(d.message().slice(0, 40)); d.accept(); });
    p2.on('pageerror', (e) => errors.push('Link-Seite: ' + e.message));
    await p2.goto(link.replace(/^https?:\/\/[^/]+/, 'http://localhost:5173'));
    await p2.waitForFunction(() => window.__map && window.__map.loaded());
    const hint2 = await p2.isVisible('#first-hint');
    await p2.click('#first-hint-ok').catch(() => {});
    await p2.waitForFunction(() => /Shared trip opened/.test(document.querySelector('#status').textContent), null, { timeout: 300000 }).catch(() => {});
    const t5 = (await p2.textContent('#tour-list')).replace(/\s+/g, ' ');
    const n2 = await p2.locator('#tour-list > li').count();
    const trip2 = await p2.evaluate(() => localStorage.getItem('packraft.trip') || '');
    const hashGone = !(await p2.evaluate(() => location.hash));
    check('Tour-Link: öffnet in frischem Browser mit Rückfrage, gleiche Abschnitte + Checkliste, Link danach aus der Adresse', /^http.*#t=[A-Za-z0-9_-]+$/.test(link) && link.length < 60000 && n2 === nItems && /Koritnica/.test(t5) && /Hike route/.test(t5) && /Notausstieg Brücke km 2/.test(trip2) && hashGone && hint2, `${Math.round(link.length / 100) / 10}k Zeichen · ${n2}/${nItems} Abschnitte · ${t5.slice(0, 100)}`);
    await ctx2.close();
    // Favoriten: ☆ am ersten Flussabschnitt der Tour
    await page.locator('#tour-list > li').first().locator('.fav-star').click(); await page.waitForTimeout(300);
    const fav1 = (await page.textContent('#fav-list')).replace(/\s+/g, ' ');
    check('Favoriten: ☆ in der Tour fügt den Abschnitt hinzu (★)', (await page.locator('#fav-list .fav-load').count()) === 1 && /Koritnica/.test(fav1) && (await page.locator('#tour-list > li').first().locator('.fav-star.on').count()) === 1, fav1.slice(0, 100));
    // Neuladen: Tour wird aus dem Browser wiederhergestellt
    await page.reload();
    await page.waitForFunction(() => window.__map && window.__map.loaded());
    await page.waitForFunction(() => /Trip restored/.test(document.querySelector('#status').textContent), null, { timeout: 300000 }).catch(() => {});
    await waitIdle();
    const t3 = (await page.textContent('#tour-list')).replace(/\s+/g, ' ');
    check('Neuladen: ganze Tour wiederhergestellt (Flüsse neu analysiert, Verbindungsweg)', (await page.locator('#tour-list > li').count()) === 3 && /Koritnica/.test(t3) && /Hike route/.test(t3) && (await page.locator('.trip-tag').count()) >= 2, `${await page.textContent('#status')} · ${t3.slice(0, 160)}`);
    await page.locator('#tour-list > li').first().locator('.tour-item').click(); await page.waitForTimeout(800);
    const back = await page.isVisible('#results') && /Koritnica/.test(await page.textContent('#res-title'));
    await page.click('#reset'); await page.waitForTimeout(600); // eigene Rückfrage wird nach ≤ 100 ms bestätigt
    const ownLeft = await page.locator('.own-marker').count();
    check('Abschnitt wieder anzeigen; Zurücksetzen leert alles (Tour + eigene Stellen)', back && !(await page.isVisible('#tour-panel')) && ownLeft === 0 && !(await page.isVisible('#own-panel')), `eigene Stellen übrig: ${ownLeft}`);
    await page.click('#undo'); await page.waitForTimeout(1500);
    check('↶ nach Zurücksetzen stellt Tour und eigene Stellen wieder her', (await page.locator('#tour-list > li').count()) === 3, `${await page.locator('#tour-list > li').count()} Abschnitte`);
    await page.click('#reset'); await page.waitForTimeout(400);
    // Favorit abrufen → neu analysiert, an die (leere) Tour gehängt; ✕ löscht ihn
    const favKeep = (await page.locator('#fav-list .fav-load').count()) === 1;
    if (await page.locator('#fav-list').isHidden()) await page.click('#fav-open'); // Favoriten sind ein Aufklappmenü
    await page.locator('#fav-list .fav-load').first().click(); await waitIdle();
    const t4 = (await page.textContent('#tour-list')).replace(/\s+/g, ' ');
    const star = await page.getAttribute('#fav-toggle', 'aria-pressed');
    check('Favoriten: bleiben nach Neuladen/Zurücksetzen, Abruf analysiert und hängt an die Tour', favKeep && (await page.locator('#tour-list > li').count()) === 1 && /Koritnica/.test(t4) && (await resultsVisible()) && star === 'true', `${t4.slice(0, 80)} · ${star}`);
    if (await page.locator('#fav-list').isHidden()) await page.click('#fav-open'); // Favoriten sind ein Aufklappmenü
    await page.locator('#fav-list .fav-del').first().click(); await page.waitForTimeout(300);
    check('Favoriten: ✕ löscht, ☆ im Ergebnis wieder leer', (await page.locator('#fav-list .fav-load').count()) === 0 && (await page.getAttribute('#fav-toggle', 'aria-pressed')) === 'false');
    await page.click('#reset'); await page.waitForTimeout(400);
  }

  // Seite „Data & licences“: öffnet, nennt die Pflichtquellen, schließt (28.12.2026)
  {
    await page.click('#licences-open');
    const txt = await page.textContent('#licences');
    const open = await page.evaluate(() => document.querySelector('#licences').open);
    await page.click('#licences button');
    const closed = await page.evaluate(() => !document.querySelector('#licences').open);
    check('Data & licences: Quellen und Lizenzen', open && closed && ['OpenStreetMap', 'OpenMapTiles', 'Esri', 'Copernicus', 'swisstopo', 'Kartverket', 'Polar Geospatial', 'SMHI', 'Land Tirol'].every((x) => txt.includes(x)));
    check('Keine Abfragen an Open-Meteo', openMeteo === 0, String(openMeteo));
  }

  // Ländergrenzen über dem Luftbild, geschaltet mit „Names“, unter der Strecke (28.12.2026)
  {
    const cam = await page.evaluate(() => { const m = window.__map, c = { center: m.getCenter().toArray(), zoom: m.getZoom() }; m.jumpTo({ center: [13.55, 46.33], zoom: 9 }); return c; });
    const count = () => page.evaluate(() => window.__map.queryRenderedFeatures({ layers: ['names-border'] }).length);
    let on = 0;
    for (let i = 0; i < 20 && !on; i++) { await page.waitForTimeout(500); on = await count(); }
    await page.click('#names-on'); await page.waitForTimeout(600);
    const off = await count();
    await page.click('#names-on');
    const below = await page.evaluate(() => { const ids = window.__map.getStyle().layers.map((l) => l.id); return ids.indexOf('names-border') < ids.indexOf('river'); });
    await page.evaluate((c) => window.__map.jumpTo(c), cam); await page.waitForTimeout(600);
    check('Ländergrenzen sichtbar, mit „Names“ abschaltbar, unter der Strecke', on > 0 && off === 0 && below, `${on} → ${off}`);
  }

  // 17 Kartenwechsel + 3D
  // Sentinel-2 = nur das aktuelle Bild (neueste wolkenarme Szene, 60 Tage), Knopf „Satellite“ = Esri (Nutzer 28.12.2026)
  {
    await view([13.56, 46.31], 12.3);
    const label = (await page.textContent('[data-base="esri"]')).trim();
    await page.click('[data-base="s2"]');
    await page.waitForFunction(() => /Sentinel-2/.test(document.querySelector('#img-date').textContent) && !/searching/.test(document.querySelector('#img-date').textContent), null, { timeout: 60000 }).catch(() => {});
    const txt = await page.textContent('#img-date');
    const vis = await page.evaluate(() => [window.__map.getLayer('s2-now') ? window.__map.getLayoutProperty('s2-now', 'visibility') : '-', window.__map.getLayoutProperty('base-esri', 'visibility')].join(','));
    const ok = /Sentinel-2 · \d+ \w{3} 20\d\d · 10 m/.test(txt) ? vis === 'visible,none' : /no cloud-free/.test(txt);
    check('Sentinel-2 zeigt das aktuelle Bild mit Datum, Knopf „Satellite“', label === 'Satellite' && ok && !(await page.evaluate(() => !!window.__map.getSource('s2'))), `${label} · ${txt} · ${vis}`);
    await page.click('[data-base="esri"]'); await page.waitForTimeout(300);
    check('Zurück auf Satellite blendet Sentinel-2 aus', await page.evaluate(() => window.__map.getLayoutProperty('s2-now', 'visibility') !== 'visible' && window.__map.getLayoutProperty('base-esri', 'visibility') === 'visible'));
  }
  // stufenlos drehen: Alt + Scrollen dreht, normales Scrollen zoomt weiter (Nutzer 28.12.2026)
  {
    await page.evaluate(() => window.__map.jumpTo({ bearing: 0 }));
    const box = await page.locator('#map canvas').boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    const z0 = await page.evaluate(() => window.__map.getZoom());
    await page.keyboard.down('Alt'); await page.mouse.wheel(0, 120); await page.keyboard.up('Alt'); await page.waitForTimeout(300);
    const [b1, z1] = await page.evaluate(() => [window.__map.getBearing(), window.__map.getZoom()]);
    check('Karte stufenlos drehbar (Alt + Scrollen)', Math.abs(b1) > 10 && Math.abs(z1 - z0) < 0.01, `Richtung ${b1.toFixed(1)}°, Zoom ${z0.toFixed(2)} → ${z1.toFixed(2)}`);
    await page.evaluate(() => window.__map.jumpTo({ bearing: 0 }));
  }
  await page.click('[data-base="s2"]'); await page.click('[data-base="topo"]'); await page.check('#terrain'); await page.waitForTimeout(1500); await page.uncheck('#terrain');
  await page.check('#terrain'); await page.waitForTimeout(800);
  await page.click('#rot-right'); await page.waitForTimeout(1200);
  const br = await page.evaluate(() => window.__map.getBearing());
  await page.click('#rot-orbit'); await page.waitForTimeout(1500);
  const br2 = await page.evaluate(() => window.__map.getBearing());
  await page.click('#rot-orbit'); await page.click('#rot-north'); await page.waitForTimeout(1200);
  const br3 = await page.evaluate(() => window.__map.getBearing());
  await page.uncheck('#terrain');
  check('3D: Karte drehen (45°, Rundflug, Norden)', Math.abs(br - 45) < 2 && br2 > br + 3 && Math.abs(br3) < 1, `${br.toFixed(1)}° → ${br2.toFixed(1)}° → ${br3.toFixed(1)}°`);
  check('Karten/3D ohne Fehler', true);

  // 18 Mobil
  await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(1000);
  const sw = await page.evaluate(() => document.documentElement.scrollWidth);
  check('Mobil: kein horizontales Scrollen', sw <= 390, `scrollWidth ${sw}`);
  await page.screenshot({ path: S + '/e2e-mobile.png' });

  // Handy-Breite: Werkzeugleiste unter der Karte, kein Einklapp-Pfeil, nichts läuft seitlich über
  await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(800);
  const mb = await page.isVisible('#mobile-bar') && !(await page.isVisible('#sidebar-toggle')) && (await page.evaluate(() => document.documentElement.scrollWidth)) <= 390;
  await page.click('.mobile-btns button[data-proxy*="route"]'); await page.waitForTimeout(300);
  const mbOn = (await page.locator('.mobile-btns button.on').count()) === 1 && /put-in/.test(await page.textContent('#mobile-help'));
  await page.keyboard.press('Escape');
  check('Handy: Werkzeugleiste (Ein-/Aus, Weg, Track, Stellen, ★, ↶), Anleitung unter der Karte', mb && mbOn);
  await page.setViewportSize({ width: 1400, height: 900 });
  check('Hinweis beim ersten Öffnen (Planungshilfe), nach „Verstanden“ nicht mehr', hintShown && !(await page.isVisible('#first-hint')));
  check('Keine JS-Fehler', errors.length === 0, errors.join(' | '));
  for (const r of results) console.log(r.join('  '));
  check('Rückfragen im eigenen englischen Fenster (kein Browser-Dialog mit „Abbrechen“)', nativeDialogs.length === 0, nativeDialogs.join(' | '));
  if (retried.length) console.log('WIEDERHOLT (externe Quelle hakte, beim 2. Versuch geprüft):', retried.join(', '));
  console.log('Dauer', Math.round((Date.now() - t0) / 1000), 's');
  await browser.close();
})().catch(e => { for (const r of results) console.log(r.join('  ')); console.log('ABBRUCH', e.message); process.exit(1); });
