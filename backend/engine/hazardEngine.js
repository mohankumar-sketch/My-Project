// Pure hazard assessment engine for coastal Andhra Pradesh cyclone and flood risks.
// Zero side effects, zero network calls, zero hardcoded coordinates or mock values.

export const ZONE_RANK = Object.freeze({
  UNAVAILABLE: 0,
  GREEN: 1,
  ORANGE: 2,
  RED: 3,
});

export const SEVERITY_BY_ZONE = Object.freeze({
  RED: "High",
  ORANGE: "Medium",
  GREEN: "Low",
  UNAVAILABLE: null,
});

export const RECOMMENDED_ACTION_BY_ZONE = Object.freeze({
  RED: "Evacuate immediately to a safe shelter.",
  ORANGE: "Prepare emergency kits and be ready to evacuate.",
  GREEN: "Normal activities.",
  UNAVAILABLE: null,
});

export const CYCLONE_THRESHOLDS = Object.freeze({
  RED_GUST_KMH: 95,
  RED_PRESSURE_HPA: 980,
  ORANGE_GUST_KMH: 65,
  ORANGE_PRESSURE_HPA: 995,
});

export const FLOOD_THRESHOLDS = Object.freeze({
  RED_PRECIP_MM: 25,
  RED_LOW_ELEV_M: 3,
  RED_LOW_ELEV_PRECIP_MM: 15,
  ORANGE_PRECIP_MM: 12,
  ORANGE_LOW_ELEV_M: 5,
  ORANGE_LOW_ELEV_PRECIP_MM: 8,
});

function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function toNullableNumber(value) {
  return isFiniteNumber(value) ? value : null;
}

export function classifyCyclone({ effectiveGust, effectivePressure } = {}) {
  const gust = toNullableNumber(effectiveGust);
  const pressure = toNullableNumber(effectivePressure);
  const hasGust = gust !== null;
  const hasPressure = pressure !== null;

  const redHits = [];
  if (hasGust && gust >= CYCLONE_THRESHOLDS.RED_GUST_KMH) {
    redHits.push(`gust >= ${CYCLONE_THRESHOLDS.RED_GUST_KMH} km/h`);
  }
  if (hasPressure && pressure <= CYCLONE_THRESHOLDS.RED_PRESSURE_HPA) {
    redHits.push(`pressure <= ${CYCLONE_THRESHOLDS.RED_PRESSURE_HPA} hPa`);
  }
  if (redHits.length > 0) {
    return { zone: "RED", thresholdsHit: redHits };
  }

  const orangeHits = [];
  if (hasGust && gust >= CYCLONE_THRESHOLDS.ORANGE_GUST_KMH) {
    orangeHits.push(`gust >= ${CYCLONE_THRESHOLDS.ORANGE_GUST_KMH} km/h`);
  }
  if (hasPressure && pressure <= CYCLONE_THRESHOLDS.ORANGE_PRESSURE_HPA) {
    orangeHits.push(`pressure <= ${CYCLONE_THRESHOLDS.ORANGE_PRESSURE_HPA} hPa`);
  }
  if (orangeHits.length > 0) {
    return { zone: "ORANGE", thresholdsHit: orangeHits };
  }

  if (!hasGust && !hasPressure) {
    return { zone: "UNAVAILABLE", thresholdsHit: [] };
  }

  return { zone: "GREEN", thresholdsHit: [] };
}

