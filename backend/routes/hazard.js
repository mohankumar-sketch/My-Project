// Hazard telemetry routes. Exposes GET /api/hazard/zones derived strictly from live telemetry.

import { Router } from "express";
import { sourceRegistry, getCachedSource } from "../config/source-registry.js";
import { deriveZonePolygons } from "../engine/hazardEngine.js";

const DEFAULT_STEP_DEG = 0.25;

export function createHazardRouter({
  getWeatherEntry = () => getCachedSource(sourceRegistry.openMeteo.id),
  getCensusEntry = () => getCachedSource(sourceRegistry.apCensus.id),
  stepDeg = DEFAULT_STEP_DEG,
} = {}) {
  const router = Router();

  router.get("/zones", (_req, res) => {
    const weatherEntry = getWeatherEntry();
    const censusEntry = getCensusEntry();

    const locations = Array.isArray(weatherEntry?.value?.locations)
      ? weatherEntry.value.locations
      : null;

    if (!locations || locations.length === 0) {
      return res.status(503).json({
        status: "unavailable",
        cacheStatus: weatherEntry?.status ?? "failed",
        lastFetchedAt: weatherEntry?.fetchedAt ?? null,
        error: weatherEntry?.error ?? "data unavailable",
        stepDeg,
        pointCount: 0,
        points: [],
        zones: {
          districts: { type: "FeatureCollection", features: [] },
          gridCells: { type: "FeatureCollection", features: [] },
        },
      });
    }

    const derived = deriveZonePolygons({
      locations,
      censusData: censusEntry?.value ?? null,
      stepDeg,
      fetchedAt: weatherEntry.fetchedAt ?? null,
    });

    return res.json({
      status: weatherEntry.exposedStatus ?? (weatherEntry.status === "ok" ? "ok" : "unavailable"),
      cacheStatus: weatherEntry.status,
      lastFetchedAt: weatherEntry.fetchedAt ?? null,
      error: weatherEntry.error ?? null,
      stepDeg,
      pointCount: derived.points.length,
      points: derived.points,
      zones: derived.zones,
    });
  });

  return router;
}

export default createHazardRouter;
