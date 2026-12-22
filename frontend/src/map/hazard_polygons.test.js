import { describe, it, expect, beforeEach } from "vitest";
import turfBbox from "@turf/bbox";
import turfBooleanIntersects from "@turf/boolean-intersects";
import {
  TIER_STYLES,
  buildOrganicContour,
  closeAndValidateRing,
  composeHazardLayers,
  clearHazardPolygonCache,
} from "./hazard_polygons.js";

const testLandBoundary = {
  type: "Feature",
  properties: { name: "TestLand" },
  geometry: {
    type: "Polygon",
    coordinates: [
      [
        [80.0, 16.0],
        [81.2, 16.0],
        [81.2, 17.2],
        [80.0, 17.2],
        [80.0, 16.0],
      ],
    ],
  },
};

describe("hazard_polygons", () => {
  beforeEach(() => clearHazardPolygonCache());

  it("defines exact tiered semi-transparent styles", () => {
    expect(TIER_STYLES.RED.fillColor).toBe("#ef4444");
    expect(TIER_STYLES.RED.fillOpacity).toBe(0.22);
    expect(TIER_STYLES.RED.opacity).toBe(0.8);
    expect(TIER_STYLES.RED.weight).toBe(2.6);

    expect(TIER_STYLES.ORANGE.fillColor).toBe("#f97316");
    expect(TIER_STYLES.ORANGE.fillOpacity).toBe(0.18);
    expect(TIER_STYLES.ORANGE.opacity).toBe(0.72);
    expect(TIER_STYLES.ORANGE.weight).toBe(1.8);

    expect(TIER_STYLES.YELLOW.fillColor).toBe("#eab308");
    expect(TIER_STYLES.YELLOW.fillOpacity).toBe(0.22);
    expect(TIER_STYLES.YELLOW.weight).toBe(1.8);

    expect(TIER_STYLES.GREEN.fillColor).toBe("#22c55e");
    expect(TIER_STYLES.GREEN.fillOpacity).toBe(0.14);
    expect(TIER_STYLES.GREEN.dashArray).toBe("6 4");
    expect(TIER_STYLES.GREEN.interactive).toBe(false);
  });

  it("generates deterministic 28-vertex closed organic contours", () => {
    const pt = { latitude: 16.5, longitude: 80.5, district: "Test", zone: "RED", hazard: "cyclone" };
    const c1 = buildOrganicContour(pt);
    const c2 = buildOrganicContour(pt);

    expect(c1.geometry.type).toBe("Polygon");
    const ring = c1.geometry.coordinates[0];
    expect(ring.length).toBe(29); // 28 vertices + closing point
    expect(ring[0]).toEqual(ring[ring.length - 1]);
    expect(ring).toEqual(c2.geometry.coordinates[0]);

    const flood = buildOrganicContour({ ...pt, hazard: "flood" });
    expect(flood.geometry.coordinates[0]).not.toEqual(ring);
  });

  it("auto-closes unclosed valid rings", () => {
    const ring = closeAndValidateRing([
      [80.0, 16.0],
      [80.5, 16.0],
      [80.5, 16.5],
    ]);
    expect(ring.length).toBe(4);
    expect(ring[0]).toEqual(ring[3]);
  });

  it("fails closed when land/state boundary is not loaded", () => {
    const res = composeHazardLayers({
      points: [
        { latitude: 16.5, longitude: 80.5, district: "Test", zone: "RED", hazard: "cyclone" },
        { latitude: 16.8, longitude: 80.8, district: "Test", zone: "GREEN", hazard: "none" },
      ],
      boundaryFeature: null,
    });
    expect(res.redFeatures.length).toBe(0);
    expect(res.greenHull).toBeNull();
  });

  it("clips coastal contours to boundary and carves danger zones out of lower tiers & green hull", () => {
    const points = [
      // Right on eastern boundary edge -> must clip cleanly inside [80.0..81.2]
      { latitude: 16.5, longitude: 81.15, district: "East", zone: "RED", hazard: "cyclone" },
      // Nearby ORANGE overlapping RED -> RED must be carved out of ORANGE
      { latitude: 16.5, longitude: 81.02, district: "East", zone: "ORANGE", hazard: "flood" },
      // Green cluster spanning the land box
      { latitude: 16.15, longitude: 80.15, district: "Safe1", zone: "GREEN", hazard: "none" },
      { latitude: 16.95, longitude: 80.15, district: "Safe2", zone: "GREEN", hazard: "none" },
      { latitude: 16.95, longitude: 81.05, district: "Safe3", zone: "GREEN", hazard: "none" },
      { latitude: 16.15, longitude: 81.05, district: "Safe4", zone: "GREEN", hazard: "none" },
    ];

    const composed = composeHazardLayers({
      points,
      boundaryFeature: testLandBoundary,
      boundaryKey: "test-land",
    });

    expect(composed.redFeatures.length).toBe(1);
    const redBbox = turfBbox(composed.redFeatures[0]);
    expect(redBbox[2]).toBeLessThanOrEqual(81.20001);

    expect(composed.orangeFeatures.length).toBe(1);
    expect(composed.greenHull).not.toBeNull();
    const greenBbox = turfBbox(composed.greenHull);
    expect(greenBbox[2]).toBeLessThanOrEqual(81.20001);

    // Green hull must not intersect the RED danger polygon (carved with 2 km buffer).
    expect(turfBooleanIntersects(composed.greenHull, composed.redFeatures[0])).toBe(false);
    expect(turfBooleanIntersects(composed.greenHull, composed.orangeFeatures[0])).toBe(false);
  });

  it("refreshes popup properties from latest telemetry while reusing cached clipped geometry", () => {
    const first = composeHazardLayers({
      points: [
        {
          latitude: 16.5,
          longitude: 80.6,
          district: "Test",
          zone: "ORANGE",
          hazard: "cyclone",
          dataTimestamp: "2026-12-22T12:00",
          triggeringValues: { effectiveGust: 68 },
        },
      ],
      boundaryFeature: testLandBoundary,
      boundaryKey: "test-cache",
    });

    const second = composeHazardLayers({
      points: [
        {
          latitude: 16.5,
          longitude: 80.6,
          district: "Test",
          zone: "ORANGE",
          hazard: "cyclone",
          dataTimestamp: "2026-12-22T12:15",
          triggeringValues: { effectiveGust: 74 },
        },
      ],
      boundaryFeature: testLandBoundary,
      boundaryKey: "test-cache",
    });

    expect(first.orangeFeatures[0].properties.dataTimestamp).toBe("2026-12-22T12:00");
    expect(second.orangeFeatures[0].properties.dataTimestamp).toBe("2026-12-22T12:15");
    expect(second.orangeFeatures[0].properties.triggeringValues.effectiveGust).toBe(74);
  });
});
