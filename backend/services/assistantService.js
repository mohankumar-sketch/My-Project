// Phase 2: Rule-based AlertX AI decision & route planning service.
// No LLM, no API keys, zero invented hazards/distances/routes/capacities.
// Reuses assistantParser (Phase 1), hazardAgent, capacityEngine (haversineKm),
// and live OSRM road routing with an 8-second timeout.

import {
  INTENTS,
  buildPlaceDictionary,
  parseUserMessage,
} from "./assistantParser.js";
import { runHazardAgent } from "../agents/hazardAgent.js";
import { haversineKm } from "../engine/capacityEngine.js";

export const AP_BOUNDS = Object.freeze({
  minLat: 12.6,
  maxLat: 19.2,
  minLon: 76.7,
  maxLon: 84.8,
});

export const DEFAULT_OSRM_BASE_URL = "https://router.project-osrm.org";
export const DEFAULT_ROUTING_TIMEOUT_MS = 8_000;
export const FAR_SHELTER_KM = 25;
export const STALE_HAZARD_MS = 30 * 60 * 1000; // 30 minutes
export const INITIAL_ROUTE_BATCH = 3;
export const SAMPLE_SHELTER_LABEL = "Sample - not a real shelter";

export function isIllustrativeShelter(shelterOrProps = {}) {
  const source = String(shelterOrProps?.dataSource ?? "").toLowerCase();
  const note = String(shelterOrProps?.sourceNote ?? "").toLowerCase();
  return source.includes("illustrative") || note.includes("illustrative");
}

function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

export function isWithinAndhraPradesh(lat, lon) {
  return (
    isFiniteNumber(lat) &&
    isFiniteNumber(lon) &&
    lat >= AP_BOUNDS.minLat &&
    lat <= AP_BOUNDS.maxLat &&
    lon >= AP_BOUNDS.minLon &&
    lon <= AP_BOUNDS.maxLon
  );
}

