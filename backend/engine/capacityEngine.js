// Pure shelter capacity and hazard-proximity assessment engine.
// Excludes shelters inside RED zones and flags null-capacity shelters as "capacity unknown".
// Never asserts an unconfirmed shelter is open or safe.

export const DEFAULT_ADJACENT_RADIUS_KM = 50;

const UNUSABLE_OPERATIONAL_STATUSES = new Set([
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

export function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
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
    if (intersects) inside = !inside;
  }
  return inside;
}

function pointInPolygon(lon, lat, polygonCoords) {
  if (!Array.isArray(polygonCoords) || polygonCoords.length === 0) return false;
  if (!pointInRing(lon, lat, polygonCoords[0])) return false;
  for (let h = 1; h < polygonCoords.length; h += 1) {
    if (pointInRing(lon, lat, polygonCoords[h])) return false;
  }
  return true;
}

function pointInGeometry(lon, lat, geometry) {
  if (!geometry) return false;
  if (geometry.type === "Polygon") {
    return pointInPolygon(lon, lat, geometry.coordinates);
  }
  if (geometry.type === "MultiPolygon") {
    return geometry.coordinates.some((coords) => pointInPolygon(lon, lat, coords));
  }
  return false;
}

function normalizeShelterInput(item) {
  const props = item?.properties ?? item ?? {};
  let latitude = isFiniteNumber(props.latitude) ? props.latitude : null;
  let longitude = isFiniteNumber(props.longitude) ? props.longitude : null;

  if (
    (latitude === null || longitude === null) &&
    item?.geometry?.type === "Point" &&
    Array.isArray(item.geometry.coordinates) &&
    item.geometry.coordinates.length >= 2
  ) {
    const [lon, lat] = item.geometry.coordinates;
    if (isFiniteNumber(lat) && isFiniteNumber(lon)) {
      latitude = lat;
      longitude = lon;
    }
  }

  const capacity =
    Number.isInteger(props.capacity) && props.capacity > 0 ? props.capacity : null;
  const operationalStatus =
    typeof props.operationalStatus === "string" && props.operationalStatus.trim() !== ""
      ? props.operationalStatus.trim().toLowerCase()
      : "unknown";
  const verificationStatus =
    props.verificationStatus === "verified" ? "verified" : "unverified";

  return {
    id: props.id ?? null,
    name: props.name ?? null,
    district: props.district ?? null,
    mandal: props.mandal ?? null,
    village: props.village ?? null,
    latitude,
    longitude,
    capacity,
    facilities: Array.isArray(props.facilities) ? [...props.facilities] : [],
    operationalStatus,
    verificationStatus,
    dataSource: props.dataSource ?? null,
    safetyConfirmed: verificationStatus === "verified" && operationalStatus === "open",
  };
}

function determineShelterZone(shelter, gridCellFeatures) {
  if (shelter.latitude === null || shelter.longitude === null) {
    return "UNAVAILABLE";
  }

  const matchingZones = [];
  for (const feature of gridCellFeatures) {
    if (pointInGeometry(shelter.longitude, shelter.latitude, feature?.geometry)) {
      matchingZones.push(feature?.properties?.zone ?? "UNAVAILABLE");
    }
  }

  if (matchingZones.includes("RED")) return "RED";
  if (matchingZones.includes("ORANGE")) return "ORANGE";
  if (matchingZones.includes("GREEN")) return "GREEN";
  return "OUTSIDE_GRID";
}

function minDistanceToHazardPoints(shelter, hazardPoints) {
  if (shelter.latitude === null || shelter.longitude === null) return null;
  let minKm = Infinity;
  for (const pt of hazardPoints) {
    if (!isFiniteNumber(pt?.latitude) || !isFiniteNumber(pt?.longitude)) continue;
    const dist = haversineKm(shelter.latitude, shelter.longitude, pt.latitude, pt.longitude);
    if (dist < minKm) minKm = dist;
  }
  return Number.isFinite(minKm) ? Number(minKm.toFixed(2)) : null;
}

