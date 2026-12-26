// Location-based Web Push dispatcher for ORANGE and RED alerts ONLY.
// - Matches each subscriber's rounded (lat, lng) against CAP polygon/circle boundaries
//   (falling back to AP district polygon + areaDesc matching when CAP has no geometry).
// - Tracks duplicates PER USER (endpoint, alert_id, tier), so a user who moves into an
//   active alert area still receives it, and a user already notified of ORANGE gets
//   notified again if the alert escalates to RED.
// - Deletes expired delivery records once alerts expire and removes 404/410 subscriptions.
// - Does NOT record failed deliveries (500/timeout) so they are retried on the next run.

import { deduplicateAlerts } from "./notificationService.js";
import {
  TIER_RANK,
  classifyAlertTier,
  matchAlertToSubscriber,
  resolveAlertExpiryIso,
} from "./geoAlertMatcher.js";

function buildNotificationPayload(alert, tier) {
  const prefix = tier === "RED" ? "RED ALERT: " : "ORANGE ALERT: ";
  const rawTitle = String(alert?.title || "IMD Weather Alert");
  const title = (rawTitle.toUpperCase().startsWith(tier) ? rawTitle : `${prefix}${rawTitle}`).slice(
    0,
    100
  );
  const parts = [
    alert?.recommendedAction || alert?.description || null,
  ].filter(Boolean);
  const body = (parts.join(" · ") || "Open ALERTX to view affected zones and nearby shelters.").slice(
    0,
    300
  );
  return JSON.stringify({
    title,
    body,
    url: "/",
    tag: `${alert?.dedupeKey || "alert"}:${tier}`,
  });
}

function isExpiredSubscriptionError(err) {
  const code = Number(err?.statusCode);
  return code === 404 || code === 410;
}

export async function dispatchNewAlertsToWebPush({
  rawAlerts = [],
  store,
  pushClient,
  vapidConfig,
  censusDistricts = [],
  nowMs = Date.now(),
} = {}) {
  const nowIso = new Date(nowMs).toISOString();

  // Always prune expired delivery records first so the table stays clean.
  if (typeof store.deleteExpiredDeliveries === "function") {
    await store.deleteExpiredDeliveries(nowIso);
  }

  const normalized = deduplicateAlerts(rawAlerts);
  const eligibleAlerts = [];
  for (const alert of normalized) {
    const tier = classifyAlertTier(alert);
    if (!tier) continue; // Only ORANGE and RED alerts are pushed.
    const expiresAt = resolveAlertExpiryIso(alert, nowMs);
    if (Date.parse(expiresAt) <= nowMs) continue; // Skip already-expired alerts.
    eligibleAlerts.push({ ...alert, tier, expiresAt });
  }

  const filteredOutNonDanger = normalized.length - eligibleAlerts.length;
  if (eligibleAlerts.length === 0) {
    return {
      fetchedAlerts: normalized.length,
      eligibleAlerts: 0,
      filteredOutNonDanger,
      subscriberCount: 0,
      sentCount: 0,
      escalatedCount: 0,
      skippedDuplicates: 0,
      removedExpiredCount: 0,
      failedCount: 0,
      deferredForRetryCount: 0,
    };
  }

  const subscriptions = await store.listSubscriptions();
  if (subscriptions.length === 0) {
    return {
      fetchedAlerts: normalized.length,
      eligibleAlerts: eligibleAlerts.length,
      filteredOutNonDanger,
      subscriberCount: 0,
      sentCount: 0,
      escalatedCount: 0,
      skippedDuplicates: 0,
      removedExpiredCount: 0,
      failedCount: 0,
      deferredForRetryCount: 0,
    };
  }

  const alertIds = eligibleAlerts.map((a) => a.dedupeKey);
  const priorDeliveries = await store.listDeliveriesForAlerts(alertIds);

  pushClient.setVapidDetails(
    vapidConfig.subject,
    vapidConfig.publicKey,
    vapidConfig.privateKey
  );

  const expiredEndpoints = new Set();
  const deliveriesToRecord = [];
  let sentCount = 0;
  let escalatedCount = 0;
  let skippedDuplicates = 0;
  let failedCount = 0;
  let deferredForRetryCount = 0;

  for (const alert of eligibleAlerts) {
    const payload = buildNotificationPayload(alert, alert.tier);
    const newRank = TIER_RANK[alert.tier] ?? 0;

    for (const sub of subscriptions) {
      if (expiredEndpoints.has(sub.endpoint)) continue;
      if (!matchAlertToSubscriber({ alert, subscriber: sub, censusDistricts })) {
        continue;
      }

      const key = `${sub.endpoint}::${alert.dedupeKey}`;
      const previousTier = priorDeliveries.get(key) ?? null;
      const previousRank = previousTier ? (TIER_RANK[previousTier] ?? 0) : 0;

      if (previousRank >= newRank) {
        skippedDuplicates += 1;
        continue;
      }

      const isEscalation = previousTier === "ORANGE" && alert.tier === "RED";

      try {
        await pushClient.sendNotification(
          { endpoint: sub.endpoint, keys: sub.keys },
          payload
        );
        sentCount += 1;
        if (isEscalation) escalatedCount += 1;
        deliveriesToRecord.push({
          endpoint: sub.endpoint,
          alertId: alert.dedupeKey,
          tier: alert.tier,
          expiresAt: alert.expiresAt,
        });
        priorDeliveries.set(key, alert.tier);
      } catch (err) {
        if (isExpiredSubscriptionError(err)) {
          expiredEndpoints.add(sub.endpoint);
        } else {
          // Transient error: do NOT record delivery so this user is retried next run.
          failedCount += 1;
          deferredForRetryCount += 1;
        }
      }
    }
  }

  let removedExpiredCount = 0;
  for (const endpoint of expiredEndpoints) {
    try {
      await store.deleteSubscription(endpoint);
      removedExpiredCount += 1;
    } catch {
      failedCount += 1;
    }
  }

  const validDeliveries = deliveriesToRecord.filter(
    (d) => !expiredEndpoints.has(d.endpoint)
  );
  if (validDeliveries.length > 0) {
    await store.recordUserDeliveries(validDeliveries);
  }

  return {
    fetchedAlerts: normalized.length,
    eligibleAlerts: eligibleAlerts.length,
    filteredOutNonDanger,
    subscriberCount: subscriptions.length,
    sentCount,
    escalatedCount,
    skippedDuplicates,
    removedExpiredCount,
    failedCount,
    deferredForRetryCount,
  };
}
