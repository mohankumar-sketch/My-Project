// Pure nearby-shelter filtering, hazard intersection, throttling, and clustering logic.
// Uses only real shelter records loaded by shelter_loader.js and live /api/hazard/zones telemetry.
// Never fabricates shelters, capacities, or safety claims.

import turfBooleanIntersects from "@turf/boolean-intersects";
import turfBuffer from "@turf/buffer";
import { point as turfPoint } from "@turf/helpers";
import {
  haversineKm,
  extractRedZoneFeatures,
  isPointInRedZone,
} from "./route_calculator.js";

export const NEARBY_RADIUS_KM = 15;
export const MAP_SHELTER_RADIUS_KM = 20;
export const MAX_PANEL_SHELTERS = 5;
export const LOCATION_THROTTLE_MS = 5_000;
export const LOCATION_MIN_MOVE_M = 100;
export const CLUSTER_THRESHOLD = 50;

const EARTH_KM_PER_DEG_LAT = 111.32;
const UNUSABLE_STATUSES = new Set([
  "closed",
  "damaged",
  "unsafe",
  "inactive",
  "condemned",
  "unavailable",
]);

function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

export function isValidLocation(loc) {
  return Boolean(loc && isFiniteNumber(loc.latitude) && isFiniteNumber(loc.longitude));
}

export function buildBoundingBox(lat, lon, radiusKm = NEARBY_RADIUS_KM) {
  // Pad by 1% so boundary points (~14.99 km) are never pruned prior to exact Haversine check.
  const paddedKm = radiusKm * 1.01;
  const latDelta = paddedKm / EARTH_KM_PER_DEG_LAT;
  const cosLat = Math.max(0.01, Math.abs(Math.cos((lat * Math.PI) / 180)));
  const lonDelta = paddedKm / (EARTH_KM_PER_DEG_LAT * cosLat);
  return {
    minLat: lat - latDelta,
    maxLat: lat + latDelta,
    minLon: lon - lonDelta,
    maxLon: lon + lonDelta,
  };
}

export function isInsideBoundingBox(lat, lon, bbox) {
  if (!bbox) return false;
  return (
    lat >= bbox.minLat &&
    lat <= bbox.maxLat &&
    lon >= bbox.minLon &&
    lon <= bbox.maxLon
  );
}

export function extractDangerZoneFeatures(hazardData) {
  const grid = Array.isArray(hazardData?.zones?.gridCells?.features)
    ? hazardData.zones.gridCells.features
    : [];
  const districts = Array.isArray(hazardData?.zones?.districts?.features)
    ? hazardData.zones.districts.features
    : [];
  const source = grid.length > 0 ? grid : districts;
  return source.filter((f) => {
    const z = f?.properties?.zone;
    return (z === "RED" || z === "ORANGE") && Boolean(f?.geometry);
  });
}

export function buildRadiusCirclePolygon(center, radiusKm = NEARBY_RADIUS_KM) {
  if (!isValidLocation(center) || !isFiniteNumber(radiusKm) || radiusKm <= 0) {
    return null;
  }
  try {
    return turfBuffer(turfPoint([center.longitude, center.latitude]), radiusKm, {
      units: "kilometers",
      steps: 48,
    });
  } catch {
    return null;
  }
}

export function doesDangerZoneIntersectCircle({
  center,
  radiusKm = NEARBY_RADIUS_KM,
  hazardData,
} = {}) {
  if (!isValidLocation(center) || !hazardData) return false;

  const dangerFeatures = extractDangerZoneFeatures(hazardData);
  const circlePoly = buildRadiusCirclePolygon(center, radiusKm);

  if (circlePoly && dangerFeatures.length > 0) {
    for (const feature of dangerFeatures) {
      try {
        if (turfBooleanIntersects(circlePoly, feature)) {
          return true;
        }
      } catch {
        // Continue checking remaining features and points.
      }
    }
  }

  // Fallback / supplement: check raw RED/ORANGE telemetry points within radiusKm.
  const points = Array.isArray(hazardData?.points) ? hazardData.points : [];
  for (const pt of points) {
    if (pt?.zone !== "RED" && pt?.zone !== "ORANGE") continue;
    if (!isFiniteNumber(pt?.latitude) || !isFiniteNumber(pt?.longitude)) continue;
    if (haversineKm(center.latitude, center.longitude, pt.latitude, pt.longitude) <= radiusKm) {
      return true;
    }
  }

  return false;
}

