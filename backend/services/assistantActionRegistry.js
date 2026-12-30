// Single allow-list registry of actions AlertX AI is permitted to propose or execute.
// Keeps safety guardrails explicit: confirmation-gated actions, Windy URL-only params,
// and a local-only optional classifier hook (never calls external LLM APIs).

export const ALLOWED_MAP_TYPES = Object.freeze(["standard", "satellite", "windy"]);

export const ALLOWED_WINDY_OVERLAYS = Object.freeze([
  "wind",
  "rain",
  "clouds",
  "temp",
  "pressure",
  "radar",
]);

export const ACTION_IDS = Object.freeze({
  LOCATE_ON_MAP: "locate_on_map",
  LIST_SHELTERS: "list_shelters",
  SHOW_ROUTE: "show_route",
  OPEN_DIRECTIONS: "open_directions",
  CHECK_HAZARD: "check_hazard",
  OPEN_TELEMETRY: "open_telemetry",
  SHOW_ALERTS: "show_alerts",
  SWITCH_MAP_TYPE: "switch_map_type",
  OPEN_SHELTERS_PANEL: "open_shelters_panel",
  OPEN_HISTORY: "open_history",
  CALL_EMERGENCY: "call_emergency",
  SHARE_LOCATION: "share_location",
});

export const ALLOWED_ACTION_IDS = Object.freeze(Object.values(ACTION_IDS));

export const ACTION_REGISTRY = Object.freeze({
  [ACTION_IDS.LOCATE_ON_MAP]: Object.freeze({
    id: ACTION_IDS.LOCATE_ON_MAP,
    description: "Center the map on a district, geocoded town/address, shelter, or GPS point.",
    requiresConfirmation: false,
    allowedParams: Object.freeze(["place", "district", "latitude", "longitude", "zoom", "shelterId", "useGps"]),
  }),
  [ACTION_IDS.LIST_SHELTERS]: Object.freeze({
    id: ACTION_IDS.LIST_SHELTERS,
    description: "List real shelters filtered by district or sorted by distance from a point.",
    requiresConfirmation: false,
    allowedParams: Object.freeze(["district", "place", "latitude", "longitude", "useGps"]),
  }),
  [ACTION_IDS.SHOW_ROUTE]: Object.freeze({
    id: ACTION_IDS.SHOW_ROUTE,
    description: "Draw a road route (or clearly labelled straight-line fallback) to a shelter.",
    requiresConfirmation: false,
    allowedParams: Object.freeze(["shelterId", "district", "place", "useLastPlace"]),
  }),
  [ACTION_IDS.OPEN_DIRECTIONS]: Object.freeze({
    id: ACTION_IDS.OPEN_DIRECTIONS,
    description: "Offer an external maps directions link for the chosen destination.",
    requiresConfirmation: true,
    allowedParams: Object.freeze(["shelterId", "latitude", "longitude", "label", "useLastPlace"]),
  }),
  [ACTION_IDS.CHECK_HAZARD]: Object.freeze({
    id: ACTION_IDS.CHECK_HAZARD,
    description: "Check hazard zone, telemetry, source, and IST timestamp for a place or GPS.",
    requiresConfirmation: false,
    allowedParams: Object.freeze(["district", "place", "latitude", "longitude", "useGps"]),
  }),
  [ACTION_IDS.OPEN_TELEMETRY]: Object.freeze({
    id: ACTION_IDS.OPEN_TELEMETRY,
    description: "Open the Live Telemetry card for the named place or GPS.",
    requiresConfirmation: false,
    allowedParams: Object.freeze(["district", "place", "latitude", "longitude", "useGps"]),
  }),
  [ACTION_IDS.SHOW_ALERTS]: Object.freeze({
    id: ACTION_IDS.SHOW_ALERTS,
    description: "Open the Alerts panel (optionally filtered to a district).",
    requiresConfirmation: false,
    allowedParams: Object.freeze(["district"]),
  }),
  [ACTION_IDS.SWITCH_MAP_TYPE]: Object.freeze({
    id: ACTION_IDS.SWITCH_MAP_TYPE,
    description: "Switch between Standard, Satellite, and Windy (Windy supports URL params only).",
    requiresConfirmation: false,
    // Windy is a cross-origin embed iframe; only URL-supported params are allowed.
    allowedParams: Object.freeze(["mapType", "lat", "lon", "zoom", "overlay", "marker"]),
  }),
  [ACTION_IDS.OPEN_SHELTERS_PANEL]: Object.freeze({
    id: ACTION_IDS.OPEN_SHELTERS_PANEL,
    description: "Open the Shelters drawer (optionally filtered by district).",
    requiresConfirmation: false,
    allowedParams: Object.freeze(["district"]),
  }),
  [ACTION_IDS.OPEN_HISTORY]: Object.freeze({
    id: ACTION_IDS.OPEN_HISTORY,
    description: "Open saved chat history (logged-in users only).",
    requiresConfirmation: false,
    allowedParams: Object.freeze([]),
  }),
  [ACTION_IDS.CALL_EMERGENCY]: Object.freeze({
    id: ACTION_IDS.CALL_EMERGENCY,
    description: "Show a dialer button (112 or 108) — never claims a call was placed.",
    requiresConfirmation: true,
    allowedParams: Object.freeze(["number"]),
  }),
  [ACTION_IDS.SHARE_LOCATION]: Object.freeze({
    id: ACTION_IDS.SHARE_LOCATION,
    description: "Start the consent-gated location sharing flow.",
    requiresConfirmation: true,
    allowedParams: Object.freeze([]),
  }),
});

