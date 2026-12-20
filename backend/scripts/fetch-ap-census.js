// Fetches real coastal Andhra Pradesh district administrative boundaries
// from OpenStreetMap Nominatim and writes backend/data/ap_districts_census.json.
// Leaves population strictly null (never fabricates census counts).

import { writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_PATH = path.resolve(__dirname, "..", "data", "ap_districts_census.json");

// Official coastal districts of Andhra Pradesh (2022 reorganization).
const COASTAL_DISTRICTS = [
  "Srikakulam",
  "Vizianagaram",
  "Visakhapatnam",
  "Anakapalli",
  "Kakinada",
  "Dr. B.R. Ambedkar Konaseema",
  "West Godavari",
  "Krishna",
  "Bapatla",
  "Prakasam",
  "Sri Potti Sriramulu Nellore",
  "Tirupati",
];

const MAX_RING_POINTS = 90;

function simplifyRing(ring, maxPoints = MAX_RING_POINTS) {
  if (!Array.isArray(ring) || ring.length <= maxPoints) {
    return ring.map(([lon, lat]) => [Number(lon.toFixed(5)), Number(lat.toFixed(5))]);
  }
  const stride = (ring.length - 1) / (maxPoints - 1);
  const sampled = [];
  for (let i = 0; i < maxPoints - 1; i += 1) {
    const [lon, lat] = ring[Math.round(i * stride)];
    sampled.push([Number(lon.toFixed(5)), Number(lat.toFixed(5))]);
  }
  // Ensure GeoJSON ring closure
  sampled.push([sampled[0][0], sampled[0][1]]);
  return sampled;
}

function simplifyGeometry(geometry) {
  if (geometry.type === "Polygon") {
    return {
      type: "Polygon",
      coordinates: geometry.coordinates.map((ring) => simplifyRing(ring)),
    };
  }
  if (geometry.type === "MultiPolygon") {
    return {
      type: "MultiPolygon",
      coordinates: geometry.coordinates.map((poly) =>
        poly.map((ring) => simplifyRing(ring))
      ),
    };
  }
  return null;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchDistrictBoundary(name) {
  const query = `${name} district, Andhra Pradesh, India`;
  const url =
    `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(query)}` +
    "&format=geojson&polygon_geojson=1&limit=1";

  const response = await fetch(url, {
    headers: {
      Accept: "application/geo+json, application/json",
      "User-Agent": "ALERTX-DisasterApp/1.0",
    },
  });
  if (!response.ok) {
    throw new Error(`Nominatim HTTP ${response.status} for ${name}`);
  }
  const data = await response.json();
  const feature = Array.isArray(data?.features) ? data.features[0] : null;
  if (!feature?.geometry || (feature.geometry.type !== "Polygon" && feature.geometry.type !== "MultiPolygon")) {
    throw new Error(`No Polygon/MultiPolygon boundary returned for ${name}`);
  }
  return simplifyGeometry(feature.geometry);
}

async function main() {
  const districts = [];
  for (let i = 0; i < COASTAL_DISTRICTS.length; i += 1) {
    const name = COASTAL_DISTRICTS[i];
    if (i > 0) await sleep(1100); // Respect Nominatim 1 req/sec usage policy
    try {
      const geometry = await fetchDistrictBoundary(name);
      districts.push({
        name,
        population: null,
        coastal: true,
        geometry,
      });
      console.info(`[fetch-ap-census] loaded ${name} (${geometry.type})`);
    } catch (err) {
      console.warn(`[fetch-ap-census] skipped ${name}: ${err.message}`);
    }
  }

  const payload = {
    metadata: {
      source: "OpenStreetMap Nominatim administrative boundaries (population pending official Census)",
      lastUpdated: new Date().toISOString(),
    },
    districts,
  };

  await writeFile(OUT_PATH, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  console.info(`[fetch-ap-census] wrote ${districts.length} coastal district(s) to ${OUT_PATH}`);
}

main().catch((err) => {
  console.error("[fetch-ap-census] fatal error:", err);
  process.exitCode = 1;
});
