// Local bundled shelter loader.
// Imports ap_shelters.json directly at build time — zero runtime API calls.
// Validates schema, drops invalid records, and logs counts honestly.

import bundledShelters from "../../../backend/data/ap_shelters.json";

export const SAMPLE_SHELTER_LABEL = "Sample - not a real shelter";

export function isIllustrativeShelter(propsOrShelter = {}) {
  const source = String(propsOrShelter?.dataSource ?? "").toLowerCase();
  const note = String(propsOrShelter?.sourceNote ?? "").toLowerCase();
  return source.includes("illustrative") || note.includes("illustrative");
}

const AP_BOUNDS = Object.freeze({
  minLat: 12.6,
  maxLat: 19.2,
  minLon: 76.7,
  maxLon: 84.8,
});

function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function toNullableString(value) {
  if (value === undefined || value === null) return null;
  const trimmed = String(value).trim();
  return trimmed === "" ? null : trimmed;
}

function extractCoordinates(item) {
  const props = item?.properties ?? item ?? {};
  let lat = isFiniteNumber(props.latitude) ? props.latitude : null;
  let lon = isFiniteNumber(props.longitude) ? props.longitude : null;

  if (
    (lat === null || lon === null) &&
    item?.geometry?.type === "Point" &&
    Array.isArray(item.geometry.coordinates) &&
    item.geometry.coordinates.length >= 2
  ) {
    const [gLon, gLat] = item.geometry.coordinates;
    if (isFiniteNumber(gLat) && isFiniteNumber(gLon)) {
      lat = gLat;
      lon = gLon;
    }
  }

  return { lat, lon };
}

function isWithinApBounds(lat, lon) {
  return (
    lat >= AP_BOUNDS.minLat &&
    lat <= AP_BOUNDS.maxLat &&
    lon >= AP_BOUNDS.minLon &&
    lon <= AP_BOUNDS.maxLon
  );
}

export function validateShelterRecord(rawItem, index = 0) {
  if (!rawItem || typeof rawItem !== "object" || Array.isArray(rawItem)) {
    return { valid: false, reason: "record_not_object", index };
  }

  const props =
    rawItem.type === "Feature" && rawItem.properties && typeof rawItem.properties === "object"
      ? rawItem.properties
      : rawItem;

  const { lat, lon } = extractCoordinates(rawItem);
  if (lat === null || lon === null) {
    return { valid: false, reason: "missing_or_invalid_coordinates", index };
  }
  if (!isWithinApBounds(lat, lon)) {
    return { valid: false, reason: "coordinates_outside_ap_bounds", index };
  }

  const rawCap = props.capacity;
  let capacity = null;
  if (rawCap !== null && rawCap !== undefined && rawCap !== "") {
    if (Number.isInteger(rawCap) && rawCap > 0) {
      capacity = rawCap;
    } else {
      return { valid: false, reason: "invalid_capacity", index };
    }
  }

  const operationalStatus =
    toNullableString(props.operationalStatus)?.toLowerCase() ?? "unknown";
  const verificationStatus =
    props.verificationStatus === "verified" ? "verified" : "unverified";

  const facilities = Array.isArray(props.facilities)
    ? props.facilities.map(toNullableString).filter(Boolean)
    : [];

  const dataSource = toNullableString(props.dataSource);
  const isSample = isIllustrativeShelter(props);

  return {
    valid: true,
    shelter: {
      id: toNullableString(props.id),
      name: toNullableString(props.name),
      district: toNullableString(props.district),
      mandal: toNullableString(props.mandal),
      village: toNullableString(props.village),
      latitude: lat,
      longitude: lon,
      capacity,
      facilities,
      operationalStatus,
      dataSource,
      isSample,
      sampleLabel: isSample ? SAMPLE_SHELTER_LABEL : null,
      verificationStatus,
      safetyConfirmed:
        verificationStatus === "verified" && operationalStatus === "open",
    },
  };
}

export function loadSheltersFromPayload(payload, { logger = console } = {}) {
  const rawList =
    payload?.type === "FeatureCollection" && Array.isArray(payload.features)
      ? payload.features
      : Array.isArray(payload?.shelters)
        ? payload.shelters
        : Array.isArray(payload)
          ? payload
          : null;

  if (!rawList) {
    logger?.warn?.("[shelter_loader] invalid ap_shelters.json structure; 0 records loaded");
    return {
      shelters: [],
      droppedRecords: [],
      metadata: payload?.metadata ?? null,
      counts: {
        loaded: 0,
        valid: 0,
        dropped: 0,
        verified: 0,
        unverified: 0,
        capacityUnknown: 0,
      },
    };
  }

  const shelters = [];
  const droppedRecords = [];
  const seenIds = new Set();

  for (let i = 0; i < rawList.length; i += 1) {
    const check = validateShelterRecord(rawList[i], i);
    if (!check.valid) {
      droppedRecords.push({ index: i, reason: check.reason });
      continue;
    }

    const { shelter } = check;
    if (shelter.id !== null) {
      const idKey = shelter.id.toLowerCase();
      if (seenIds.has(idKey)) {
        droppedRecords.push({ index: i, id: shelter.id, reason: "duplicate_id" });
        continue;
      }
      seenIds.add(idKey);
    }

    shelters.push(shelter);
  }

  const counts = {
    loaded: rawList.length,
    valid: shelters.length,
    dropped: droppedRecords.length,
    verified: shelters.filter((s) => s.verificationStatus === "verified").length,
    unverified: shelters.filter((s) => s.verificationStatus !== "verified").length,
    capacityUnknown: shelters.filter((s) => s.capacity === null).length,
  };

  logger?.info?.(
    `[shelter_loader] loaded=${counts.loaded} valid=${counts.valid} dropped=${counts.dropped} verified=${counts.verified} unverified=${counts.unverified} capacityUnknown=${counts.capacityUnknown}`
  );

  return {
    shelters,
    droppedRecords,
    metadata: payload?.metadata ?? null,
    counts,
  };
}

export function loadShelters({ logger = console } = {}) {
  return loadSheltersFromPayload(bundledShelters, { logger });
}
