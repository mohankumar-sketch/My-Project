// Shelter registry routes.
// Exposes loaded shelters as GeoJSON FeatureCollection and regions strictly from
// AP census and imported shelter data — never fabricated lists.

import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Router } from "express";
import { sourceRegistry, getCachedSource } from "../config/source-registry.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_SHELTERS_PATH = path.resolve(
  __dirname,
  "..",
  "data",
  "ap_shelters.json"
);

async function readSheltersCollection(sheltersPath = DEFAULT_SHELTERS_PATH) {
  try {
    const raw = await readFile(sheltersPath, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed?.type === "FeatureCollection" && Array.isArray(parsed.features)) {
      return parsed;
    }
    if (Array.isArray(parsed?.shelters)) {
      const features = parsed.shelters.map((s) => ({
        type: "Feature",
        geometry:
          typeof s?.latitude === "number" && typeof s?.longitude === "number"
            ? { type: "Point", coordinates: [s.longitude, s.latitude] }
            : null,
        properties: { ...s },
      }));
      return {
        type: "FeatureCollection",
        metadata: parsed.metadata ?? {},
        features,
      };
    }
    return null;
  } catch {
    return null;
  }
}

function summarizeSource(features, metadata) {
  const sources = new Set();
  for (const f of features) {
    const src = f?.properties?.dataSource;
    if (typeof src === "string" && src.trim() !== "") {
      sources.add(src.trim());
    }
  }
  if (sources.size > 0) {
    return [...sources].join(", ");
  }
  if (Array.isArray(metadata?.sources) && metadata.sources.length > 0) {
    return metadata.sources
      .map((s) => s?.fileName || s?.name)
      .filter(Boolean)
      .join(", ");
  }
  return null;
}

export function createSheltersRouter({
  getCensusEntry = () => getCachedSource(sourceRegistry.apCensus.id),
  loadSheltersCollection = () => readSheltersCollection(),
  loadShelterProperties,
} = {}) {
  const router = Router();

  const resolveCollection = async () => {
    const col = await loadSheltersCollection();
    if (col?.type === "FeatureCollection" && Array.isArray(col.features)) {
      return col;
    }
    return null;
  };

  const resolveProperties = async () => {
    if (typeof loadShelterProperties === "function") {
      return loadShelterProperties();
    }
    const col = await resolveCollection();
    if (!col) return [];
    return col.features.map((f) => f?.properties ?? {});
  };

  router.get("/", async (_req, res) => {
    const col = await resolveCollection();
    const features = col?.features ?? [];

    if (features.length === 0) {
      return res.status(503).json({
        status: "unavailable",
        metadata: {
          count: 0,
          source: null,
          lastUpdated: col?.metadata?.generatedAt ?? null,
        },
      });
    }

    const metadata = {
      count: features.length,
      source: summarizeSource(features, col?.metadata),
      lastUpdated:
        col?.metadata?.generatedAt ?? col?.metadata?.lastUpdated ?? null,
    };

    return res.json({
      type: "FeatureCollection",
      metadata,
      features,
    });
  });

  router.get("/regions", async (_req, res) => {
    const censusEntry = getCensusEntry();
    const censusDistricts = Array.isArray(censusEntry?.value?.districts)
      ? censusEntry.value.districts
      : [];
    const shelters = await resolveProperties();

    const districtSet = new Set();
    const mandalsMap = new Map();

    const ensureDistrict = (name) => {
      if (typeof name !== "string" || name.trim() === "") return null;
      const clean = name.trim();
      districtSet.add(clean);
      if (!mandalsMap.has(clean)) {
        mandalsMap.set(clean, new Set());
      }
      return clean;
    };

    for (const d of censusDistricts) {
      ensureDistrict(d?.name);
    }

    for (const s of shelters) {
      const dist = ensureDistrict(s?.district);
      if (dist && typeof s?.mandal === "string" && s.mandal.trim() !== "") {
        mandalsMap.get(dist).add(s.mandal.trim());
      }
    }

    const districts = [...districtSet].sort((a, b) => a.localeCompare(b));
    const mandalsByDistrict = {};
    for (const dist of districts) {
      mandalsByDistrict[dist] = [...(mandalsMap.get(dist) ?? [])].sort((a, b) =>
        a.localeCompare(b)
      );
    }

    return res.json({
      status: districts.length > 0 ? "ok" : "unavailable",
      lastFetchedAt: censusEntry?.fetchedAt ?? null,
      districts,
      mandalsByDistrict,
    });
  });

  return router;
}

export default createSheltersRouter;