export function evaluateShelterCapacities({
  sheltersGeoJson = null,
  points = [],
  gridCellFeatures = [],
  adjacentRadiusKm = DEFAULT_ADJACENT_RADIUS_KM,
  assignedByShelter = {},
} = {}) {
  const rawFeatures = Array.isArray(sheltersGeoJson?.features)
    ? sheltersGeoJson.features
    : Array.isArray(sheltersGeoJson)
      ? sheltersGeoJson
      : [];

  const activeHazardPoints = points.filter(
    (p) => p?.zone === "RED" || p?.zone === "ORANGE"
  );
  const activeHazardDistricts = new Set(
    activeHazardPoints
      .map((p) => (typeof p?.district === "string" ? p.district.trim().toLowerCase() : null))
      .filter(Boolean)
  );

  const assessedShelters = [];
  const eligibleShelters = [];
  const excludedShelters = [];
  const capacityUnknownShelters = [];

  for (let idx = 0; idx < rawFeatures.length; idx += 1) {
    const shelter = normalizeShelterInput(rawFeatures[idx]);
    const lookupKey = shelter.id ?? `shelter-index-${idx}`;
    const zoneAtLocation = determineShelterZone(shelter, gridCellFeatures);
    const nearestHazardKm = minDistanceToHazardPoints(shelter, activeHazardPoints);

    const sameHazardDistrict =
      typeof shelter.district === "string" &&
      activeHazardDistricts.has(shelter.district.trim().toLowerCase());
    const inAdjacentArea =
      activeHazardPoints.length > 0 &&
      ((nearestHazardKm !== null && nearestHazardKm <= adjacentRadiusKm) || sameHazardDistrict);

    const capacityStatus =
      shelter.capacity !== null ? "known" : "capacity unknown";
    const assignedPopulation =
      typeof assignedByShelter[lookupKey] === "number" &&
      Number.isFinite(assignedByShelter[lookupKey])
        ? assignedByShelter[lookupKey]
        : 0;
    const remainingCapacity =
      shelter.capacity !== null ? Math.max(0, shelter.capacity - assignedPopulation) : null;

    const exclusionReasons = [];
    if (shelter.latitude === null || shelter.longitude === null) {
      exclusionReasons.push("missing_coordinates");
    }
    if (zoneAtLocation === "RED") {
      exclusionReasons.push("inside_red_zone");
    }
    if (UNUSABLE_OPERATIONAL_STATUSES.has(shelter.operationalStatus)) {
      exclusionReasons.push(`operational_status_${shelter.operationalStatus}`);
    }
    if (shelter.capacity === null) {
      exclusionReasons.push("capacity unknown");
    }

    const eligibleForAssignment = exclusionReasons.length === 0;
    const record = {
      ...shelter,
      shelterKey: lookupKey,
      zoneAtLocation,
      nearestHazardKm,
      inAdjacentArea,
      capacityStatus,
      assignedPopulation,
      remainingCapacity,
      eligibleForAssignment,
      exclusionReasons,
    };

    assessedShelters.push(record);
    if (shelter.capacity === null) {
      capacityUnknownShelters.push(record);
    }
    if (eligibleForAssignment) {
      eligibleShelters.push(record);
    } else {
      excludedShelters.push(record);
    }
  }

  const adjacentEligible = eligibleShelters.filter((s) => s.inAdjacentArea);
  const totalKnownCapacity = eligibleShelters.reduce(
    (sum, s) => sum + (s.capacity ?? 0),
    0
  );
  const adjacentKnownCapacity = adjacentEligible.reduce(
    (sum, s) => sum + (s.capacity ?? 0),
    0
  );

  return {
    adjacentRadiusKm,
    shelters: assessedShelters,
    eligibleShelters,
    adjacentShelters: assessedShelters.filter((s) => s.inAdjacentArea),
    excludedShelters,
    capacityUnknownShelters,
    totals: {
      totalShelters: assessedShelters.length,
      eligibleCount: eligibleShelters.length,
      excludedCount: excludedShelters.length,
      excludedInsideRedCount: excludedShelters.filter((s) =>
        s.exclusionReasons.includes("inside_red_zone")
      ).length,
      capacityUnknownCount: capacityUnknownShelters.length,
      adjacentShelterCount: assessedShelters.filter((s) => s.inAdjacentArea).length,
      totalKnownCapacity,
      adjacentKnownCapacity,
      safetyConfirmedCount: eligibleShelters.filter((s) => s.safetyConfirmed).length,
    },
  };
}
