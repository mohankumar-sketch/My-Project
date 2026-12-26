// Hazard telemetry routes. Exposes GET /api/hazard/zones derived strictly from live telemetry.

import { Router } from "express";
import { sourceRegistry, getCachedSource } from "../config/source-registry.js";
import { deriveZonePolygons } from "../engine/hazardEngine.js";

const DEFAULT_STEP_DEG = 0.25;
const AP_BOUNDARY_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const NOMINATIM_AP_URL =
  "https://nominatim.openstreetmap.org/search?state=Andhra+Pradesh&country=India&format=geojson&polygon_geojson=1&limit=1";

export function createHazardRouter({
  getWeatherEntry = () => getCachedSource(sourceRegistry.openMeteo.id),
  getCensusEntry = () => getCachedSource(sourceRegistry.apCensus.id),
  stepDeg = DEFAULT_STEP_DEG,
  fetchImpl = globalThis.fetch,
} = {}) {
  const router = Router();
  let boundaryCache = { feature: null, fetchedAt: null, expiresAt: 0 };

  router.get("/ap-boundary", async (_req, res) => {
    const now = Date.now();
    if (boundaryCache.feature && now < boundaryCache.expiresAt) {
      res.set("Cache-Control", "public, max-age=86400, s-maxage=604800, stale-while-revalidate=604800");
      return res.json({
        status: "ok",
        fetchedAt: boundaryCache.fetchedAt,
        source: "openstreetmap-nominatim",
        feature: boundaryCache.feature,
      });
    }

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15_000);
      let response;
      try {
        response = await fetchImpl(NOMINATIM_AP_URL, {
          method: "GET",
          headers: {
            Accept: "application/geo+json, application/json",
            "User-Agent": "ALERTX-DisasterApp/1.0",
          },
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
      }

      if (!response.ok) {
        throw new Error(`Nominatim HTTP ${response.status}`);
      }
      const data = await response.json();
      const feature = Array.isArray(data?.features) ? data.features[0] : null;
      if (!feature?.geometry) {
        throw new Error("Andhra Pradesh boundary polygon missing from Nominatim response");
      }

      const fetchedAt = new Date().toISOString();
      boundaryCache = {
        feature,
        fetchedAt,
        expiresAt: now + AP_BOUNDARY_CACHE_TTL_MS,
      };
      res.set("Cache-Control", "public, max-age=86400, s-maxage=604800, stale-while-revalidate=604800");
      return res.json({
        status: "ok",
        fetchedAt,
        source: "openstreetmap-nominatim",
        feature,
      });
    } catch {
      if (boundaryCache.feature) {
        return res.json({
          status: "unavailable",
          fetchedAt: boundaryCache.fetchedAt,
          source: "openstreetmap-nominatim",
          error: "boundary lookup unavailable",
          feature: boundaryCache.feature,
        });
      }
      return res.status(503).json({
        status: "unavailable",
        fetchedAt: null,
        source: "openstreetmap-nominatim",
        error: "boundary lookup unavailable",
        feature: null,
      });
    }
  });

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
