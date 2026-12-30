// Phase 2: Rule-based AlertX AI decision & route planning service.
// No LLM, no API keys, zero invented hazards/distances/routes/capacities.
// Reuses assistantParser (Phase 1), hazardAgent, capacityEngine (haversineKm),
// and live OSRM road routing with an 8-second timeout.

import {
  INTENTS,
  buildPlaceDictionary,
  parseUserMessage,
} from "./assistantParser.js";
import {
  ACTION_IDS,
  runOptionalLocalClassifier,
  validateActionList,
} from "./assistantActionRegistry.js";
import { createLocalClassifierHook } from "../ml/localIntentClassifier.js";
import { runHazardAgent } from "../agents/hazardAgent.js";
import { haversineKm } from "../engine/capacityEngine.js";

export function formatIstTimestamp(isoString) {
  if (!isoString) return "Unavailable";
  const parsed = new Date(isoString);
  if (Number.isNaN(parsed.getTime())) return String(isoString);
  try {
    const formatted = new Intl.DateTimeFormat("en-IN", {
      timeZone: "Asia/Kolkata",
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    }).format(parsed);
    return `${formatted} IST`;
  } catch {
    return `${isoString}`;
  }
}

export const ROUTE_FLOOD_WARNING =
  "Routes may not reflect floods, waterlogging, or blocked roads. Confirm conditions locally.";
export const GREEN_SAFETY_CAVEAT =
  "GREEN does not guarantee safety — conditions can change quickly. Follow official IMD/APSDMA alerts.";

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
    return {
      status: "unavailable",
      fetchedAt,
      fetchedAtIst: formatIstTimestamp(fetchedAt),
      ageWarning: null,
    };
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
      fetchedAtIst: formatIstTimestamp(fetchedAt),
      ageWarning: `Hazard data is old (last updated: ${formatIstTimestamp(fetchedAt)}).`,
    };
  }
  return {
    status: "ok",
    fetchedAt,
    fetchedAtIst: formatIstTimestamp(fetchedAt),
    ageWarning: null,
  };
}

