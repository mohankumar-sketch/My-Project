// Firebase Cloud Messaging (FCM) push notification service, device token registry,
// alert deduplication ledger, and SOS event log.
// Never sends synthetic alerts; reports pushStatus "unavailable" when FCM is unconfigured.

import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import admin from "firebase-admin";

const MAX_DEDUPE_KEYS = 5_000;
const MAX_SOS_EVENTS = 1_000;

function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

export function buildAlertDedupeKey(alert) {
  if (!alert || typeof alert !== "object") return null;

  if (alert.source === "IMD") {
    const id = alert.id || alert.identifier || alert.link;
    if (id) return `IMD:${String(id).trim()}`;
    return `IMD:${alert.title || alert.headline || "unknown"}:${alert.timestamp || alert.sent || "na"}`;
  }

  // Computed zone-change alert
  const district = alert.district ?? "unknown";
  const lat = isFiniteNumber(alert.latitude) ? alert.latitude : "na";
  const lon = isFiniteNumber(alert.longitude) ? alert.longitude : "na";
  const prev = alert.previousZone ?? "none";
  const curr = alert.currentZone ?? alert.zone ?? "unknown";
  const changeType = alert.changeType ?? "change";
  return `computed:${changeType}:${district}:${lat}:${lon}:${prev}->${curr}`;
}

export function normalizeAlertForDelivery(rawAlert) {
  const isCap = rawAlert?.source === "imd-cap-alerts" || rawAlert?.source === "IMD";
  const source = isCap ? "IMD" : "computed";
  const timestamp = isCap
    ? rawAlert?.sent ?? rawAlert?.onset ?? rawAlert?.timestamp ?? null
    : rawAlert?.dataTimestamp ?? rawAlert?.timestamp ?? null;

  const title = isCap
    ? rawAlert?.headline || rawAlert?.event || "IMD CAP Alert"
    : rawAlert?.changeType === "escalation"
      ? `Zone escalated to ${rawAlert?.currentZone} (${rawAlert?.district || "Coastal AP"})`
      : rawAlert?.changeType === "deescalation"
        ? `Zone changed to ${rawAlert?.currentZone} (${rawAlert?.district || "Coastal AP"})`
        : `${rawAlert?.currentZone || "Hazard"} zone active (${rawAlert?.district || "Coastal AP"})`;

  const normalized = {
    source,
    timestamp,
    expires: isCap ? rawAlert?.expires ?? null : rawAlert?.expires ?? null,
    title,
    description: isCap ? rawAlert?.description ?? null : null,
    severity: rawAlert?.severity ?? null,
    severityColor:
      typeof rawAlert?.severityColor === "string" && rawAlert.severityColor.trim()
        ? rawAlert.severityColor.trim().toLowerCase()
        : null,
    urgency: isCap ? rawAlert?.urgency ?? null : null,
    certainty: isCap ? rawAlert?.certainty ?? null : null,
    recommendedAction: isCap
      ? rawAlert?.instruction ?? null
      : rawAlert?.recommendedAction ?? null,
    district: rawAlert?.district ?? null,
    latitude: isFiniteNumber(rawAlert?.latitude) ? rawAlert.latitude : null,
    longitude: isFiniteNumber(rawAlert?.longitude) ? rawAlert.longitude : null,
    previousZone: rawAlert?.previousZone ?? null,
    currentZone: rawAlert?.currentZone ?? null,
    changeType: rawAlert?.changeType ?? null,
    areas: Array.isArray(rawAlert?.areas) ? rawAlert.areas : [],
    link: isCap ? rawAlert?.link ?? null : null,
    id: rawAlert?.id ?? rawAlert?.identifier ?? null,
  };

  normalized.dedupeKey = buildAlertDedupeKey(normalized);
  if (!normalized.id) {
    normalized.id = normalized.dedupeKey;
  }
  return normalized;
}

export function deduplicateAlerts(rawAlerts = []) {
  const seen = new Set();
  const unique = [];

  for (const raw of rawAlerts) {
    const normalized = normalizeAlertForDelivery(raw);
    if (!normalized.dedupeKey || seen.has(normalized.dedupeKey)) {
      continue;
    }
    seen.add(normalized.dedupeKey);
    unique.push(normalized);
  }
  return unique;
}

function initFirebaseMessaging() {
  try {
    if (admin.apps.length > 0) {
      return admin.messaging();
    }
    const jsonEnv = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
    const pathEnv = process.env.FIREBASE_SERVICE_ACCOUNT_PATH?.trim();

    let serviceAccount = null;
    if (jsonEnv) {
      serviceAccount = JSON.parse(jsonEnv);
    } else if (pathEnv) {
      serviceAccount = JSON.parse(readFileSync(pathEnv, "utf8"));
    } else {
      return null;
    }

    admin.initializeApp({
      credential: admin.credential.cert(serviceAccount),
    });
    return admin.messaging();
  } catch {
    return null;
  }
}

