// Coordinate-based town population lookup using Census of India 2011 PCA values.
// Strictly uses census_2011_pop (never growth_adjusted_pop, never elevation_m),
// skips entries marked "district-level estimate" in ap_census_2011_pca.json,
// and matches strictly by Haversine distance within 10 km (never by district name).

import bundledTowns from "../../../backend/data/ap_towns_2011_census.json";
import bundledPca from "../../../backend/data/ap_census_2011_pca.json";
import { haversineKm } from "./route_calculator.js";

export const TOWN_MATCH_RADIUS_KM = 10;

function isFiniteCoord(v) {
  return typeof v === "number" && Number.isFinite(v);
}

function normName(name) {
  return String(name || "").trim().toLowerCase();
}

export function buildExcludedEstimateNames(districtPca = bundledPca) {
  const excluded = new Set();
  const districts = Array.isArray(districtPca?.districts) ? districtPca.districts : [];
  for (const dist of districts) {
    const centers = Array.isArray(dist?.key_centers_and_mandals)
      ? dist.key_centers_and_mandals
      : [];
    for (const c of centers) {
      if (
        String(c?.population_source || "")
          .toLowerCase()
          .includes("district-level estimate")
      ) {
        const key = normName(c?.name);
        if (key) excluded.add(key);
      }
    }
  }
  return excluded;
}

export function findNearestTownPopulation(
  userLocation,
  {
    towns = bundledTowns,
    districtPca = bundledPca,
    radiusKm = TOWN_MATCH_RADIUS_KM,
  } = {}
) {
  if (
    !userLocation ||
    !isFiniteCoord(userLocation.latitude) ||
    !isFiniteCoord(userLocation.longitude)
  ) {
    return null;
  }

  const excludedNames = buildExcludedEstimateNames(districtPca);
  const list = Array.isArray(towns) ? towns : [];

  let best = null;
  let bestDist = Infinity;

  for (const entry of list) {
    if (!isFiniteCoord(entry?.lat) || !isFiniteCoord(entry?.lng)) continue;
    const pop = entry?.census_2011_pop;
    if (typeof pop !== "number" || !Number.isFinite(pop) || pop < 0) continue;

    const name = String(entry?.village_name || entry?.mandal || "").trim();
    if (!name) continue;
    if (excludedNames.has(normName(name))) continue;

    const dist = haversineKm(
      userLocation.latitude,
      userLocation.longitude,
      entry.lat,
      entry.lng
    );

    if (dist <= radiusKm && dist < bestDist) {
      bestDist = dist;
      best = {
        name,
        population: pop,
        distanceKm: Number(dist.toFixed(2)),
      };
    }
  }

  return best;
}