export function classifyFlood({ effectivePrecip, elevationM } = {}) {
  const precip = toNullableNumber(effectivePrecip);
  const elev = toNullableNumber(elevationM);
  const hasPrecip = precip !== null;
  const hasElev = elev !== null;

  if (!hasPrecip) {
    return { zone: "UNAVAILABLE", thresholdsHit: [] };
  }

  const redHits = [];
  if (precip >= FLOOD_THRESHOLDS.RED_PRECIP_MM) {
    redHits.push(`precip >= ${FLOOD_THRESHOLDS.RED_PRECIP_MM} mm`);
  }
  if (
    hasElev &&
    elev <= FLOOD_THRESHOLDS.RED_LOW_ELEV_M &&
    precip >= FLOOD_THRESHOLDS.RED_LOW_ELEV_PRECIP_MM
  ) {
    redHits.push(
      `elevation <= ${FLOOD_THRESHOLDS.RED_LOW_ELEV_M} m AND precip >= ${FLOOD_THRESHOLDS.RED_LOW_ELEV_PRECIP_MM} mm`
    );
  }
  if (redHits.length > 0) {
    return { zone: "RED", thresholdsHit: redHits };
  }

  const orangeHits = [];
  if (precip >= FLOOD_THRESHOLDS.ORANGE_PRECIP_MM) {
    orangeHits.push(`precip >= ${FLOOD_THRESHOLDS.ORANGE_PRECIP_MM} mm`);
  }
  if (
    hasElev &&
    elev <= FLOOD_THRESHOLDS.ORANGE_LOW_ELEV_M &&
    precip >= FLOOD_THRESHOLDS.ORANGE_LOW_ELEV_PRECIP_MM
  ) {
    orangeHits.push(
      `elevation <= ${FLOOD_THRESHOLDS.ORANGE_LOW_ELEV_M} m AND precip >= ${FLOOD_THRESHOLDS.ORANGE_LOW_ELEV_PRECIP_MM} mm`
    );
  }
  if (orangeHits.length > 0) {
    return { zone: "ORANGE", thresholdsHit: orangeHits };
  }

  // Without elevation, precipitation in [8, 12) cannot rule out low-lying ORANGE risk.
  if (!hasElev && precip >= FLOOD_THRESHOLDS.ORANGE_LOW_ELEV_PRECIP_MM) {
    return { zone: "UNAVAILABLE", thresholdsHit: [] };
  }

  return { zone: "GREEN", thresholdsHit: [] };
}

export function evaluatePointHazard({
  effectiveGust = null,
  effectivePressure = null,
  effectivePrecip = null,
  elevationM = null,
  windSpeed10m = null,
  precipIntervalSec = null,
  dataTimestamp = null,
} = {}) {
  const cyclone = classifyCyclone({ effectiveGust, effectivePressure });
  const flood = classifyFlood({ effectivePrecip, elevationM });

  const cycloneRank = ZONE_RANK[cyclone.zone];
  const floodRank = ZONE_RANK[flood.zone];

  let zone;
  let hazard;
  let thresholdsHit;

  if (cycloneRank >= ZONE_RANK.ORANGE || floodRank >= ZONE_RANK.ORANGE) {
    const worstRank = Math.max(cycloneRank, floodRank);
    zone = worstRank === ZONE_RANK.RED ? "RED" : "ORANGE";

    const cycloneWins = cycloneRank === worstRank;
    const floodWins = floodRank === worstRank;

    if (cycloneWins && floodWins) {
      hazard = "cyclone+flood";
      thresholdsHit = [...cyclone.thresholdsHit, ...flood.thresholdsHit];
    } else if (cycloneWins) {
      hazard = "cyclone";
      thresholdsHit = [...cyclone.thresholdsHit];
    } else {
      hazard = "flood";
      thresholdsHit = [...flood.thresholdsHit];
    }
  } else if (cyclone.zone === "GREEN" && flood.zone === "GREEN") {
    zone = "GREEN";
    hazard = "none";
    thresholdsHit = [];
  } else {
    zone = "UNAVAILABLE";
    hazard = null;
    thresholdsHit = [];
  }

  return {
    zone,
    hazard,
    severity: SEVERITY_BY_ZONE[zone],
    triggeringValues: {
      windSpeed10m: toNullableNumber(windSpeed10m),
      effectiveGust: toNullableNumber(effectiveGust),
      effectivePressure: toNullableNumber(effectivePressure),
      effectivePrecip: toNullableNumber(effectivePrecip),
      precipIntervalSec: toNullableNumber(precipIntervalSec),
      elevationM: toNullableNumber(elevationM),
    },
    thresholdsHit,
    recommendedAction: RECOMMENDED_ACTION_BY_ZONE[zone],
    dataTimestamp: typeof dataTimestamp === "string" ? dataTimestamp : null,
  };
}

export function extractEffectiveValues(location, fallbackTimestamp = null) {
  const current = location?.current ?? null;
  // Prefer mean sea-level pressure so hill elevation does not cause false cyclone alerts.
  const pressure =
    toNullableNumber(current?.pressureMsl) ??
    toNullableNumber(current?.surfacePressure);
  return {
    windSpeed10m: toNullableNumber(current?.windSpeed10m),
    effectiveGust: toNullableNumber(current?.windGusts10m),
    effectivePressure: pressure,
    effectivePrecip: toNullableNumber(current?.precipitation),
    precipIntervalSec: toNullableNumber(current?.intervalSec),
    elevationM: toNullableNumber(location?.elevation),
    dataTimestamp:
      typeof current?.time === "string"
        ? current.time
        : typeof fallbackTimestamp === "string"
          ? fallbackTimestamp
          : null,
  };
}

