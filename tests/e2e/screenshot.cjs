// Screenshot einer Ein-/Ausstieg-Analyse plus Textauszug der Ergebnisse (Dev-Server muss laufen).
// Aufruf: node tests/e2e/screenshot.cjs <Name> '[lon,lat Einstieg]' '[lon,lat Ausstieg]' '[lon,lat Kartenmitte]' <Zoom> <datei.png>
// Beispiel Sanna: node tests/e2e/screenshot.cjs Sanna '[10.4910,47.1176]' '[10.5630,47.1436]' '[10.527,47.13]' 13.3 tests/e2e/out/sanna.png
// Zoom so wählen, dass beide Punkte im Kartenausschnitt liegen (sonst gehen die Klicks ins Leere).
// Optional PROFILE_CLICK=0.4: Klick ins Höhenprofil (Sprung zur Stelle); SHOT=main: Karte + Profil ohne Panel.
// Optional SHOT=flow: nur die Abfluss-Tabelle aufnehmen; SHOT=map: nur die Karte (Bildabschnitte, Einzugsgebiet).
// Optional TIROL_DIR=<ordner mit tirol.json und tirol-archiv/>: Tirol-Spiegel aus lokalen Dateien
// (z. B. frisch erzeugt mit scripts/tirol-mirror.mjs), bevor die Action den Branch aktualisiert hat.
const { chromium } = require('playwright');
(async () => {
  const [name, a, b, center, zoom, out] = [process.argv[2], JSON.parse(process.argv[3]), JSON.parse(process.argv[4]), JSON.parse(process.argv[5]), Number(process.argv[6]), process.argv[7]];
  const proxy = process.env.HTTPS_PROXY;
  const browser = await chromium.launch({ proxy: proxy ? { server: proxy, bypass: 'localhost,127.0.0.1' } : undefined, args: ['--ignore-certificate-errors'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1900 }, deviceScaleFactor: 2 });
  if (process.env.TIROL_DIR) await page.route(/raw\.githubusercontent\.com\/zowallawilli\/App-Design-\/pegeldaten\/(.*)$/, (r) => {
    const f = require('path').join(process.env.TIROL_DIR, new URL(r.request().url()).pathname.split('/pegeldaten/')[1]);
    return require('fs').existsSync(f) ? r.fulfill({ path: f, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' } }) : r.fulfill({ status: 404, body: '' });
  });
  // Optional WEATHER_FILE=<json>: Antwort für archive-api.open-meteo.com (z. B. bei erreichtem Tageslimit)
  if (process.env.WEATHER_FILE) await page.route(/archive-api\.open-meteo\.com/, (r) => r.fulfill({ path: process.env.WEATHER_FILE, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' } }));
  page.on('pageerror', e => console.log('pageerror', e.message)); page.on('console', m => m.type() === 'error' && console.log('console', m.text().slice(0, 200)));
  await page.goto('http://localhost:5173/');
  await page.waitForFunction(() => window.__map && window.__map.loaded());
  await page.click('#first-hint-ok', { timeout: 3000 }).catch(() => {}); // Hinweis beim ersten Öffnen schließen
  await page.evaluate(([c, z]) => window.__map.jumpTo({ center: c, zoom: z }), [center, zoom]); await page.waitForTimeout(1500);
  const box = await page.locator('#map canvas').boundingBox();
  const click = async (ll) => { const pt = await page.evaluate((ll) => window.__map.project(ll), ll); await page.mouse.click(box.x + pt.x, box.y + pt.y); await page.waitForTimeout(450); };
  const t0 = Date.now();
  await page.click('[data-mode="route"]'); await click(a); await click(b);
  await page.waitForTimeout(500);
  await page.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 300000 });
  await page.waitForFunction(() => !/Loading/.test(document.querySelector('#flow-info').textContent), null, { timeout: 120000 }).catch(() => {});
  await page.waitForTimeout(4000);
  console.log(`== ${name} (${((Date.now() - t0) / 1000).toFixed(0)} s) Status: ${await page.textContent('#status')}`);
  const t = async (sel) => (await page.textContent(sel)).replace(/\s+/g, ' ').trim();
  console.log('STATS', await t('#stats'));
  console.log('RATE', await t('#rate-note'));
  console.log('KLASSEN', (await t('#classes')).slice(0, 500));
  console.log('FLOW', (await t('#flow-info')).slice(0, 1500));
  console.log('NARROWS', (await t('#narrows-list')).slice(0, 300));
  console.log('GEFAHR', (await t('#hz-list')).slice(0, 600));
  console.log('SCHWALL', (await t('#ww-list')).slice(0, 1500));
  console.log('SCHWALL-INFO', (await t('#ww-meta')).slice(0, 600));
  // Panel so scrollen, dass Kennzahlen + Schwierigkeit oben stehen
  // FOCUS=<n> springt zur n-ten Schwallstelle (Detailansicht), BASE=<esri|s2|topo> wählt den Hintergrund
  if (process.env.BASE) { await page.click(`#basemap button[data-base="${process.env.BASE}"]`); await page.waitForTimeout(500); }
  if (process.env.FOCUS) { await page.click(`#ww-list li:nth-child(${process.env.FOCUS}) button`); await page.waitForTimeout(6000); }
  // ROT=<Grad> schaltet 3D ein und dreht die Karte (Blick auf die Topografie)
  if (process.env.ROT) { await page.check('#terrain'); await page.waitForTimeout(1500); await page.evaluate((b) => window.__map.easeTo({ bearing: b, pitch: 62, duration: 0 }), Number(process.env.ROT)); await page.waitForTimeout(5000); }
  // PROFILE_CLICK=<0…1> klickt an diese Stelle des Höhenprofils (Karte springt dorthin), Aufnahme mit Profil
  if (process.env.PROFILE_CLICK) {
    const hb = await page.locator('#profile .profile-hit').boundingBox();
    await page.mouse.click(hb.x + hb.width * Number(process.env.PROFILE_CLICK), hb.y + hb.height * 0.5);
    await page.mouse.move(5, 5); await page.waitForTimeout(7000);
  }
  // SCROLL=<CSS-Selektor> scrollt das Panel zu einem anderen Abschnitt (z. B. '#ww-list')
  await page.evaluate((sel) => document.querySelector(sel).scrollIntoView(), process.env.SCROLL || '#res-title');
  await page.waitForTimeout(500);
  // SHOT=flow: nur die Abfluss-Tabelle (#flow-info) aufnehmen
  // SHOT=camp: Zeltplatz-Filter einschalten, Karte mit Flächen + Legende (CAMP_ZOOM, CAMP_CENTER='[lon,lat]' optional)
  if (process.env.SHOT === 'camp') {
    await page.click('#camp-btn');
    await page.waitForFunction(() => /gefunden|Keine geeignete/.test(document.querySelector('#camp-info').textContent), null, { timeout: 300000 });
    console.log('CAMP', await t('#camp-info'));
    const cc = process.env.CAMP_CENTER ? JSON.parse(process.env.CAMP_CENTER) : center;
    await page.evaluate(([c, z]) => window.__map.jumpTo({ center: c, zoom: z }), [cc, Number(process.env.CAMP_ZOOM || zoom)]); await page.waitForTimeout(5000);
    await page.screenshot({ path: out });
  } else if (process.env.SHOT === 'map') {
    // Karte auf die Strecke zurücksetzen (Bildabschnitte B1…, Einzugsgebiet gestrichelt)
    await page.evaluate(([c, z]) => window.__map.jumpTo({ center: c, zoom: z }), [center, zoom - 1.3]); await page.waitForTimeout(3000);
    await page.locator('#map').screenshot({ path: out });
  } else if (process.env.SHOT === 'main') await page.locator('#main').screenshot({ path: out });
  else if (process.env.SHOT === 'flow') await page.locator('#flow-info').screenshot({ path: out });
  else await page.screenshot({ path: out });
  await browser.close();
})();
