// Pure geo-matching and severity classification for location-based Web Push alerts.
// Uses CAP polygon/circle boundaries when present, and falls back to matching
// the subscriber's coordinates against AP district polygons + alert areaDesc text.

import { haversineKm } from "../engine/capacityEngine.js";

export const TIER_RANK = Object.freeze({
  ORANGE: 1,
  RED: 2,
});

const DEFAULT_EXPIRY_MS = 48 * 60 * 60 * 1000; // 48 hours fallback when CAP has no expires field.

function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

/**
 * Rounds latitude/longitude to 2 decimal places (~1.1 km resolution) for privacy.
 */
export function roundCoord2(value) {
  if (!isFiniteNumber(value)) return null;
  const rounded = Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * Returns "RED", "ORANGE", or null (for Yellow/Green/Watch/Unknown).
 * Verified directly against live NDMA SACHET / IMD feeds (FetchAllAlertDetails + FetchXMLFile):
 *  - Authoritative field: severityColor (from SACHET severity_color: "red"|"orange"|"yellow"|"green").
 *  - When severityColor is absent (e.g. raw CAP XML or JSON without color):
 *      SACHET JSON: "WARNING" / "HIGH" -> "RED", "ALERT" / "MEDIUM" -> "ORANGE", "WATCH" / "LOW" -> null.
 *      CAP XML <cap:severity>: "Extreme" -> "RED" (verified red/WARNING),
 *                              "Severe" -> "ORANGE" (verified orange/ALERT on IMD Chandigarh).
 *      "Moderate" is intentionally NOT mapped without severityColor because SACHET uses it
 *      for both orange MEDIUM and yellow WATCH alerts.
 *  - Computed hazard zones use exact currentZone ("RED" | "ORANGE").
 */
export function classifyAlertTier(alert) {
  if (!alert || typeof alert !== "object") return null;

  const currentZone = String(alert.currentZone || alert.zone || "").trim().toUpperCase();
  if (currentZone === "RED") return "RED";
  if (currentZone === "ORANGE") return "ORANGE";

  const color = String(alert.severityColor || alert.severity_color || "")
    .trim()
    .toLowerCase();
  if (color === "red") return "RED";
  if (color === "orange") return "ORANGE";
  if (color === "yellow" || color === "green") return null;

  const sev = String(alert.severity || "").trim().toLowerCase();
  if (sev === "red" || sev === "warning" || sev === "high" || sev === "extreme") {
    return "RED";
  }
  if (sev === "orange" || sev === "alert" || sev === "medium" || sev === "severe") {
    return "ORANGE";
  }

  return null;
}

/**
 * Parses a CAP polygon string ("lat1,lon1 lat2,lon2 ...") into [[lon, lat], ...].
 */
export function parseCapPolygon(polygonStr) {
  if (typeof polygonStr !== "string" || polygonStr.trim() === "") return null;
  const ring = [];
  for (const pair of polygonStr.trim().split(/\s+/)) {
    const parts = pair.split(",");
    if (parts.length !== 2) continue;
    const lat = Number(parts[0]);
    const lon = Number(parts[1]);
    if (isFiniteNumber(lat) && isFiniteNumber(lon)) {
      ring.push([lon, lat]);
    }
  }
  return ring.length >= 3 ? ring : null;
}

/**
 * Parses a CAP circle string ("lat,lon radiusKm") into { lat, lon, radiusKm }.
 */
export function parseCapCircle(circleStr) {
  if (typeof circleStr !== "string" || circleStr.trim() === "") return null;
  const parts = circleStr.trim().split(/\s+/);
  if (parts.length !== 2) return null;
  const [latStr, lonStr] = parts[0].split(",");
  const lat = Number(latStr);
  const lon = Number(lonStr);
  const radiusKm = Number(parts[1]);
  if (!isFiniteNumber(lat) || !isFiniteNumber(lon) || !isFiniteNumber(radiusKm) || radiusKm < 0) {
    return null;
  }
  return { lat, lon, radiusKm };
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

function pointInGeoJsonPolygon(lon, lat, polygonCoords) {
  if (!Array.isArray(polygonCoords) || polygonCoords.length === 0) return false;
  if (!pointInRing(lon, lat, polygonCoords[0])) return false;
  for (let h = 1; h < polygonCoords.length; h += 1) {
    if (pointInRing(lon, lat, polygonCoords[h])) return false;
  }
  return true;
}

export function pointInGeometry(lon, lat, geometry) {
  if (!geometry) return false;
  if (geometry.type === "Polygon") {
    return pointInGeoJsonPolygon(lon, lat, geometry.coordinates);
  }
  if (geometry.type === "MultiPolygon") {
    return geometry.coordinates.some((coords) => pointInGeoJsonPolygon(lon, lat, coords));
  }
  return false;
}

export function resolveDistrictFromCoords(lat, lng, censusDistricts = []) {
  if (!isFiniteNumber(lat) || !isFiniteNumber(lng) || !Array.isArray(censusDistricts)) {
    return null;
  }
  for (const dist of censusDistricts) {
    if (dist?.name && dist?.geometry && pointInGeometry(lng, lat, dist.geometry)) {
      return dist.name;
    }
  }
  return null;
}

function extractAreaNames(alert) {
  const names = [];
  if (typeof alert?.district === "string" && alert.district.trim()) {
    names.push(alert.district.trim().toLowerCase());
  }
  if (Array.isArray(alert?.areas)) {
    for (const area of alert.areas) {
      if (typeof area?.areaDesc === "string" && area.areaDesc.trim()) {
        names.push(area.areaDesc.trim().toLowerCase());
      }
    }
  }
  return names;
}

/**
 * Matches an alert against a subscriber's saved (lat, lng) (and fallback district).
 * Priority:
 *  1. CAP polygon boundaries (exact point-in-polygon)
 *  2. CAP circle boundaries (exact Haversine radius)
 *  3. District polygon lookup from (lat, lng) matched against alert areaDesc/district
 *  4. Saved district text matched against alert areaDesc/district
 */
export function matchAlertToSubscriber({ alert, subscriber, censusDistricts = [] } = {}) {
  const hasCoords = isFiniteNumber(subscriber?.lat) && isFiniteNumber(subscriber?.lng);
  const lat = hasCoords ? subscriber.lat : null;
  const lng = hasCoords ? subscriber.lng : null;

  let hasCapGeometry = false;
  if (Array.isArray(alert?.areas)) {
    for (const area of alert.areas) {
      const polygons = Array.isArray(area?.polygons) ? area.polygons : [];
      const circles = Array.isArray(area?.circles) ? area.circles : [];
      for (const polyStr of polygons) {
        const ring = parseCapPolygon(polyStr);
        if (!ring) continue;
        hasCapGeometry = true;
        if (hasCoords && pointInRing(lng, lat, ring)) {
          return true;
        }
      }
      for (const circStr of circles) {
        const circle = parseCapCircle(circStr);
        if (!circle) continue;
        hasCapGeometry = true;
        if (hasCoords && haversineKm(lat, lng, circle.lat, circle.lon) <= circle.radiusKm) {
          return true;
        }
      }
    }
  }

  // If the alert carries real CAP boundaries and the user has coordinates, trust the geometry strictly.
  if (hasCapGeometry && hasCoords) {
    return false;
  }

  // Otherwise fall back to district-name matching (deriving district from coordinates first).
  const derivedDistrict = hasCoords
    ? resolveDistrictFromCoords(lat, lng, censusDistricts)
    : null;
  const subDistrict = String(derivedDistrict || subscriber?.district || "")
    .trim()
    .toLowerCase();

  const areaNames = extractAreaNames(alert);
  if (areaNames.length === 0) {
    // Broad AP alert with no specific districts listed: notify subscribers in AP.
    return Boolean(subDistrict || hasCoords);
  }
  if (!subDistrict) {
    // User has neither coordinates inside AP nor a saved district -> match only broad AP alerts.
    return areaNames.some((n) => n === "andhra pradesh" || n === "coastal andhra pradesh");
  }

  return areaNames.some(
    (name) =>
      name.includes(subDistrict) ||
      subDistrict.includes(name) ||
      name === "andhra pradesh" ||
      name === "coastal andhra pradesh"
  );
}

/**
 * Returns ISO timestamp when a delivery record can be safely purged.
 */
export function resolveAlertExpiryIso(alert, nowMs = Date.now()) {
  const rawExpires = alert?.expires;
  if (typeof rawExpires === "string" && rawExpires.trim() !== "") {
    const parsed = Date.parse(rawExpires);
    if (!Number.isNaN(parsed)) {
      return new Date(parsed).toISOString();
    }
  }
  return new Date(nowMs + DEFAULT_EXPIRY_MS).toISOString();
}