function pointInRing(lon, lat, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersects =
      yi > lat !== yj > lat &&
      lon < ((xj - xi) * (lat - yi)) / (yj - yi || Number.EPSILON) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

function pointInPolygon(lon, lat, polygonCoords) {
  if (!Array.isArray(polygonCoords) || polygonCoords.length === 0) return false;
  if (!pointInRing(lon, lat, polygonCoords[0])) return false;
  for (let h = 1; h < polygonCoords.length; h += 1) {
    if (pointInRing(lon, lat, polygonCoords[h])) return false;
  }
  return true;
}

export function pointInGeometry(lon, lat, geometry) {
  if (!geometry) return false;
  if (geometry.type === "Polygon") {
    return pointInPolygon(lon, lat, geometry.coordinates);
  }
  if (geometry.type === "MultiPolygon") {
    return geometry.coordinates.some((coords) =>
      pointInPolygon(lon, lat, coords)
    );
  }
  return false;
}

function extractZoneFeatures(hazardOutput, targetZone) {
  const grid = Array.isArray(hazardOutput?.outputs?.zones?.gridCells?.features)
    ? hazardOutput.outputs.zones.gridCells.features
    : [];
  const districts = Array.isArray(hazardOutput?.outputs?.zones?.districts?.features)
    ? hazardOutput.outputs.zones.districts.features
    : [];
  const source = grid.length > 0 ? grid : districts;
  return source.filter((f) => f?.properties?.zone === targetZone && Boolean(f?.geometry));
}

function pointInAnyFeature(lat, lon, features = []) {
  return features.some((f) => pointInGeometry(lon, lat, f?.geometry));
}

export function countPathCrossings(latLngPath = [], features = []) {
  if (!Array.isArray(features) || features.length === 0 || latLngPath.length === 0) {
    return 0;
  }
  let crossings = 0;
  for (let i = 0; i < latLngPath.length; i += 1) {
    const [lat, lon] = latLngPath[i];
    if (pointInAnyFeature(lat, lon, features)) {
      crossings += 1;
    }
    if (i < latLngPath.length - 1) {
      const [nextLat, nextLon] = latLngPath[i + 1];
      const segKm = haversineKm(lat, lon, nextLat, nextLon);
      const samples = Math.min(40, Math.max(1, Math.ceil(segKm / 1)));
      for (let s = 1; s < samples; s += 1) {
        const t = s / samples;
        const sLat = lat + (nextLat - lat) * t;
        const sLon = lon + (nextLon - lon) * t;
        if (pointInAnyFeature(sLat, sLon, features)) {
          crossings += 1;
        }
      }
    }
  }
  return crossings;
}

export function normalizeSheltersList(sheltersGeoJson) {
  const raw =
    sheltersGeoJson?.type === "FeatureCollection" && Array.isArray(sheltersGeoJson.features)
      ? sheltersGeoJson.features
      : Array.isArray(sheltersGeoJson)
        ? sheltersGeoJson
        : [];

  return raw
    .map((item) => {
      const p = item?.properties ?? item ?? {};
      const gLon = item?.geometry?.coordinates?.[0];
      const gLat = item?.geometry?.coordinates?.[1];
      const lat = isFiniteNumber(p.latitude) ? p.latitude : isFiniteNumber(gLat) ? gLat : null;
      const lon = isFiniteNumber(p.longitude) ? p.longitude : isFiniteNumber(gLon) ? gLon : null;
      if (lat === null || lon === null) return null;
      const isSample = isIllustrativeShelter(p);
      return {
        id: p.id ?? null,
        name: p.name ?? "Unnamed shelter",
        district: p.district ?? null,
        mandal: p.mandal ?? null,
        village: p.village ?? null,
        latitude: lat,
        longitude: lon,
        capacity: Number.isInteger(p.capacity) && p.capacity > 0 ? p.capacity : null,
        facilities: Array.isArray(p.facilities) ? p.facilities : [],
        operationalStatus: "unknown", // Never claim open/safe without live confirmation.
        verificationStatus: p.verificationStatus === "verified" ? "verified" : "unverified",
        dataSource: p.dataSource ?? null,
        isSample,
        sampleLabel: isSample ? SAMPLE_SHELTER_LABEL : null,
        statusLabel: "Status unconfirmed",
      };
    })
    .filter(Boolean);
}

export async function fetchOsrmRoadRoute({
  origin,
  destination,
  osrmBaseUrl = DEFAULT_OSRM_BASE_URL,
  timeoutMs = DEFAULT_ROUTING_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
} = {}) {
  if (typeof fetchImpl !== "function") {
    throw new Error("Routing fetch implementation unavailable");
  }

  const coords = `${origin.longitude},${origin.latitude};${destination.longitude},${destination.latitude}`;
  const url = `${osrmBaseUrl.replace(/\/$/, "")}/route/v1/driving/${coords}?overview=full&geometries=geojson&alternatives=true`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`OSRM HTTP ${response.status}`);
    }
    const data = await response.json();
    if (data?.code !== "Ok" || !Array.isArray(data.routes) || data.routes.length === 0) {
      throw new Error("OSRM returned no routes");
    }

    return data.routes
      .filter(
        (r) =>
          Array.isArray(r?.geometry?.coordinates) &&
          r.geometry.coordinates.length >= 2 &&
          isFiniteNumber(r.distance)
      )
      .map((r) => ({
        geometry: r.geometry.coordinates.map(([lon, lat]) => [lat, lon]),
        distanceKm: Number((r.distance / 1000).toFixed(2)),
        etaMinutes: isFiniteNumber(r.duration) ? Math.round(r.duration / 60) : null,
      }));
  } finally {
    clearTimeout(timer);
  }
}

