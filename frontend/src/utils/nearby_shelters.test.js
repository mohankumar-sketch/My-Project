import { describe, it, expect } from "vitest";
import {
  NEARBY_RADIUS_KM,
  MAP_SHELTER_RADIUS_KM,
  computeNearbyShelters,
  filterMapShelters,
  getShelterHazardZone,
  getHazardZoneShelters,
  getSheltersByDistance,
  formatShelterAddress,
  formatShelterLocationFields,
  shouldRecomputeLocation,
  clusterShelters,
  hasOsmShelterSource,
} from "./nearby_shelters.js";
import { haversineKm } from "./route_calculator.js";

const USER = { latitude: 16.5, longitude: 80.6 };

// 1 degree latitude ≈ 111.195 km (exact Haversine on same meridian).
function latAtKmNorth(baseLat, baseLon, km) {
  let lo = baseLat;
  let hi = baseLat + km / 100;
  for (let i = 0; i < 40; i += 1) {
    const mid = (lo + hi) / 2;
    if (haversineKm(baseLat, baseLon, mid, baseLon) < km) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return (lo + hi) / 2;
}

const ORANGE_HAZARD = {
  points: [
    { latitude: 16.52, longitude: 80.62, zone: "ORANGE", hazard: "cyclone" },
  ],
  zones: {
    gridCells: {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: { zone: "ORANGE" },
          geometry: {
            type: "Polygon",
            coordinates: [
              [
                [80.58, 16.48],
                [80.66, 16.48],
                [80.66, 16.56],
                [80.58, 16.56],
                [80.58, 16.48],
              ],
            ],
          },
        },
      ],
    },
  },
};

const ALL_GREEN_HAZARD = {
  points: [
    { latitude: 16.5, longitude: 80.6, zone: "GREEN", hazard: "none" },
  ],
  zones: {
    gridCells: {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: { zone: "GREEN" },
          geometry: {
            type: "Polygon",
            coordinates: [
              [
                [80.4, 16.3],
                [80.8, 16.3],
                [80.8, 16.7],
                [80.4, 16.7],
                [80.4, 16.3],
              ],
            ],
          },
        },
      ],
    },
  },
};

const RED_ZONE_HAZARD = {
  points: [
    { latitude: 16.55, longitude: 80.6, zone: "RED", hazard: "cyclone" },
  ],
  zones: {
    gridCells: {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: { zone: "RED" },
          geometry: {
            type: "Polygon",
            coordinates: [
              [
                [80.55, 16.53],
                [80.65, 16.53],
                [80.65, 16.58],
                [80.55, 16.58],
                [80.55, 16.53],
              ],
            ],
          },
        },
      ],
    },
  },
};