export function hasOsmShelterSource(shelters = []) {
  return shelters.some((s) => {
    const src = String(s?.dataSource || "").toLowerCase();
    return src.includes("osm") || src.includes("openstreetmap");
  });
}

export function shouldRecomputeLocation(prev, next, nowMs = Date.now(), lastUpdatedMs = 0) {
  if (!isValidLocation(next)) return false;
  if (!isValidLocation(prev)) return true;
  const elapsedMs = nowMs - lastUpdatedMs;
  if (elapsedMs >= LOCATION_THROTTLE_MS) return true;
  const movedMeters =
    haversineKm(prev.latitude, prev.longitude, next.latitude, next.longitude) * 1000;
  return movedMeters > LOCATION_MIN_MOVE_M;
}

export function computeNearbyShelters({
  userLocation,
  shelters = [],
  hazardData = null,
  radiusKm = NEARBY_RADIUS_KM,
  limit = MAX_PANEL_SHELTERS,
} = {}) {
  const safeShelters = Array.isArray(shelters) ? shelters : [];
  const totalLoaded = safeShelters.length;

  if (!isValidLocation(userLocation)) {
    return {
      state: "location_required",
      hasActiveHazard: false,
      totalLoaded,
      inRangeShelters: [],
      nearestShelters: [],
      excludedRedZoneCount: 0,
      badgeCount: 0,
      message: "Allow location access or pick a district manually to view nearby shelters.",
    };
  }

  if (totalLoaded === 0) {
    return {
      state: "no_data",
      hasActiveHazard: false,
      totalLoaded: 0,
      inRangeShelters: [],
      nearestShelters: [],
      excludedRedZoneCount: 0,
      badgeCount: 0,
      message: "No shelter data available yet",
    };
  }

  const hasActiveHazard = doesDangerZoneIntersectCircle({
    center: userLocation,
    radiusKm,
    hazardData,
  });

  if (!hasActiveHazard) {
    return {
      state: "all_green",
      hasActiveHazard: false,
      totalLoaded,
      inRangeShelters: [],
      nearestShelters: [],
      excludedRedZoneCount: 0,
      badgeCount: 0,
      message: `No active hazard zones within ${radiusKm} km`,
    };
  }

  const redZoneFeatures = extractRedZoneFeatures(hazardData);
  const bbox = buildBoundingBox(userLocation.latitude, userLocation.longitude, radiusKm);
  const inRangeShelters = [];
  const recommendable = [];
  let excludedRedZoneCount = 0;

  for (const shelter of safeShelters) {
    if (!isFiniteNumber(shelter?.latitude) || !isFiniteNumber(shelter?.longitude)) {
      continue;
    }
    // Fast bounding-box pre-filter before exact Haversine distance.
    if (!isInsideBoundingBox(shelter.latitude, shelter.longitude, bbox)) {
      continue;
    }

    const rawDistanceKm = haversineKm(
      userLocation.latitude,
      userLocation.longitude,
      shelter.latitude,
      shelter.longitude
    );
    if (rawDistanceKm > radiusKm) {
      continue;
    }

    const distanceKm = Number(rawDistanceKm.toFixed(2));
    const inRedZone = isPointInRedZone(shelter.latitude, shelter.longitude, redZoneFeatures);
    const status = String(shelter.operationalStatus || "unknown").toLowerCase();
    const isUnusable = UNUSABLE_STATUSES.has(status);
    const verified = shelter.verificationStatus === "verified";
    const confirmedOpen = verified && status === "open";

    const enriched = {
      ...shelter,
      distanceKm,
      inRedZone,
      safetyConfirmed: confirmedOpen,
      statusNote: inRedZone
        ? "Inside red zone, not recommended"
        : confirmedOpen
          ? "Verified open"
          : "Operational status unconfirmed",
    };

    inRangeShelters.push(enriched);

    if (inRedZone) {
      excludedRedZoneCount += 1;
    } else if (!isUnusable) {
      recommendable.push(enriched);
    }
  }

  const sortByDistance = (a, b) => {
    const sA = a.isSample ? 1 : 0;
    const sB = b.isSample ? 1 : 0;
    if (sA !== sB) return sA - sB;
    if (a.distanceKm !== b.distanceKm) return a.distanceKm - b.distanceKm;
    const vA = a.verificationStatus === "verified" ? 0 : 1;
    const vB = b.verificationStatus === "verified" ? 0 : 1;
    if (vA !== vB) return vA - vB;
    return String(a.id ?? a.name ?? "").localeCompare(String(b.id ?? b.name ?? ""));
  };

  inRangeShelters.sort(sortByDistance);
  recommendable.sort(sortByDistance);

  const nearestShelters = recommendable.slice(0, Math.max(0, limit));

  if (inRangeShelters.length === 0) {
    return {
      state: "none_in_range",
      hasActiveHazard: true,
      totalLoaded,
      inRangeShelters: [],
      nearestShelters: [],
      excludedRedZoneCount: 0,
      badgeCount: 0,
      message: `No shelters within ${radiusKm} km`,
    };
  }

  return {
    state: "ready",
    hasActiveHazard: true,
    totalLoaded,
    inRangeShelters,
    nearestShelters,
    excludedRedZoneCount,
    badgeCount: inRangeShelters.length,
    message: null,
  };
}

