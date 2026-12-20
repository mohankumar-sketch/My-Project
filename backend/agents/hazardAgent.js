// HazardAgent: reads hazardEngine output derived from live Open-Meteo telemetry
// and identifies RED and ORANGE risk zones with auditable reasoning inputs.

import {
  CYCLONE_THRESHOLDS,
  FLOOD_THRESHOLDS,
  deriveZonePolygons,
} from "../engine/hazardEngine.js";

export function runHazardAgent({
  weatherEntry = null,
  censusData = null,
  stepDeg = 0.25,
  now = new Date().toISOString(),
} = {}) {
  const locations = Array.isArray(weatherEntry?.value?.locations)
    ? weatherEntry.value.locations
    : [];
  const exposedStatus =
    weatherEntry?.exposedStatus ??
    (weatherEntry?.status === "ok" ? "ok" : "unavailable");

  const reasoningInputs = {
    sourceId: "open-meteo",
    sourceStatus: exposedStatus,
    cacheStatus: weatherEntry?.status ?? "failed",
    lastFetchedAt: weatherEntry?.fetchedAt ?? null,
    locationCount: locations.length,
    stepDeg,
    thresholds: {
      cyclone: CYCLONE_THRESHOLDS,
      flood: FLOOD_THRESHOLDS,
    },
  };

  if (locations.length === 0) {
    return {
      agent: "HazardAgent",
      status: "unavailable",
      timestamp: now,
      reasoningInputs,
      outputs: {
        points: [],
        redZones: [],
        orangeZones: [],
        greenZones: [],
        unavailablePoints: [],
        zones: {
          districts: { type: "FeatureCollection", features: [] },
          gridCells: { type: "FeatureCollection", features: [] },
        },
        counts: { total: 0, red: 0, orange: 0, green: 0, unavailable: 0 },
      },
      warnings: [
        weatherEntry?.error
          ? `Open-Meteo unavailable: ${weatherEntry.error}`
          : "Open-Meteo live telemetry unavailable; no hazard zones evaluated.",
      ],
    };
  }

  const derived = deriveZonePolygons({
    locations,
    censusData,
    stepDeg,
    fetchedAt: weatherEntry?.fetchedAt ?? null,
  });

  const redZones = derived.points.filter((p) => p.zone === "RED");
  const orangeZones = derived.points.filter((p) => p.zone === "ORANGE");
  const greenZones = derived.points.filter((p) => p.zone === "GREEN");
  const unavailablePoints = derived.points.filter((p) => p.zone === "UNAVAILABLE");

  const warnings = [];
  if (exposedStatus !== "ok") {
    warnings.push(
      `Open-Meteo status is "${exposedStatus}" (cacheStatus: "${weatherEntry?.status ?? "unknown"}"); evaluating last fetched data from ${weatherEntry?.fetchedAt ?? "unknown"}.`
    );
  }
  if (unavailablePoints.length > 0) {
    warnings.push(
      `${unavailablePoints.length} point(s) could not be classified due to missing telemetry fields.`
    );
  }

  return {
    agent: "HazardAgent",
    status: exposedStatus === "ok" && unavailablePoints.length === 0 ? "ok" : "partial",
    timestamp: now,
    reasoningInputs,
    outputs: {
      points: derived.points,
      redZones,
      orangeZones,
      greenZones,
      unavailablePoints,
      zones: derived.zones,
      counts: {
        total: derived.points.length,
        red: redZones.length,
        orange: orangeZones.length,
        green: greenZones.length,
        unavailable: unavailablePoints.length,
      },
    },
    warnings,
  };
}