export function createNotificationService({
  messagingClient = undefined,
  stepDeg = 0.25,
  sosTopic = process.env.FCM_SOS_TOPIC?.trim() || null,
  logger = console,
} = {}) {
  const devices = new Map(); // fcmToken -> { token, userId, district, latitude, longitude, updatedAt }
  const sentDedupeKeys = new Map(); // dedupeKey -> sentAt
  const sosEvents = [];

  const getMessaging = () => {
    if (messagingClient !== undefined) return messagingClient;
    return initFirebaseMessaging();
  };

  function rememberKey(key, timestamp) {
    if (sentDedupeKeys.size >= MAX_DEDUPE_KEYS) {
      const oldestKey = sentDedupeKeys.keys().next().value;
      if (oldestKey !== undefined) sentDedupeKeys.delete(oldestKey);
    }
    sentDedupeKeys.set(key, timestamp);
  }

  function registerDevice({ token, userId = null, district = null, latitude = null, longitude = null }) {
    if (typeof token !== "string" || token.trim() === "") {
      throw new Error("A valid FCM device token is required.");
    }
    const cleanToken = token.trim();
    const record = {
      token: cleanToken,
      userId: userId ?? null,
      district:
        typeof district === "string" && district.trim() !== ""
          ? district.trim()
          : null,
      latitude: isFiniteNumber(latitude) ? latitude : null,
      longitude: isFiniteNumber(longitude) ? longitude : null,
      updatedAt: new Date().toISOString(),
    };
    devices.set(cleanToken, record);
    return { ...record };
  }

  function matchDevicesForAlert(alert) {
    const matched = [];
    const half = stepDeg / 2;

    for (const dev of devices.values()) {
      if (alert.source === "computed") {
        const districtMatch =
          dev.district &&
          alert.district &&
          dev.district.toLowerCase() === alert.district.toLowerCase();
        const coordsMatch =
          isFiniteNumber(dev.latitude) &&
          isFiniteNumber(dev.longitude) &&
          isFiniteNumber(alert.latitude) &&
          isFiniteNumber(alert.longitude) &&
          Math.abs(dev.latitude - alert.latitude) <= half &&
          Math.abs(dev.longitude - alert.longitude) <= half;

        if (districtMatch || coordsMatch) {
          matched.push(dev.token);
        }
      } else {
        // IMD CAP alert
        const areaText = [
          alert.title,
          alert.description,
          ...(Array.isArray(alert.areas) ? alert.areas.map((a) => a?.areaDesc) : []),
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();

        if (!dev.district) {
          matched.push(dev.token);
        } else if (
          areaText.includes(dev.district.toLowerCase()) ||
          areaText.includes("andhra pradesh")
        ) {
          matched.push(dev.token);
        }
      }
    }

    return matched;
  }

  async function dispatchAlerts(alerts = []) {
    const messaging = getMessaging();
    const newAlerts = alerts.filter(
      (a) => a?.dedupeKey && !sentDedupeKeys.has(a.dedupeKey)
    );

    if (!messaging) {
      return {
        pushStatus: "unavailable",
        reason: "FCM is not configured",
        attempted: 0,
        sentCount: 0,
        skippedDuplicates: alerts.length - newAlerts.length,
      };
    }

    let sentCount = 0;
    let attempted = 0;

    for (const alert of newAlerts) {
      const tokens = matchDevicesForAlert(alert);
      if (tokens.length === 0) continue;

      attempted += tokens.length;
      try {
        const response = await messaging.sendEachForMulticast({
          tokens,
          notification: {
            title: alert.title,
            body:
              alert.recommendedAction ||
              alert.description ||
              `Source: ${alert.source}`,
          },
          data: {
            id: String(alert.id ?? ""),
            dedupeKey: String(alert.dedupeKey ?? ""),
            source: String(alert.source ?? ""),
            severity: String(alert.severity ?? ""),
            timestamp: String(alert.timestamp ?? ""),
            recommendedAction: String(alert.recommendedAction ?? ""),
          },
          android: {
            priority: "high",
          },
        });

        sentCount += response?.successCount ?? 0;
        if ((response?.successCount ?? 0) > 0) {
          rememberKey(alert.dedupeKey, new Date().toISOString());
        }
      } catch (err) {
        logger.error?.(`[fcm] failed to dispatch alert ${alert.dedupeKey}: ${err.message}`);
      }
    }

    return {
      pushStatus: "ok",
      attempted,
      sentCount,
      skippedDuplicates: alerts.length - newAlerts.length,
    };
  }

  async function recordSosEvent({
    userId = null,
    latitude,
    longitude,
    accuracy = null,
    district = null,
    note = null,
  }) {
    const event = {
      eventId: crypto.randomUUID(),
      userId,
      latitude,
      longitude,
      accuracy: isFiniteNumber(accuracy) ? accuracy : null,
      district:
        typeof district === "string" && district.trim() !== ""
          ? district.trim()
          : null,
      note:
        typeof note === "string" && note.trim() !== ""
          ? note.trim().slice(0, 280)
          : null,
      receivedAt: new Date().toISOString(),
    };

    if (sosEvents.length >= MAX_SOS_EVENTS) {
      sosEvents.shift();
    }
    sosEvents.push(event);

    const messaging = getMessaging();
    let pushStatus = "unavailable";
    if (messaging && sosTopic) {
      try {
        await messaging.send({
          topic: sosTopic,
          notification: {
            title: "ALERTX SOS Received",
            body: `Coordinates: ${latitude.toFixed(5)}, ${longitude.toFixed(5)}${event.district ? ` (${event.district})` : ""}`,
          },
          data: {
            eventId: event.eventId,
            latitude: String(latitude),
            longitude: String(longitude),
            receivedAt: event.receivedAt,
            source: "sos",
          },
          android: { priority: "high" },
        });
        pushStatus = "ok";
      } catch (err) {
        logger.error?.(`[fcm] failed to broadcast SOS ${event.eventId}: ${err.message}`);
        pushStatus = "failed";
      }
    }

    return { event, pushStatus };
  }

  return {
    registerDevice,
    dispatchAlerts,
    recordSosEvent,
    getDeviceCount: () => devices.size,
    getSosEvents: () => [...sosEvents],
    getPushStatus: () => (getMessaging() ? "ok" : "unavailable"),
  };
}