export function formatShelterLocationFields(shelter, cachedGeo = null) {
  const existingLocality =
    typeof shelter?.village === "string" && shelter.village.trim()
      ? shelter.village.trim()
      : typeof shelter?.mandal === "string" && shelter.mandal.trim()
        ? shelter.mandal.trim()
        : null;
  const cachedLocality =
    typeof cachedGeo?.locality === "string" && cachedGeo.locality.trim()
      ? cachedGeo.locality.trim()
      : typeof cachedGeo?.name === "string" && cachedGeo.name.trim()
        ? cachedGeo.name.split(",")[0].trim()
        : null;
  const locality = existingLocality || cachedLocality || null;

  const existingDistrict =
    typeof shelter?.district === "string" && shelter.district.trim()
      ? shelter.district.trim()
      : null;
  const cachedDistrict =
    typeof cachedGeo?.district === "string" && cachedGeo.district.trim()
      ? cachedGeo.district.trim()
      : null;
  const district = existingDistrict || cachedDistrict || null;

  const parts = [];
  if (locality) parts.push(locality);
  if (district && (!locality || locality.toLowerCase() !== district.toLowerCase())) {
    parts.push(district);
  }
  return {
    locality,
    district,
    summary: parts.length > 0 ? parts.join(", ") : "Address not listed",
  };
}

export function formatShelterAddress(shelter, cachedGeo = null) {
  return formatShelterLocationFields(shelter, cachedGeo).summary;
}