function evaluateHazardFreshness(weatherEntry, hazardOutput, nowMs) {
  const fetchedAt = weatherEntry?.fetchedAt ?? null;
  if (hazardOutput.status === "unavailable" || !fetchedAt) {
    return { status: "unavailable", fetchedAt, ageWarning: null };
  }
  const cacheStatus = weatherEntry?.status ?? "ok";
  const parsedMs = Date.parse(fetchedAt);
  const isOld =
    cacheStatus === "stale" ||
    Number.isNaN(parsedMs) ||
    nowMs - parsedMs > STALE_HAZARD_MS;

  if (isOld) {
    return {
      status: "stale",
      fetchedAt,
      ageWarning: `Hazard data is old (last updated: ${fetchedAt}).`,
    };
  }
  return { status: "ok", fetchedAt, ageWarning: null };
}

function formatShelterNameWithTags(shelter) {
  const addrParts = [shelter.village, shelter.mandal, shelter.district].filter(Boolean);
  const addr = addrParts.length > 0 ? ` (${addrParts.join(", ")})` : "";
  return `${shelter.name}${addr} — Status unconfirmed`;
}

function buildBulletReply({
  prefixLine = null,
  shelter,
  distanceText = null,
  etaText = null,
  warningNotes = [],
  nextActionText = null,
  backupShelter = null,
}) {
  const sections = [];
  if (prefixLine) sections.push(prefixLine);

  const shelterLines = ["**Shelter**"];
  if (shelter) {
    shelterLines.push(`• ${formatShelterNameWithTags(shelter)}`);
  }
  if (backupShelter) {
    shelterLines.push(
      `• Backup: ${backupShelter.name} (${backupShelter.distanceKm} km, Status unconfirmed)`
    );
  }
  if (shelterLines.length > 1) {
    sections.push(shelterLines.join("\n"));
  }

  const distLines = ["**Distance and ETA**"];
  if (distanceText) distLines.push(`• ${distanceText}`);
  if (etaText) distLines.push(`• ETA: ${etaText}`);
  if (distLines.length > 1) {
    sections.push(distLines.join("\n"));
  }

  const cleanWarnings = (Array.isArray(warningNotes) ? warningNotes : []).filter(
    (w) => typeof w === "string" && w.trim() !== ""
  );
  if (cleanWarnings.length > 0) {
    sections.push(["**Warning**", ...cleanWarnings.map((w) => `• ${w}`)].join("\n"));
  }

  if (typeof nextActionText === "string" && nextActionText.trim() !== "") {
    sections.push(`**Next step**\n• ${nextActionText.trim()}`);
  }

  return sections.join("\n");
}

function isGpsInsideDistrict(position, districtName, censusDistricts = []) {
  if (!position || !districtName) return false;
  const dist = censusDistricts.find(
    (d) => String(d?.name || "").toLowerCase() === districtName.toLowerCase()
  );
  if (!dist?.geometry) return false;
  return pointInGeometry(position.longitude, position.latitude, dist.geometry);
}

