// Fast location & place search service for ALERTX.
// - Instant local matching over loaded districts and shelters (0 ms).
// - In-memory TTL cache for recent external geocode queries.
// - Request cancellation via AbortController so outdated requests never overwrite newer results.
// - Public OpenStreetMap Nominatim forbids autocomplete: external queries run ONLY on explicit
//   submit (Enter / Search button), NEVER on keystroke debounce.

export const SEARCH_CACHE_TTL_MS = 5 * 60 * 1000;
export const SEARCH_CACHE_MAX_ENTRIES = 50;
export const DEFAULT_NOMINATIM_URL = "https://nominatim.openstreetmap.org/search";
export const NOMINATIM_MIN_INTERVAL_MS = 1100; // Nominatim usage policy: max 1 req/sec.

export function isAutocompleteAllowed(geocoderUrl = DEFAULT_NOMINATIM_URL) {
  const url = String(geocoderUrl || "").trim().toLowerCase();
  if (!url) return false;
  // Public OSM Nominatim Usage Policy explicitly disallows autocomplete / search-as-you-type.
  if (url.includes("nominatim.openstreetmap.org")) return false;
  return true;
}

export function normalizeQuery(query) {
  return String(query || "").trim().toLowerCase().replace(/\s+/g, " ");
}

export function searchLocalEntities({
  query,
  districts = [],
  shelters = [],
  maxResults = 8,
} = {}) {
  const q = normalizeQuery(query);
  if (!q) return [];

  const results = [];

  for (const feature of districts) {
    const name = feature?.properties?.district;
    if (!name || !String(name).toLowerCase().includes(q)) continue;
    results.push({
      key: `district:${name}`,
      type: "district",
      title: name,
      subtitle: `District · ${feature.properties.zone || "UNAVAILABLE"}`,
      feature,
    });
  }

  let shelterMatches = 0;
  for (const shelter of shelters) {
    if (shelterMatches >= 6) break;
    const fields = [shelter?.name, shelter?.district, shelter?.mandal, shelter?.village];
    const matched = fields.some(
      (f) => typeof f === "string" && f.toLowerCase().includes(q)
    );
    if (!matched) continue;
    shelterMatches += 1;
    results.push({
      key: `shelter:${shelter.id ?? shelter.name ?? shelterMatches}`,
      type: "shelter",
      title: shelter.name || "Unnamed shelter",
      subtitle:
        [shelter.district, shelter.mandal, shelter.village]
          .filter(Boolean)
          .join(" / ") || "Address not listed",
      shelter,
    });
  }

  return results.slice(0, maxResults);
}

export function createPlaceSearchClient({
  geocoderUrl = DEFAULT_NOMINATIM_URL,
  fetchImpl = (...args) => globalThis.fetch(...args),
  cacheTtlMs = SEARCH_CACHE_TTL_MS,
  maxCacheEntries = SEARCH_CACHE_MAX_ENTRIES,
  minIntervalMs = NOMINATIM_MIN_INTERVAL_MS,
  now = () => Date.now(),
} = {}) {
  const cache = new Map();
  let activeController = null;
  let lastRequestAt = 0;

  function getCached(key) {
    const entry = cache.get(key);
    if (!entry) return null;
    if (now() - entry.savedAt > cacheTtlMs) {
      cache.delete(key);
      return null;
    }
    return entry.results;
  }

  function setCached(key, results) {
    if (cache.has(key)) {
      cache.delete(key);
    } else if (cache.size >= maxCacheEntries) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(key, { results, savedAt: now() });
  }

  function cancelPending() {
    if (activeController) {
      activeController.abort();
      activeController = null;
    }
  }

  async function searchPlaces(rawQuery, { countryCodes = "in", limit = 5 } = {}) {
    const key = normalizeQuery(rawQuery);
    if (!key) {
      cancelPending();
      return { results: [], fromCache: false, aborted: false, error: null };
    }

    const cached = getCached(key);
    if (cached) {
      cancelPending();
      return { results: cached, fromCache: true, aborted: false, error: null };
    }

    cancelPending();
    // Enforce Nominatim's 1 request/second policy for uncached external queries.
    const isPublicNominatim = String(geocoderUrl || "").toLowerCase().includes("nominatim.openstreetmap.org");
    if (isPublicNominatim && lastRequestAt > 0) {
      const elapsed = now() - lastRequestAt;
      if (elapsed < minIntervalMs) {
        return {
          results: [],
          fromCache: false,
          aborted: false,
          rateLimited: true,
          error: "Please wait a moment before looking up another address.",
        };
      }
    }
    lastRequestAt = now();
    const controller = new AbortController();
    activeController = controller;

    try {
      const url = new URL(geocoderUrl);
      url.searchParams.set("q", rawQuery.trim());
      url.searchParams.set("format", "jsonv2");
      url.searchParams.set("limit", String(limit));
      url.searchParams.set("addressdetails", "1");
      if (countryCodes) {
        url.searchParams.set("countrycodes", countryCodes);
      }

      const response = await fetchImpl(url.toString(), {
        method: "GET",
        headers: { Accept: "application/json" },
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(`Search failed (HTTP ${response.status})`);
      }

      const payload = await response.json();
      if (controller.signal.aborted) {
        return { results: [], fromCache: false, aborted: true, error: null };
      }

      const results = Array.isArray(payload)
        ? payload
            .map((item, idx) => {
              const lat = Number(item?.lat);
              const lon = Number(item?.lon);
              if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
              const display = String(item?.display_name || "").trim();
              const parts = display.split(",").map((s) => s.trim()).filter(Boolean);
              return {
                key: `place:${item?.place_id ?? idx}`,
                type: "place",
                title: parts[0] || item?.name || "Location",
                subtitle: parts.slice(1, 4).join(", ") || `${lat.toFixed(4)}, ${lon.toFixed(4)}`,
                latitude: lat,
                longitude: lon,
              };
            })
            .filter(Boolean)
        : [];

      setCached(key, results);
      return { results, fromCache: false, aborted: false, error: null };
    } catch (err) {
      if (err?.name === "AbortError" || controller.signal.aborted) {
        return { results: [], fromCache: false, aborted: true, error: null };
      }
      return {
        results: [],
        fromCache: false,
        aborted: false,
        error: err instanceof Error ? err.message : "Place search unavailable",
      };
    } finally {
      if (activeController === controller) {
        activeController = null;
      }
    }
  }

  return {
    searchPlaces,
    cancelPending,
    autocompleteAllowed: isAutocompleteAllowed(geocoderUrl),
    clearCache: () => cache.clear(),
  };
}
