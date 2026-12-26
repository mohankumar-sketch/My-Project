// Express Web Push routes:
// - POST /api/send: fixed server-side test notification ONLY, requires ownership secret.
// - POST /api/push/subscribe: issues a per-subscription secret (never overwrites without it).
// - POST /api/push/location: updates rounded (lat, lng), requires ownership secret.
// - DELETE|POST /api/push/unsubscribe: deletes row + location, requires ownership secret.
// - POST /api/push/dispatch: CRON_SECRET-protected Orange/Red location-based alert dispatch.

import crypto from "node:crypto";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import * as webpush from "web-push";
import { sourceRegistry, getCachedSource } from "../config/source-registry.js";
import { getDistrictNames } from "../services/censusService.js";
import { fetchCapAlerts } from "../services/capService.js";
import { createSupabasePushStore } from "../services/pushStore.js";
import { dispatchNewAlertsToWebPush } from "../services/webPushDispatcher.js";
import { roundCoord2 } from "../services/geoAlertMatcher.js";

export const FIXED_TEST_NOTIFICATION = Object.freeze({
  title: "ALERTX Test",
  body: "Push notifications are working for this device.",
});

// Known browser Web Push service hostnames (HTTPS only, exact or subdomain match).
export const ALLOWED_PUSH_HOSTS = Object.freeze([
  "fcm.googleapis.com",
  "android.googleapis.com",
  "updates.push.services.mozilla.com",
  "push.services.mozilla.com",
  "web.push.apple.com",
  "push.apple.com",
  "notify.windows.com",
]);

export function hashSubscriptionSecret(secret) {
  return crypto.createHash("sha256").update(String(secret), "utf8").digest("hex");
}

function secretsMatch(provided, expected) {
  if (typeof provided !== "string" || typeof expected !== "string") return false;
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length || a.length === 0) return false;
  return crypto.timingSafeEqual(a, b);
}

function verifySubscriptionSecret(provided, storedHash) {
  if (typeof provided !== "string" || provided.trim() === "" || typeof storedHash !== "string" || storedHash.trim() === "") {
    return false;
  }
  return secretsMatch(hashSubscriptionSecret(provided.trim()), storedHash);
}

function readSubscriptionSecret(req) {
  const header = String(req.headers["x-subscription-secret"] || "").trim();
  if (header) return header;
  const auth = String(req.headers.authorization || "").trim();
  if (auth.toLowerCase().startsWith("bearer ")) {
    return auth.slice(7).trim();
  }
  const bodySecret = req.body?.subscriptionSecret;
  return typeof bodySecret === "string" ? bodySecret.trim() : "";
}

function readCronSecretHeader(req) {
  const auth = String(req.headers.authorization || "").trim();
  if (auth.toLowerCase().startsWith("bearer ")) {
    return auth.slice(7).trim();
  }
  return String(req.headers["x-cron-secret"] || "").trim();
}

