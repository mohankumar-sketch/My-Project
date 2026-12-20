// Static Andhra Pradesh district census loader, schema validator, and coastal grid derivation.
// Never invents district records or coordinates; derives grid points strictly from loaded census geometry.

import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_CENSUS_PATH = path.resolve(
  __dirname,
  "..",
  "data",
  "ap_districts_census.json"
);

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isValidPosition(pos) {
  if (!Array.isArray(pos) || pos.length < 2) return false;
  const [lon, lat] = pos;
  return (
    typeof lon === "number" &&
    Number.isFinite(lon) &&
    lon >= -180 &&
    lon <= 180 &&
    typeof lat === "number" &&
    Number.isFinite(lat) &&
    lat >= -90 &&
    lat <= 90
  );
}

function isValidLinearRing(ring) {
  return Array.isArray(ring) && ring.length >= 4 && ring.every(isValidPosition);
}

function isValidPolygonCoords(coords) {
  return Array.isArray(coords) && coords.length >= 1 && coords.every(isValidLinearRing);
}

function validateGeometry(geometry, prefix, errors) {
  if (geometry === null) {
    return;
  }
  if (!isPlainObject(geometry)) {
    errors.push(`${prefix}.geometry must be a GeoJSON Polygon/MultiPolygon object or null`);
    return;
  }
  if (geometry.type === "Polygon") {
    if (!isValidPolygonCoords(geometry.coordinates)) {
      errors.push(`${prefix}.geometry.coordinates must be valid GeoJSON Polygon coordinates`);
    }
    return;
  }
  if (geometry.type === "MultiPolygon") {
    if (
      !Array.isArray(geometry.coordinates) ||
      geometry.coordinates.length === 0 ||
      !geometry.coordinates.every(isValidPolygonCoords)
    ) {
      errors.push(
        `${prefix}.geometry.coordinates must be valid GeoJSON MultiPolygon coordinates`
      );
    }
    return;
  }
  errors.push(`${prefix}.geometry.type must be "Polygon" or "MultiPolygon"`);
}

export function validateCensusSchema(data) {
  const errors = [];

  if (!isPlainObject(data)) {
    return { valid: false, errors: ["Root census payload must be a JSON object"] };
  }

  if (!isPlainObject(data.metadata)) {
    errors.push("metadata must be an object");
  } else {
    if (data.metadata.source !== null && typeof data.metadata.source !== "string") {
      errors.push("metadata.source must be a string or null");
    }
    if (
      data.metadata.lastUpdated !== null &&
      typeof data.metadata.lastUpdated !== "string"
    ) {
      errors.push("metadata.lastUpdated must be a string or null");
    }
  }

  if (!Array.isArray(data.districts)) {
    errors.push("districts must be an array");
    return { valid: false, errors };
  }

  data.districts.forEach((district, index) => {
    const prefix = `districts[${index}]`;
    if (!isPlainObject(district)) {
      errors.push(`${prefix} must be an object`);
      return;
    }
    if (typeof district.name !== "string" || district.name.trim() === "") {
      errors.push(`${prefix}.name must be a non-empty string`);
    }
    if (
      district.population !== null &&
      (typeof district.population !== "number" ||
        !Number.isFinite(district.population) ||
        district.population < 0)
    ) {
      errors.push(`${prefix}.population must be a non-negative finite number or null`);
    }
    if (
      Object.prototype.hasOwnProperty.call(district, "coastal") &&
      typeof district.coastal !== "boolean"
    ) {
      errors.push(`${prefix}.coastal must be a boolean if provided`);
    }
    if (!Object.prototype.hasOwnProperty.call(district, "geometry")) {
      errors.push(`${prefix}.geometry field is required (GeoJSON object or null)`);
    } else {
      validateGeometry(district.geometry, prefix, errors);
    }
  });

  return { valid: errors.length === 0, errors };
}

export async function loadCensus(filePath = DEFAULT_CENSUS_PATH) {
  const raw = await readFile(filePath, "utf8");
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(`Invalid JSON in AP census file (${filePath}): ${err.message}`);
  }

  const validation = validateCensusSchema(parsed);
  if (!validation.valid) {
    throw new Error(
      `AP census schema validation failed: ${validation.errors.join("; ")}`
    );
  }

  return parsed;
}

