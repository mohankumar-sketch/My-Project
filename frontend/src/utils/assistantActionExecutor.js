// Phase 3: Frontend allow-listed action validator, contextual reply buttons,
// submit-only town/address extraction, and Windy URL-only action executor.

import { buildGoogleMapsDirectionsUrl } from "../components/ShelterDetailsBlock.jsx";
import { SAMPLE_SHELTER_LABEL } from "./shelter_loader.js";

export const ALLOWED_MAP_TYPES = Object.freeze(["standard", "satellite", "windy"]);

export const ALLOWED_WINDY_OVERLAYS = Object.freeze([
  "wind",
  "rain",
  "clouds",
  "temp",
  "pressure",
  "radar",
]);

export const WINDY_ALLOWED_PARAMS = Object.freeze([
  "mapType",
  "lat",
  "lon",
  "zoom",
  "overlay",
  "marker",
]);

export const ALLOWED_ACTION_IDS = Object.freeze([
  "locate_on_map",
  "list_shelters",
  "show_route",
  "open_directions",
  "check_hazard",
  "open_telemetry",
  "show_alerts",
  "switch_map_type",
  "open_shelters_panel",
  "open_history",
  "call_emergency",
  "share_location",
]);

const ACTION_ALLOWED_PARAMS = Object.freeze({
  locate_on_map: ["place", "district", "latitude", "longitude", "zoom", "shelterId", "useGps"],
  list_shelters: ["district", "place", "latitude", "longitude", "useGps"],
  show_route: ["shelterId", "district", "place", "useLastPlace"],
  open_directions: ["shelterId", "latitude", "longitude", "label", "useLastPlace"],
  check_hazard: ["district", "place", "latitude", "longitude", "useGps"],
  open_telemetry: ["district", "place", "latitude", "longitude", "useGps"],
  show_alerts: ["district"],
  switch_map_type: WINDY_ALLOWED_PARAMS,
  open_shelters_panel: ["district"],
  open_history: [],
  call_emergency: ["number"],
  share_location: [],
});

const NO_ACTION_INTENTS = new Set([
  "greeting",
  "thanks",
  "bye",
  "unrelated",
  "prep_kit",
  "safety_guide",
  "capabilities",
]);

const HELP_NEEDED_INTENTS = new Set([
  "emergency",
  "medical_no_diagnose",
  "share_location",
]);

const GENERIC_NON_PLACE_PHRASES = new Set([
  "near me",
  "here",
  "there",
  "route there",
  "show route",
  "show alerts",
  "alerts",
  "open alerts",
  "open telemetry",
  "telemetry",
  "live telemetry",
  "open history",
  "history",
  "chat history",
  "share location",
  "share my location",
  "check hazard",
  "check hazard here",
  "find shelter",
  "find nearest shelter",
  "another shelter",
  "open shelters",
  "shelters",
  "safe shelters",
  "switch to windy",
  "windy",
  "windy view",
  "windy map",
  "satellite",
  "satellite view",
  "switch to satellite",
  "standard",
  "standard view",
  "switch to standard",
  "emergency help",
  "what can you do",
  "what to carry",
  "before flood",
  "during flood",
  "after flood",
  "before cyclone",
  "during cyclone",
  "after cyclone",
  "cyclone eppudu vastundi",
  "is the road flooded",
  "is it safe",
  "hello",
  "hi",
  "hey",
  "thanks",
  "thank you",
  "bye",
  "rain",
  "wind",
  "pressure",
  "elevation",
  "directions",
  "open directions",
]);

function isFiniteCoord(v, min, max) {
  return typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;
}

