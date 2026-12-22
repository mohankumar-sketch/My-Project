// Pure Turf.js hazard contour generator, boundary clipper, and collision-free layer composer.
// - Tiered semi-transparent styles (RED / ORANGE / YELLOW / GREEN)
// - Deterministic 28-vertex organic contours with hazard-specific directional elongation
// - Fail-closed clipping against land / AP state boundary (zero ocean spillover)
// - Merged GREEN convex hull (+5 km buffer) clipped to boundary, carved by danger zones (+2 km buffer)
// - Hierarchical subtraction: RED carved from ORANGE; RED+ORANGE carved from YELLOW
// - Zero randomness; Turf v6/v7 compatible wrappers for intersect and difference.

import { featureCollection, point as turfPoint, polygon as turfPolygon } from "@turf/helpers";
import turfBbox from "@turf/bbox";
import turfBuffer from "@turf/buffer";
import turfConvex from "@turf/convex";
import turfDifference from "@turf/difference";
import turfIntersect from "@turf/intersect";
import turfBooleanIntersects from "@turf/boolean-intersects";

export const TIER_STYLES = Object.freeze({
  RED: Object.freeze({
    fillColor: "#ef4444",
    fillOpacity: 0.22,
    color: "#ef4444",
    opacity: 0.8,
    weight: 2.6,
    interactive: true,
    className: "hazard-polygon hazard-polygon--red",
  }),
  ORANGE: Object.freeze({
    fillColor: "#f97316",
    fillOpacity: 0.18,
    color: "#f97316",
    opacity: 0.72,
    weight: 1.8,
    interactive: true,
    className: "hazard-polygon hazard-polygon--orange",
  }),
  YELLOW: Object.freeze({
    fillColor: "#eab308",
    fillOpacity: 0.22,
    color: "#eab308",
    opacity: 0.75,
    weight: 1.8,
    interactive: true,
    className: "hazard-polygon hazard-polygon--yellow",
  }),
  GREEN: Object.freeze({
    fillColor: "#22c55e",
    fillOpacity: 0.14,
    color: "#22c55e",
    opacity: 0.7,
    weight: 2,
    dashArray: "6 4",
    interactive: false,
    className: "hazard-polygon hazard-polygon--green",
  }),
});

export const MARKER_COLORS = Object.freeze({
  RED: "#ef4444",
  ORANGE: "#f97316",
  YELLOW: "#eab308",
  GREEN: "#22c55e",
});

// Hazard-specific directional elongation (semi-major/semi-minor multipliers & rotation degrees)
const HAZARD_PROFILES = Object.freeze({
  cyclone: { majorScale: 1.38, minorScale: 0.82, angleDeg: 34, radiusKm: 18 },
  flood: { majorScale: 1.46, minorScale: 0.74, angleDeg: 112, radiusKm: 16 },
  "cyclone+flood": { majorScale: 1.3, minorScale: 0.9, angleDeg: 40, radiusKm: 20 },
  landslide: { majorScale: 1.5, minorScale: 0.65, angleDeg: 62, radiusKm: 13 },
  earthquake: { majorScale: 1.18, minorScale: 0.92, angleDeg: 18, radiusKm: 22 },
  default: { majorScale: 1.16, minorScale: 0.92, angleDeg: 28, radiusKm: 15 },
});

const CONTOUR_VERTICES = 28;
const clipCache = new Map();
const MAX_CACHE_ENTRIES = 400;

function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