export function buildGridCellPolygon(latitude, longitude, stepDeg = 0.25) {
  if (!isFiniteNumber(latitude) || !isFiniteNumber(longitude)) {
    throw new Error("latitude and longitude must be finite numbers");
  }
  if (!isFiniteNumber(stepDeg) || stepDeg <= 0) {
    throw new Error("stepDeg must be a positive finite number");
  }

  const half = stepDeg / 2;
  const minLon = Number((longitude - half).toFixed(4));
  const maxLon = Number((longitude + half).toFixed(4));
  const minLat = Number((latitude - half).toFixed(4));
  const maxLat = Number((latitude + half).toFixed(4));

  return {
    type: "Polygon",
    coordinates: [
      [
        [minLon, minLat],
        [maxLon, minLat],
        [maxLon, maxLat],
        [minLon, maxLat],
        [minLon, minLat],
      ],
    ],
  };
}

function pickWorstEvaluation(evaluations) {
  if (evaluations.length === 0) {
    return evaluatePointHazard({});
  }

  let worstRank = -1;
  for (const ev of evaluations) {
    const rank = ZONE_RANK[ev.zone] ?? 0;
    if (rank > worstRank) {
      worstRank = rank;
    }
  }

  const winners = evaluations.filter(
    (ev) => (ZONE_RANK[ev.zone] ?? 0) === worstRank
  );
  const first = winners[0];

  if (worstRank < ZONE_RANK.ORANGE) {
    return {
      zone: first.zone,
      hazard: first.hazard,
      severity: first.severity,
      triggeringValues: first.triggeringValues,
      thresholdsHit: [],
      recommendedAction: first.recommendedAction,
      dataTimestamp: first.dataTimestamp,
    };
  }

  const hazardSet = new Set();
  const thresholdSet = new Set();
  for (const win of winners) {
    if (win.hazard === "cyclone+flood") {
      hazardSet.add("cyclone");
      hazardSet.add("flood");
    } else if (win.hazard === "cyclone" || win.hazard === "flood") {
      hazardSet.add(win.hazard);
    }
    for (const t of win.thresholdsHit) {
      thresholdSet.add(t);
    }
  }

  const hazard =
    hazardSet.has("cyclone") && hazardSet.has("flood")
      ? "cyclone+flood"
      : hazardSet.has("cyclone")
        ? "cyclone"
        : hazardSet.has("flood")
          ? "flood"
          : first.hazard;

  return {
    zone: first.zone,
    hazard,
    severity: first.severity,
    triggeringValues: first.triggeringValues,
    thresholdsHit: [...thresholdSet],
    recommendedAction: first.recommendedAction,
    dataTimestamp: first.dataTimestamp,
  };
}

export function deriveZonePolygons({
  locations = [],
  censusData = null,
  stepDeg = 0.25,
  fetchedAt = null,
} = {}) {
  const evaluatedPoints = [];
  const gridFeatures = [];
  const byDistrict = new Map();

  for (const location of locations) {
    const inputs = extractEffectiveValues(location, fetchedAt);
    const evaluation = evaluatePointHazard(inputs);
    const latitude = toNullableNumber(location?.latitude);
    const longitude = toNullableNumber(location?.longitude);
    const district =
      typeof location?.district === "string" && location.district.trim() !== ""
        ? location.district
        : null;

    evaluatedPoints.push({
      latitude,
      longitude,
      district,
      ...evaluation,
    });

    if (latitude !== null && longitude !== null) {
      gridFeatures.push({
        type: "Feature",
        geometry: buildGridCellPolygon(latitude, longitude, stepDeg),
        properties: {
          level: "grid_cell",
          district,
          latitude,
          longitude,
          ...evaluation,
        },
      });
    }

    if (district !== null) {
      if (!byDistrict.has(district)) {
        byDistrict.set(district, []);
      }
      byDistrict.get(district).push(evaluation);
    }
  }

  const districtFeatures = [];
  const censusDistricts = Array.isArray(censusData?.districts)
    ? censusData.districts
    : [];

  for (const district of censusDistricts) {
    if (!district?.geometry || !district?.name) continue;
    const evaluations = byDistrict.get(district.name) ?? [];
    const aggregated = pickWorstEvaluation(evaluations);
    districtFeatures.push({
      type: "Feature",
      geometry: district.geometry,
      properties: {
        level: "district",
        district: district.name,
        population: toNullableNumber(district.population),
        pointCount: evaluations.length,
        ...aggregated,
      },
    });
  }

  return {
    points: evaluatedPoints,
    zones: {
      districts: {
        type: "FeatureCollection",
        features: districtFeatures,
      },
      gridCells: {
        type: "FeatureCollection",
        features: gridFeatures,
      },
    },
  };
}
