// Automatic background Web Push dispatcher for IMD CAP alerts.
// Reuses notificationService normalization/deduplication, checks persistent Supabase
// storage so alerts are never sent twice, and deletes expired (404/410) subscriptions.

import { deduplicateAlerts } from "./notificationService.js";

function matchesSubscriberDistrict(alert, subscriberDistrict) {
  // Subscribers with no district filter receive all Andhra Pradesh alerts.
  if (!subscriberDistrict || typeof subscriberDistrict !== "string" || subscriberDistrict.trim() === "") {
    return true;
  }
  const target = subscriberDistrict.trim().toLowerCase();
  const candidates = [];
  if (typeof alert?.district === "string" && alert.district.trim()) {
    candidates.push(alert.district.trim().toLowerCase());
  }
  if (Array.isArray(alert?.areas)) {
    for (const area of alert.areas) {
      if (typeof area?.areaDesc === "string" && area.areaDesc.trim()) {
        candidates.push(area.areaDesc.trim().toLowerCase());
      }
    }
  }
  // If the alert covers broad AP without naming specific districts, notify everyone.
  if (candidates.length === 0) return true;
  return candidates.some((name) => name.includes(target) || target.includes(name));
}

function buildNotificationPayload(alert) {
  const title = String(alert?.title || "ALERTX IMD Alert").slice(0, 100);
  const parts = [
    alert?.severity || null,
    alert?.recommendedAction || alert?.description || null,
  ].filter(Boolean);
  const body = (parts.join(" · ") || "Open ALERTX to view full alert details.").slice(0, 300);
  return JSON.stringify({ title, body, url: "/", tag: alert?.dedupeKey || undefined });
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
} = {}) {
  const normalized = deduplicateAlerts(rawAlerts);
  if (normalized.length === 0) {
    return {
      fetchedAlerts: 0,
      newAlerts: 0,
      skippedDuplicates: 0,
      subscriberCount: 0,
      sentCount: 0,
      removedExpiredCount: 0,
      failedCount: 0,
    };
  }

  const keys = normalized.map((a) => a.dedupeKey);
  const alreadySent = await store.getDispatchedKeys(keys);
  const freshAlerts = normalized.filter((a) => !alreadySent.has(a.dedupeKey));
  const skippedDuplicates = normalized.length - freshAlerts.length;

  if (freshAlerts.length === 0) {
    return {
      fetchedAlerts: normalized.length,
      newAlerts: 0,
      skippedDuplicates,
      subscriberCount: 0,
      sentCount: 0,
      removedExpiredCount: 0,
      failedCount: 0,
    };
  }

  const subscriptions = await store.listSubscriptions();
  if (subscriptions.length === 0) {
    // Do NOT mark alerts as dispatched before any subscriber exists? Actually marking them
    // prevents flooding brand-new subscribers with days-old alerts on their first check.
    await store.markAlertsDispatched(freshAlerts);
    return {
      fetchedAlerts: normalized.length,
      newAlerts: freshAlerts.length,
      skippedDuplicates,
      subscriberCount: 0,
      sentCount: 0,
      removedExpiredCount: 0,
      failedCount: 0,
    };
  }

  pushClient.setVapidDetails(
    vapidConfig.subject,
    vapidConfig.publicKey,
    vapidConfig.privateKey
  );

  const expiredEndpoints = new Set();
  const alertsToMark = [];
  let sentCount = 0;
  let failedCount = 0;
  let deferredForRetryCount = 0;

  for (const alert of freshAlerts) {
    const payload = buildNotificationPayload(alert);
    let alertHadTransientFailure = false;

    for (const sub of subscriptions) {
      if (expiredEndpoints.has(sub.endpoint)) continue;
      if (!matchesSubscriberDistrict(alert, sub.district)) continue;

      try {
        await pushClient.sendNotification(
          { endpoint: sub.endpoint, keys: sub.keys },
          payload
        );
        sentCount += 1;
      } catch (err) {
        if (isExpiredSubscriptionError(err)) {
          expiredEndpoints.add(sub.endpoint);
        } else {
          failedCount += 1;
          alertHadTransientFailure = true;
        }
      }
    }

    if (alertHadTransientFailure) {
      // Do NOT mark this alert as dispatched so the next scheduled run retries it.
      deferredForRetryCount += 1;
    } else {
      alertsToMark.push(alert);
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

  if (alertsToMark.length > 0) {
    await store.markAlertsDispatched(alertsToMark);
  }

  return {
    fetchedAlerts: normalized.length,
    newAlerts: freshAlerts.length,
    skippedDuplicates,
    subscriberCount: subscriptions.length,
    sentCount,
    removedExpiredCount,
    failedCount,
    deferredForRetryCount,
  };
}
