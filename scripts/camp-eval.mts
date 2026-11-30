// Zeltplatz-Filter an Referenzstrecken prüfen: Fluss nachziehen, Flächen berechnen, Kennzahlen + GeoJSON ausgeben.
// Aufruf: NODE_USE_ENV_PROXY=1 NODE_EXTRA_CA_CERTS=/root/.ccr/ca-bundle.crt npx tsx scripts/camp-eval.mts [preset-id …]
import { writeFileSync } from "node:fs";
import { campZones } from "../src/camp";
import { compositeTileLoader } from "../src/dem";
import { PRESETS } from "../src/presets";
import { traceRiver } from "../src/route";
import { sentinelWater } from "../src/sentinel";
import { campLayersInBbox, waterInBbox } from "../src/vectorWater";
import { nodeTileLoader } from "./nodeTileLoader";

const ids = process.argv.slice(2).length ? process.argv.slice(2) : ["soca-srpenica-trnovo", "sjoa-playrun"];
const loader = compositeTileLoader("auto", nodeTileLoader);
for (const id of ids) {
  const p = PRESETS.find((x) => x.id === id);
  if (!p) { console.log("unbekannt:", id); continue; }
  const t0 = Date.now();
  const { line } = await traceRiver(p.putIn, p.takeOut, { loader, waterways: waterInBbox });
  const f = await campZones(line, true, { loader, layers: (bb) => campLayersInBbox(bb), ...(process.env.S2 === "0" ? {} : { s2: sentinelWater }) });
  const low = f.filter((x) => x.properties!.low).length;
  const areas = new Set(f.map((x) => x.properties!.area));
  console.log(`${p.name}: ${f.length} Rechtecke (${low} knapp über Wasser), ~${areas.size} Flächen, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  writeFileSync(`/tmp/camp-${id}.geojson`, JSON.stringify({ type: "FeatureCollection", features: [{ type: "Feature", properties: { line: true }, geometry: { type: "LineString", coordinates: line } }, ...f] }));
}