function enrichShelterRecord(shelter, userLocation, redZoneFeatures) {
  const rawDistanceKm = isValidLocation(userLocation)
    ? haversineKm(
        userLocation.latitude,
        userLocation.longitude,
        shelter.latitude,
        shelter.longitude
      )
    : null;
  const distanceKm =
    rawDistanceKm !== null ? Number(rawDistanceKm.toFixed(2)) : null;
  const inRedZone = isPointInRedZone(
    shelter.latitude,
    shelter.longitude,
    redZoneFeatures
  );
  const status = String(shelter.operationalStatus || "unknown").toLowerCase();
  const isUnusable = UNUSABLE_STATUSES.has(status);
  const verified = shelter.verificationStatus === "verified";
  const confirmedOpen = verified && status === "open";

  return {
    ...shelter,
    distanceKm,
    inRedZone,
    isUnusable,
    safetyConfirmed: confirmedOpen,
    statusNote: inRedZone
      ? "Inside red zone, not recommended"
      : confirmedOpen
        ? "Verified open"
        : "Operational status unconfirmed",
  };
}

function sortSheltersNearestFirst(a, b) {
  const sA = a.isSample ? 1 : 0;
  const sB = b.isSample ? 1 : 0;
  if (sA !== sB) return sA - sB;
  const dA = typeof a.distanceKm === "number" ? a.distanceKm : Number.POSITIVE_INFINITY;
  const dB = typeof b.distanceKm === "number" ? b.distanceKm : Number.POSITIVE_INFINITY;
  if (dA !== dB) return dA - dB;
  const vA = a.verificationStatus === "verified" ? 0 : 1;
  const vB = b.verificationStatus === "verified" ? 0 : 1;
  if (vA !== vB) return vA - vB;
  return String(a.id ?? a.name ?? "").localeCompare(String(b.id ?? b.name ?? ""));
}

/**
 * Returns all shelters located inside or near active RED / ORANGE zones anywhere on the map
 * (used to display shelters automatically on the main map whenever hazard zones exist,
 * without requiring the user to press the shelter button).
 */
export function getHazardZoneShelters({
  shelters = [],
  hazardData = null,
  userLocation = null,
  bufferKm = NEARBY_RADIUS_KM,
} = {}) {
  if (!Array.isArray(shelters) || shelters.length === 0 || !hazardData) {
    return [];
  }

  const dangerFeatures = extractDangerZoneFeatures(hazardData);
  const dangerPoints = (Array.isArray(hazardData?.points) ? hazardData.points : []).filter(
    (pt) =>
      (pt?.zone === "RED" || pt?.zone === "ORANGE") &&
      isFiniteNumber(pt?.latitude) &&
      isFiniteNumber(pt?.longitude)
  );

  if (dangerFeatures.length === 0 && dangerPoints.length === 0) {
    return [];
  }

  const redZoneFeatures = extractRedZoneFeatures(hazardData);
  const dangerDistricts = new Set(
    [
      ...dangerFeatures.map((f) => f?.properties?.district),
      ...dangerPoints.map((p) => p?.district),
    ]
      .filter((d) => typeof d === "string" && d.trim() !== "")
      .map((d) => d.trim().toLowerCase())
  );

  const matched = [];
  for (const shelter of shelters) {
    if (!isFiniteNumber(shelter?.latitude) || !isFiniteNumber(shelter?.longitude)) {
      continue;
    }

    const districtMatch =
      typeof shelter.district === "string" &&
      dangerDistricts.has(shelter.district.trim().toLowerCase());

    let nearDanger = districtMatch;
    if (!nearDanger && dangerFeatures.length > 0) {
      const sPt = turfPoint([shelter.longitude, shelter.latitude]);
      for (const feat of dangerFeatures) {
        try {
          if (turfBooleanIntersects(sPt, feat)) {
            nearDanger = true;
            break;
          }
        } catch {
          // Ignore malformed geometries and continue.
        }
      }
    }

    if (!nearDanger && dangerPoints.length > 0) {
      for (const pt of dangerPoints) {
        if (
          haversineKm(shelter.latitude, shelter.longitude, pt.latitude, pt.longitude) <=
          bufferKm
        ) {
          nearDanger = true;
          break;
        }
      }
    }

    if (nearDanger) {
      matched.push(enrichShelterRecord(shelter, userLocation, redZoneFeatures));
    }
  }

  matched.sort(sortSheltersNearestFirst);
  return matched;
}

