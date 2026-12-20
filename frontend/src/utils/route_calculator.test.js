import { describe, it, expect, vi } from "vitest";
import {
  haversineKm,
  findNearestSafeShelters,
  calculateShortestRoute,
} from "./route_calculator.js";

const redZoneFeature = {
  type: "Feature",
  geometry: {
    type: "Polygon",
    coordinates: [
      [
        [80.2, 16.2],
        [80.4, 16.2],
        [80.4, 16.4],
        [80.2, 16.4],
        [80.2, 16.2],
      ],
    ],
  },
  properties: { zone: "RED" },
};

describe("route_calculator", () => {
  it("computes realistic Haversine distance", () => {
    const km = haversineKm(16.5, 80.6, 17.6868, 83.2185);
    expect(km).toBeGreaterThan(290);
    expect(km).toBeLessThan(320);
  });

  it("finds N nearest safe shelters excluding RED-zone and closed shelters", () => {
    const shelters = [
      { id: "RED-IN", latitude: 16.3, longitude: 80.3, operationalStatus: "open", verificationStatus: "verified" },
      { id: "CLOSED", latitude: 16.15, longitude: 80.15, operationalStatus: "closed", verificationStatus: "verified" },
      { id: "SAFE-NEAR", latitude: 16.18, longitude: 80.18, operationalStatus: "unknown", verificationStatus: "unverified" },
      { id: "SAFE-FAR", latitude: 16.6, longitude: 80.6, operationalStatus: "open", verificationStatus: "verified" },
    ];

    const res = findNearestSafeShelters({
      userLocation: { latitude: 16.1, longitude: 80.1 },
      shelters,
      redZoneFeatures: [redZoneFeature],
      limit: 5,
    });

    expect(res.excludedRedZoneCount).toBe(1);
    expect(res.excludedUnavailableCount).toBe(1);
    expect(res.shelters.map((s) => s.id)).toEqual(["SAFE-NEAR", "SAFE-FAR"]);
  });

  it("falls back to labeled straight-line route when offline", async () => {
    const route = await calculateShortestRoute({
      userLocation: { latitude: 16.1, longitude: 80.1 },
      shelter: { latitude: 16.5, longitude: 80.5 },
      redZoneFeatures: [redZoneFeature],
      isOnline: false,
    });

    expect(route.mode).toBe("straight-line");
    expect(route.approximate).toBe(true);
    expect(route.label).toBe("approximate, not road route");
    expect(route.etaMinutes).toBeNull();
    expect(route.avoidsRedZones).toBe(false);
    expect(route.geometry).toEqual([
      [16.1, 80.1],
      [16.5, 80.5],
    ]);
  });

  it("prefers OSRM alternative route that avoids RED zones", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        code: "Ok",
        routes: [
          // Shorter, but passes straight through RED zone
          {
            distance: 40000,
            duration: 2400,
            geometry: {
              type: "LineString",
              coordinates: [
                [80.1, 16.3],
                [80.3, 16.3],
                [80.5, 16.3],
              ],
            },
          },
          // Longer detour, avoids RED zone
          {
            distance: 62000,
            duration: 3600,
            geometry: {
              type: "LineString",
              coordinates: [
                [80.1, 16.3],
                [80.1, 16.5],
                [80.5, 16.5],
                [80.5, 16.3],
              ],
            },
          },
        ],
      }),
    });

    const route = await calculateShortestRoute({
      userLocation: { latitude: 16.3, longitude: 80.1 },
      shelter: { latitude: 16.3, longitude: 80.5 },
      redZoneFeatures: [redZoneFeature],
      isOnline: true,
      fetchImpl: fetchMock,
    });

    expect(route.mode).toBe("road");
    expect(route.provider).toBe("osrm");
    expect(route.approximate).toBe(false);
    expect(route.avoidsRedZones).toBe(true);
    expect(route.distanceKm).toBe(62);
    expect(route.etaMinutes).toBe(60);
  });

  it("sends avoid_polygons to OpenRouteService when API key is provided", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        features: [
          {
            geometry: {
              type: "LineString",
              coordinates: [
                [80.1, 16.3],
                [80.1, 16.5],
                [80.5, 16.5],
                [80.5, 16.3],
              ],
            },
            properties: { summary: { distance: 55000, duration: 3000 } },
          },
        ],
      }),
    });

    const route = await calculateShortestRoute({
      userLocation: { latitude: 16.3, longitude: 80.1 },
      shelter: { latitude: 16.3, longitude: 80.5 },
      redZoneFeatures: [redZoneFeature],
      orsApiKey: "test-ors-key",
      isOnline: true,
      fetchImpl: fetchMock,
    });

    expect(route.provider).toBe("openrouteservice");
    expect(route.avoidsRedZones).toBe(true);
    expect(route.distanceKm).toBe(55);
    expect(route.etaMinutes).toBe(50);

    const reqBody = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(reqBody.options.avoid_polygons.type).toBe("MultiPolygon");
  });
});
