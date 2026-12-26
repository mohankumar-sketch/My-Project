// Supabase Postgres REST store for location-based Web Push subscriptions,
// per-subscription ownership secret hashes, and per-user alert delivery tracking.
// Uses Supabase's HTTPS PostgREST API with Node's native fetch — zero extra npm packages.

import { roundCoord2 } from "./geoAlertMatcher.js";

const DEFAULT_TIMEOUT_MS = 10_000;

function normalizeBaseUrl(raw) {
  return String(raw || "")
    .trim()
    .replace(/\/+$/, "")
    .replace(/\/rest\/v1$/i, "")
    .replace(/\/+$/, "");
}

function isLegacyJwtKey(key) {
  return typeof key === "string" && key.startsWith("eyJ") && key.split(".").length === 3;
}

function encodeInFilter(values) {
  const escaped = values.map((v) => `"${String(v).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`);
  return `in.(${escaped.join(",")})`;
}

export function createSupabasePushStore({
  supabaseUrl = process.env.SUPABASE_URL,
  serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY,
  fetchImpl = (...args) => globalThis.fetch(...args),
  timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) {
  const baseUrl = normalizeBaseUrl(supabaseUrl);
  const apiKey = String(serviceRoleKey || "").trim();

  function isConfigured() {
    return Boolean(baseUrl && apiKey && baseUrl.startsWith("https://"));
  }

  async function request(pathAndQuery, { method = "GET", body, prefer } = {}) {
    if (!isConfigured()) {
      const err = new Error(
        "Supabase is not configured (set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY)."
      );
      err.code = "SUPABASE_UNCONFIGURED";
      throw err;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const headers = {
      apikey: apiKey,
      Accept: "application/json",
    };
    // New Supabase sb_secret_* keys are NOT JWTs and must ONLY be sent in the apikey header.
    // Legacy service_role JWT keys (eyJ...) still require Authorization: Bearer.
    if (isLegacyJwtKey(apiKey)) {
      headers.Authorization = `Bearer ${apiKey}`;
    }
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    if (prefer) {
      headers.Prefer = prefer;
    }

    try {
      const res = await fetchImpl(`${baseUrl}/rest/v1/${pathAndQuery}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        let pgCode = null;
        try {
          pgCode = JSON.parse(text)?.code ?? null;
        } catch {
          pgCode = null;
        }
        const err = new Error(`Supabase ${method} failed (HTTP ${res.status})`);
        err.httpStatus = res.status;
        if (typeof pgCode === "string" && pgCode) {
          err.code = pgCode;
        }
        throw err;
      }
      if (res.status === 204) return null;
      const contentType = String(res.headers?.get?.("content-type") || "");
      if (!contentType.includes("application/json")) return null;
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  }

  async function getSubscriptionByEndpoint(endpoint) {
    const q = new URLSearchParams({
      select: "endpoint,p256dh,auth,secret_hash,district,lat,lng,location_updated_at",
      endpoint: `eq.${endpoint}`,
      limit: "1",
    });
    const rows = await request(`push_subscriptions?${q.toString()}`, { method: "GET" });
    if (!Array.isArray(rows) || rows.length === 0) return null;
    const r = rows[0];
    return {
      endpoint: r.endpoint,
      keys: { p256dh: r.p256dh, auth: r.auth },
      secretHash: r.secret_hash ?? null,
      district: r.district ?? null,
      lat: typeof r.lat === "number" && Number.isFinite(r.lat) ? r.lat : null,
      lng: typeof r.lng === "number" && Number.isFinite(r.lng) ? r.lng : null,
      locationUpdatedAt: r.location_updated_at ?? null,
    };
  }

  async function upsertSubscription({
    endpoint,
    keys,
    secretHash = null,
    district = null,
    lat = null,
    lng = null,
    locationUpdatedAt = null,
  }) {
    const cleanDistrict =
      typeof district === "string" && district.trim() !== ""
        ? district.trim()
        : null;
    const roundedLat = roundCoord2(lat);
    const roundedLng = roundCoord2(lng);
    const hasCoords = roundedLat !== null && roundedLng !== null;
    const nowIso = new Date().toISOString();

    const body = {
      endpoint,
      p256dh: keys.p256dh,
      auth: keys.auth,
      district: cleanDistrict,
      lat: hasCoords ? roundedLat : null,
      lng: hasCoords ? roundedLng : null,
      location_updated_at: hasCoords ? locationUpdatedAt || nowIso : null,
      updated_at: nowIso,
    };
    if (secretHash) {
      body.secret_hash = secretHash;
    }

    await request("push_subscriptions?on_conflict=endpoint", {
      method: "POST",
      prefer: "resolution=merge-duplicates,return=minimal",
      body,
    });
  }

  async function updateSubscriptionLocation({
    endpoint,
    lat = null,
    lng = null,
    district = null,
    locationUpdatedAt = null,
  }) {
    const roundedLat = roundCoord2(lat);
    const roundedLng = roundCoord2(lng);
    const hasCoords = roundedLat !== null && roundedLng !== null;
    const cleanDistrict =
      typeof district === "string" && district.trim() !== ""
        ? district.trim()
        : null;
    const nowIso = new Date().toISOString();
    const q = new URLSearchParams({ endpoint: `eq.${endpoint}` });

    await request(`push_subscriptions?${q.toString()}`, {
      method: "PATCH",
      prefer: "return=minimal",
      body: {
        lat: hasCoords ? roundedLat : null,
        lng: hasCoords ? roundedLng : null,
        district: cleanDistrict,
        location_updated_at: hasCoords ? locationUpdatedAt || nowIso : null,
        updated_at: nowIso,
      },
    });
  }

  async function deleteSubscription(endpoint) {
    const q = new URLSearchParams({ endpoint: `eq.${endpoint}` });
    await request(`push_subscriptions?${q.toString()}`, {
      method: "DELETE",
      prefer: "return=minimal",
    });
  }

  async function listSubscriptions() {
    const rows = await request(
      "push_subscriptions?select=endpoint,p256dh,auth,district,lat,lng,location_updated_at",
      { method: "GET" }
    );
    if (!Array.isArray(rows)) return [];
    return rows
      .filter((r) => r?.endpoint && r?.p256dh && r?.auth)
      .map((r) => ({
        endpoint: r.endpoint,
        keys: { p256dh: r.p256dh, auth: r.auth },
        district: r.district ?? null,
        lat: typeof r.lat === "number" && Number.isFinite(r.lat) ? r.lat : null,
        lng: typeof r.lng === "number" && Number.isFinite(r.lng) ? r.lng : null,
        locationUpdatedAt: r.location_updated_at ?? null,
      }));
  }

  async function listDeliveriesForAlerts(alertIds = []) {
    const unique = [...new Set(alertIds.filter((k) => typeof k === "string" && k.trim() !== ""))];
    const map = new Map();
    if (unique.length === 0) return map;

    const chunkSize = 50;
    for (let i = 0; i < unique.length; i += chunkSize) {
      const chunk = unique.slice(i, i + chunkSize);
      const q = new URLSearchParams({
        select: "endpoint,alert_id,tier",
        alert_id: encodeInFilter(chunk),
      });
      const rows = await request(`push_user_deliveries?${q.toString()}`, {
        method: "GET",
      });
      if (Array.isArray(rows)) {
        for (const r of rows) {
          if (r?.endpoint && r?.alert_id && r?.tier) {
            map.set(`${r.endpoint}::${r.alert_id}`, r.tier);
          }
        }
      }
    }
    return map;
  }

  async function recordUserDeliveries(records = []) {
    const nowIso = new Date().toISOString();
    const rows = records
      .filter((r) => r?.endpoint && r?.alertId && (r.tier === "ORANGE" || r.tier === "RED"))
      .map((r) => ({
        endpoint: r.endpoint,
        alert_id: r.alertId,
        tier: r.tier,
        expires_at: r.expiresAt || nowIso,
        sent_at: nowIso,
      }));
    if (rows.length === 0) return;

    await request("push_user_deliveries?on_conflict=endpoint,alert_id", {
      method: "POST",
      prefer: "resolution=merge-duplicates,return=minimal",
      body: rows,
    });
  }

  async function deleteExpiredDeliveries(nowIso = new Date().toISOString()) {
    const q = new URLSearchParams({ expires_at: `lt.${nowIso}` });
    await request(`push_user_deliveries?${q.toString()}`, {
      method: "DELETE",
      prefer: "return=minimal",
    });
  }

  return {
    isConfigured,
    getSubscriptionByEndpoint,
    upsertSubscription,
    updateSubscriptionLocation,
    deleteSubscription,
    listSubscriptions,
    listDeliveriesForAlerts,
    recordUserDeliveries,
    deleteExpiredDeliveries,
  };
}
