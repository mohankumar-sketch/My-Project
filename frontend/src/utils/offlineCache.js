// Local offline cache backed by @capacitor/preferences (native SharedPreferences on Android,
// localStorage fallback on web). Stores shelters JSON and last-known hazard/alert payloads
// with explicit fetch timestamps. Never invents cached data.

import { Preferences } from "@capacitor/preferences";

export const CACHE_KEYS = Object.freeze({
  SHELTERS: "alertx_cache_shelters_v1",
  HAZARD: "alertx_cache_hazard_v1",
  ALERTS: "alertx_cache_alerts_v1",
  AP_BOUNDARY: "alertx_cache_ap_boundary_v1",
});

async function writeJson(key, payload) {
  await Preferences.set({
    key,
    value: JSON.stringify(payload),
  });
}

async function readJson(key) {
  const { value } = await Preferences.get({ key });
  if (!value) return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

export async function cacheSheltersSnapshot(sheltersBundle, savedAt = new Date().toISOString()) {
  if (!sheltersBundle || !Array.isArray(sheltersBundle.shelters)) {
    return null;
  }
  const entry = {
    savedAt,
    fetchedAt: sheltersBundle?.metadata?.generatedAt ?? savedAt,
    data: sheltersBundle,
  };
  await writeJson(CACHE_KEYS.SHELTERS, entry);
  return entry;
}

export async function loadCachedShelters() {
  return readJson(CACHE_KEYS.SHELTERS);
}

export async function cacheHazardSnapshot(hazardData, fetchedAt = null) {
  if (!hazardData || typeof hazardData !== "object") {
    return null;
  }
  const entry = {
    savedAt: new Date().toISOString(),
    fetchedAt: fetchedAt ?? hazardData.lastFetchedAt ?? null,
    data: hazardData,
  };
  await writeJson(CACHE_KEYS.HAZARD, entry);
  return entry;
}

export async function loadCachedHazard() {
  return readJson(CACHE_KEYS.HAZARD);
}

export async function cacheAlertsSnapshot(alertsData) {
  if (!alertsData || typeof alertsData !== "object") {
    return null;
  }
  const entry = {
    savedAt: new Date().toISOString(),
    fetchedAt: alertsData.lastFetchedAt ?? null,
    data: alertsData,
  };
  await writeJson(CACHE_KEYS.ALERTS, entry);
  return entry;
}

export async function loadCachedAlerts() {
  return readJson(CACHE_KEYS.ALERTS);
}

export async function cacheApBoundary(feature, fetchedAt = null) {
  if (!feature?.geometry) return null;
  const entry = {
    savedAt: new Date().toISOString(),
    fetchedAt: fetchedAt ?? new Date().toISOString(),
    feature,
  };
  await writeJson(CACHE_KEYS.AP_BOUNDARY, entry);
  return entry;
}

export async function loadCachedApBoundary() {
  return readJson(CACHE_KEYS.AP_BOUNDARY);
}
