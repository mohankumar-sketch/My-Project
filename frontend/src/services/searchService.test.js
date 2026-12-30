import { describe, it, expect, vi } from "vitest";
import {
  isAutocompleteAllowed,
  searchLocalEntities,
  createPlaceSearchClient,
} from "./searchService.js";

describe("searchService", () => {
  it("disallows autocomplete on public OpenStreetMap Nominatim and allows custom providers", () => {
    expect(isAutocompleteAllowed("https://nominatim.openstreetmap.org/search")).toBe(false);
    expect(isAutocompleteAllowed("https://my-geocoder.example.com/autocomplete")).toBe(true);
    expect(isAutocompleteAllowed("")).toBe(false);
  });

  it("matches local districts and shelters instantaneously", () => {
    const results = searchLocalEntities({
      query: "bapatla",
      districts: [
        { properties: { district: "Bapatla", zone: "GREEN" } },
        { properties: { district: "Anakapalli", zone: "ORANGE" } },
      ],
      shelters: [
        {
          id: "node/1",
          name: "Multi Purpose Cyclone Shelter",
          district: "Bapatla",
          mandal: null,
          village: null,
        },
      ],
    });

    expect(results.map((r) => r.type)).toEqual(["district", "shelter"]);
    expect(results[1].subtitle).toBe("Bapatla");
  });

  it("caches repeat geocode results and avoids duplicate network calls", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => [
        {
          place_id: 101,
          lat: "16.5062",
          lon: "80.6480",
          display_name: "Vijayawada, NTR, Andhra Pradesh, India",
        },
      ],
    });

    const client = createPlaceSearchClient({ fetchImpl: fetchMock });

    const first = await client.searchPlaces("Vijayawada");
    const second = await client.searchPlaces("  vijayawada ");

    expect(first.fromCache).toBe(false);
    expect(first.results).toHaveLength(1);
    expect(first.results[0].title).toBe("Vijayawada");
    expect(second.fromCache).toBe(true);
    expect(second.results).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("cancels outdated in-flight search requests when a newer query starts", async () => {
    const signals = [];
    const fetchMock = vi.fn((url, options) => {
      signals.push(options.signal);
      return new Promise((resolve, reject) => {
        options.signal.addEventListener("abort", () => {
          const err = new Error("Aborted");
          err.name = "AbortError";
          reject(err);
        });
        if (url.includes("second")) {
          resolve({
            ok: true,
            json: async () => [
              { place_id: 2, lat: "17.68", lon: "83.21", display_name: "Visakhapatnam, AP, India" },
            ],
          });
        }
      });
    });

    const client = createPlaceSearchClient({ fetchImpl: fetchMock, minIntervalMs: 0 });
    const p1 = client.searchPlaces("first");
    const p2 = client.searchPlaces("second");

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(signals[0].aborted).toBe(true);
    expect(r1.aborted).toBe(true);
    expect(r2.aborted).toBe(false);
    expect(r2.results[0].title).toBe("Visakhapatnam");
  });

  it("enforces Nominatim 1 req/sec policy for uncached repeat searches", async () => {
    let clock = 10_000;
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => [
        { place_id: 1, lat: "16.5", lon: "80.6", display_name: "Tenali, Guntur, AP, India" },
      ],
    });
    const client = createPlaceSearchClient({
      fetchImpl: fetchMock,
      now: () => clock,
    });

    const first = await client.searchPlaces("Tenali");
    expect(first.results).toHaveLength(1);

    clock += 200; // < 1100 ms -> rate limited
    const tooFast = await client.searchPlaces("Repalle");
    expect(tooFast.rateLimited).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    clock += 1200; // >= 1100 ms -> allowed
    const allowed = await client.searchPlaces("Repalle");
    expect(allowed.rateLimited).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