function formatShelterNameWithTags(shelter) {
  const addrParts = [shelter.village, shelter.mandal, shelter.district].filter(Boolean);
  const addr = addrParts.length > 0 ? ` (${addrParts.join(", ")})` : "";
  const verTag = shelter.verificationStatus === "verified" ? "Verified" : "Unverified";
  const sampleTag = shelter.isSample ? ` — ${SAMPLE_SHELTER_LABEL}` : "";
  return `${shelter.name}${addr}${sampleTag} — ${verTag}, Status unconfirmed`;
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
    const backupSample = backupShelter.isSample ? ` — ${SAMPLE_SHELTER_LABEL}` : "";
    shelterLines.push(
      `• Backup: ${backupShelter.name}${backupSample} (${backupShelter.distanceKm} km, Status unconfirmed)`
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

const NDMA_SAFETY_GUIDES = Object.freeze({
  before_flood: {
    title: "Before a flood (NDMA guidance)",
    points: [
      "Keep important documents, medicines, and valuables in a waterproof bag on higher ground.",
      "Keep an emergency kit ready with water, dry food, torch, spare batteries, and phone charger.",
      "Identify your nearest relief shelter and evacuation route early.",
      "Turn off electricity and gas mains before water enters if advised by authorities.",
    ],
  },
  during_cyclone: {
    title: "During a cyclone (NDMA guidance)",
    points: [
      "Stay indoors away from windows and glass doors; switch off electrical mains if power fluctuates.",
      "Do not step outside during the calm eye of the cyclone — strong winds can return suddenly.",
      "Listen to official IMD/APSDMA alerts and keep your phone charged.",
      "Evacuate promptly if ordered, and call 112 if stranded or in danger.",
    ],
  },
  after_flood: {
    title: "After a flood (NDMA guidance)",
    points: [
      "Do not walk or drive through floodwater; watch for downed power lines and open drains.",
      "Drink only boiled, chlorinated, or bottled water; discard food touched by floodwater.",
      "Stay clear of damaged buildings and check carefully for snakes or hazards.",
      "Wait for official clearance before returning home, and call 112 or 108 if injured.",
    ],
  },
  during_flood: {
    title: "During a flood (NDMA guidance)",
    points: [
      "Move immediately to higher ground or a designated shelter when water rises.",
      "Avoid walking, swimming, or driving through moving floodwater.",
      "Disconnect electrical appliances and keep away from wet wires or poles.",
      "Call 112 if trapped or needing rescue.",
    ],
  },
  before_cyclone: {
    title: "Before a cyclone (NDMA guidance)",
    points: [
      "Follow official IMD/APSDMA warnings and identify your nearest cyclone shelter.",
      "Secure loose objects outside, clear drains, and charge phones and power banks.",
      "Pack water, dry food, medicines, torch, and ID documents in a waterproof bag.",
      "Evacuate early if authorities issue a warning for your area.",
    ],
  },
  after_cyclone: {
    title: "After a cyclone (NDMA guidance)",
    points: [
      "Stay away from fallen power lines, broken trees, and damaged structures.",
      "Drink boiled or bottled water and follow local health advisories.",
      "Watch for flooding and debris before travelling on roads.",
      "Call 112 for rescue or 108 for medical emergencies.",
    ],
  },
});

function formatElevationM(val) {
  if (!isFiniteNumber(val)) return "Unavailable";
  const rounded = Number.isInteger(val) ? val : Number(val.toFixed(1));
  return `${Object.is(rounded, -0) ? 0 : rounded} m`;
}

export async function planAssistantResponse({
  message = "",
  command = null,
  position = null,
  excludedShelterIds = [],
  lastShelterId = null,
  lastPlace = null,
  weatherEntry = null,
  censusData = null,
  sheltersGeoJson = null,
  routeFetcher = fetchOsrmRoadRoute,
  osrmBaseUrl = DEFAULT_OSRM_BASE_URL,
  routingTimeoutMs = DEFAULT_ROUTING_TIMEOUT_MS,
  nowMs = Date.now(),
  onProgress = null,
  localClassifier = null,
  enableLocalClassifier = process.env.ENABLE_LOCAL_CLASSIFIER === "true",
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
  const parsed = parseUserMessage(message, { placeDictionary, command });

  const hasValidGps =
    Boolean(position) &&
    isFiniteNumber(position.latitude) &&
    isFiniteNumber(position.longitude);

  const emergencyPrefix = parsed.intent === INTENTS.EMERGENCY;
  const emergencyHeader = parsed.needsAmbulance
    ? "Call 112 now. For an ambulance, call 108."
    : "Call 112 now.";
  const hasSpecialNeeds = parsed.specialNeeds.length > 0;

  if (emergencyPrefix) {
    replyParts.push(emergencyHeader);
    warnings.push(
      parsed.needsAmbulance
        ? "Medical emergency detected: call 112 now, and 108 for an ambulance."
        : "Emergency detected: call 112 immediately for rescue assistance."
    );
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
    language: parsed.language || "en",
    urgency: parsed.urgency,
    specialNeeds: parsed.specialNeeds,
    place: parsed.place,
    chosenShelter: null,
    listedShelters: [],
    backupShelter: null,
    alternativeShelters: [],
    route: null,
    hazardStatus: "unavailable",
    hazardDataTimestamp: weatherEntry?.fetchedAt ?? null,
    hazardDataTimestampIst: formatIstTimestamp(weatherEntry?.fetchedAt ?? null),
    proposedActions: validateActionList(parsed.proposedActions || []),
    needsClarification: false,
    showMenu: false,
    ...overrides,
  });

  // R2: Empty or greeting
  if (parsed.intent === INTENTS.GREETING) {
    replyParts.push(
      "Hi, I'm AlertX AI. I can help you find a shelter and check hazards. In any emergency, call 112. Which town are you in?"
    );
    if (hasSpecialNeeds) {
      replyParts.push(warnings[warnings.length - 1]);
    }
    return baseResponse();
  }

  if (parsed.intent === INTENTS.THANKS) {
    replyParts.push(
      "You're welcome. Call 112 anytime if you need emergency help. Is there anything else I can check?"
    );
    return baseResponse();
  }

  if (parsed.intent === INTENTS.BYE) {
    replyParts.push("Take care. Follow official alerts. Call 112 if danger arises.");
    return baseResponse();
  }

  // Non-emergency medical / symptom questions: never diagnose or guess.
  if (parsed.intent === INTENTS.MEDICAL_NO_DIAGNOSE) {
    replyParts.push(
      [
        "I cannot diagnose symptoms or give medical advice.",
        "If this feels serious or gets worse, call 112 or 108 now.",
        "Are you with someone who can help you right now?",
      ].join("\n")
    );
    warnings.push("For medical concerns, contact emergency services (112 / 108) or a doctor.");
    return baseResponse();
  }

  // Rule 7: What to carry
  if (parsed.intent === INTENTS.PREP_KIT) {
    replyParts.push(
      [
        "**What to carry**",
        "• Water (drinking water for 2–3 days)",
        "• Food (dry, non-perishable food)",
        "• Medicines and basic first-aid items",
        "• Phone and charger / power bank",
        "• Torch with spare batteries",
        "• ID documents (in a waterproof pouch)",
      ].join("\n")
    );
    if (hasSpecialNeeds) {
      replyParts.push(warnings[warnings.length - 1]);
    }
    return baseResponse();
  }

  // Rule 8: Official NDMA safety guidance
  if (parsed.intent === INTENTS.SAFETY_GUIDE) {
    const guide =
      NDMA_SAFETY_GUIDES[parsed.safetyTopic] || NDMA_SAFETY_GUIDES.before_flood;
    replyParts.push(
      [`**${guide.title}**`, ...guide.points.map((pt) => `• ${pt}`)].join("\n")
    );
    if (hasSpecialNeeds) {
      replyParts.push(warnings[warnings.length - 1]);
    }
    return baseResponse();
  }

  // Capabilities ("What can you do?")
  if (parsed.intent === INTENTS.CAPABILITIES) {
    replyParts.push(
      [
        "**What I can do**",
        "• Find nearest shelter — checks live hazard zones and finds a road route.",
        "• Another shelter — skips previously shown shelters and finds the next valid one.",
        "• Show route — draws the route to the last recommended shelter (or finds the nearest first).",
        "• Check hazard here — shows the hazard zone and last updated time.",
        "• Emergency help — shows \"Call 112 now\" right away, even offline.",
      ].join("\n")
    );
    if (hasSpecialNeeds) {
      replyParts.push(warnings[warnings.length - 1]);
    }
    return baseResponse();
  }

  // Rule 11: Unclear message -> optional local classifier hook ONLY when explicitly enabled
  // (OFF by default: ENABLE_LOCAL_CLASSIFIER must be "true"). Emergency rules already ran first.
  // Never logs or stores user messages. Always offers Call 112 when unsure/unrelated.
  if (parsed.intent === INTENTS.UNRELATED) {
    if (enableLocalClassifier) {
      const hookFn =
        typeof localClassifier === "function"
          ? localClassifier
          : createLocalClassifierHook();
      const ml = await runOptionalLocalClassifier({
        message,
        language: parsed.language || "en",
        localClassifier: hookFn,
      });
      if (ml.action) {
        replyParts.push(
          "I think you are looking for this option — tap below to open it, or call 112 if you are in danger."
        );
        return baseResponse({
          showMenu: true,
          proposedActions: validateActionList([
            ml.action,
            { id: ACTION_IDS.CALL_EMERGENCY, params: { number: "112" } },
          ]),
        });
      }
    }
    const lang = parsed.language || "en";
    const unsureByLang = {
      en: "I am not sure how to help with that, and I will not guess. If anyone is in danger, call 112. Would you like to pick an option from the Menu?",
      te: "దీనికి ఎలా సహాయం చేయాలో నాకు ఖచ్చితంగా తెలియదు, నేను ఊహించను. ఎవరైనా ప్రమాదంలో ఉంటే, 112 కి కాల్ చేయండి. మెనూ నుండి ఒక ఎంపికను ఎంచుకుంటారా?",
      hi: "मुझे पक्का नहीं पता कि इसमें कैसे मदद करूं, और मैं अंदाजा नहीं लगाऊंगा। अगर कोई खतरे में है, तो 112 पर कॉल करें। क्या आप मेनू से कोई विकल्प चुनना चाहेंगे?",
    };
    replyParts.push(unsureByLang[lang] || unsureByLang.en);
    return baseResponse({
      showMenu: true,
      proposedActions: validateActionList([
        { id: ACTION_IDS.CALL_EMERGENCY, params: { number: "112" } },
      ]),
    });
  }

  // R4: Unsupported disaster (fire / earthquake / other non-flood/cyclone disasters).
  // Show Call 112, state ALERTX only covers cyclones and floods, and NEVER suggest cyclone shelters.
  if (parsed.intent === INTENTS.UNSUPPORTED_DISASTER) {
    replyParts.push(
      "Call 112 now. ALERTX only covers cyclones and floods in Andhra Pradesh, so I will not suggest cyclone shelters for this. Move to a safe spot if you can. Are you in immediate danger?"
    );
    warnings.push("Unsupported disaster type: call 112 immediately.");
    return baseResponse({
      chosenShelter: null,
      listedShelters: [],
      proposedActions: validateActionList([
        { id: ACTION_IDS.CALL_EMERGENCY, params: { number: "112" } },
      ]),
    });
  }

  // Direct UI control intents (handled cleanly without demanding GPS).
  if (parsed.intent === INTENTS.SWITCH_MAP_TYPE && parsed.mapType) {
    const params = { mapType: parsed.mapType };
    if (parsed.mapType === "windy" && hasValidGps) {
      params.lat = Number(position.latitude.toFixed(2));
      params.lon = Number(position.longitude.toFixed(2));
      params.zoom = 8;
      params.overlay = "wind";
      params.marker = true;
    }
    const label =
      parsed.mapType === "windy"
        ? "Windy (wind layer)"
        : parsed.mapType === "satellite"
          ? "Satellite"
          : "Standard";
    replyParts.push(
      parsed.mapType === "windy"
        ? `Switching map to ${label}. Windy uses an embedded map, so only center, zoom, wind overlay, and pin are controlled via URL.`
        : `Switching map to ${label} view.`
    );
    return baseResponse({
      proposedActions: validateActionList([{ id: ACTION_IDS.SWITCH_MAP_TYPE, params }]),
    });
  }

  if (parsed.intent === INTENTS.SHOW_ALERTS) {
    replyParts.push(
      parsed.place
        ? `Here are official alerts for ${parsed.place}. Tap below to open the Alerts panel.`
        : "Tap below to open the Alerts panel for active weather and IMD/APSDMA warnings."
    );
    return baseResponse({
      proposedActions: validateActionList([
        {
          id: ACTION_IDS.SHOW_ALERTS,
          params: parsed.place ? { district: parsed.place } : {},
        },
      ]),
    });
  }

  if (parsed.intent === INTENTS.OPEN_HISTORY) {
    replyParts.push(
      "Chat history is available for signed-in users. Tap History at the top of the chat panel."
    );
    return baseResponse({
      proposedActions: validateActionList([{ id: ACTION_IDS.OPEN_HISTORY, params: {} }]),
    });
  }

  if (parsed.intent === INTENTS.SHARE_LOCATION) {
    replyParts.push(
      "I can help you share your location. Nothing is sent until you agree and pick an app."
    );
    return baseResponse({
      proposedActions: validateActionList([{ id: ACTION_IDS.SHARE_LOCATION, params: {} }]),
    });
  }

  if (parsed.intent === INTENTS.LOCATE_ON_MAP) {
    const locateParams = parsed.place
      ? { district: parsed.place }
      : hasValidGps
        ? { latitude: position.latitude, longitude: position.longitude, useGps: true }
        : { useGps: true };
    replyParts.push(
      parsed.place
        ? `Tap Locate to center the map on ${parsed.place}.`
        : hasValidGps
          ? "Tap Locate to center the map on your location."
          : "Which town or district should I locate on the map?"
    );
    return baseResponse({
      needsClarification: !parsed.place && !hasValidGps,
      proposedActions: validateActionList([
        { id: ACTION_IDS.LOCATE_ON_MAP, params: locateParams },
        ...(parsed.place || hasValidGps
          ? [{ id: ACTION_IDS.OPEN_TELEMETRY, params: parsed.place ? { district: parsed.place } : { useGps: true } }]
          : []),
      ]),
    });
  }

  if (parsed.intent === INTENTS.OPEN_TELEMETRY && !hasValidGps) {
    replyParts.push(
      parsed.place
        ? `Tap Telemetry to view live weather readings for ${parsed.place}.`
        : "Allow location or name a town so I can show live telemetry."
    );
    return baseResponse({
      needsClarification: !parsed.place,
      proposedActions: validateActionList([
        {
          id: ACTION_IDS.OPEN_TELEMETRY,
          params: parsed.place ? { district: parsed.place } : { useGps: true },
        },
        ...(parsed.place ? [{ id: ACTION_IDS.LOCATE_ON_MAP, params: { district: parsed.place } }] : []),
      ]),
    });
  }

  // Live-data-only questions ("cyclone eppudu vastundi", "is the road flooded") work with or without GPS.
  if (parsed.intent === INTENTS.CHECK_HAZARD && (parsed.questionType === "cyclone_eta" || parsed.questionType === "road_flood")) {
    const hazardQ = runHazardAgent({ weatherEntry, censusData });
    const freshnessQ = evaluateHazardFreshness(weatherEntry, hazardQ, nowMs);
    const hasPoint = hasValidGps && isWithinAndhraPradesh(position.latitude, position.longitude);
    const qZone = hasPoint && freshnessQ.status !== "unavailable"
      ? pointInAnyFeature(position.latitude, position.longitude, extractZoneFeatures(hazardQ, "RED"))
        ? "RED"
        : pointInAnyFeature(position.latitude, position.longitude, extractZoneFeatures(hazardQ, "ORANGE"))
          ? "ORANGE"
          : pointInAnyFeature(position.latitude, position.longitude, extractZoneFeatures(hazardQ, "GREEN"))
            ? "GREEN"
            : "Unknown"
      : "Unknown";
    const sourceText = freshnessQ.status === "unavailable" ? "Unavailable" : "Open-Meteo";

    if (parsed.questionType === "cyclone_eta") {
      replyParts.push(
        [
          "**Cyclone arrival time**",
          "• Live cyclone arrival / landfall ETA is not available from this app's weather feed.",
          `• Current local zone: ${qZone} (Source: ${sourceText}, Updated: ${freshnessQ.fetchedAtIst})`,
          "**Warning**",
          "• Do not guess timing — follow official IMD / APSDMA bulletins.",
          ...(qZone === "GREEN" ? [`• ${GREEN_SAFETY_CAVEAT}`] : []),
          ...(freshnessQ.ageWarning ? [`• ${freshnessQ.ageWarning}`] : []),
        ].join("\n")
      );
    } else {
      replyParts.push(
        [
          "**Road flooding status**",
          "• Live road-flooding and blockage data is not available in ALERTX.",
          `• Current local zone: ${qZone} (Source: ${sourceText}, Updated: ${freshnessQ.fetchedAtIst})`,
          "**Warning**",
          "• Do not walk or drive through floodwater. Confirm road conditions locally.",
          ...(qZone === "GREEN" ? [`• ${GREEN_SAFETY_CAVEAT}`] : []),
          ...(freshnessQ.ageWarning ? [`• ${freshnessQ.ageWarning}`] : []),
        ].join("\n")
      );
    }

    return baseResponse({
      hazardZone: qZone,
      hazardStatus: freshnessQ.status,
      hazardDataTimestamp: freshnessQ.fetchedAt,
      hazardDataTimestampIst: freshnessQ.fetchedAtIst,
    });
  }

  // Step: Finding your location...
  emitStep("location", "Finding your location...", "running");

  // R8: Multiple places matched -> ask user to choose (one question)
  if (parsed.matchedPlaces.length > 1) {
    emitStep("location", "Finding your location...", "warning", "Multiple places matched");
    replyParts.push(
      `Multiple places matched: ${parsed.matchedPlaces.join(", ")}. Which one do you mean?`
    );
    if (hasSpecialNeeds) replyParts.push(warnings[warnings.length - 1]);
    return baseResponse({ needsClarification: true });
  }

  // Demo data: keep sample/illustrative shelters visible for non-urgent requests,
  // listed after real (unverified) shelters and clearly labelled.
  // In urgent flood/cyclone emergencies, never direct the user to a sample shelter.
  const availableShelters = emergencyPrefix
    ? shelters.filter((s) => !s.isSample)
    : shelters;

  // Phase 2 & 3: "route there" (follow-up) uses lastShelterId, or lastPlace if remembered, else asks.
  const hasValidLastPlace =
    Boolean(lastPlace) &&
    isFiniteNumber(lastPlace.latitude) &&
    isFiniteNumber(lastPlace.longitude);
  const isRouteThereFollowUp = /\broute\s+there\b/i.test(String(message || ""));
  if (
    parsed.intent === INTENTS.SHOW_ROUTE &&
    isRouteThereFollowUp &&
    !lastShelterId &&
    !parsed.place &&
    !hasValidLastPlace
  ) {
    emitStep("location", "Finding your location...", "warning", "No shelter selected");
    replyParts.push(
      "Which shelter or town would you like a route to? Tap a shelter first or tell me a town name."
    );
    if (hasSpecialNeeds) replyParts.push(warnings[warnings.length - 1]);
    return baseResponse({
      needsClarification: true,
      proposedActions: validateActionList([
        { id: ACTION_IDS.OPEN_SHELTERS_PANEL, params: {} },
      ]),
    });
  }

  // Phase 2: District-only shelter listing (no GPS required!).
  // Strictly lists ONLY that district's real (non-sample) shelters.
  const isDistrictShelterQuery =
    Boolean(parsed.place) &&
    (parsed.intent === INTENTS.FIND_SHELTER || parsed.intent === INTENTS.ANOTHER_SHELTER);
  const gpsInsideRequestedDistrict =
    Boolean(parsed.place) &&
    hasValidGps &&
    isGpsInsideDistrict(position, parsed.place, censusDistricts);

  if (isDistrictShelterQuery && !gpsInsideRequestedDistrict) {
    emitStep("location", "Finding your location...", "done");
    emitStep("hazards", "Checking hazard zones...", "running");
    const hazardOutputDist = runHazardAgent({ weatherEntry, censusData });
    const freshnessDist = evaluateHazardFreshness(weatherEntry, hazardOutputDist, nowMs);
    const distRedFeatures = extractZoneFeatures(hazardOutputDist, "RED");
    const distOrangeFeatures = extractZoneFeatures(hazardOutputDist, "ORANGE");
    const distGreenFeatures = extractZoneFeatures(hazardOutputDist, "GREEN");

    if (freshnessDist.status === "unavailable") {
      emitStep("hazards", "Checking hazard zones...", "warning", "Weather data unavailable");
    } else if (freshnessDist.ageWarning) {
      emitStep("hazards", "Checking hazard zones...", "warning", "Weather data is old");
    } else {
      emitStep("hazards", "Checking hazard zones...", "done");
    }

    const districtAll = shelters.filter(
      (s) => String(s.district || "").toLowerCase() === parsed.place.toLowerCase()
    );
    const districtPool = emergencyPrefix
      ? districtAll.filter((s) => !s.isSample)
      : districtAll;
    const districtSamplesExcluded = districtAll.length - districtPool.length;
    const districtExcludedRed = districtPool.filter((s) =>
      pointInAnyFeature(s.latitude, s.longitude, distRedFeatures)
    );
    const districtEligible = districtPool
      .filter((s) => !pointInAnyFeature(s.latitude, s.longitude, distRedFeatures))
      .sort((a, b) => (a.isSample === b.isSample ? 0 : a.isSample ? 1 : -1));
    const districtSampleCount = districtEligible.filter((s) => s.isSample).length;

    // Check district hazard zone summary if available.
    const distFeatures = Array.isArray(hazardOutputDist?.outputs?.zones?.districts?.features)
      ? hazardOutputDist.outputs.zones.districts.features
      : [];
    const distFeature = distFeatures.find(
      (f) => String(f?.properties?.district || "").toLowerCase() === parsed.place.toLowerCase()
    );
    const distZone =
      freshnessDist.status === "unavailable"
        ? "Unknown"
        : distFeature?.properties?.zone || "Unknown";

    const actions = [
      { id: ACTION_IDS.OPEN_SHELTERS_PANEL, params: { district: parsed.place } },
      { id: ACTION_IDS.CHECK_HAZARD, params: { district: parsed.place } },
    ];

    if (districtEligible.length === 0) {
      actions.unshift({ id: ACTION_IDS.CALL_EMERGENCY, params: { number: "112" } });
      const lines = [
        `**Shelters in ${parsed.place}**`,
        emergencyPrefix
          ? `• No real shelters are currently listed for ${parsed.place}.`
          : `• No shelters are currently listed for ${parsed.place}.`,
      ];
      if (districtSamplesExcluded > 0) {
        lines.push(
          `• ${districtSamplesExcluded} sample record(s) skipped because this is an urgent emergency.`
        );
      }
      if (districtExcludedRed.length > 0) {
        lines.push(`• ${districtExcludedRed.length} shelter(s) excluded inside a RED hazard zone.`);
      }
      lines.push(`• District hazard zone: ${distZone} (Updated: ${freshnessDist.fetchedAtIst})`);
      if (distZone === "GREEN") {
        lines.push(`• ${GREEN_SAFETY_CAVEAT}`);
      } else if (distZone === "Unknown") {
        lines.push("• Hazard data is unavailable. Do not assume the area is safe.");
      }
      lines.push("**Next step**", "• Call 112 for emergency assistance, or confirm official APSDMA shelters locally.");
      replyParts.push(lines.join("\n"));
      warnings.push(
        emergencyPrefix
          ? `No real shelters available for ${parsed.place}. Call 112 in an emergency.`
          : `No shelters available for ${parsed.place}. Call 112 in an emergency.`
      );
      return baseResponse({
        hazardZone: distZone,
        hazardStatus: distZone === "Unknown" ? "unavailable" : freshnessDist.status,
        hazardDataTimestamp: freshnessDist.fetchedAt,
        hazardDataTimestampIst: freshnessDist.fetchedAtIst,
        listedShelters: [],
        proposedActions: validateActionList(actions),
      });
    }

    const lines = [
      `**Shelters in ${parsed.place} (${districtEligible.length})**`,
      ...districtEligible.map((s) => {
        const inOrange = pointInAnyFeature(s.latitude, s.longitude, distOrangeFeatures);
        const inGreen = pointInAnyFeature(s.latitude, s.longitude, distGreenFeatures);
        const zNote = inOrange ? " [ORANGE zone]" : inGreen ? " [GREEN zone]" : "";
        return `• ${formatShelterNameWithTags(s)}${zNote}`;
      }),
    ];
    const distWarnings = [];
    if (districtSampleCount > 0) {
      distWarnings.push(
        `Demo data: ${districtSampleCount} shelter(s) labelled "${SAMPLE_SHELTER_LABEL}" are for demonstration only.`
      );
    }
    if (districtSamplesExcluded > 0) {
      distWarnings.push(
        `${districtSamplesExcluded} sample record(s) skipped because this is an urgent emergency.`
      );
    }
    if (districtExcludedRed.length > 0) {
      distWarnings.push(`${districtExcludedRed.length} shelter(s) excluded inside a RED hazard zone.`);
    }
    if (distZone === "GREEN") {
      distWarnings.push(GREEN_SAFETY_CAVEAT);
    } else if (distZone === "RED") {
      distWarnings.push("District is in a RED hazard zone — call 112 if unable to evacuate safely.");
      actions.unshift({ id: ACTION_IDS.CALL_EMERGENCY, params: { number: "112" } });
    } else if (distZone === "ORANGE") {
      distWarnings.push("District is in an ORANGE alert zone — prepare to evacuate carefully.");
    } else {
      distWarnings.push("Hazard status is unknown (weather data unavailable).");
    }
    if (freshnessDist.ageWarning) distWarnings.push(freshnessDist.ageWarning);

    lines.push(`• District hazard zone: ${distZone} (Updated: ${freshnessDist.fetchedAtIst})`);
    if (distWarnings.length > 0) {
      lines.push("**Warning**", ...distWarnings.map((w) => `• ${w}`));
      warnings.push(...distWarnings);
    }
    lines.push("**Next step**", "• Enable GPS or share your town for road distance and route.");

    replyParts.push(lines.join("\n"));
    actions.push({ id: ACTION_IDS.LOCATE_ON_MAP, params: { district: parsed.place } });

    return baseResponse({
      hazardZone: distZone,
      hazardStatus: distZone === "Unknown" ? "unavailable" : freshnessDist.status,
      hazardDataTimestamp: freshnessDist.fetchedAt,
      hazardDataTimestampIst: freshnessDist.fetchedAtIst,
      chosenShelter: { ...districtEligible[0], statusLabel: "Status unconfirmed" },
      listedShelters: districtEligible.map((s) => ({ ...s, statusLabel: "Status unconfirmed" })),
      proposedActions: validateActionList(actions),
    });
  }

  // R5 / R6 / R7: Resolve exact origin coordinates without guessing.
  let origin = null;
  if (parsed.place) {
    if (gpsInsideRequestedDistrict) {
      origin = { latitude: position.latitude, longitude: position.longitude };
      steps.push(`Using GPS location inside ${parsed.place}`);
    } else {
      emitStep("location", "Finding your location...", "warning", "Need a town or GPS point");
      replyParts.push(
        `You mentioned ${parsed.place}. I will not guess your spot. What is your town, village, or GPS location?`
      );
      if (hasSpecialNeeds) replyParts.push(warnings[warnings.length - 1]);
      return baseResponse({ needsClarification: true });
    }
  } else if (hasValidGps) {
    origin = { latitude: position.latitude, longitude: position.longitude };
    steps.push("Using GPS location");
  } else if (hasValidLastPlace && isRouteThereFollowUp) {
    origin = { latitude: lastPlace.latitude, longitude: lastPlace.longitude };
    steps.push(`Using remembered place: ${lastPlace.name || "previous location"}`);
  } else {
    emitStep("location", "Finding your location...", "warning", "Location not provided");
    replyParts.push(
      "I need your location to check nearby shelters. What town or district are you in?"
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
  const greenFeatures = extractZoneFeatures(hazardOutput, "GREEN");

  const originInRed = pointInAnyFeature(origin.latitude, origin.longitude, redFeatures);
  const originInOrange = pointInAnyFeature(origin.latitude, origin.longitude, orangeFeatures);
  const originInGreen = pointInAnyFeature(origin.latitude, origin.longitude, greenFeatures);
  if (originInRed) {
    warnings.push("Your current area is inside a RED hazard zone — call 112 if you cannot evacuate safely.");
  } else if (originInOrange) {
    warnings.push("Your current area is inside an ORANGE alert zone — prepare to evacuate carefully.");
  }

  // Rule 4: Weather values (rain, wind, pressure, elevation) from live hazard telemetry
  if (parsed.intent === INTENTS.WEATHER_INFO) {
    const evalPoints = Array.isArray(hazardOutput?.outputs?.points)
      ? hazardOutput.outputs.points
      : [];
    let nearest = null;
    let nearestDist = Infinity;
    for (const pt of evalPoints) {
      if (!isFiniteNumber(pt?.latitude) || !isFiniteNumber(pt?.longitude)) continue;
      const d = haversineKm(origin.latitude, origin.longitude, pt.latitude, pt.longitude);
      if (d < nearestDist) {
        nearestDist = d;
        nearest = pt;
      }
    }
    const vals =
      freshness.status !== "unavailable" && nearest && nearestDist <= 50
        ? nearest.triggeringValues ?? {}
        : {};
    const fields =
      parsed.weatherFields.length > 0
        ? parsed.weatherFields
        : ["rain", "wind", "pressure", "elevation"];
    const lines = ["**Current live readings**"];
    if (fields.includes("rain")) {
      const p = vals.effectivePrecip;
      lines.push(
        `• Rain: ${isFiniteNumber(p) ? `${p.toFixed(1)} mm` : "Unavailable"}`
      );
    }
    if (fields.includes("wind")) {
      const w = vals.windSpeed10m;
      lines.push(
        `• Wind: ${isFiniteNumber(w) ? `${w.toFixed(1)} km/h` : "Unavailable"}`
      );
    }
    if (fields.includes("pressure")) {
      const pr = vals.effectivePressure;
      lines.push(
        `• Pressure: ${isFiniteNumber(pr) ? `${pr.toFixed(1)} hPa` : "Unavailable"}`
      );
    }
    if (fields.includes("elevation")) {
      lines.push(`• Elevation: ${formatElevationM(vals.elevationM)}`);
    }
    lines.push(`• Last updated: ${freshness.fetchedAtIst}`);

    replyParts.length = 0;
    replyParts.push(lines.join("\n"));

    return baseResponse({
      hazardStatus: freshness.status,
      hazardDataTimestamp: freshness.fetchedAt,
      hazardDataTimestampIst: freshness.fetchedAtIst,
    });
  }

  // Check hazard / open telemetry here: report zone, source, and IST time directly (never claim GREEN guarantees safety).
  if (parsed.intent === INTENTS.CHECK_HAZARD || parsed.intent === INTENTS.OPEN_TELEMETRY) {
    const zoneLabel =
      freshness.status === "unavailable"
        ? "Unknown"
        : originInRed
          ? "RED"
          : originInOrange
            ? "ORANGE"
            : originInGreen
              ? "GREEN"
              : "Unknown";
    const updatedText = freshness.fetchedAtIst;
    const hazardWarnings = [];
    if (zoneLabel === "Unknown") {
      hazardWarnings.push("Hazard data is missing or unavailable. Do not rely on this as an all-clear.");
    } else if (freshness.ageWarning) {
      hazardWarnings.push(freshness.ageWarning);
    }
    if (zoneLabel === "RED") {
      hazardWarnings.push("Your current area is inside a RED hazard zone — evacuate if possible or call 112.");
    } else if (zoneLabel === "ORANGE") {
      hazardWarnings.push("Your current area is inside an ORANGE alert zone — stay ready to evacuate.");
    } else if (zoneLabel === "GREEN") {
      hazardWarnings.push(GREEN_SAFETY_CAVEAT);
    }

    const nextStep =
      zoneLabel === "RED"
        ? "Call 112 if you need rescue, or tap Menu → Find nearest shelter."
        : zoneLabel === "ORANGE"
          ? "Tap Menu → Find nearest shelter to review your route."
          : zoneLabel === "Unknown"
            ? "Retry when online and follow official alerts."
            : "Stay alert to official weather updates.";

    const lines = [
      "**Hazard status**",
      `• Zone: ${zoneLabel}`,
      `• Source: ${freshness.status === "unavailable" ? "Unavailable" : "Open-Meteo"}`,
      `• Last updated: ${updatedText}`,
    ];
    if (hazardWarnings.length > 0) {
      lines.push("**Warning**", ...hazardWarnings.map((w) => `• ${w}`));
    }
    lines.push("**Next step**", `• ${nextStep}`);

    replyParts.length = 0;
    replyParts.push(lines.join("\n"));

    return baseResponse({
      hazardZone: zoneLabel,
      hazardStatus: zoneLabel === "Unknown" ? "unavailable" : freshness.status,
      hazardDataTimestamp: freshness.fetchedAt,
      hazardDataTimestampIst: freshness.fetchedAtIst,
    });
  }

  // Filter shelters: exclude already-shown IDs (R20) and RED zones (R12).
  // Demo data keeps samples visible for non-urgent replies; urgent emergencies only use real shelters.
  steps.push("Finding nearby shelters");
  emitStep("shelters", "Screening shelters against hazard zones...", "running");
  const excludedSet = new Set(
    parsed.intent === INTENTS.SHOW_ROUTE
      ? []
      : (Array.isArray(excludedShelterIds) ? excludedShelterIds : [])
          .filter((id) => typeof id === "string" && id.trim() !== "")
          .map((id) => id.trim().toLowerCase())
  );

  // Strictly scope to the named district if provided.
  let eligibleShelters = availableShelters;
  if (parsed.place) {
    eligibleShelters = availableShelters.filter(
      (s) => String(s.district || "").toLowerCase() === parsed.place.toLowerCase()
    );
  }
  if (emergencyPrefix && shelters.length > availableShelters.length) {
    steps.push("Skipped sample shelters for urgent emergency");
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

  // For "Show route", prioritize the last recommended shelter if it is still eligible.
  const normalizedLastId =
    typeof lastShelterId === "string" && lastShelterId.trim() !== ""
      ? lastShelterId.trim().toLowerCase()
      : null;
  let preferredLastShelter = null;
  if (parsed.intent === INTENTS.SHOW_ROUTE && normalizedLastId) {
    preferredLastShelter =
      candidates.find((s) => s.id && s.id.toLowerCase() === normalizedLastId) ?? null;
    if (!preferredLastShelter) {
      warnings.push("Last recommended shelter is unavailable or inside a RED zone — finding the nearest shelter instead.");
    }
  }

  if (excludedRedCount > 0) {
    warnings.push(`Excluded ${excludedRedCount} shelter(s) located inside a RED hazard zone.`);
  }

  // List real (unverified) shelters first, then samples; within each, clear before ORANGE, then nearest.
  candidates.sort((a, b) => {
    if (a.isSample !== b.isSample) return a.isSample ? 1 : -1;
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
      emergencyPrefix
        ? "No real shelters are available outside RED hazard zones. Stay safe and call 112 for rescue — I will not direct you to a sample shelter."
        : parsed.intent === INTENTS.ANOTHER_SHELTER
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
          isSample: Boolean(candidate.isSample),
          sampleLabel: candidate.isSample ? SAMPLE_SHELTER_LABEL : null,
          warning: crossesOrange
            ? "Route or shelter is in an ORANGE alert zone — proceed with caution."
            : candidate.isSample
              ? SAMPLE_SHELTER_LABEL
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

  // Phase 2 #5: Try the preferred last shelter first (for "Show route"), or the 3 nearest first.
  const firstBatch = preferredLastShelter
    ? [preferredLastShelter]
    : candidates.slice(0, INITIAL_ROUTE_BATCH);
  await evaluateBatch(firstBatch);

  // Phase 2 #6: If none of the initial batch worked, try the remaining shelters.
  if (validClearRoutes.length === 0 && validOrangeRoutes.length === 0) {
    const rest = preferredLastShelter
      ? candidates.filter((c) => c.id !== preferredLastShelter.id)
      : candidates.slice(INITIAL_ROUTE_BATCH);
    if (rest.length > 0) {
      steps.push("Trying additional shelters");
      await evaluateBatch(rest);
    }
  }

  const rankSort = (a, b) => {
    if (Boolean(a.shelter.isSample) !== Boolean(b.shelter.isSample)) {
      return a.shelter.isSample ? 1 : -1;
    }
    return a.route.distanceKm - b.route.distanceKm;
  };
  validClearRoutes.sort(rankSort);
  validOrangeRoutes.sort(rankSort);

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
    const fallbackSort = (a, b) => {
      if (Boolean(a.isSample) !== Boolean(b.isSample)) return a.isSample ? 1 : -1;
      return a.straightLineKm - b.straightLineKm;
    };
    const sortedFallback = preferredLastShelter
      ? [
          preferredLastShelter,
          ...candidates
            .filter((c) => c.id !== preferredLastShelter.id)
            .sort(fallbackSort),
        ]
      : [...candidates].sort(fallbackSort);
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
    if (chosen.isSample) {
      warningNotes.push(`Demo data: ${SAMPLE_SHELTER_LABEL}.`);
    }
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
      prefixLine: emergencyPrefix ? emergencyHeader : null,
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
        isSample: Boolean(chosen.isSample),
        sampleLabel: chosen.isSample ? SAMPLE_SHELTER_LABEL : null,
        warning: chosen.isSample
          ? `Straight-line fallback — not a road route. ${SAMPLE_SHELTER_LABEL}.`
          : "Straight-line fallback — not a road route.",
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
  const warningNotes = [ROUTE_FLOOD_WARNING];
  if (best.shelter.isSample) {
    warningNotes.push(`Demo data: ${SAMPLE_SHELTER_LABEL}.`);
  }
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
    prefixLine: emergencyPrefix ? emergencyHeader : null,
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
