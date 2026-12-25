// Reverse geocoding service for ALERTX ("You are here" panel).
// Uses OpenStreetMap Nominatim /reverse on location updates (NOT autocomplete).
// Caches results in memory and localStorage by rounded coordinates (~110 m).
// Returns "Location name unavailable" on any error, offline state, or missing data.

export const DEFAULT_REVERSE_GEOCODE_URL =
  "https://nominatim.openstreetmap.org/reverse";
export const LOCATION_NAME_UNAVAILABLE = "Location name unavailable";
export const REVERSE_CACHE_KEY = "alertx_revgeo_cache_v1";
export const REVERSE_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
export const REVERSE_CACHE_MAX_ENTRIES = 40;

function isFiniteCoord(v) {
  return typeof v === "number" && Number.isFinite(v);
}

export function buildReverseCacheKey(latitude, longitude) {
  if (!isFiniteCoord(latitude) || !isFiniteCoord(longitude)) return null;
  return `${latitude.toFixed(3)},${longitude.toFixed(3)}`;
}

export function extractReverseGeocodeParts(payload) {
  if (!payload || typeof payload !== "object") {
    return { locality: null, district: null, name: null };
  }
  const addr =
    payload.address && typeof payload.address === "object"
      ? payload.address
      : null;

  if (addr) {
    const locality =
      addr.neighbourhood ||
      addr.suburb ||
      addr.village ||
      addr.hamlet ||
      addr.town ||
      addr.city_district ||
      addr.city ||
      addr.municipality ||
      null;
    const district =
      addr.state_district ||
      addr.county ||
      (addr.city && addr.city !== locality ? addr.city : null) ||
      null;
    const secondary =
      addr.city && addr.city !== locality
        ? addr.city
        : addr.county && addr.county !== locality
          ? addr.county
          : addr.state_district && addr.state_district !== locality
            ? addr.state_district
            : null;
    const name =
      locality && secondary
        ? `${locality}, ${secondary}`
        : locality
          ? String(locality).trim()
          : secondary
            ? String(secondary).trim()
            : null;
    if (name) {
      return {
        locality: locality ? String(locality).trim() : null,
        district: district ? String(district).trim() : null,
        name,
      };
    }
  }

  if (typeof payload.display_name === "string" && payload.display_name.trim()) {
    const parts = payload.display_name
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length > 0) {
      return {
        locality: parts[0] || null,
        district: parts[1] || null,
        name: parts.slice(0, 2).join(", "),
      };
    }
  }

  return { locality: null, district: null, name: null };
}

export function formatReverseGeocodeName(payload) {
  return extractReverseGeocodeParts(payload).name;
}

function readPersistentCache(storage) {
  if (!storage || typeof storage.getItem !== "function") return {};
  try {
    const raw = storage.getItem(REVERSE_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed
      : {};
  } catch {
    return {};
  }
}

function writePersistentCache(storage, entries) {
  if (!storage || typeof storage.setItem !== "function") return;
  try {
    storage.setItem(REVERSE_CACHE_KEY, JSON.stringify(entries));
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

export function createReverseGeocodeClient({
  url = DEFAULT_REVERSE_GEOCODE_URL,
  fetchImpl = (...args) => globalThis.fetch(...args),
  storage = typeof globalThis.localStorage !== "undefined"
    ? globalThis.localStorage
    : null,
  ttlMs = REVERSE_CACHE_TTL_MS,
  maxEntries = REVERSE_CACHE_MAX_ENTRIES,
  now = () => Date.now(),
} = {}) {
  const memoryCache = new Map();
  const inFlight = new Map();
  const persisted = readPersistentCache(storage);

  for (const [k, v] of Object.entries(persisted)) {
    if (
      v &&
      typeof v.name === "string" &&
      typeof v.savedAt === "number" &&
      now() - v.savedAt <= ttlMs
    ) {
      memoryCache.set(k, v);
    }
  }

  function getCachedEntry(key) {
    const entry = memoryCache.get(key);
    if (!entry) return null;
    if (now() - entry.savedAt > ttlMs) {
      memoryCache.delete(key);
      return null;
    }
    const locality =
      typeof entry.locality === "string" && entry.locality.trim()
        ? entry.locality.trim()
        : typeof entry.name === "string" && entry.name.trim()
          ? entry.name.split(",")[0].trim()
          : null;
    const district =
      typeof entry.district === "string" && entry.district.trim()
        ? entry.district.trim()
        : null;
    return {
      name: entry.name,
      locality,
      district,
    };
  }

  function getCached(key) {
    return getCachedEntry(key)?.name ?? null;
  }

  function setCached(key, parts) {
    if (memoryCache.has(key)) {
      memoryCache.delete(key);
    } else if (memoryCache.size >= maxEntries) {
      const oldest = memoryCache.keys().next().value;
      if (oldest !== undefined) memoryCache.delete(oldest);
    }
    const record =
      typeof parts === "string"
        ? { name: parts, locality: parts.split(",")[0].trim(), district: null, savedAt: now() }
        : {
            name: parts.name,
            locality: parts.locality ?? null,
            district: parts.district ?? null,
            savedAt: now(),
          };
    memoryCache.set(key, record);
    const serialized = {};
    for (const [k, v] of memoryCache.entries()) {
      serialized[k] = v;
    }
    writePersistentCache(storage, serialized);
  }

  async function reverseGeocode(latitude, longitude, { signal } = {}) {
    const key = buildReverseCacheKey(latitude, longitude);
    if (!key) return { name: LOCATION_NAME_UNAVAILABLE, locality: null, district: null, fromCache: false };

    const cached = getCachedEntry(key);
    if (cached) {
      return {
        name: cached.name,
        locality: cached.locality,
        district: cached.district,
        fromCache: true,
      };
    }

    if (inFlight.has(key)) {
      return inFlight.get(key);
    }

    const promise = (async () => {
      try {
        const endpoint = new URL(url);
        endpoint.searchParams.set("format", "jsonv2");
        endpoint.searchParams.set("lat", String(latitude));
        endpoint.searchParams.set("lon", String(longitude));
        endpoint.searchParams.set("zoom", "16");
        endpoint.searchParams.set("addressdetails", "1");

        const response = await fetchImpl(endpoint.toString(), {
          method: "GET",
          headers: { Accept: "application/json" },
          signal,
        });
        if (!response.ok) {
          return { name: LOCATION_NAME_UNAVAILABLE, locality: null, district: null, fromCache: false };
        }
        const data = await response.json();
        const parts = extractReverseGeocodeParts(data);
        if (!parts.name) {
          return { name: LOCATION_NAME_UNAVAILABLE, locality: null, district: null, fromCache: false };
        }
        setCached(key, parts);
        return {
          name: parts.name,
          locality: parts.locality,
          district: parts.district,
          fromCache: false,
        };
      } catch (err) {
        if (err?.name === "AbortError") {
          return { name: null, locality: null, district: null, fromCache: false, aborted: true };
        }
        return { name: LOCATION_NAME_UNAVAILABLE, locality: null, district: null, fromCache: false };
      } finally {
        inFlight.delete(key);
      }
    })();

    inFlight.set(key, promise);
    return promise;
  }

  return {
    reverseGeocode,
    getCachedName: (lat, lon) => {
      const k = buildReverseCacheKey(lat, lon);
      return k ? getCached(k) : null;
    },
    getCachedDetails: (lat, lon) => {
      const k = buildReverseCacheKey(lat, lon);
      return k ? getCachedEntry(k) : null;
    },
  };
}