function pointInRing(lon, lat, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];

    const intersects =
      yi > lat !== yj > lat &&
      lon < ((xj - xi) * (lat - yi)) / (yj - yi || Number.EPSILON) + xi;
    if (intersects) {
      inside = !inside;
    }
  }
  return inside;
}

function pointInPolygon(lon, lat, polygonCoords) {
  if (!pointInRing(lon, lat, polygonCoords[0])) {
    return false;
  }
  for (let h = 1; h < polygonCoords.length; h += 1) {
    if (pointInRing(lon, lat, polygonCoords[h])) {
      return false;
    }
  }
  return true;
}

function extractPolygons(geometry) {
  if (!geometry) return [];
  if (geometry.type === "Polygon") return [geometry.coordinates];
  if (geometry.type === "MultiPolygon") return geometry.coordinates;
  return [];
}

function computeRingCentroid(ring) {
  let sumLon = 0;
  let sumLat = 0;
  const count = ring.length > 1 ? ring.length - 1 : ring.length;
  for (let i = 0; i < count; i += 1) {
    sumLon += ring[i][0];
    sumLat += ring[i][1];
  }
  return {
    longitude: Number((sumLon / count).toFixed(4)),
    latitude: Number((sumLat / count).toFixed(4)),
  };
}

function computeBoundingBox(polygonCoords) {
  let minLon = Infinity;
  let maxLon = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;

  for (const [lon, lat] of polygonCoords[0]) {
    if (lon < minLon) minLon = lon;
    if (lon > maxLon) maxLon = lon;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  }
  return { minLon, maxLon, minLat, maxLat };
}

export function deriveCoastalGridPoints(censusData, { stepDeg = 0.25 } = {}) {
  if (!censusData || !Array.isArray(censusData.districts)) {
    return [];
  }
  if (typeof stepDeg !== "number" || !Number.isFinite(stepDeg) || stepDeg <= 0) {
    throw new Error("stepDeg must be a positive finite number");
  }

  const hasCoastalFlags = censusData.districts.some(
    (d) => typeof d.coastal === "boolean"
  );
  const targetDistricts = hasCoastalFlags
    ? censusData.districts.filter((d) => d.coastal === true)
    : censusData.districts;

  const seen = new Set();
  const points = [];

  const addPoint = (latitude, longitude, districtName) => {
    const lat = Number(latitude.toFixed(4));
    const lon = Number(longitude.toFixed(4));
    const key = `${lat},${lon}`;
    if (seen.has(key)) return;
    seen.add(key);
    points.push({ latitude: lat, longitude: lon, district: districtName });
  };

  for (const district of targetDistricts) {
    const polygons = extractPolygons(district.geometry);
    for (const polygon of polygons) {
      const { minLon, maxLon, minLat, maxLat } = computeBoundingBox(polygon);
      let addedForPolygon = 0;

      for (let lat = minLat + stepDeg / 2; lat <= maxLat; lat += stepDeg) {
        for (let lon = minLon + stepDeg / 2; lon <= maxLon; lon += stepDeg) {
          if (pointInPolygon(lon, lat, polygon)) {
            addPoint(lat, lon, district.name);
            addedForPolygon += 1;
          }
        }
      }

      if (addedForPolygon === 0) {
        const centroid = computeRingCentroid(polygon[0]);
        if (pointInPolygon(centroid.longitude, centroid.latitude, polygon)) {
          addPoint(centroid.latitude, centroid.longitude, district.name);
        } else {
          // Small/concave polygon fallback strictly derived from its own boundary vertex.
          const [lon, lat] = polygon[0][0];
          addPoint(lat, lon, district.name);
        }
      }
    }
  }

  return points;
}

export function getDistrictNames(censusData) {
  if (!censusData || !Array.isArray(censusData.districts)) {
    return [];
  }
  return censusData.districts
    .map((d) => d?.name)
    .filter((name) => typeof name === "string" && name.trim() !== "");
}