export function validateFrontendAction(rawAction) {
  if (!rawAction || typeof rawAction !== "object" || Array.isArray(rawAction)) {
    return { ok: false, error: "Invalid action object." };
  }
  const id = typeof rawAction.id === "string" ? rawAction.id.trim() : "";
  if (!ALLOWED_ACTION_IDS.includes(id)) {
    return { ok: false, error: `Disallowed action id: "${id}".` };
  }

  const allowedKeys = ACTION_ALLOWED_PARAMS[id] || [];
  const input =
    rawAction.params && typeof rawAction.params === "object" && !Array.isArray(rawAction.params)
      ? rawAction.params
      : {};
  const params = {};

  for (const key of allowedKeys) {
    if (!Object.hasOwn(input, key) || input[key] === undefined || input[key] === null) {
      continue;
    }
    const val = input[key];
    if (key === "mapType") {
      const mt = String(val).trim().toLowerCase();
      if (!ALLOWED_MAP_TYPES.includes(mt)) return { ok: false, error: "Invalid mapType." };
      params.mapType = mt;
    } else if (key === "overlay") {
      const ov = String(val).trim().toLowerCase();
      if (!ALLOWED_WINDY_OVERLAYS.includes(ov)) return { ok: false, error: "Invalid Windy overlay." };
      params.overlay = ov;
    } else if (key === "number") {
      const num = String(val).trim();
      if (num !== "112" && num !== "108") return { ok: false, error: "Invalid emergency number." };
      params.number = num;
    } else if (key === "latitude" || key === "lat") {
      if (!isFiniteCoord(val, -90, 90)) return { ok: false, error: `Invalid ${key}.` };
      params[key] = val;
    } else if (key === "longitude" || key === "lon") {
      if (!isFiniteCoord(val, -180, 180)) return { ok: false, error: `Invalid ${key}.` };
      params[key] = val;
    } else if (key === "zoom") {
      if (!isFiniteCoord(val, 1, 18)) return { ok: false, error: "Invalid zoom." };
      params.zoom = Math.round(val);
    } else if (key === "useGps" || key === "useLastPlace" || key === "marker") {
      if (typeof val !== "boolean") return { ok: false, error: `Invalid ${key}.` };
      params[key] = val;
    } else if (typeof val === "string" && val.trim() !== "") {
      params[key] = val.trim().slice(0, 160);
    }
  }

  if (id === "switch_map_type") {
    if (!params.mapType) return { ok: false, error: "Missing mapType." };
    // Windy is a cross-origin embed iframe; strip anything outside URL-supported params.
    if (params.mapType !== "windy") {
      delete params.overlay;
      delete params.marker;
    }
  }

  return { ok: true, action: { id, params } };
}

/**
 * Extracts a town/street/address query ONLY on explicit message submit.
 * Never used for autocomplete or keystroke listeners (Nominatim Usage Policy).
 */
