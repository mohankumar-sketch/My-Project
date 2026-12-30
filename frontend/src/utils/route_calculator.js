// Pure geospatial routing utilities for ALERTX.
// Finds N nearest safe shelters (excluding RED zones) using Haversine distance.
// Calculates shortest road route via ORS (with RED-zone avoid_polygons) or OSRM when online,
// falling back to labeled straight-line distance ("approximate, not road route") when offline.

const EARTH_RADIUS_KM = 6371;
const DEFAULT_ROUTE_TIMEOUT_MS = 12000;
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

export function haversineKm(lat1, lon1, lat2, lon2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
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

export function pointInZoneGeometry(lon, lat, geometry) {
  if (!geometry) return false;
  if (geometry.type === "Polygon") {
    return pointInPolygon(lon, lat, geometry.coordinates);
  }
  if (geometry.type === "MultiPolygon") {
    return geometry.coordinates.some((coords) => pointInPolygon(lon, lat, coords));
  }
  return false;
}

export function extractRedZoneFeatures(hazardData) {
  const grid = Array.isArray(hazardData?.zones?.gridCells?.features)
    ? hazardData.zones.gridCells.features
    : [];
  const districts = Array.isArray(hazardData?.zones?.districts?.features)
    ? hazardData.zones.districts.features
    : [];
  // Prefer finer-grained grid cells when available so safe pockets in mixed districts remain usable.
  const source = grid.length > 0 ? grid : districts;
  return source.filter((f) => f?.properties?.zone === "RED" && f?.geometry);
}

export function isPointInRedZone(lat, lon, redZoneFeatures = []) {
  if (!isFiniteNumber(lat) || !isFiniteNumber(lon)) return false;
  return redZoneFeatures.some((f) => pointInZoneGeometry(lon, lat, f?.geometry));
}

export function countRedZoneCrossings(latLngPath = [], redZoneFeatures = []) {
  if (redZoneFeatures.length === 0 || latLngPath.length === 0) return 0;
  let crossings = 0;

  for (let i = 0; i < latLngPath.length; i += 1) {
    const [lat, lon] = latLngPath[i];
    if (isPointInRedZone(lat, lon, redZoneFeatures)) {
      crossings += 1;
    }
    if (i < latLngPath.length - 1) {
      const [nextLat, nextLon] = latLngPath[i + 1];
      const segKm = haversineKm(lat, lon, nextLat, nextLon);
      const samples = Math.min(40, Math.max(1, Math.ceil(segKm / 1)));
      for (let s = 1; s < samples; s += 1) {
        const t = s / samples;
        const sampleLat = lat + (nextLat - lat) * t;
        const sampleLon = lon + (nextLon - lon) * t;
        if (isPointInRedZone(sampleLat, sampleLon, redZoneFeatures)) {
          crossings += 1;
        }
      }
    }
  }
  return crossings;
}

function buildAvoidMultiPolygon(redZoneFeatures = []) {
  const polygons = [];
  for (const feature of redZoneFeatures) {
    const geom = feature?.geometry;
    if (!geom) continue;
    if (geom.type === "Polygon") {
      polygons.push(geom.coordinates);
    } else if (geom.type === "MultiPolygon") {
      polygons.push(...geom.coordinates);
    }
  }
  if (polygons.length === 0) return null;
  return { type: "MultiPolygon", coordinates: polygons };
}

export function findNearestSafeShelters({
  userLocation,
  shelters = [],
  redZoneFeatures = [],
  limit = 5,
} = {}) {
  if (
    !userLocation ||
    !isFiniteNumber(userLocation.latitude) ||
    !isFiniteNumber(userLocation.longitude)
  ) {
    return { shelters: [], excludedRedZoneCount: 0, excludedUnavailableCount: 0 };
  }

  let excludedRedZoneCount = 0;
  let excludedUnavailableCount = 0;
  const candidates = [];

  for (const shelter of shelters) {
    if (!isFiniteNumber(shelter?.latitude) || !isFiniteNumber(shelter?.longitude)) {
      excludedUnavailableCount += 1;
      continue;
    }
    const status = String(shelter.operationalStatus || "unknown").toLowerCase();
    if (UNUSABLE_STATUSES.has(status)) {
      excludedUnavailableCount += 1;
      continue;
    }
    if (isPointInRedZone(shelter.latitude, shelter.longitude, redZoneFeatures)) {
      excludedRedZoneCount += 1;
      continue;
    }

    const distanceKm = Number(
      haversineKm(
        userLocation.latitude,
        userLocation.longitude,
        shelter.latitude,
        shelter.longitude
      ).toFixed(2)
    );
    const directCrossings = countRedZoneCrossings(
      [
        [userLocation.latitude, userLocation.longitude],
        [shelter.latitude, shelter.longitude],
      ],
      redZoneFeatures
    );

    candidates.push({
      ...shelter,
      distanceKm,
      directPathCrossesRedZone: directCrossings > 0,
    });
  }

  candidates.sort((a, b) => {
    const sA = a.isSample ? 1 : 0;
    const sB = b.isSample ? 1 : 0;
    if (sA !== sB) return sA - sB;
    if (a.distanceKm !== b.distanceKm) return a.distanceKm - b.distanceKm;
    const vA = a.verificationStatus === "verified" ? 0 : 1;
    const vB = b.verificationStatus === "verified" ? 0 : 1;
    if (vA !== vB) return vA - vB;
    return String(a.id ?? a.name ?? "").localeCompare(String(b.id ?? b.name ?? ""));
  });

  return {
    shelters: candidates.slice(0, Math.max(0, limit)),
    excludedRedZoneCount,
    excludedUnavailableCount,
  };
}

export function buildStraightLineRoute({
  userLocation,
  shelter,
  redZoneFeatures = [],
  warning = null,
} = {}) {
  const path = [
    [userLocation.latitude, userLocation.longitude],
    [shelter.latitude, shelter.longitude],
  ];
  const distanceKm = Number(
    haversineKm(
      userLocation.latitude,
      userLocation.longitude,
      shelter.latitude,
      shelter.longitude
    ).toFixed(2)
  );
  const redZoneCrossings = countRedZoneCrossings(path, redZoneFeatures);

  return {
    mode: "straight-line",
    provider: "haversine",
    approximate: true,
    label: "approximate, not road route",
    geometry: path,
    distanceKm,
    etaMinutes: null,
    avoidsRedZones: redZoneCrossings === 0,
    redZoneCrossings,
    isSample: Boolean(shelter?.isSample),
    sampleLabel: shelter?.isSample ? "Sample - not a real shelter" : null,
    warning:
      warning ||
      (redZoneCrossings > 0
        ? "Straight-line path crosses a RED hazard zone; follow official road closures."
        : null),
  };
}

async function fetchWithTimeout(url, options, fetchImpl, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function tryOrsRoute({
  userLocation,
  shelter,
  redZoneFeatures,
  orsApiKey,
  orsBaseUrl,
  fetchImpl,
  timeoutMs,
}) {
  const avoidPolygons = buildAvoidMultiPolygon(redZoneFeatures);
  const body = {
    coordinates: [
      [userLocation.longitude, userLocation.latitude],
      [shelter.longitude, shelter.latitude],
    ],
    ...(avoidPolygons ? { options: { avoid_polygons: avoidPolygons } } : {}),
  };

  const url = `${orsBaseUrl.replace(/\/$/, "")}/v2/directions/driving-car/geojson`;
  const res = await fetchWithTimeout(
    url,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: orsApiKey,
      },
      body: JSON.stringify(body),
    },
    fetchImpl,
    timeoutMs
  );
  if (!res.ok) {
    throw new Error(`OpenRouteService HTTP ${res.status}`);
  }
  const data = await res.json();
  const feature = data?.features?.[0];
  const coords = feature?.geometry?.coordinates;
  const summary = feature?.properties?.summary;
  if (!Array.isArray(coords) || coords.length < 2 || !summary) {
    throw new Error("OpenRouteService returned invalid route payload");
  }

  const latLngPath = coords.map(([lon, lat]) => [lat, lon]);
  const redZoneCrossings = countRedZoneCrossings(latLngPath, redZoneFeatures);

  return {
    mode: "road",
    provider: "openrouteservice",
    approximate: false,
    label: "Road route (OpenRouteService)",
    geometry: latLngPath,
    distanceKm: Number((summary.distance / 1000).toFixed(2)),
    etaMinutes: Math.round(summary.duration / 60),
    avoidsRedZones: redZoneCrossings === 0,
    redZoneCrossings,
    isSample: Boolean(shelter?.isSample),
    sampleLabel: shelter?.isSample ? "Sample - not a real shelter" : null,
    warning:
      redZoneCrossings > 0
        ? "No fully RED-zone-free route returned; verify road safety with officials."
        : null,
  };
}