describe("nearby_shelters", () => {
  it("enforces the exact 15 km boundary (14.9 km shown, 15.1 km hidden)", () => {
    const insideLat = latAtKmNorth(USER.latitude, USER.longitude, 14.9);
    const outsideLat = latAtKmNorth(USER.latitude, USER.longitude, 15.1);

    expect(haversineKm(USER.latitude, USER.longitude, insideLat, USER.longitude)).toBeCloseTo(14.9, 1);
    expect(haversineKm(USER.latitude, USER.longitude, outsideLat, USER.longitude)).toBeCloseTo(15.1, 1);

    const res = computeNearbyShelters({
      userLocation: USER,
      hazardData: ORANGE_HAZARD,
      radiusKm: NEARBY_RADIUS_KM,
      shelters: [
        { id: "in-14.9", name: "Inside", latitude: insideLat, longitude: USER.longitude, capacity: null, verificationStatus: "unverified" },
        { id: "out-15.1", name: "Outside", latitude: outsideLat, longitude: USER.longitude, capacity: 200, verificationStatus: "verified" },
      ],
    });

    expect(res.state).toBe("ready");
    expect(res.inRangeShelters.map((s) => s.id)).toEqual(["in-14.9"]);
    expect(res.nearestShelters.map((s) => s.id)).toEqual(["in-14.9"]);
    expect(res.badgeCount).toBe(1);
  });

  it("hides all shelters when all zones within 15 km are GREEN", () => {
    const res = computeNearbyShelters({
      userLocation: USER,
      hazardData: ALL_GREEN_HAZARD,
      shelters: [
        { id: "near-1", name: "Close Shelter", latitude: 16.51, longitude: 80.61, capacity: 100, verificationStatus: "verified" },
      ],
    });

    expect(res.state).toBe("all_green");
    expect(res.hasActiveHazard).toBe(false);
    expect(res.inRangeShelters).toEqual([]);
    expect(res.nearestShelters).toEqual([]);
    expect(res.badgeCount).toBe(0);
    expect(res.message).toBe("No active hazard zones within 15 km");
  });

  it("keeps RED-zone shelter visible & dimmed in map list, but excludes it from nearest list", () => {
    const res = computeNearbyShelters({
      userLocation: USER,
      hazardData: RED_ZONE_HAZARD,
      shelters: [
        { id: "red-shelter", name: "Red Zone Hall", latitude: 16.55, longitude: 80.6, capacity: 300, verificationStatus: "verified", operationalStatus: "open" },
        { id: "safe-shelter", name: "Safe School", latitude: 16.47, longitude: 80.6, capacity: null, verificationStatus: "unverified", operationalStatus: "unknown" },
      ],
    });

    expect(res.state).toBe("ready");
    expect(res.excludedRedZoneCount).toBe(1);
    expect(res.inRangeShelters).toHaveLength(2);

    const redItem = res.inRangeShelters.find((s) => s.id === "red-shelter");
    expect(redItem.inRedZone).toBe(true);
    expect(redItem.statusNote).toBe("Inside red zone, not recommended");

    expect(res.nearestShelters.map((s) => s.id)).toEqual(["safe-shelter"]);
    expect(res.badgeCount).toBe(2);
  });

  it("handles empty shelter data and null capacity honestly", () => {
    const emptyRes = computeNearbyShelters({
      userLocation: USER,
      hazardData: ORANGE_HAZARD,
      shelters: [],
    });
    expect(emptyRes.state).toBe("no_data");
    expect(emptyRes.message).toBe("No shelter data available yet");
    expect(emptyRes.badgeCount).toBe(0);

    const nullCapRes = computeNearbyShelters({
      userLocation: USER,
      hazardData: ORANGE_HAZARD,
      shelters: [
        { id: "osm-1", name: "Shelter", latitude: 16.51, longitude: 80.61, capacity: null, verificationStatus: "unverified", operationalStatus: "unknown", dataSource: "osm_shelters.geojson" },
      ],
    });
    expect(nullCapRes.nearestShelters[0].capacity).toBeNull();
    expect(nullCapRes.nearestShelters[0].safetyConfirmed).toBe(false);
    expect(nullCapRes.nearestShelters[0].statusNote).toBe("Operational status unconfirmed");
  });

  it("reports none_in_range when hazard is active but no shelter is within 15 km", () => {
    const res = computeNearbyShelters({
      userLocation: USER,
      hazardData: ORANGE_HAZARD,
      shelters: [
        { id: "far-1", name: "Far Shelter", latitude: 17.5, longitude: 81.5, capacity: null, verificationStatus: "unverified" },
      ],
    });
    expect(res.state).toBe("none_in_range");
    expect(res.message).toBe("No shelters within 15 km");
    expect(res.badgeCount).toBe(0);
  });

  it("requires location before displaying shelters", () => {
    const res = computeNearbyShelters({
      userLocation: null,
      hazardData: ORANGE_HAZARD,
      shelters: [
        { id: "s1", name: "Shelter", latitude: 16.51, longitude: 80.61, capacity: null },
      ],
    });
    expect(res.state).toBe("location_required");
    expect(res.inRangeShelters).toEqual([]);
    expect(res.badgeCount).toBe(0);
  });

  it("throttles recomputation to 5 s or > 100 m movement", () => {
    const base = { latitude: 16.5, longitude: 80.6 };
    const tinyMove = { latitude: 16.5002, longitude: 80.6 }; // ~22 m
    const bigMove = { latitude: 16.5015, longitude: 80.6 }; // ~167 m

    expect(shouldRecomputeLocation(null, base, 1000, 0)).toBe(true);
    expect(shouldRecomputeLocation(base, tinyMove, 3000, 1000)).toBe(false);
    expect(shouldRecomputeLocation(base, tinyMove, 6000, 1000)).toBe(true);
    expect(shouldRecomputeLocation(base, bigMove, 2000, 1000)).toBe(true);
  });

  it("clusters only when more than 50 markers are in view and detects OSM sources", () => {
    const many = Array.from({ length: 55 }, (_, i) => ({
      id: `s-${i}`,
      latitude: 16.5 + (i % 5) * 0.001,
      longitude: 80.6 + Math.floor(i / 5) * 0.001,
      verificationStatus: i % 2 === 0 ? "verified" : "unverified",
      dataSource: i === 0 ? "OpenStreetMap contributors" : "APSDMA",
    }));

    const unclustered = clusterShelters(many.slice(0, 50));
    expect(unclustered.clusters).toHaveLength(0);
    expect(unclustered.markers).toHaveLength(50);

    const clustered = clusterShelters(many);
    expect(clustered.clusters.length).toBeGreaterThan(0);
    expect(hasOsmShelterSource(many)).toBe(true);
    expect(hasOsmShelterSource([{ dataSource: "APSDMA" }])).toBe(false);
  });

  it("automatically finds shelters for RED/ORANGE zones and sorts distance list with safe address formatting", () => {
    const shelters = [
      { id: "far-safe", name: "Far Safe", district: "Guntur", mandal: null, village: null, latitude: 16.9, longitude: 80.6, verificationStatus: "unverified" },
      { id: "orange-hit", name: "Orange Hit", district: "Krishna", mandal: null, village: null, latitude: 16.52, longitude: 80.62, verificationStatus: "verified" },
      { id: "red-hit", name: "Red Hit", district: "Krishna", mandal: null, village: null, latitude: 16.55, longitude: 80.6, verificationStatus: "verified" },
    ];

    const autoHazard = getHazardZoneShelters({
      shelters,
      hazardData: ORANGE_HAZARD,
      userLocation: USER,
    });
    expect(autoHazard.map((s) => s.id)).toContain("orange-hit");
    expect(autoHazard.map((s) => s.id)).not.toContain("far-safe");

    const byDistance = getSheltersByDistance({
      userLocation: USER,
      shelters,
      hazardData: RED_ZONE_HAZARD,
    });
    expect(byDistance.map((s) => s.id)).not.toContain("red-hit");
    expect(byDistance[0].id).toBe("orange-hit");

    const mixedDemo = [
      { id: "sample-close", name: "Sample Close", district: "Krishna", latitude: 16.505, longitude: 80.605, isSample: true, verificationStatus: "unverified" },
      { id: "real-far", name: "Real Far", district: "Guntur", latitude: 16.6, longitude: 80.65, isSample: false, verificationStatus: "unverified" },
    ];
    const sortedMixed = getSheltersByDistance({
      userLocation: USER,
      shelters: mixedDemo,
      hazardData: null,
    });
    expect(sortedMixed.map((s) => s.id)).toEqual(["real-far", "sample-close"]);

    expect(formatShelterAddress({ district: "Bapatla", mandal: "Repalle", village: null })).toBe("Repalle, Bapatla");
    expect(formatShelterAddress({ district: null, mandal: null, village: null })).toBe("Address not listed");
    expect(
      formatShelterLocationFields(
        { district: "Bapatla", mandal: null, village: null },
        { locality: "Suryalanka", district: "Bapatla District" }
      )
    ).toEqual({
      locality: "Suryalanka",
      district: "Bapatla",
      summary: "Suryalanka, Bapatla",
    });
    expect(
      formatShelterAddress(
        { district: "Bapatla", mandal: null, village: null },
        { name: "Chirala, Bapatla", locality: "Chirala", district: "Bapatla" }
      )
    ).toBe("Chirala, Bapatla");
  });

  it("filters map shelter icons for green, orange, red, unknown zones and exact 20 km boundary", () => {
    const inside20 = latAtKmNorth(USER.latitude, USER.longitude, 19.9);
    const outside20 = latAtKmNorth(USER.latitude, USER.longitude, 20.1);

    const makeSquare = (lat, lon, zone, district = "Test") => ({
      type: "Feature",
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [lon - 0.05, lat - 0.05],
            [lon + 0.05, lat - 0.05],
            [lon + 0.05, lat + 0.05],
            [lon - 0.05, lat + 0.05],
            [lon - 0.05, lat - 0.05],
          ],
        ],
      },
      properties: { zone, district },
    });

    const hazardData = {
      status: "ok",
      zones: {
        gridCells: {
          type: "FeatureCollection",
          features: [
            makeSquare(inside20, USER.longitude, "GREEN", "NearGreen"),
            makeSquare(outside20, USER.longitude, "GREEN", "FarGreen"),
            makeSquare(17.5, 81.5, "ORANGE", "FarOrange"),
            makeSquare(17.8, 81.8, "RED", "FarRed"),
          ],
        },
        districts: { type: "FeatureCollection", features: [] },
      },
    };

    const shelters = [
      { id: "g-in", latitude: inside20, longitude: USER.longitude, district: "NearGreen" },
      { id: "g-out", latitude: outside20, longitude: USER.longitude, district: "FarGreen" },
      { id: "o-far", latitude: 17.5, longitude: 81.5, district: "FarOrange" },
      { id: "r-far", latitude: 17.8, longitude: 81.8, district: "FarRed" },
      { id: "u-far", latitude: 18.2, longitude: 82.2, district: "Uncovered" },
    ];

    expect(MAP_SHELTER_RADIUS_KM).toBe(20);
    expect(getShelterHazardZone(shelters[0], hazardData)).toBe("GREEN");
    expect(getShelterHazardZone(shelters[2], hazardData)).toBe("ORANGE");
    expect(getShelterHazardZone(shelters[3], hazardData)).toBe("RED");
    expect(getShelterHazardZone(shelters[4], hazardData)).toBe("UNKNOWN");
    // Missing/unavailable hazard feed must NEVER be treated as GREEN.
    expect(getShelterHazardZone(shelters[0], { status: "unavailable" })).toBe("UNKNOWN");

    const withLocation = filterMapShelters({
      shelters,
      userLocation: USER,
      hazardData,
    });
    expect(withLocation.shelters.map((s) => s.id)).toEqual([
      "g-in",
      "o-far",
      "r-far",
      "u-far",
    ]);
    expect(withLocation.shelters.find((s) => s.id === "u-far").hazardStatusUnknown).toBe(true);
    expect(withLocation.shelters.find((s) => s.id === "r-far").inRedZone).toBe(true);

    // Selected shelter must always be shown even if GREEN and outside 20 km.
    const withSelectedFarGreen = filterMapShelters({
      shelters,
      userLocation: USER,
      hazardData,
      selectedKey: "g-out",
    });
    expect(withSelectedFarGreen.shelters.map((s) => s.id)).toContain("g-out");

    // Without user location, show only ORANGE, RED, and UNKNOWN areas.
    const noLocation = filterMapShelters({
      shelters,
      userLocation: null,
      hazardData,
    });
    expect(noLocation.shelters.map((s) => s.id)).toEqual([
      "o-far",
      "r-far",
      "u-far",
    ]);
  });
});