export function extractSubmitPlaceQuery(rawText, { knownDistrictNames = [] } = {}) {
  const cleaned = String(rawText || "")
    .trim()
    .replace(/[?!.,;:]+$/g, "")
    .replace(/\s+/g, " ");
  if (!cleaned || cleaned.length < 3) return null;

  const lower = cleaned.toLowerCase();
  if (GENERIC_NON_PLACE_PHRASES.has(lower)) return null;

  // Never geocode emergency, greeting, or command-like messages.
  if (
    /\b(112|108|fire|aag|mantalu|bleeding|drowning|injured|breathing|trapped|stuck|roof|water is entering|intlo neellu|ghar mein paani|earthquake|help|bachao)\b/i.test(
      lower
    )
  ) {
    return null;
  }

  // Skip if it already matches a known AP district (backend handles districts directly).
  const hasKnownDistrict = knownDistrictNames.some((name) => {
    const n = String(name || "").trim().toLowerCase();
    return n && lower.includes(n);
  });
  if (hasKnownDistrict) return null;

  // Common Telugu/Hindi/English short district names already handled by backend parser.
  if (
    /\b(vizag|visakha|nellore|konaseema|bapatla|kakinada|prakasam|krishna|anakapalli|srikakulam|vizianagaram|west godavari|east godavari|guntur|tirupati|chittoor)\b/i.test(
      lower
    ) ||
    /(నెల్లూరు|కోనసీమ|బాపట్ల|కాకినాడ|విశాఖ|नेल्लोर|कोनसीमा|बापटला|काकीनाडा)/.test(cleaned)
  ) {
    return null;
  }

  // Extract place after clear English/Telugu/Hindi location prepositions.
  const prepMatch =
    /\b(?:in|near|at|around|to|for|towards|from)\s+(.+)$/i.exec(cleaned) ||
    /(.+?)\s+(?:లో|దగ్గర|వద్ద|వెళ్ళే\s*దారి)\s*$/u.exec(cleaned) ||
    /(.+?)\s+(?:में|के\s+पास|तक)\s*$/u.exec(cleaned);
  let candidate = prepMatch ? prepMatch[1].trim() : "";

  if (!candidate) {
    // Allow standalone short place/address queries (e.g. "Bhimavaram", "Ongole bus stand", "Repalle").
    const looksLikeCommand =
      /\b(shelter|route|directions|hazard|weather|telemetry|alerts?|history|windy|satellite|standard|switch|open|show|check|find|another|share|call|safe|road|flooded|cyclone|eppudu|vastundi|vastunnayi|what|how|why|who|when|where|can you|is it)\b/i.test(
        lower
      );
    if (!looksLikeCommand && cleaned.split(" ").length <= 6 && /[\p{L}\p{N}]/u.test(cleaned)) {
      candidate = cleaned;
    }
  }

  candidate = candidate
    .replace(/\b(safe\s+shelters?|shelters?|cyclone\s+shelters?|please|now|map|route|directions|telemetry|alerts?|hazard)\b/gi, "")
    .replace(/[?!.,;:]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();

  if (!candidate || candidate.length < 3) return null;
  const candLower = candidate.toLowerCase();
  if (
    GENERIC_NON_PLACE_PHRASES.has(candLower) ||
    /\b(me|my|here|there|home|house|roof|road|shelter|shelters|location|area|place|town|district)\b/i.test(
      candLower
    ) && candidate.split(" ").length === 1
  ) {
    return null;
  }

  return candidate;
}

/**
 * Builds ONLY the contextual action buttons that fit a reply.
 * - Locate, Route, Directions, Telemetry only where relevant.
 * - Call 112 (and 108 if medical) with confirmation for emergencies / unsupported disasters / RED zone.
 * - Share location with confirmation whenever someone needs help.
 * - Preserves "Sample - not a real shelter" on every button/group targeting a sample shelter.
 */
export function buildReplyActionButtons(
  res = {},
  {
    userPosition = null,
    lastPlace = null,
    isAuthenticated = false,
    needsAmbulance = false,
  } = {}
) {
  const intent = res?.intent || "unrelated";
  const buttons = [];
  const sampleTarget = Boolean(res?.chosenShelter?.isSample);
  const sampleLabel = res?.chosenShelter?.sampleLabel || SAMPLE_SHELTER_LABEL;

  const isEmergency = intent === "emergency";
  const isUnsupported = intent === "unsupported_disaster";
  const isUnrelated = intent === "unrelated";
  const hasRedZone = res?.hazardZone === "RED";
  const noRealShelters =
    Array.isArray(res?.proposedActions) &&
    res.proposedActions.some((a) => a.id === "call_emergency");
  const needsHelp =
    HELP_NEEDED_INTENTS.has(intent) ||
    res?.urgency === "critical" ||
    res?.urgency === "high" ||
    (Array.isArray(res?.specialNeeds) && res.specialNeeds.length > 0) ||
    hasRedZone;

  // Always offer Call 112 (confirmation-gated) for danger, unsupported disasters, unsure/unrelated, RED zone, or empty emergency lists.
  if (isEmergency || isUnsupported || isUnrelated || hasRedZone || noRealShelters) {
    buttons.push({
      type: "confirm_dial",
      number: "112",
      label: "Call 112",
      confirmText: "Open your phone dialer for 112? This app does not place calls automatically.",
      confirmLabel: "Open dialer (112)",
      requiresConfirmation: true,
    });
    if (needsAmbulance || intent === "medical_no_diagnose") {
      buttons.push({
        type: "confirm_dial",
        number: "108",
        label: "Call 108",
        confirmText: "Open your phone dialer for 108 (ambulance)? This app does not place calls automatically.",
        confirmLabel: "Open dialer (108)",
        requiresConfirmation: true,
      });
    }
  }

  // Share location (confirmation-gated) when someone needs help.
  if (needsHelp && !isUnsupported) {
    buttons.push({
      type: "confirm_share",
      label: "Share location",
      confirmText: "Ask for your location to prepare a message? Nothing is sent until you choose an app.",
      confirmLabel: "Continue",
      requiresConfirmation: true,
    });
  }

  // For unsupported disasters (e.g. fire), greetings, etc.: NEVER show cyclone shelter / route buttons.
  // Note: for "unrelated" / unsure replies, Call 112 stays available above (added via noRealShelters/call_emergency).
  if (isUnsupported || NO_ACTION_INTENTS.has(intent) || intent === "medical_no_diagnose") {
    return { buttons, sampleNotice: null };
  }

  const shelter = res?.chosenShelter || null;
  const locateTarget =
    shelter &&
    typeof shelter.latitude === "number" &&
    typeof shelter.longitude === "number"
      ? {
          latitude: shelter.latitude,
          longitude: shelter.longitude,
          name: shelter.name,
          isSample: Boolean(shelter.isSample),
          sampleLabel: shelter.isSample ? sampleLabel : null,
          shelter,
        }
      : res?.geocodedPlace &&
          typeof res.geocodedPlace.latitude === "number" &&
          typeof res.geocodedPlace.longitude === "number"
        ? {
            latitude: res.geocodedPlace.latitude,
            longitude: res.geocodedPlace.longitude,
            name: res.geocodedPlace.name,
            isSample: false,
            sampleLabel: null,
          }
        : res?.place
          ? { district: res.place, name: res.place, isSample: false, sampleLabel: null }
          : lastPlace &&
              typeof lastPlace.latitude === "number" &&
              typeof lastPlace.longitude === "number" &&
              (intent === "check_hazard" || intent === "open_telemetry" || intent === "locate_on_map")
            ? {
                latitude: lastPlace.latitude,
                longitude: lastPlace.longitude,
                name: lastPlace.name,
                isSample: false,
                sampleLabel: null,
              }
            : null;

  const canShowLocate =
    Boolean(locateTarget) &&
    (intent === "find_shelter" ||
      intent === "another_shelter" ||
      intent === "show_route" ||
      intent === "check_hazard" ||
      intent === "locate_on_map" ||
      intent === "open_telemetry");

  if (canShowLocate) {
    buttons.push({
      type: "locate",
      label: "Locate",
      title: locateTarget.isSample ? `Locate (${sampleLabel})` : `Locate ${locateTarget.name || "on map"}`,
      target: locateTarget,
      isSample: Boolean(locateTarget.isSample),
      sampleLabel: locateTarget.isSample ? sampleLabel : null,
    });
  }

  const canShowRoute =
    Boolean(shelter) &&
    typeof shelter.latitude === "number" &&
    typeof shelter.longitude === "number" &&
    !shelter.inRedZone &&
    (intent === "find_shelter" ||
      intent === "another_shelter" ||
      intent === "show_route" ||
      isEmergency);

  if (canShowRoute) {
    buttons.push({
      type: "route",
      label: "Route",
      title: shelter.isSample ? `Route (${sampleLabel})` : `Show route to ${shelter.name || "shelter"}`,
      shelter,
      isSample: Boolean(shelter.isSample),
      sampleLabel: shelter.isSample ? sampleLabel : null,
    });
  }

  const dirDest =
    shelter &&
    typeof shelter.latitude === "number" &&
    typeof shelter.longitude === "number" &&
    !shelter.inRedZone
      ? shelter
      : res?.geocodedPlace &&
          typeof res.geocodedPlace.latitude === "number" &&
          typeof res.geocodedPlace.longitude === "number"
        ? res.geocodedPlace
        : null;

  const canShowDirections =
    Boolean(dirDest) &&
    (intent === "find_shelter" ||
      intent === "another_shelter" ||
      intent === "show_route" ||
      intent === "open_directions");

  if (canShowDirections) {
    const url = buildGoogleMapsDirectionsUrl({
      origin: userPosition,
      destination: dirDest,
    });
    if (url) {
      buttons.push({
        type: "confirm_directions",
        label: "Directions",
        href: url,
        title: dirDest.isSample ? `Directions (${sampleLabel})` : "Open directions in Google Maps",
        confirmText: dirDest.isSample
          ? `${sampleLabel}. Open Google Maps directions anyway?`
          : "Open Google Maps directions in a new tab?",
        confirmLabel: "Open Directions",
        requiresConfirmation: true,
        isSample: Boolean(dirDest.isSample),
        sampleLabel: dirDest.isSample ? sampleLabel : null,
      });
    }
  }

  const canShowTelemetry =
    intent === "check_hazard" ||
    intent === "weather_info" ||
    intent === "open_telemetry" ||
    (intent === "locate_on_map" && Boolean(locateTarget)) ||
    (Boolean(res?.place) && (intent === "find_shelter" || intent === "another_shelter"));

  if (canShowTelemetry) {
    buttons.push({
      type: "telemetry",
      label: "Telemetry",
      district: res?.place || null,
      target: locateTarget,
    });
  }

  // Explicit UI command buttons from validated proposedActions.
  if (Array.isArray(res?.proposedActions)) {
    for (const raw of res.proposedActions) {
      const check = validateFrontendAction(raw);
      if (!check.ok) continue;
      const act = check.action;
      if (act.id === "show_alerts" && intent === "show_alerts") {
        buttons.push({
          type: "action",
          action: act,
          label: "Open Alerts",
        });
      } else if (act.id === "open_history" && intent === "open_history" && isAuthenticated) {
        buttons.push({
          type: "action",
          action: act,
          label: "Open History",
        });
      } else if (act.id === "open_shelters_panel" && res?.needsClarification) {
        buttons.push({
          type: "action",
          action: act,
          label: "Open Shelters",
        });
      } else if (act.id === "switch_map_type" && intent === "switch_map_type") {
        const mt = act.params.mapType;
        buttons.push({
          type: "action",
          action: act,
          label: mt === "windy" ? "Open Windy" : mt === "satellite" ? "Satellite view" : "Standard view",
        });
      }
    }
  }

  const hasSampleBtn = buttons.some((b) => b.isSample);
  const sampleNotice = sampleTarget || hasSampleBtn ? sampleLabel : null;

  return { buttons, sampleNotice };
}

/**
 * Executes a single validated allow-listed action via injected MapPage handlers.
 * Never executes unknown action IDs or non-URL Windy parameters.
 */
export function executeAssistantAction(rawAction, handlers = {}) {
  const check = validateFrontendAction(rawAction);
  if (!check.ok) {
    return { ok: false, error: check.error };
  }
  const { id, params } = check.action;

  switch (id) {
    case "locate_on_map":
      handlers.onLocate?.(params);
      return { ok: true, id, params };
    case "show_route":
      handlers.onRoute?.(params);
      return { ok: true, id, params };
    case "open_directions":
      handlers.onDirections?.(params);
      return { ok: true, id, params };
    case "open_telemetry":
      handlers.onTelemetry?.(params);
      return { ok: true, id, params };
    case "show_alerts":
      handlers.onShowAlerts?.(params);
      return { ok: true, id, params };
    case "open_shelters_panel":
      handlers.onOpenShelters?.(params);
      return { ok: true, id, params };
    case "open_history":
      handlers.onOpenHistory?.();
      return { ok: true, id, params };
    case "switch_map_type":
      handlers.onSwitchMapType?.(params);
      return { ok: true, id, params };
    case "share_location":
      handlers.onShareLocation?.();
      return { ok: true, id, params };
    case "call_emergency":
      handlers.onCallEmergency?.(params);
      return { ok: true, id, params };
    default:
      return { ok: false, error: `Action "${id}" has no UI executor.` };
  }
}
