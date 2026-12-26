// Express Web Push route mounted at POST /api/send.
// Used both locally and on Vercel (vercel.json rewrites /api/(.*) to backend/server.js).

import crypto from "node:crypto";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import * as webpush from "web-push";
import { sourceRegistry, getCachedSource } from "../config/source-registry.js";
import { getDistrictNames } from "../services/censusService.js";
import { fetchCapAlerts } from "../services/capService.js";
import { createSupabasePushStore } from "../services/pushStore.js";
import { dispatchNewAlertsToWebPush } from "../services/webPushDispatcher.js";

export const MAX_TITLE_LENGTH = 100;
export const MAX_BODY_LENGTH = 300;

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

export function createPushRouter({
  pushClient = webpush,
  enableRateLimit = true,
  rateLimitMax = 10,
  rateLimitWindowMs = 60 * 1000,
  getConfig = () => ({
    publicKey: process.env.VAPID_PUBLIC?.trim() || "",
    privateKey: process.env.VAPID_PRIVATE?.trim() || "",
    subject: process.env.VAPID_SUBJECT?.trim() || "mailto:you@example.com",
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

  router.post("/", async (req, res) => {
    const { publicKey, privateKey, subject } = getConfig();
    if (!publicKey || !privateKey) {
      return res.status(503).json({
        error: "VAPID_PUBLIC and VAPID_PRIVATE are not configured on the server.",
      });
    }

    const bodyObj = req.body;
    if (!bodyObj || typeof bodyObj !== "object" || Array.isArray(bodyObj)) {
      return res.status(400).json({ error: "Request body must be a JSON object." });
    }

    const { subscription, title = "ALERTX", body = "New update" } = bodyObj;
    if (
      !subscription ||
      typeof subscription !== "object" ||
      Array.isArray(subscription) ||
      !isAllowedPushEndpoint(subscription.endpoint)
    ) {
      return res.status(400).json({
        error: "Valid HTTPS push subscription from a supported browser push service is required.",
      });
    }

    if (typeof title !== "string" || typeof body !== "string") {
      return res.status(400).json({ error: "title and body must be strings." });
    }

    const cleanTitle = title.trim();
    const cleanBody = body.trim();
    if (cleanTitle.length === 0 || cleanTitle.length > MAX_TITLE_LENGTH) {
      return res.status(400).json({
        error: `title must be between 1 and ${MAX_TITLE_LENGTH} characters.`,
      });
    }
    if (cleanBody.length > MAX_BODY_LENGTH) {
      return res.status(400).json({
        error: `body must be at most ${MAX_BODY_LENGTH} characters.`,
      });
    }

    try {
      pushClient.setVapidDetails(subject, publicKey, privateKey);
      await pushClient.sendNotification(
        subscription,
        JSON.stringify({ title: cleanTitle, body: cleanBody })
      );
      return res.status(200).json({ ok: true });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to send push notification.",
      });
    }
  });

  return router;
}

export default createPushRouter;

function secretsMatch(provided, expected) {
  if (typeof provided !== "string" || typeof expected !== "string") return false;
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length || a.length === 0) return false;
  return crypto.timingSafeEqual(a, b);
}

function readCronSecretHeader(req) {
  const auth = String(req.headers.authorization || "").trim();
  if (auth.toLowerCase().startsWith("bearer ")) {
    return auth.slice(7).trim();
  }
  return String(req.headers["x-cron-secret"] || "").trim();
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

export function createPushManagementRouter({
  store = createSupabasePushStore(),
  pushClient = webpush,
  fetchAlerts = fetchCapAlerts,
  getCensusEntry = () => getCachedSource(sourceRegistry.apCensus.id),
  enableRateLimit = true,
  rateLimitMax = 20,
  rateLimitWindowMs = 60 * 1000,
  getVapidConfig = () => ({
    publicKey: process.env.VAPID_PUBLIC?.trim() || "",
    privateKey: process.env.VAPID_PRIVATE?.trim() || "",
    subject: process.env.VAPID_SUBJECT?.trim() || "mailto:you@example.com",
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

  router.post("/subscribe", ...(enableRateLimit ? [subLimiter] : []), async (req, res) => {
    if (!store.isConfigured()) {
      return res.status(503).json({
        error: "Supabase subscription storage is not configured on the server.",
      });
    }

    const { subscription, district = null } = req.body || {};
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

    if (district !== null && district !== undefined && typeof district !== "string") {
      return res.status(400).json({ error: "district must be a string or null." });
    }
    const cleanDistrict =
      typeof district === "string" && district.trim() !== ""
        ? district.trim().slice(0, 80)
        : null;

    try {
      await store.upsertSubscription({
        endpoint: subscription.endpoint,
        keys: {
          p256dh: subscription.keys.p256dh.trim(),
          auth: subscription.keys.auth.trim(),
        },
        district: cleanDistrict,
      });
      return res.status(200).json({ ok: true });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to save subscription.",
      });
    }
  });

  async function handleUnsubscribe(req, res) {
    if (!store.isConfigured()) {
      return res.status(503).json({
        error: "Supabase subscription storage is not configured on the server.",
      });
    }
    const endpoint = req.body?.endpoint;
    if (!isAllowedPushEndpoint(endpoint)) {
      return res.status(400).json({ error: "Valid push subscription endpoint is required." });
    }
    try {
      await store.deleteSubscription(endpoint);
      return res.status(200).json({ ok: true });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to remove subscription.",
      });
    }
  }

  router.delete("/unsubscribe", ...(enableRateLimit ? [subLimiter] : []), handleUnsubscribe);
  router.post("/unsubscribe", ...(enableRateLimit ? [subLimiter] : []), handleUnsubscribe);

  router.post("/dispatch", async (req, res) => {
    const cronSecret = getCronSecret();
    const vapidConfig = getVapidConfig();

    if (!cronSecret || !vapidConfig.publicKey || !vapidConfig.privateKey || !store.isConfigured()) {
      return res.status(503).json({
        error: "Server is missing CRON_SECRET, VAPID keys, or Supabase configuration.",
      });
    }

    const provided = readCronSecretHeader(req);
    if (!secretsMatch(provided, cronSecret)) {
      return res.status(401).json({ error: "Unauthorized." });
    }

    try {
      const districtNames = getDistrictNames(getCensusEntry()?.value ?? null);
      const capRes = await fetchAlerts({ districtNames });
      if (
        !capRes ||
        capRes.status === "unavailable" ||
        capRes.error ||
        !Array.isArray(capRes?.value?.alerts)
      ) {
        return res.status(502).json({
          ok: false,
          error: "IMD CAP alert feed fetch failed or returned invalid data.",
        });
      }
      const rawAlerts = capRes.value.alerts;
      const summary = await dispatchNewAlertsToWebPush({
        rawAlerts,
        store,
        pushClient,
        vapidConfig,
      });
      return res.status(200).json({ ok: true, ...summary });
    } catch (err) {
      return res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : "Alert dispatch failed.",
      });
    }
  });

  return router;
}
