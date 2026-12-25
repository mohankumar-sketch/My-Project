import { describe, it, expect } from "vitest";
import {
  TOWN_MATCH_RADIUS_KM,
  buildExcludedEstimateNames,
  findNearestTownPopulation,
} from "./townPopulation.js";

describe("townPopulation lookup (10 km coordinate match)", () => {
  it("excludes all entries marked district-level estimate in PCA file", () => {
    const excluded = buildExcludedEstimateNames();
    expect(excluded.has("sompeta coastal reach")).toBe(true);
    expect(excluded.has("kalingapatnam port corridor")).toBe(true);
    expect(excluded.has("bhogapuram coastal belt")).toBe(true);
    expect(excluded.has("avanigadda / diviseema island")).toBe(true);
    expect(excluded.has("kothapatnam coastal reach")).toBe(true);
    expect(excluded.has("dugarajapatnam / pulicat sector")).toBe(true);
    expect(excluded.has("rajampet (cheyyeru basin)")).toBe(true);
    expect(excluded.has("srikakulam urban")).toBe(false);
  });

  it("matches nearest PCA town within 10 km using census_2011_pop (never growth_adjusted_pop)", () => {
    expect(TOWN_MATCH_RADIUS_KM).toBe(10);
    // Right near Gajuwaka Industrial Belt (17.699, 83.208), census_2011_pop = 258900
    const nearGajuwaka = findNearestTownPopulation({
      latitude: 17.7139,
      longitude: 83.1697,
    });
    expect(nearGajuwaka).not.toBeNull();
    expect(nearGajuwaka.name).toBe("Gajuwaka Industrial Belt");
    expect(nearGajuwaka.population).toBe(258900);
    expect(nearGajuwaka.distanceKm).toBeLessThanOrEqual(10);
  });

  it("skips district-level estimate towns even when standing right on top of them", () => {
    // Exact coords of Sompeta Coastal Reach (district-level estimate)
    const atSompeta = findNearestTownPopulation({
      latitude: 18.9333,
      longitude: 84.6,
    });
    expect(atSompeta).toBeNull();
  });

  it("returns null when no eligible town is within 10 km or location is missing", () => {
    // Far from any listed town (> 10 km)
    expect(
      findNearestTownPopulation({ latitude: 17.5, longitude: 82.6 })
    ).toBeNull();
    expect(findNearestTownPopulation(null)).toBeNull();
  });

  it("checks exact 10 km boundary with custom test fixtures", () => {
    const towns = [
      {
        village_name: "Test Town",
        lat: 17.0,
        lng: 82.0,
        census_2011_pop: 12345,
        growth_adjusted_pop: 99999,
      },
    ];
    const inside = findNearestTownPopulation(
      { latitude: 17.089, longitude: 82.0 }, // ~9.9 km
      { towns, districtPca: { districts: [] } }
    );
    expect(inside?.population).toBe(12345);

    const outside = findNearestTownPopulation(
      { latitude: 17.092, longitude: 82.0 }, // ~10.2 km
      { towns, districtPca: { districts: [] } }
    );
    expect(outside).toBeNull();
  });
});