async function tryOsrmRoute({
  userLocation,
  shelter,
  redZoneFeatures,
  osrmBaseUrl,
  fetchImpl,
  timeoutMs,
}) {
  const coords = `${userLocation.longitude},${userLocation.latitude};${shelter.longitude},${shelter.latitude}`;
  const url =
    `${osrmBaseUrl.replace(/\/$/, "")}/route/v1/driving/${coords}` +
    "?overview=full&geometries=geojson&alternatives=true";

  const res = await fetchWithTimeout(
    url,
    { method: "GET", headers: { Accept: "application/json" } },
    fetchImpl,
    timeoutMs
  );
  if (!res.ok) {
    throw new Error(`OSRM HTTP ${res.status}`);
  }
  const data = await res.json();
  if (data?.code !== "Ok" || !Array.isArray(data.routes) || data.routes.length === 0) {
    throw new Error("OSRM returned no routes");
  }

  // Evaluate all alternatives and prefer shortest route that avoids RED zones.
  const evaluated = data.routes
    .filter((r) => Array.isArray(r?.geometry?.coordinates) && r.geometry.coordinates.length >= 2)
    .map((r) => {
      const latLngPath = r.geometry.coordinates.map(([lon, lat]) => [lat, lon]);
      const redZoneCrossings = countRedZoneCrossings(latLngPath, redZoneFeatures);
      return {
        geometry: latLngPath,
        distanceKm: Number((r.distance / 1000).toFixed(2)),
        etaMinutes: Math.round(r.duration / 60),
        redZoneCrossings,
      };
    });

  if (evaluated.length === 0) {
    throw new Error("OSRM returned empty geometry");
  }

  const safeRoutes = evaluated.filter((r) => r.redZoneCrossings === 0);
  const pool = safeRoutes.length > 0 ? safeRoutes : evaluated;
  pool.sort((a, b) => a.redZoneCrossings - b.redZoneCrossings || a.distanceKm - b.distanceKm);
  const best = pool[0];

  return {
    mode: "road",
    provider: "osrm",
    approximate: false,
    label: "Road route (OSRM)",
    geometry: best.geometry,
    distanceKm: best.distanceKm,
    etaMinutes: best.etaMinutes,
    avoidsRedZones: best.redZoneCrossings === 0,
    redZoneCrossings: best.redZoneCrossings,
    isSample: Boolean(shelter?.isSample),
    sampleLabel: shelter?.isSample ? "Sample - not a real shelter" : null,
    warning:
      best.redZoneCrossings > 0
        ? "All available road routes intersect a RED hazard zone; follow official diversions."
        : null,
  };
}

