// Shelter registry routes.
// Exposes regions strictly from loaded AP census and official shelter data — never fabricated lists.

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

async function readSheltersFile(sheltersPath = DEFAULT_SHELTERS_PATH) {
  try {
    const raw = await readFile(sheltersPath, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed?.type === "FeatureCollection" && Array.isArray(parsed.features)) {
      return parsed.features.map((f) => f?.properties ?? {});
    }
    if (Array.isArray(parsed?.shelters)) {
      return parsed.shelters;
    }
    return [];
  } catch {
    return [];
  }
}

export function createSheltersRouter({
  getCensusEntry = () => getCachedSource(sourceRegistry.apCensus.id),
  loadShelterProperties = () => readSheltersFile(),
} = {}) {
  const router = Router();

  router.get("/regions", async (_req, res) => {
    const censusEntry = getCensusEntry();
    const censusDistricts = Array.isArray(censusEntry?.value?.districts)
      ? censusEntry.value.districts
      : [];
    const shelters = await loadShelterProperties();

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
