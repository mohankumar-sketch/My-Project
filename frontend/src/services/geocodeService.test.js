import { describe, it, expect, vi } from "vitest";
import {
  LOCATION_NAME_UNAVAILABLE,
  buildReverseCacheKey,
  createReverseGeocodeClient,
  formatReverseGeocodeName,
} from "./geocodeService.js";

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, v),
  };
}

describe("geocodeService", () => {
  it("formats readable location names from Nominatim payloads", () => {
    expect(
      formatReverseGeocodeName({
        address: { suburb: "Gajuwaka", city: "Visakhapatnam" },
      })
    ).toBe("Gajuwaka, Visakhapatnam");
    expect(
      formatReverseGeocodeName({
        display_name: "Anakapalli, Andhra Pradesh, India",
      })
    ).toBe("Anakapalli, Andhra Pradesh");
    expect(formatReverseGeocodeName({})).toBeNull();
  });

  it("caches reverse geocode lookups by rounded coordinates and falls back on failure", async () => {
    const storage = createMemoryStorage();
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        address: { suburb: "MVP Colony", city: "Visakhapatnam" },
      }),
    });

    const client = createReverseGeocodeClient({ fetchImpl, storage });
    const first = await client.reverseGeocode(17.7412, 83.3341);
    const second = await client.reverseGeocode(17.7414, 83.3344);
    expect(first).toEqual({
      name: "MVP Colony, Visakhapatnam",
      locality: "MVP Colony",
      district: "Visakhapatnam",
      fromCache: false,
    });
    expect(second).toEqual({
      name: "MVP Colony, Visakhapatnam",
      locality: "MVP Colony",
      district: "Visakhapatnam",
      fromCache: true,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(buildReverseCacheKey(17.7412, 83.3341)).toBe("17.741,83.334");

    // New client reuses persistent cache.
    const client2 = createReverseGeocodeClient({ fetchImpl, storage });
    expect(client2.getCachedName(17.7412, 83.3341)).toBe("MVP Colony, Visakhapatnam");
    expect(client2.getCachedDetails(17.7412, 83.3341)).toEqual({
      name: "MVP Colony, Visakhapatnam",
      locality: "MVP Colony",
      district: "Visakhapatnam",
    });

    // Failure returns "Location name unavailable".
    const failingFetch = vi.fn().mockRejectedValue(new Error("offline"));
    const failClient = createReverseGeocodeClient({
      fetchImpl: failingFetch,
      storage: createMemoryStorage(),
    });
    const failed = await failClient.reverseGeocode(16.5, 81.2);
    expect(failed).toEqual({
      name: LOCATION_NAME_UNAVAILABLE,
      locality: null,
      district: null,
      fromCache: false,
    });
  });
});
