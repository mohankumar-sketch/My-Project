// Fetches real, openly licensed (ODbL) shelter locations for Andhra Pradesh from
// OpenStreetMap via the Overpass API and writes them to backend/data/raw/ so the
// existing importer (npm run import:shelters) can normalise them.
//
// Honest limits: OSM coverage is community-mapped and incomplete. Capacity is only
// copied when a mapper tagged it. Every record is marked "unverified" and the
// operational status is left unknown. Never present these as officially confirmed.
//
// Usage:  cd backend && node scripts/fetch-osm-shelters.js
// Credit: data (c) OpenStreetMap contributors, ODbL. Keep the attribution in your app.

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_FILE = path.resolve(__dirname, "..", "data", "raw", "osm_shelters.geojson");

const ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
];

// Strict on purpose: plain amenity=shelter also matches bus stops and picnic huts.
// We keep only features that are named as cyclone/relief/flood/disaster shelters,
// or tagged as emergency assembly points.
const NAME_REGEX =
  "cyclone|relief (centre|center|camp)|flood (shelter|relief)|disaster|evacuation|multi.?purpose (cyclone|shelter)";

const QUERY = `
[out:json][timeout:180];
area["ISO3166-2"="IN-AP"]["boundary"="administrative"]->.ap;
(
  nwr["name"~"${NAME_REGEX}",i](area.ap);
  nwr["emergency"="assembly_point"](area.ap);
  nwr["social_facility"="shelter"]["name"~"${NAME_REGEX}",i](area.ap);
);
out center tags;
`;

async function runQuery() {
  let lastError = null;
  for (const url of ENDPOINTS) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
          "User-Agent": "ALERTX-DisasterApp/1.0 (https://github.com/mohankumar-sketch/My-Project)",
        },
        body: `data=${encodeURIComponent(QUERY)}`,
        signal: AbortSignal.timeout(200_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
      return await res.json();
    } catch (err) {
      lastError = err;
      console.warn(`[osm] ${url} failed: ${err.message}`);
    }
  }
  throw lastError ?? new Error("All Overpass endpoints failed");
}

function positiveInt(value) {
  if (value === undefined) return null;
  const n = Number(String(value).replace(/,/g, "").trim());
  return Number.isInteger(n) && n > 0 ? n : null;
}

function toFeature(el) {
  const lat = el.lat ?? el.center?.lat;
  const lon = el.lon ?? el.center?.lon;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const t = el.tags ?? {};
  return {
    type: "Feature",
    geometry: { type: "Point", coordinates: [lon, lat] },
    properties: {
      id: `osm-${el.type}-${el.id}`,
      name: t.name ?? t["name:en"] ?? null,
      district: t["addr:district"] ?? null,
      mandal: t["addr:subdistrict"] ?? null,
      village: t["addr:village"] ?? t["addr:suburb"] ?? t["addr:city"] ?? null,
      capacity: positiveInt(t.capacity),
      source: "OpenStreetMap contributors (ODbL)",
      verificationStatus: "unverified",
    },
  };
}

async function main() {
  console.log("[osm] querying Overpass for AP shelters...");
  const data = await runQuery();
  const features = (data.elements ?? []).map(toFeature).filter(Boolean);

  if (features.length === 0) {
    console.error("[osm] no shelters returned. Nothing written.");
    process.exitCode = 1;
    return;
  }

  const collection = {
    type: "FeatureCollection",
    metadata: {
      source: "OpenStreetMap contributors (ODbL)",
      fetchedAt: new Date().toISOString(),
      note: "Community-mapped, incomplete, unverified.",
    },
    features,
  };

  await fs.mkdir(path.dirname(OUT_FILE), { recursive: true });
  await fs.writeFile(OUT_FILE, JSON.stringify(collection, null, 2));
  console.log(`[osm] wrote ${features.length} records to ${OUT_FILE}`);
  console.log("[osm] next: npm run import:shelters");
}

main().catch((err) => {
  console.error("[osm] failed:", err.message);
  process.exitCode = 1;
});
