// Live weather telemetry service backed by Open-Meteo.
// Coastal query grid is derived strictly from AP census geometry — no hardcoded coordinates.

import { sourceRegistry } from "../config/source-registry.js";
import { deriveCoastalGridPoints } from "./censusService.js";

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_BATCH_SIZE = 100;
const WEATHER_VARIABLES = Object.freeze([
  "wind_speed_10m",
  "wind_gusts_10m",
  "precipitation",
  "pressure_msl",
]);

function chunkArray(items, size) {
  const chunks = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

function toNullableNumber(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function normalizeLocationPayload(payload, point) {
  const current = payload?.current ?? null;
  const hourly = payload?.hourly ?? null;

  return {
    latitude: toNullableNumber(payload?.latitude) ?? point.latitude,
    longitude: toNullableNumber(payload?.longitude) ?? point.longitude,
    district: point.district ?? null,
    elevation: toNullableNumber(payload?.elevation),
    timezone: typeof payload?.timezone === "string" ? payload.timezone : null,
    utcOffsetSeconds: toNullableNumber(payload?.utc_offset_seconds),
    current: current
      ? {
          time: typeof current.time === "string" ? current.time : null,
          intervalSec: toNullableNumber(current.interval),
          windSpeed10m: toNullableNumber(current.wind_speed_10m),
          windGusts10m: toNullableNumber(current.wind_gusts_10m),
          precipitation: toNullableNumber(current.precipitation),
          pressureMsl: toNullableNumber(current.pressure_msl),
          surfacePressure: toNullableNumber(current.surface_pressure),
        }
      : null,
    hourly: hourly
      ? {
          time: Array.isArray(hourly.time) ? hourly.time : [],
          windSpeed10m: Array.isArray(hourly.wind_speed_10m)
            ? hourly.wind_speed_10m.map(toNullableNumber)
            : [],
          windGusts10m: Array.isArray(hourly.wind_gusts_10m)
            ? hourly.wind_gusts_10m.map(toNullableNumber)
            : [],
          precipitation: Array.isArray(hourly.precipitation)
            ? hourly.precipitation.map(toNullableNumber)
            : [],
          pressureMsl: Array.isArray(hourly.pressure_msl)
            ? hourly.pressure_msl.map(toNullableNumber)
            : [],
          surfacePressure: Array.isArray(hourly.surface_pressure)
            ? hourly.surface_pressure.map(toNullableNumber)
            : [],
        }
      : null,
    units: {
      current: payload?.current_units ?? null,
      hourly: payload?.hourly_units ?? null,
    },
  };
}

export function buildOpenMeteoUrl(points, baseUrl = sourceRegistry.openMeteo.url) {
  const url = new URL(baseUrl);
  url.searchParams.set(
    "latitude",
    points.map((p) => p.latitude.toString()).join(",")
  );
  url.searchParams.set(
    "longitude",
    points.map((p) => p.longitude.toString()).join(",")
  );
  const vars = WEATHER_VARIABLES.join(",");
  url.searchParams.set("current", vars);
  url.searchParams.set("hourly", vars);
  url.searchParams.set("forecast_days", "2");
  url.searchParams.set("timezone", "UTC");
  return url.toString();
}

async function fetchJsonWithTimeout(url, { fetchImpl, timeoutMs }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`Open-Meteo HTTP ${response.status} ${response.statusText}`.trim());
    }
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchCoastalWeather({
  censusData,
  points,
  stepDeg = 0.25,
  baseUrl = sourceRegistry.openMeteo.url,
  batchSize = DEFAULT_BATCH_SIZE,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
} = {}) {
  if (typeof fetchImpl !== "function") {
    throw new Error("Fetch implementation is unavailable in this runtime");
  }

  const gridPoints = Array.isArray(points)
    ? points
    : deriveCoastalGridPoints(censusData, { stepDeg });

  if (gridPoints.length === 0) {
    const err = new Error(
      "No coastal AP grid points derived from AP census geometry"
    );
    err.nonRetryable = true;
    throw err;
  }

  const batches = chunkArray(gridPoints, batchSize);
  const batchResults = await Promise.all(
    batches.map(async (batch) => {
      const url = buildOpenMeteoUrl(batch, baseUrl);
      const payload = await fetchJsonWithTimeout(url, { fetchImpl, timeoutMs });
      const records = Array.isArray(payload) ? payload : [payload];

      if (records.length !== batch.length) {
        throw new Error(
          `Open-Meteo returned ${records.length} records for ${batch.length} requested points`
        );
      }

      return batch.map((point, i) => normalizeLocationPayload(records[i], point));
    })
  );
  const locations = batchResults.flat();

  return {
    source: sourceRegistry.openMeteo.id,
    pointCount: locations.length,
    locations,
  };
}