export async function calculateShortestRoute({
  userLocation,
  shelter,
  redZoneFeatures = [],
  osrmBaseUrl = "https://router.project-osrm.org",
  orsBaseUrl = "https://api.openrouteservice.org",
  orsApiKey = null,
  isOnline,
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_ROUTE_TIMEOUT_MS,
} = {}) {
  if (
    !userLocation ||
    !shelter ||
    !isFiniteNumber(userLocation.latitude) ||
    !isFiniteNumber(userLocation.longitude) ||
    !isFiniteNumber(shelter.latitude) ||
    !isFiniteNumber(shelter.longitude)
  ) {
    throw new Error("Valid userLocation and shelter coordinates are required");
  }

  const online =
    typeof isOnline === "boolean"
      ? isOnline
      : typeof navigator === "undefined"
        ? true
        : navigator.onLine !== false;

  if (!online || typeof fetchImpl !== "function") {
    return buildStraightLineRoute({ userLocation, shelter, redZoneFeatures });
  }

  try {
    if (orsApiKey) {
      return await tryOrsRoute({
        userLocation,
        shelter,
        redZoneFeatures,
        orsApiKey,
        orsBaseUrl,
        fetchImpl,
        timeoutMs,
      });
    }
    return await tryOsrmRoute({
      userLocation,
      shelter,
      redZoneFeatures,
      osrmBaseUrl,
      fetchImpl,
      timeoutMs,
    });
  } catch (err) {
    return buildStraightLineRoute({
      userLocation,
      shelter,
      redZoneFeatures,
      warning: `Online routing unavailable (${err.message}); showing straight-line distance.`,
    });
  }
}