function isFiniteCoord(v, min, max) {
  return typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;
}

function cleanString(v, maxLen = 160) {
  if (typeof v !== "string") return undefined;
  const trimmed = v.trim();
  return trimmed ? trimmed.slice(0, maxLen) : undefined;
}

export function validateAction(rawAction) {
  if (!rawAction || typeof rawAction !== "object" || Array.isArray(rawAction)) {
    return { ok: false, error: "Action must be an object." };
  }
  const id = typeof rawAction.id === "string" ? rawAction.id.trim() : "";
  const spec = Object.hasOwn(ACTION_REGISTRY, id) ? ACTION_REGISTRY[id] : null;
  if (!spec) {
    return { ok: false, error: `Disallowed action id: "${id}".` };
  }

  const inputParams =
    rawAction.params && typeof rawAction.params === "object" && !Array.isArray(rawAction.params)
      ? rawAction.params
      : {};
  const params = {};

  for (const key of spec.allowedParams) {
    if (!Object.hasOwn(inputParams, key) || inputParams[key] === undefined || inputParams[key] === null) {
      continue;
    }
    const val = inputParams[key];
    if (key === "mapType") {
      const mt = String(val).trim().toLowerCase();
      if (!ALLOWED_MAP_TYPES.includes(mt)) {
        return { ok: false, error: `Invalid mapType "${val}".` };
      }
      params.mapType = mt;
    } else if (key === "overlay") {
      const ov = String(val).trim().toLowerCase();
      if (!ALLOWED_WINDY_OVERLAYS.includes(ov)) {
        return { ok: false, error: `Unsupported Windy overlay "${val}".` };
      }
      params.overlay = ov;
    } else if (key === "number") {
      const num = String(val).trim();
      if (num !== "112" && num !== "108") {
        return { ok: false, error: `Only emergency numbers 112 and 108 are allowed.` };
      }
      params.number = num;
    } else if (key === "latitude" || key === "lat") {
      if (!isFiniteCoord(val, -90, 90)) {
        return { ok: false, error: `${key} must be between -90 and 90.` };
      }
      params[key] = val;
    } else if (key === "longitude" || key === "lon") {
      if (!isFiniteCoord(val, -180, 180)) {
        return { ok: false, error: `${key} must be between -180 and 180.` };
      }
      params[key] = val;
    } else if (key === "zoom") {
      if (!isFiniteCoord(val, 1, 18)) {
        return { ok: false, error: "zoom must be between 1 and 18." };
      }
      params.zoom = Math.round(val);
    } else if (key === "useGps" || key === "useLastPlace" || key === "marker") {
      if (typeof val !== "boolean") {
        return { ok: false, error: `${key} must be a boolean.` };
      }
      params[key] = val;
    } else {
      const s = cleanString(val);
      if (s !== undefined) params[key] = s;
    }
  }

  if (id === ACTION_IDS.SWITCH_MAP_TYPE && !params.mapType) {
    return { ok: false, error: "switch_map_type requires mapType." };
  }

  // Enforce Windy URL-only params: strip anything not supported by embed2.html.
  if (id === ACTION_IDS.SWITCH_MAP_TYPE && params.mapType !== "windy") {
    delete params.overlay;
    delete params.marker;
  }

  return {
    ok: true,
    action: {
      id: spec.id,
      requiresConfirmation: spec.requiresConfirmation,
      params,
    },
  };
}

export function validateActionList(rawActions = []) {
  if (!Array.isArray(rawActions)) return [];
  const valid = [];
  for (const item of rawActions) {
    const check = validateAction(item);
    if (check.ok) valid.push(check.action);
  }
  return valid;
}

/**
 * Local-only pluggable small-model hook.
 * NEVER sends user messages to Gemini, Groq, OpenAI, or any external service.
 * Rules always run first; this hook only runs if explicitly supplied by the caller
 * AND rules produced low confidence / unrelated intent. Output is strictly validated
 * against ACTION_REGISTRY.
 */
export async function runOptionalLocalClassifier({
  message,
  language = "en",
  localClassifier = null,
} = {}) {
  if (typeof localClassifier !== "function") {
    return { used: false, action: null, confidence: 0, reason: "local_model_disabled" };
  }
  try {
    const proposal = await localClassifier({
      message: String(message || ""),
      language,
      allowedActions: ALLOWED_ACTION_IDS,
    });
    if (!proposal || !proposal.action) {
      return { used: true, action: null, confidence: 0, reason: "no_proposal" };
    }
    const confidence =
      typeof proposal.confidence === "number" && Number.isFinite(proposal.confidence)
        ? proposal.confidence
        : 0;
    const check = validateAction(proposal.action);
    if (!check.ok) {
      return { used: true, action: null, confidence: 0, reason: check.error };
    }
    return { used: true, action: check.action, confidence, reason: "ok" };
  } catch {
    return { used: true, action: null, confidence: 0, reason: "classifier_error" };
  }
}