/**
 * Returns loaded shelters sorted strictly by Haversine distance from the user (nearest first),
 * excluding RED-zone shelters from recommendations while marking them clearly if returned.
 */
export function getSheltersByDistance({
  userLocation,
  shelters = [],
  hazardData = null,
  limit = 25,
} = {}) {
  if (!isValidLocation(userLocation) || !Array.isArray(shelters) || shelters.length === 0) {
    return [];
  }
  const redZoneFeatures = extractRedZoneFeatures(hazardData);
  const enriched = [];
  for (const shelter of shelters) {
    if (!isFiniteNumber(shelter?.latitude) || !isFiniteNumber(shelter?.longitude)) {
      continue;
    }
    const item = enrichShelterRecord(shelter, userLocation, redZoneFeatures);
    if (!item.inRedZone && !item.isUnusable) {
      enriched.push(item);
    }
  }
  enriched.sort(sortSheltersNearestFirst);
  return enriched.slice(0, Math.max(0, limit));
}

export function clusterShelters(
  shelters = [],
  { threshold = CLUSTER_THRESHOLD, cellSizeDeg = 0.025 } = {}
) {
  if (!Array.isArray(shelters) || shelters.length <= threshold) {
    return { markers: Array.isArray(shelters) ? shelters : [], clusters: [] };
  }

  const buckets = new Map();
  for (const shelter of shelters) {
    if (!isFiniteNumber(shelter?.latitude) || !isFiniteNumber(shelter?.longitude)) {
      continue;
    }
    const row = Math.floor(shelter.latitude / cellSizeDeg);
    const col = Math.floor(shelter.longitude / cellSizeDeg);
    const key = `${row}:${col}`;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(shelter);
  }

  const markers = [];
  const clusters = [];

  for (const [key, items] of buckets.entries()) {
    if (items.length === 1) {
      markers.push(items[0]);
      continue;
    }
    let sumLat = 0;
    let sumLon = 0;
    let anyRed = false;
    let verifiedCount = 0;
    for (const s of items) {
      sumLat += s.latitude;
      sumLon += s.longitude;
      if (s.inRedZone) anyRed = true;
      if (s.verificationStatus === "verified") verifiedCount += 1;
    }
    clusters.push({
      id: `cluster-${key}`,
      latitude: sumLat / items.length,
      longitude: sumLon / items.length,
      count: items.length,
      verifiedCount,
      anyInRedZone: anyRed,
      shelters: items,
    });
  }

  return { markers, clusters };
}

const ZONE_SEVERITY_RANK = Object.freeze({
  GREEN: 1,
  ORANGE: 2,
  RED: 3,
});

function defaultShelterKey(shelter, idx = 0) {
  return (
    shelter?.id ??
    `${shelter?.name ?? "shelter"}-${shelter?.latitude ?? idx}-${shelter?.longitude ?? idx}`
  );
}

/**
 * Classifies a shelter's live hazard zone strictly from hazardData polygons.
 * Never treats missing/unavailable hazard data as GREEN — returns "UNKNOWN".
 */