export function isAllowedPushEndpoint(endpoint) {
  if (typeof endpoint !== "string" || endpoint.trim() === "") return false;
  let parsed;
  try {
    parsed = new URL(endpoint);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;
  if (parsed.username || parsed.password) return false;
  const host = parsed.hostname.toLowerCase();
  return ALLOWED_PUSH_HOSTS.some(
    (allowed) => host === allowed || host.endsWith(`.${allowed}`)
  );
}

function validateSubscriptionKeys(subscription) {
  const p256dh = subscription?.keys?.p256dh;
  const auth = subscription?.keys?.auth;
  return (
    typeof p256dh === "string" &&
    p256dh.trim().length > 0 &&
    p256dh.length <= 256 &&
    typeof auth === "string" &&
    auth.trim().length > 0 &&
    auth.length <= 128
  );
}

function validateOptionalCoords(lat, lng) {
  if (
    (lat === null || lat === undefined) &&
    (lng === null || lng === undefined)
  ) {
    return { ok: true, lat: null, lng: null };
  }
  if (
    typeof lat !== "number" ||
    !Number.isFinite(lat) ||
    lat < -90 ||
    lat > 90 ||
    typeof lng !== "number" ||
    !Number.isFinite(lng) ||
    lng < -180 ||
    lng > 180
  ) {
    return {
      ok: false,
      error: "lat (-90..90) and lng (-180..180) must both be finite numbers, or both null.",
    };
  }
  return { ok: true, lat: roundCoord2(lat), lng: roundCoord2(lng) };
}

function createSharedStore() {
  return createSupabasePushStore();
}

export function createPushRouter({
  store = createSharedStore(),
  pushClient = webpush,
  enableRateLimit = true,
  rateLimitMax = 10,
  rateLimitWindowMs = 60 * 1000,
  getConfig = () => ({
    publicKey: process.env.VAPID_PUBLIC?.trim() || "",
    privateKey: process.env.VAPID_PRIVATE?.trim() || "",
    subject: process.env.VAPID_SUBJECT?.trim() || "",
  }),
} = {}) {
  const router = Router();

  const limiter = rateLimit({
    windowMs: rateLimitWindowMs,
    limit: rateLimitMax,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: {
      error: "Too many notification requests. Please wait a minute and try again.",
    },
  });

  if (enableRateLimit) {
    router.use(limiter);
  }

  // Test endpoint: sends ONLY the fixed server-side message to an owned subscription.
  router.post("/", async (req, res) => {
    const { publicKey, privateKey, subject } = getConfig();
    if (!publicKey || !privateKey || !subject || !store.isConfigured()) {
      return res.status(503).json({
        error: "Push test service is not fully configured on the server.",
      });
    }

    const bodyObj = req.body;
    if (!bodyObj || typeof bodyObj !== "object" || Array.isArray(bodyObj)) {
      return res.status(400).json({ error: "Request body must be a JSON object." });
    }

    const endpoint = bodyObj.endpoint ?? bodyObj.subscription?.endpoint;
    if (!isAllowedPushEndpoint(endpoint)) {
      return res.status(400).json({
        error: "Valid HTTPS push subscription endpoint is required.",
      });
    }

    const providedSecret = readSubscriptionSecret(req);
    if (!providedSecret) {
      return res.status(401).json({ error: "Subscription ownership secret is required." });
    }

    try {
      const existing = await store.getSubscriptionByEndpoint(endpoint);
      if (!existing) {
        return res.status(404).json({ error: "Subscription not found." });
      }
      if (!verifySubscriptionSecret(providedSecret, existing.secretHash)) {
        return res.status(401).json({ error: "Unauthorized." });
      }

      pushClient.setVapidDetails(subject, publicKey, privateKey);
      await pushClient.sendNotification(
        { endpoint: existing.endpoint, keys: existing.keys },
        JSON.stringify({
          title: FIXED_TEST_NOTIFICATION.title,
          body: FIXED_TEST_NOTIFICATION.body,
          url: "/",
        })
      );
      return res.status(200).json({ ok: true });
    } catch {
      return res.status(500).json({ error: "Failed to send test notification." });
    }
  });

  return router;
}

export default createPushRouter;

export function createPushManagementRouter({
  store = createSharedStore(),
  pushClient = webpush,
  fetchAlerts = fetchCapAlerts,
  getCensusEntry = () => getCachedSource(sourceRegistry.apCensus.id),
  enableRateLimit = true,
  rateLimitMax = 20,
  dispatchRateLimitMax = 10,
  rateLimitWindowMs = 60 * 1000,
  getVapidConfig = () => ({
    publicKey: process.env.VAPID_PUBLIC?.trim() || "",
    privateKey: process.env.VAPID_PRIVATE?.trim() || "",
    subject: process.env.VAPID_SUBJECT?.trim() || "",
  }),
  getCronSecret = () => process.env.CRON_SECRET?.trim() || "",
} = {}) {
  const router = Router();

  const subLimiter = rateLimit({
    windowMs: rateLimitWindowMs,
    limit: rateLimitMax,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: { error: "Too many subscription requests. Please wait a minute." },
  });

  const dispatchLimiter = rateLimit({
    windowMs: rateLimitWindowMs,
    limit: dispatchRateLimitMax,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: { error: "Too many dispatch requests. Please wait a minute." },
  });

  router.post("/subscribe", ...(enableRateLimit ? [subLimiter] : []), async (req, res) => {
    if (!store.isConfigured()) {
      return res.status(503).json({
        error: "Subscription storage is not configured on the server.",
      });
    }

    const { subscription, district = null, lat = null, lng = null } = req.body || {};
    if (
      !subscription ||
      typeof subscription !== "object" ||
      Array.isArray(subscription) ||
      !isAllowedPushEndpoint(subscription.endpoint) ||
      !validateSubscriptionKeys(subscription)
    ) {
      return res.status(400).json({
        error: "Valid HTTPS push subscription with keys (p256dh, auth) from a supported browser push service is required.",
      });
    }

    const coordCheck = validateOptionalCoords(lat, lng);
    if (!coordCheck.ok) {
      return res.status(400).json({ error: coordCheck.error });
    }

    if (district !== null && district !== undefined && typeof district !== "string") {
      return res.status(400).json({ error: "district must be a string or null." });
    }
    const cleanDistrict =
      typeof district === "string" && district.trim() !== ""
        ? district.trim().slice(0, 80)
        : null;

    try {
      const existing = await store.getSubscriptionByEndpoint(subscription.endpoint);
      const providedSecret = readSubscriptionSecret(req);
      let returnedSecret = null;
      let secretHash = null;

      if (existing) {
        if (!existing.secretHash) {
          return res.status(409).json({
            error: "Subscription already exists without ownership proof. Turn off notifications in your browser and re-enable.",
          });
        }
        if (!verifySubscriptionSecret(providedSecret, existing.secretHash)) {
          return res.status(401).json({
            error: "Ownership secret required to update an existing subscription.",
          });
        }
        secretHash = existing.secretHash;
      } else {
        returnedSecret = crypto.randomBytes(32).toString("hex");
        secretHash = hashSubscriptionSecret(returnedSecret);
      }

      await store.upsertSubscription({
        endpoint: subscription.endpoint,
        keys: {
          p256dh: subscription.keys.p256dh.trim(),
          auth: subscription.keys.auth.trim(),
        },
        secretHash,
        district: cleanDistrict,
        lat: coordCheck.lat,
        lng: coordCheck.lng,
        locationUpdatedAt:
          coordCheck.lat !== null && coordCheck.lng !== null
            ? new Date().toISOString()
            : null,
      });

      return res.status(200).json(
        returnedSecret ? { ok: true, subscriptionSecret: returnedSecret } : { ok: true }
      );
    } catch {
      return res.status(500).json({ error: "Failed to save subscription." });
    }
  });

  // Updates ONLY the latest rounded (lat, lng) on an existing owned subscription row.
  router.post("/location", ...(enableRateLimit ? [subLimiter] : []), async (req, res) => {
    if (!store.isConfigured()) {
      return res.status(503).json({
        error: "Subscription storage is not configured on the server.",
      });
    }
    const { endpoint, lat = null, lng = null, district = null } = req.body || {};
    if (!isAllowedPushEndpoint(endpoint)) {
      return res.status(400).json({ error: "Valid push subscription endpoint is required." });
    }
    const coordCheck = validateOptionalCoords(lat, lng);
    if (!coordCheck.ok) {
      return res.status(400).json({ error: coordCheck.error });
    }
    if (district !== null && district !== undefined && typeof district !== "string") {
      return res.status(400).json({ error: "district must be a string or null." });
    }
    const providedSecret = readSubscriptionSecret(req);
    if (!providedSecret) {
      return res.status(401).json({ error: "Subscription ownership secret is required." });
    }

    const cleanDistrict =
      typeof district === "string" && district.trim() !== ""
        ? district.trim().slice(0, 80)
        : null;

    try {
      const existing = await store.getSubscriptionByEndpoint(endpoint);
      if (!existing) {
        return res.status(404).json({ error: "Subscription not found." });
      }
      if (!verifySubscriptionSecret(providedSecret, existing.secretHash)) {
        return res.status(401).json({ error: "Unauthorized." });
      }

      await store.updateSubscriptionLocation({
        endpoint,
        lat: coordCheck.lat,
        lng: coordCheck.lng,
        district: cleanDistrict,
        locationUpdatedAt:
          coordCheck.lat !== null && coordCheck.lng !== null
            ? new Date().toISOString()
            : null,
      });
      return res.status(200).json({ ok: true, lat: coordCheck.lat, lng: coordCheck.lng });
    } catch {
      return res.status(500).json({ error: "Failed to update location." });
    }
  });

  async function handleUnsubscribe(req, res) {
    if (!store.isConfigured()) {
      return res.status(503).json({
        error: "Subscription storage is not configured on the server.",
      });
    }
    const endpoint = req.body?.endpoint;
    if (!isAllowedPushEndpoint(endpoint)) {
      return res.status(400).json({ error: "Valid push subscription endpoint is required." });
    }
    const providedSecret = readSubscriptionSecret(req);
    if (!providedSecret) {
      return res.status(401).json({ error: "Subscription ownership secret is required." });
    }

    try {
      const existing = await store.getSubscriptionByEndpoint(endpoint);
      if (!existing) {
        return res.status(404).json({ error: "Subscription not found." });
      }
      if (!verifySubscriptionSecret(providedSecret, existing.secretHash)) {
        return res.status(401).json({ error: "Unauthorized." });
      }

      await store.deleteSubscription(endpoint);
      return res.status(200).json({ ok: true });
    } catch {
      return res.status(500).json({ error: "Failed to remove subscription." });
    }
  }

  router.delete("/unsubscribe", ...(enableRateLimit ? [subLimiter] : []), handleUnsubscribe);
  router.post("/unsubscribe", ...(enableRateLimit ? [subLimiter] : []), handleUnsubscribe);

  router.post("/dispatch", ...(enableRateLimit ? [dispatchLimiter] : []), async (req, res) => {
    const cronSecret = getCronSecret();
    const vapidConfig = getVapidConfig();

    if (
      !cronSecret ||
      !vapidConfig.publicKey ||
      !vapidConfig.privateKey ||
      !vapidConfig.subject ||
      !store.isConfigured()
    ) {
      return res.status(503).json({
        error: "Alert dispatch service is not fully configured on the server.",
      });
    }

    const provided = readCronSecretHeader(req);
    if (!secretsMatch(provided, cronSecret)) {
      return res.status(401).json({ error: "Unauthorized." });
    }

    let capRes;
    try {
      const censusValue = getCensusEntry()?.value ?? null;
      const districtNames = getDistrictNames(censusValue);
      capRes = await fetchAlerts({ districtNames });
    } catch (err) {
      console.error("[push:dispatch]", {
        stage: "fetch_alerts",
        name: err instanceof Error ? err.name : "Error",
        httpStatus: Number.isInteger(err?.httpStatus) ? err.httpStatus : null,
        code: typeof err?.code === "string" ? err.code : null,
      });
      return res.status(502).json({
        ok: false,
        error: "IMD alert feed fetch failed.",
      });
    }

    if (
      !capRes ||
      capRes.status === "unavailable" ||
      capRes.error ||
      !Array.isArray(capRes?.value?.alerts)
    ) {
      console.error("[push:dispatch]", {
        stage: "fetch_alerts",
        name: "InvalidFeedResponse",
        httpStatus: null,
        code: capRes?.status === "unavailable" ? "UNAVAILABLE" : "INVALID_SHAPE",
      });
      return res.status(502).json({
        ok: false,
        error: "IMD alert feed fetch failed.",
      });
    }

    try {
      const censusValue = getCensusEntry()?.value ?? null;
      const censusDistricts = Array.isArray(censusValue?.districts) ? censusValue.districts : [];
      const summary = await dispatchNewAlertsToWebPush({
        rawAlerts: capRes.value.alerts,
        store,
        pushClient,
        vapidConfig,
        censusDistricts,
      });
      return res.status(200).json({ ok: true, ...summary });
    } catch (err) {
      console.error("[push:dispatch]", {
        stage: "dispatch_alerts",
        name: err instanceof Error ? err.name : "Error",
        httpStatus: Number.isInteger(err?.httpStatus) ? err.httpStatus : null,
        code: typeof err?.code === "string" ? err.code : null,
      });
      return res.status(500).json({
        ok: false,
        error: "Alert dispatch failed.",
      });
    }
  });

  return router;
}
