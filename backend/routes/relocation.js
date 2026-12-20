// Relocation planning routes. Exposes GET /api/relocation/plan?district=...
// Orchestrates all five agents strictly from live telemetry, AP census, and shelter registry.

import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Router } from "express";
import { sourceRegistry, getCachedSource } from "../config/source-registry.js";
import { runMultiAgentPipeline } from "../agents/orchestrator.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_SHELTERS_PATH = path.resolve(
  __dirname,
  "..",
  "data",
  "ap_shelters.json"
);

async function defaultLoadShelters(sheltersPath = DEFAULT_SHELTERS_PATH) {
  try {
    const raw = await readFile(sheltersPath, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed?.type === "FeatureCollection" && Array.isArray(parsed.features)) {
      return parsed;
    }
    if (Array.isArray(parsed?.shelters)) {
      return parsed.shelters;
    }
    return null;
  } catch {
    return null;
  }
}

export function createRelocationRouter({
  getWeatherEntry = () => getCachedSource(sourceRegistry.openMeteo.id),
  getCensusEntry = () => getCachedSource(sourceRegistry.apCensus.id),
  getCapEntry = () => getCachedSource(sourceRegistry.imdCapAlerts.id),
  loadShelters = () => defaultLoadShelters(),
  stepDeg = 0.25,
  adjacentRadiusKm = 50,
  maxDistanceKm = 100,
} = {}) {
  const router = Router();
  let previousZones = null;

  router.get("/plan", async (req, res) => {
    const district =
      typeof req.query.district === "string" && req.query.district.trim() !== ""
        ? req.query.district.trim()
        : null;
    const includeOrange = req.query.includeOrange === "true";

    const weatherEntry = getWeatherEntry();
    const censusEntry = getCensusEntry();
    const capEntry = getCapEntry();
    const sheltersGeoJson = await loadShelters();

    const plan = runMultiAgentPipeline({
      weatherEntry,
      censusEntry,
      capEntry,
      sheltersGeoJson,
      previousZones,
      district,
      stepDeg,
      adjacentRadiusKm,
      maxDistanceKm,
      includeOrange,
    });

    const hasLocations =
      Array.isArray(weatherEntry?.value?.locations) &&
      weatherEntry.value.locations.length > 0;

    if (hasLocations) {
      previousZones = plan.agents.alert.outputs.nextZoneSnapshot;
      return res.json(plan);
    }

    return res.status(503).json(plan);
  });

  return router;
}

export default createRelocationRouter;