export function getShelterHazardZone(shelter, hazardData = null) {
  if (
    !hazardData ||
    hazardData.status !== "ok" ||
    !isFiniteNumber(shelter?.latitude) ||
    !isFiniteNumber(shelter?.longitude)
  ) {
    return "UNKNOWN";
  }

  const grid = Array.isArray(hazardData?.zones?.gridCells?.features)
    ? hazardData.zones.gridCells.features
    : [];
  const districts = Array.isArray(hazardData?.zones?.districts?.features)
    ? hazardData.zones.districts.features
    : [];

  const pt = turfPoint([shelter.longitude, shelter.latitude]);

  const checkCollection = (features) => {
    let bestZone = null;
    let bestRank = 0;
    for (const f of features) {
      if (!f?.geometry) continue;
      try {
        if (!turfBooleanIntersects(pt, f)) continue;
      } catch {
        continue;
      }
      const z = f?.properties?.zone;
      const rank = ZONE_SEVERITY_RANK[z] ?? 0;
      if (rank === 0) {
        if (bestZone === null) bestZone = "UNKNOWN";
      } else if (rank > bestRank) {
        bestRank = rank;
        bestZone = z;
      }
    }
    return bestZone;
  };

  const gridResult = grid.length > 0 ? checkCollection(grid) : null;
  if (gridResult) return gridResult;

  const districtResult = districts.length > 0 ? checkCollection(districts) : null;
  if (districtResult) return districtResult;

  // Fallback check: match by shelter's district property when geometry didn't cover the point.
  if (typeof shelter?.district === "string" && shelter.district.trim()) {
    const target = shelter.district.trim().toLowerCase();
    const matched = districts.find(
      (f) => String(f?.properties?.district || "").trim().toLowerCase() === target
    );
    const z = matched?.properties?.zone;
    if (z === "RED" || z === "ORANGE" || z === "GREEN") return z;
  }

  return "UNKNOWN";
}

/**
 * Filters shelter icons strictly for the map:
 * - Always show shelters in ORANGE, RED, or UNKNOWN hazard areas.
 * - When userLocation is available, also show any shelter within radiusKm (straight-line).
 * - Always include the currently selected shelter (selectedKey).
 * Does NOT alter the full 23-shelter list used by Shelters window, search, or AlertX AI.
 */
export function filterMapShelters({
  shelters = [],
  userLocation = null,
  hazardData = null,
  radiusKm = MAP_SHELTER_RADIUS_KM,
  selectedKey = null,
  getKey = defaultShelterKey,
} = {}) {
  const hasLocation = isValidLocation(userLocation);
  const visible = [];
  const counts = {
    total: 0,
    red: 0,
    orange: 0,
    green: 0,
    unknown: 0,
    withinRadius: 0,
  };

  if (!Array.isArray(shelters) || shelters.length === 0) {
    return { shelters: visible, counts };
  }

  for (let i = 0; i < shelters.length; i += 1) {
    const shelter = shelters[i];
    if (!isFiniteNumber(shelter?.latitude) || !isFiniteNumber(shelter?.longitude)) {
      continue;
    }

    const key = getKey(shelter, i);
    const hazardZone = getShelterHazardZone(shelter, hazardData);
    const hazardStatusUnknown = hazardZone === "UNKNOWN";
    const inRedZone = hazardZone === "RED";
    const distanceKm = hasLocation
      ? haversineKm(
          userLocation.latitude,
          userLocation.longitude,
          shelter.latitude,
          shelter.longitude
        )
      : null;
    const withinRadius = distanceKm !== null && distanceKm <= radiusKm;
    const isSelected = Boolean(selectedKey && key === selectedKey);

    const qualifies =
      isSelected ||
      hazardZone === "RED" ||
      hazardZone === "ORANGE" ||
      hazardZone === "UNKNOWN" ||
      withinRadius;

    if (!qualifies) continue;

    counts.total += 1;
    if (hazardZone === "RED") counts.red += 1;
    else if (hazardZone === "ORANGE") counts.orange += 1;
    else if (hazardZone === "GREEN") counts.green += 1;
    else counts.unknown += 1;
    if (withinRadius) counts.withinRadius += 1;

    visible.push({
      ...shelter,
      hazardZone,
      hazardStatusUnknown,
      inRedZone,
      distanceKm: distanceKm !== null ? Number(distanceKm.toFixed(2)) : null,
      withinMapRadius: withinRadius,
      statusNote: inRedZone
        ? "Inside red zone, not recommended"
        : hazardStatusUnknown
          ? "Status unknown"
          : shelter?.safetyConfirmed
            ? "Verified open"
            : "Operational status unconfirmed",
    });
  }

  return { shelters: visible, counts };
}