export async function planAssistantResponse({
  message = "",
  position = null,
  excludedShelterIds = [],
  weatherEntry = null,
  censusData = null,
  sheltersGeoJson = null,
  routeFetcher = fetchOsrmRoadRoute,
  osrmBaseUrl = DEFAULT_OSRM_BASE_URL,
  routingTimeoutMs = DEFAULT_ROUTING_TIMEOUT_MS,
  nowMs = Date.now(),
  onProgress = null,
} = {}) {
  const steps = [];
  const progressSteps = [];
  const warnings = [];
  const replyParts = [];

  const emitStep = (id, label, status, reason = null) => {
    const entry = { id, label, status, reason };
    const existingIdx = progressSteps.findIndex((s) => s.id === id);
    if (existingIdx >= 0) {
      progressSteps[existingIdx] = entry;
    } else {
      progressSteps.push(entry);
    }
    if (typeof onProgress === "function") {
      onProgress(entry);
    }
  };

  const censusDistricts = Array.isArray(censusData?.districts) ? censusData.districts : [];
  const shelters = normalizeSheltersList(sheltersGeoJson);
  const shelterDistricts = [...new Set(shelters.map((s) => s.district).filter(Boolean))];
  const placeDictionary = buildPlaceDictionary({ censusDistricts, shelterDistricts });

  // Step 1: Parse message using Phase 1 parser
  steps.push("Understanding message");
  const parsed = parseUserMessage(message, { placeDictionary });

  const hasValidGps =
    Boolean(position) &&
    isFiniteNumber(position.latitude) &&
    isFiniteNumber(position.longitude);

  const emergencyPrefix = parsed.intent === INTENTS.EMERGENCY;
  const hasSpecialNeeds = parsed.specialNeeds.length > 0;

  if (emergencyPrefix) {
    replyParts.push("Call 112 now.");
    warnings.push("Emergency detected: call 112 immediately for rescue assistance.");
  }

  if (hasSpecialNeeds) {
    const needsMsg = `Because you mentioned special needs (${parsed.specialNeeds.join(", ")}), arrange a vehicle and call 112 for assisted evacuation.`;
    warnings.push(needsMsg);
  }

  const baseResponse = (overrides = {}) => ({
    reply: replyParts.filter(Boolean).join("\n"),
    steps,
    progressSteps,
    warnings,
    intent: parsed.intent,
    urgency: parsed.urgency,
    specialNeeds: parsed.specialNeeds,
    place: parsed.place,
    chosenShelter: null,
    backupShelter: null,
    alternativeShelters: [],
    route: null,
    hazardStatus: "unavailable",
    hazardDataTimestamp: weatherEntry?.fetchedAt ?? null,
    needsClarification: false,
    ...overrides,
  });

  // R2: Empty or greeting
  if (parsed.intent === INTENTS.GREETING) {
    replyParts.push(
      "I am AlertX AI. I can help you find flood or cyclone shelters in Andhra Pradesh, check live hazard zones, and get a road route. Tell me your district/town or allow location access."
    );
    if (hasSpecialNeeds) {
      replyParts.push(warnings[warnings.length - 1]);
    }
    return baseResponse();
  }

  // R3: Unrelated
  if (parsed.intent === INTENTS.UNRELATED) {
    replyParts.push(
      "I only help with flood and cyclone shelters and road routes in Andhra Pradesh."
    );
    return baseResponse();
  }

  // R4: Unsupported disaster (fire / earthquake)
  if (parsed.intent === INTENTS.UNSUPPORTED_DISASTER) {
    replyParts.push(
      "Call 112 now. Fire and earthquake response are not supported by AlertX AI — this prototype only covers floods and cyclones in Andhra Pradesh."
    );
    warnings.push("Unsupported disaster type: call 112 immediately.");
    return baseResponse();
  }

  // Step: Finding your location...
  emitStep("location", "Finding your location...", "running");

  // R8: Multiple places matched -> ask user to choose
  if (parsed.matchedPlaces.length > 1) {
    emitStep("location", "Finding your location...", "warning", "Multiple places matched");
    replyParts.push(
      `You mentioned multiple places (${parsed.matchedPlaces.join(", ")}). Please tell me which one you are in, or share your GPS location.`
    );
    if (hasSpecialNeeds) replyParts.push(warnings[warnings.length - 1]);
    return baseResponse({ needsClarification: true });
  }

  // R5 / R6 / R7: Resolve exact origin coordinates without guessing.
  let origin = null;
  if (parsed.place) {
    if (hasValidGps && isGpsInsideDistrict(position, parsed.place, censusDistricts)) {
      origin = { latitude: position.latitude, longitude: position.longitude };
      steps.push(`Using GPS location inside ${parsed.place}`);
    } else {
      emitStep("location", "Finding your location...", "warning", "Need a town or GPS point");
      replyParts.push(
        `You mentioned ${parsed.place}. Please share your exact town/village or enable GPS location so I can check nearby hazards and road routes without guessing.`
      );
      if (hasSpecialNeeds) replyParts.push(warnings[warnings.length - 1]);
      return baseResponse({ needsClarification: true });
    }
  } else if (hasValidGps) {
    origin = { latitude: position.latitude, longitude: position.longitude };
    steps.push("Using GPS location");
  } else {
    emitStep("location", "Finding your location...", "warning", "Location not provided");
    replyParts.push(
      "Please tell me your district or nearby town, or turn on GPS location so I can find the nearest shelter."
    );
    if (hasSpecialNeeds) replyParts.push(warnings[warnings.length - 1]);
    return baseResponse({ needsClarification: true });
  }

  // R9: Outside Andhra Pradesh check
  if (!isWithinAndhraPradesh(origin.latitude, origin.longitude)) {
    emitStep("location", "Finding your location...", "warning", "Outside Andhra Pradesh");
    replyParts.push(
      "This prototype covers Andhra Pradesh only. Your location appears to be outside Andhra Pradesh."
    );
    warnings.push("Location is outside Andhra Pradesh coverage area.");
    if (hasSpecialNeeds) replyParts.push(warnings[warnings.length - 1]);
    return baseResponse();
  }

  emitStep("location", "Finding your location...", "done");

  // R10 / R11: Check live hazards using existing HazardAgent
  steps.push("Checking hazards");
  emitStep("hazards", "Checking hazard zones...", "running");
  const hazardOutput = runHazardAgent({ weatherEntry, censusData });
  const freshness = evaluateHazardFreshness(weatherEntry, hazardOutput, nowMs);

  if (freshness.status === "unavailable") {
    emitStep("hazards", "Checking hazard zones...", "warning", "Weather data unavailable");
    warnings.push(
      "Hazard status is unknown because live weather data is unavailable. Do not assume any area is safe."
    );
  } else if (freshness.ageWarning) {
    emitStep("hazards", "Checking hazard zones...", "warning", "Weather data is old");
    warnings.push(freshness.ageWarning);
  } else {
    emitStep("hazards", "Checking hazard zones...", "done");
  }

  const redFeatures = extractZoneFeatures(hazardOutput, "RED");
  const orangeFeatures = extractZoneFeatures(hazardOutput, "ORANGE");

  const originInRed = pointInAnyFeature(origin.latitude, origin.longitude, redFeatures);
  const originInOrange = pointInAnyFeature(origin.latitude, origin.longitude, orangeFeatures);
  if (originInRed) {
    warnings.push("Your current area is inside a RED hazard zone — call 112 if you cannot evacuate safely.");
  } else if (originInOrange) {
    warnings.push("Your current area is inside an ORANGE alert zone — prepare to evacuate carefully.");
  }

  // Filter shelters: exclude already-shown IDs (R20) and shelters inside RED zones (R12)
  steps.push("Finding nearby shelters");
  emitStep("shelters", "Screening shelters against hazard zones...", "running");
  const excludedSet = new Set(
    (Array.isArray(excludedShelterIds) ? excludedShelterIds : [])
      .filter((id) => typeof id === "string" && id.trim() !== "")
      .map((id) => id.trim().toLowerCase())
  );

  // In emergency replies, restrict recommendations strictly to the real OpenStreetMap shelters.
  let emergencySampleSkipped = 0;
  let eligibleShelters = shelters;
  if (emergencyPrefix) {
    eligibleShelters = shelters.filter((s) => !s.isSample);
    emergencySampleSkipped = shelters.length - eligibleShelters.length;
    if (emergencySampleSkipped > 0) {
      steps.push("Restricted emergency options to OpenStreetMap shelters");
    }
  }

  let excludedRedCount = 0;
  const candidates = [];
  for (const shelter of eligibleShelters) {
    const idKey = shelter.id ? shelter.id.toLowerCase() : null;
    if (idKey && excludedSet.has(idKey)) continue;

    if (pointInAnyFeature(shelter.latitude, shelter.longitude, redFeatures)) {
      excludedRedCount += 1;
      continue;
    }

    const straightLineKm = Number(
      haversineKm(
        origin.latitude,
        origin.longitude,
        shelter.latitude,
        shelter.longitude
      ).toFixed(2)
    );
    const inOrangeZone = pointInAnyFeature(
      shelter.latitude,
      shelter.longitude,
      orangeFeatures
    );

    candidates.push({
      ...shelter,
      straightLineKm,
      inOrangeZone,
    });
  }

  if (excludedRedCount > 0) {
    warnings.push(`Excluded ${excludedRedCount} shelter(s) located inside a RED hazard zone.`);
  }

  // R13: Prefer clear (non-ORANGE) shelters ahead of ORANGE-zone shelters, then nearest distance.
  candidates.sort((a, b) => {
    if (a.inOrangeZone !== b.inOrangeZone) return a.inOrangeZone ? 1 : -1;
    return a.straightLineKm - b.straightLineKm;
  });

  if (candidates.length === 0) {
    emitStep(
      "shelters",
      "Screening shelters against hazard zones...",
      "warning",
      "No shelters outside RED zones"
    );
    replyParts.push(
      parsed.intent === INTENTS.ANOTHER_SHELTER
        ? "No other suitable shelters remain outside RED hazard zones."
        : "No suitable shelters are available outside RED hazard zones. Call 112 for assistance."
    );
    if (freshness.status === "unavailable") {
      replyParts.push("Hazard status is unknown (live weather data unavailable).");
    }
    if (hasSpecialNeeds) replyParts.push(warnings[warnings.length - 1]);
    return baseResponse({
      hazardStatus: freshness.status,
      hazardDataTimestamp: freshness.fetchedAt,
    });
  }

  emitStep("shelters", "Screening shelters against hazard zones...", "done");

  // R14, R15, R16, R17, R18: Route the 3 nearest first; if none work, try remaining shelters.
  steps.push("Finding road route");
  emitStep("routes", "Comparing road routes to shelters...", "running");
  const validClearRoutes = [];
  const validOrangeRoutes = [];
  let fetchedRoutesCount = 0;
  let redRejectedCount = 0;
  let routingFailures = 0;

  const evaluateBatch = async (batch) => {
    for (const candidate of batch) {
      let osrmRoutes;
      try {
        osrmRoutes = await routeFetcher({
          origin,
          destination: candidate,
          osrmBaseUrl,
          timeoutMs: routingTimeoutMs,
        });
      } catch {
        routingFailures += 1;
        warnings.push(`Routing failed or timed out for ${candidate.name}; trying next shelter.`);
        continue;
      }

      if (!Array.isArray(osrmRoutes) || osrmRoutes.length === 0) {
        routingFailures += 1;
        continue;
      }

      fetchedRoutesCount += osrmRoutes.length;
      const evaluated = osrmRoutes.map((r) => {
        const redCrossings = countPathCrossings(r.geometry, redFeatures);
        const orangeCrossings = countPathCrossings(r.geometry, orangeFeatures);
        return {
          ...r,
          redCrossings,
          orangeCrossings,
        };
      });

      const nonRed = evaluated.filter((r) => r.redCrossings === 0);
      if (nonRed.length === 0) {
        redRejectedCount += 1;
        continue;
      }

      // Prefer a route with zero orange crossings, then shortest distance.
      nonRed.sort((a, b) => {
        const aOrange = a.orangeCrossings > 0 || candidate.inOrangeZone ? 1 : 0;
        const bOrange = b.orangeCrossings > 0 || candidate.inOrangeZone ? 1 : 0;
        if (aOrange !== bOrange) return aOrange - bOrange;
        return a.distanceKm - b.distanceKm;
      });

      const best = nonRed[0];
      const crossesOrange = best.orangeCrossings > 0 || candidate.inOrangeZone;
      const entry = {
        shelter: {
          ...candidate,
          distanceKm: best.distanceKm,
          etaMinutes: best.etaMinutes,
          statusLabel: "Status unconfirmed",
        },
        route: {
          mode: "road",
          provider: "osrm",
          approximate: false,
          label: "Road route (OSRM)",
          geometry: best.geometry,
          distanceKm: best.distanceKm,
          etaMinutes: best.etaMinutes,
          avoidsRedZones: true,
          crossesOrangeZone: crossesOrange,
          warning: crossesOrange
            ? "Route or shelter is in an ORANGE alert zone — proceed with caution."
            : null,
        },
      };

      if (crossesOrange) {
        validOrangeRoutes.push(entry);
      } else {
        validClearRoutes.push(entry);
      }
    }
  };

  // Phase 2 #5: Try the 3 nearest first.
  const firstBatch = candidates.slice(0, INITIAL_ROUTE_BATCH);
  await evaluateBatch(firstBatch);

  // Phase 2 #6: If none of the 3 worked, try the remaining shelters.
  if (validClearRoutes.length === 0 && validOrangeRoutes.length === 0 && candidates.length > INITIAL_ROUTE_BATCH) {
    steps.push("Trying additional shelters");
    await evaluateBatch(candidates.slice(INITIAL_ROUTE_BATCH));
  }

  validClearRoutes.sort((a, b) => a.route.distanceKm - b.route.distanceKm);
  validOrangeRoutes.sort((a, b) => a.route.distanceKm - b.route.distanceKm);

  const ranked = [...validClearRoutes, ...validOrangeRoutes];

  // R18: Every fetched route crossed a RED zone.
  if (ranked.length === 0 && fetchedRoutesCount > 0 && redRejectedCount > 0) {
    emitStep("routes", "Comparing road routes to shelters...", "warning", "All routes cross a RED zone");
    replyParts.push(
      "No suitable route was found because every available road route crosses a RED hazard zone. Call 112 now."
    );
    warnings.push("All available road routes cross a RED hazard zone.");
    if (hasSpecialNeeds) replyParts.push(warnings[warnings.length - 1]);
    return baseResponse({
      hazardStatus: freshness.status,
      hazardDataTimestamp: freshness.fetchedAt,
    });
  }

  // R17: No route could be fetched at all -> straight-line fallback clearly labelled "not a road route"
  if (ranked.length === 0) {
    emitStep(
      "routes",
      "Comparing road routes to shelters...",
      "warning",
      "Routing unavailable — straight-line fallback"
    );
    const sortedFallback = [...candidates].sort((a, b) => a.straightLineKm - b.straightLineKm);
    const chosen = {
      ...sortedFallback[0],
      distanceKm: sortedFallback[0].straightLineKm,
      etaMinutes: null,
      statusLabel: "Status unconfirmed",
    };
    const backup = sortedFallback[1]
      ? {
          ...sortedFallback[1],
          distanceKm: sortedFallback[1].straightLineKm,
          etaMinutes: null,
          statusLabel: "Status unconfirmed",
        }
      : null;

    if (routingFailures > 0 || fetchedRoutesCount === 0) {
      warnings.push("Road routing unavailable — showing straight-line distance (not a road route).");
    }
    if (chosen.straightLineKm > FAR_SHELTER_KM) {
      warnings.push(`Nearest shelter is far (${chosen.straightLineKm} km straight-line).`);
    }
    if (chosen.inOrangeZone) {
      warnings.push("Nearest shelter is in an ORANGE alert zone — proceed with caution.");
    }

    const warningNotes = ["Road routing unavailable — not a road route."];
    if (freshness.status === "unavailable") {
      warningNotes.push("Hazard status is unknown (live weather unavailable; never assume the area is safe).");
    } else if (freshness.ageWarning) {
      warningNotes.push(freshness.ageWarning);
    }
    if (chosen.inOrangeZone) {
      warningNotes.push("Shelter is in an ORANGE alert zone.");
    }
    if (chosen.straightLineKm > FAR_SHELTER_KM) {
      warningNotes.push(`Shelter is far (${chosen.straightLineKm} km straight-line).`);
    }
    if (hasSpecialNeeds) {
      const needsNote = warnings.find((w) => w.startsWith("Because you mentioned"));
      if (needsNote) warningNotes.push(needsNote);
    }

    const nextAction = emergencyPrefix
      ? "Wait for 112 rescue guidance before moving."
      : hasSpecialNeeds
        ? "Arrange a vehicle and call 112 before leaving."
        : "Check road conditions and call 112 if unsafe.";

    const bulletReply = buildBulletReply({
      prefixLine: emergencyPrefix ? "Call 112 now." : null,
      shelter: chosen,
      distanceText: `${chosen.straightLineKm} km straight-line (not a road route)`,
      etaText: null,
      warningNotes,
      nextActionText: nextAction,
    });

    replyParts.length = 0;
    replyParts.push(bulletReply);

    return baseResponse({
      chosenShelter: chosen,
      backupShelter: backup,
      alternativeShelters: sortedFallback.slice(1, 4).map((s) => ({
        ...s,
        distanceKm: s.straightLineKm,
        statusLabel: "Status unconfirmed",
      })),
      route: {
        mode: "straight-line",
        provider: "haversine",
        approximate: true,
        label: "not a road route",
        geometry: [
          [origin.latitude, origin.longitude],
          [chosen.latitude, chosen.longitude],
        ],
        distanceKm: chosen.straightLineKm,
        etaMinutes: null,
        avoidsRedZones: true,
        warning: "Straight-line fallback — not a road route.",
      },
      hazardStatus: freshness.status,
      hazardDataTimestamp: freshness.fetchedAt,
    });
  }

  // Valid road route found!
  emitStep("routes", "Comparing road routes to shelters...", "done");
  const best = ranked[0];
  const backup = ranked[1]?.shelter ?? null;

  if (best.route.crossesOrangeZone) {
    warnings.push("Chosen shelter or route passes through an ORANGE alert zone — proceed with caution.");
  }
  if (best.route.distanceKm > FAR_SHELTER_KM) {
    warnings.push(`Chosen shelter is far (${best.route.distanceKm} km by road).`);
  }

  const etaText = best.route.etaMinutes !== null ? `~${best.route.etaMinutes} min` : null;
  const warningNotes = [];
  if (freshness.status === "unavailable") {
    warningNotes.push("Hazard status is unknown (live weather unavailable; never assume the area is safe).");
  } else if (freshness.ageWarning) {
    warningNotes.push(freshness.ageWarning);
  }
  if (best.route.crossesOrangeZone) {
    warningNotes.push("Route or shelter is in an ORANGE alert zone.");
  }
  if (best.route.distanceKm > FAR_SHELTER_KM) {
    warningNotes.push(`Shelter is far (${best.route.distanceKm} km by road).`);
  }
  if (hasSpecialNeeds) {
    const needsNote = warnings.find((w) => w.startsWith("Because you mentioned"));
    if (needsNote) warningNotes.push(needsNote);
  }

  const nextAction = emergencyPrefix
    ? "Follow 112 rescue instructions; move carefully only if safe."
    : hasSpecialNeeds
      ? "Arrange a vehicle and call 112 for assisted evacuation."
      : best.route.crossesOrangeZone
        ? "Proceed cautiously along the highlighted road route; confirm shelter status locally."
        : "Follow the highlighted road route and confirm shelter status locally.";

  const bulletReply = buildBulletReply({
    prefixLine: emergencyPrefix ? "Call 112 now." : null,
    shelter: best.shelter,
    distanceText: `${best.route.distanceKm} km by road`,
    etaText,
    warningNotes,
    nextActionText: nextAction,
    backupShelter: backup,
  });

  replyParts.length = 0;
  replyParts.push(bulletReply);

  steps.push("Ready");

  return baseResponse({
    chosenShelter: best.shelter,
    backupShelter: backup,
    alternativeShelters: ranked.slice(1, 4).map((item) => item.shelter),
    route: best.route,
    hazardStatus: freshness.status,
    hazardDataTimestamp: freshness.fetchedAt,
  });
}