// Deterministic FNV-1a 32-bit hash for reproducible seeding (zero Math.random)
function hashString(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function makeSeededPrng(seedInt) {
  let s = seedInt >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function closeAndValidateRing(ring) {
  if (!Array.isArray(ring) || ring.length < 3) return null;
  const cleaned = [];
  for (const pos of ring) {
    if (
      !Array.isArray(pos) ||
      pos.length < 2 ||
      !isFiniteNumber(pos[0]) ||
      !isFiniteNumber(pos[1]) ||
      pos[0] < -180 ||
      pos[0] > 180 ||
      pos[1] < -90 ||
      pos[1] > 90
    ) {
      return null;
    }
    cleaned.push([Number(pos[0].toFixed(6)), Number(pos[1].toFixed(6))]);
  }
  if (cleaned.length < 3) return null;
  const first = cleaned[0];
  const last = cleaned[cleaned.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    cleaned.push([first[0], first[1]]);
  }
  return cleaned.length >= 4 ? cleaned : null;
}

export function validatePolygonFeature(feature) {
  const geom = feature?.geometry ?? feature;
  if (!geom || (geom.type !== "Polygon" && geom.type !== "MultiPolygon")) {
    return null;
  }

  if (geom.type === "Polygon") {
    const rings = geom.coordinates
      .map(closeAndValidateRing)
      .filter(Boolean);
    if (rings.length === 0) return null;
    return {
      type: "Feature",
      properties: feature?.properties ? { ...feature.properties } : {},
      geometry: { type: "Polygon", coordinates: rings },
    };
  }

  const polys = geom.coordinates
    .map((poly) => poly.map(closeAndValidateRing).filter(Boolean))
    .filter((rings) => rings.length > 0);
  if (polys.length === 0) return null;
  return {
    type: "Feature",
    properties: feature?.properties ? { ...feature.properties } : {},
    geometry: { type: "MultiPolygon", coordinates: polys },
  };
}

function asFeature(geomOrFeature) {
  if (!geomOrFeature) return null;
  if (geomOrFeature.type === "Feature") return validatePolygonFeature(geomOrFeature);
  return validatePolygonFeature({ type: "Feature", properties: {}, geometry: geomOrFeature });
}

function splitPolygonParts(feature) {
  if (!feature?.geometry) return [];
  if (feature.geometry.type === "Polygon") return [feature];
  if (feature.geometry.type === "MultiPolygon") {
    return feature.geometry.coordinates.map((coords) => ({
      type: "Feature",
      properties: { ...(feature.properties || {}) },
      geometry: { type: "Polygon", coordinates: coords },
    }));
  }
  return [];
}

function combinePolygonParts(parts, properties = {}) {
  const valid = parts.map(validatePolygonFeature).filter(Boolean);
  if (valid.length === 0) return null;
  if (valid.length === 1) {
    return { ...valid[0], properties: { ...properties } };
  }
  const coords = [];
  for (const part of valid) {
    if (part.geometry.type === "Polygon") coords.push(part.geometry.coordinates);
    else coords.push(...part.geometry.coordinates);
  }
  return {
    type: "Feature",
    properties: { ...properties },
    geometry: { type: "MultiPolygon", coordinates: coords },
  };
}

export function bboxOverlaps(bboxA, bboxB) {
  if (!bboxA || !bboxB) return false;
  return !(
    bboxA[2] < bboxB[0] ||
    bboxA[0] > bboxB[2] ||
    bboxA[3] < bboxB[1] ||
    bboxA[1] > bboxB[3]
  );
}

// Turf v6 / v7 compatible intersect wrapper
export function safeIntersect(featureA, featureB) {
  const a = asFeature(featureA);
  const b = asFeature(featureB);
  if (!a || !b) return null;

  try {
    if (!bboxOverlaps(turfBbox(a), turfBbox(b))) return null;
  } catch {
    return null;
  }

  const runPair = (pA, pB) => {
    try {
      // Turf v7 signature: featureCollection([a, b])
      return turfIntersect(featureCollection([pA, pB]));
    } catch {
      try {
        // Turf v6 signature: (a, b)
        return turfIntersect(pA, pB);
      } catch {
        return null;
      }
    }
  };

  const partsA = splitPolygonParts(a);
  const partsB = splitPolygonParts(b);
  const results = [];

  for (const pA of partsA) {
    const bbA = turfBbox(pA);
    for (const pB of partsB) {
      if (!bboxOverlaps(bbA, turfBbox(pB))) continue;
      const hit = runPair(pA, pB);
      if (hit) results.push(hit);
    }
  }

  return combinePolygonParts(results, a.properties);
}

// Turf v6 / v7 compatible difference wrapper (carves B out of A)
export function safeDifference(featureA, featureB) {
  const a = asFeature(featureA);
  const b = asFeature(featureB);
  if (!a) return null;
  if (!b) return a;

  try {
    if (!bboxOverlaps(turfBbox(a), turfBbox(b))) return a;
  } catch {
    return a;
  }

  const runDiff = (pA, pB) => {
    try {
      // Turf v7 signature: featureCollection([a, b])
      return turfDifference(featureCollection([pA, pB]));
    } catch {
      try {
        // Turf v6 signature: (a, b)
        return turfDifference(pA, pB);
      } catch {
        return undefined; // signal failure explicitly
      }
    }
  };

  let currentParts = splitPolygonParts(a);
  const bParts = splitPolygonParts(b);
  let hadFailure = false;

  for (const pB of bParts) {
    const bbB = turfBbox(pB);
    const nextParts = [];
    for (const pA of currentParts) {
      if (!bboxOverlaps(turfBbox(pA), bbB)) {
        nextParts.push(pA);
        continue;
      }
      const res = runDiff(pA, pB);
      if (res === undefined) {
        hadFailure = true;
        nextParts.push(pA);
      } else if (res !== null) {
        nextParts.push(...splitPolygonParts(res));
      }
    }
    currentParts = nextParts;
    if (currentParts.length === 0) break;
  }

  const combined = combinePolygonParts(currentParts, a.properties);
  return { feature: combined, hadFailure };
}

function safeBufferKm(feature, radiusKm) {
  try {
    const buffered = turfBuffer(feature, radiusKm, { units: "kilometers", steps: 16 });
    return validatePolygonFeature(buffered);
  } catch {
    return null;
  }
}

function safeIntersects(a, b) {
  try {
    return Boolean(turfBooleanIntersects(a, b));
  } catch {
    return false;
  }
}

// Generate a deterministic 28-vertex organic hazard contour around an epicenter.
export function buildOrganicContour(point, { radiusKmOverride = null } = {}) {
  const lat = point?.latitude;
  const lon = point?.longitude;
  if (!isFiniteNumber(lat) || !isFiniteNumber(lon)) return null;

  const hazardKey = String(point?.hazard || "default").toLowerCase();
  const profile = HAZARD_PROFILES[hazardKey] || HAZARD_PROFILES.default;
  const baseKm = isFiniteNumber(radiusKmOverride) ? radiusKmOverride : profile.radiusKm;

  const seed = hashString(
    `${lat.toFixed(4)}:${lon.toFixed(4)}:${point?.district || ""}:${hazardKey}:${point?.zone || ""}`
  );
  const rand = makeSeededPrng(seed);

  const p2 = rand() * Math.PI * 2;
  const p3 = rand() * Math.PI * 2;
  const p5 = rand() * Math.PI * 2;
  const angleRad = ((profile.angleDeg + (rand() - 0.5) * 14) * Math.PI) / 180;
  const cosA = Math.cos(angleRad);
  const sinA = Math.sin(angleRad);

  const kmPerLatDeg = 110.574;
  const kmPerLonDeg = Math.max(10, 111.32 * Math.cos((lat * Math.PI) / 180));

  const ring = [];
  for (let i = 0; i < CONTOUR_VERTICES; i += 1) {
    const theta = (i / CONTOUR_VERTICES) * Math.PI * 2;
    const harmonic =
      1 +
      0.11 * Math.sin(2 * theta + p2) +
      0.07 * Math.cos(3 * theta + p3) +
      0.045 * Math.sin(5 * theta + p5) +
      (rand() - 0.5) * 0.03;

    const r = baseKm * harmonic;
    const ex = r * profile.majorScale * Math.cos(theta);
    const ey = r * profile.minorScale * Math.sin(theta);

    const rotX = ex * cosA - ey * sinA;
    const rotY = ex * sinA + ey * cosA;

    const vLon = Math.min(180, Math.max(-180, lon + rotX / kmPerLonDeg));
    const vLat = Math.min(90, Math.max(-90, lat + rotY / kmPerLatDeg));
    ring.push([vLon, vLat]);
  }

  const closed = closeAndValidateRing(ring);
  if (!closed) return null;

  return turfPolygon([closed], {
    zone: point?.zone ?? "UNAVAILABLE",
    hazard: point?.hazard ?? null,
    severity: point?.severity ?? null,
    district: point?.district ?? null,
    latitude: lat,
    longitude: lon,
    recommendedAction: point?.recommendedAction ?? null,
    dataTimestamp: point?.dataTimestamp ?? null,
    triggeringValues: point?.triggeringValues ?? null,
  });
}

function getClippedContour(point, boundaryFeature, boundaryKey) {
  const key = `${boundaryKey}:${point.latitude.toFixed(4)}:${point.longitude.toFixed(4)}:${point.zone}:${point.hazard || ""}`;
  let geometry = null;
  if (clipCache.has(key)) {
    geometry = clipCache.get(key);
  } else {
    const contour = buildOrganicContour(point);
    if (!contour) return null;
    const clipped = safeIntersect(contour, boundaryFeature);
    geometry = clipped?.geometry ?? null;

    if (clipCache.size >= MAX_CACHE_ENTRIES) {
      const oldest = clipCache.keys().next().value;
      if (oldest !== undefined) clipCache.delete(oldest);
    }
    clipCache.set(key, geometry);
  }

  if (!geometry) return null;
  // Always attach fresh telemetry metadata so popup values & timestamps never go stale.
  return {
    type: "Feature",
    geometry,
    properties: {
      zone: point?.zone ?? "UNAVAILABLE",
      hazard: point?.hazard ?? null,
      severity: point?.severity ?? null,
      district: point?.district ?? null,
      latitude: point.latitude,
      longitude: point.longitude,
      recommendedAction: point?.recommendedAction ?? null,
      dataTimestamp: point?.dataTimestamp ?? null,
      triggeringValues: point?.triggeringValues ?? null,
    },
  };
}

function carveTierAgainstBlockers(features, blockers) {
  if (features.length === 0 || blockers.length === 0) return features;
  const result = [];

  for (const feat of features) {
    let current = feat;
    for (const blocker of blockers) {
      if (!current) break;
      const diff = safeDifference(current, blocker);
      if (diff && typeof diff === "object" && "feature" in diff) {
        current = diff.feature;
      } else {
        current = diff;
      }
    }
    if (current) result.push(current);
  }
  return result;
}

export function clearHazardPolygonCache() {
  clipCache.clear();
}

export function composeHazardLayers({
  points = [],
  boundaryFeature = null,
  boundaryKey = "ap",
  greenBufferKm = 5,
  dangerBufferKm = 2,
} = {}) {
  const empty = {
    greenHull: null,
    yellowFeatures: [],
    orangeFeatures: [],
    redFeatures: [],
    dangerCenters: [],
    greenPoints: [],
  };

  if (!Array.isArray(points) || points.length === 0) {
    return empty;
  }

  // Fail-closed: do not render unclipped polygons before authoritative land/state boundary loads.
  const validBoundary = asFeature(boundaryFeature);
  if (!validBoundary) {
    return empty;
  }

  const redRaw = [];
  const orangeRaw = [];
  const yellowRaw = [];
  const greenPoints = [];
  const dangerCenters = [];

  for (const pt of points) {
    if (!isFiniteNumber(pt?.latitude) || !isFiniteNumber(pt?.longitude)) continue;
    const zone = String(pt?.zone || "").toUpperCase();

    if (zone === "GREEN") {
      greenPoints.push(pt);
      continue;
    }

    if (zone !== "RED" && zone !== "ORANGE" && zone !== "YELLOW") {
      continue;
    }

    const clipped = getClippedContour(pt, validBoundary, boundaryKey);
    if (!clipped) continue;

    dangerCenters.push(pt);
    if (zone === "RED") redRaw.push(clipped);
    else if (zone === "ORANGE") orangeRaw.push(clipped);
    else if (zone === "YELLOW") yellowRaw.push(clipped);
  }

  // Subtract higher-severity polygons from lower-severity ones so danger tiers never collide.
  const redFeatures = redRaw;
  const orangeFeatures = carveTierAgainstBlockers(orangeRaw, redFeatures);
  const yellowFeatures = carveTierAgainstBlockers(yellowRaw, [
    ...redFeatures,
    ...orangeFeatures,
  ]);

  // Build single merged GREEN safe-zone hull using convex() + 5 km buffer,
  // clip FIRST to land/state boundary, then subtract every danger polygon (+2 km buffer).
  let greenHull = null;
  if (greenPoints.length > 0) {
    let baseHull = null;
    if (greenPoints.length >= 3) {
      try {
        baseHull = turfConvex(
          featureCollection(greenPoints.map((p) => turfPoint([p.longitude, p.latitude])))
        );
      } catch {
        baseHull = null;
      }
    }
    if (!baseHull) {
      const parts = greenPoints
        .map((p) => safeBufferKm(turfPoint([p.longitude, p.latitude]), 8))
        .filter(Boolean);
      baseHull = combinePolygonParts(parts, { zone: "GREEN" });
    }

    if (baseHull) {
      const expanded = safeBufferKm(baseHull, greenBufferKm) ?? baseHull;
      let clippedHull = safeIntersect(expanded, validBoundary);

      if (clippedHull) {
        clippedHull.properties = {
          zone: "GREEN",
          level: "merged_safe_hull",
          pointCount: greenPoints.length,
        };

        const dangerPolys = [...redFeatures, ...orangeFeatures, ...yellowFeatures];
        const bufferedBlockers = dangerPolys
          .map((poly) => safeBufferKm(poly, dangerBufferKm) ?? poly)
          .filter(Boolean);

        let subtractionFailed = false;
        for (const blocker of bufferedBlockers) {
          if (!clippedHull) break;
          const diff = safeDifference(clippedHull, blocker);
          if (diff && typeof diff === "object" && "feature" in diff) {
            if (diff.hadFailure) subtractionFailed = true;
            clippedHull = diff.feature;
          } else {
            clippedHull = diff;
          }
        }

        // Fail-safe: omit green hull if subtraction failed and overlap still exists.
        if (
          clippedHull &&
          subtractionFailed &&
          dangerPolys.some((dp) => safeIntersects(clippedHull, dp))
        ) {
          clippedHull = null;
        }

        greenHull = clippedHull;
      }
    }
  }

  return {
    greenHull,
    yellowFeatures,
    orangeFeatures,
    redFeatures,
    dangerCenters,
    greenPoints,
  };
}
