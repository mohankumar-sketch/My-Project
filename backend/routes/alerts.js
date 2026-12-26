// Live alerts, FCM device registration, and SOS dispatch routes.
// Strictly derived from live Open-Meteo zone changes and SACHET/IMD CAP alerts.
// Never sends synthetic alerts or accepts fake SOS coordinates.

import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { sourceRegistry, getCachedSource } from "../config/source-registry.js";
import { runHazardAgent } from "../agents/hazardAgent.js";
import { runAlertAgent } from "../agents/alertAgent.js";
import {
  createNotificationService,
  deduplicateAlerts,
} from "../services/notificationService.js";

function isValidLat(val) {
  return typeof val === "number" && Number.isFinite(val) && val >= -90 && val <= 90;
}

function isValidLon(val) {
  return typeof val === "number" && Number.isFinite(val) && val >= -180 && val <= 180;
}

export function createAlertsRouter({
  getWeatherEntry = () => getCachedSource(sourceRegistry.openMeteo.id),
  getCensusEntry = () => getCachedSource(sourceRegistry.apCensus.id),
  getCapEntry = () => getCachedSource(sourceRegistry.imdCapAlerts.id),
  notificationService = createNotificationService(),
  stepDeg = 0.25,
  enableRateLimit = true,
} = {}) {
  const router = Router();
  let previousZones = null;

  const alertsReadLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 60,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: { error: "Too many alert requests. Please wait a moment." },
  });
  const devicesLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 20,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: { error: "Too many device registration requests. Please wait a moment." },
  });
  // Generous limit so panicked users retrying SOS are never blocked, while stopping automated floods.
  const sosLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 30,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: { error: "Too many SOS requests. If this is an emergency, call 112 immediately." },
  });

  router.get("/", ...(enableRateLimit ? [alertsReadLimiter] : []), async (req, res) => {
    const district =
      typeof req.query.district === "string" && req.query.district.trim() !== ""
        ? req.query.district.trim()
        : null;

    const weatherEntry = getWeatherEntry();
    const censusEntry = getCensusEntry();
    const capEntry = getCapEntry();

    const hazardOutput = runHazardAgent({
      weatherEntry,
      censusData: censusEntry?.value ?? null,
      stepDeg,
    });

    const alertOutput = runAlertAgent({
      hazardOutput,
      previousZones,
      capEntry,
      districtFilter: district,
    });

    const hasWeatherLocations =
      Array.isArray(weatherEntry?.value?.locations) &&
      weatherEntry.value.locations.length > 0;
    const hasCapData = Array.isArray(capEntry?.value?.alerts);

    if (hasWeatherLocations) {
      previousZones = alertOutput.outputs.nextZoneSnapshot;
    }

    const alerts = deduplicateAlerts(alertOutput.outputs.alerts);
    const pushResult = await notificationService.dispatchAlerts(alerts);

    const weatherOk = weatherEntry?.exposedStatus === "ok";
    const capOk = capEntry?.exposedStatus === "ok";

    const status =
      !weatherOk && !capOk
        ? "unavailable"
        : weatherOk && capOk
          ? "ok"
          : "partial";

    const payload = {
      status,
      pushStatus: pushResult.pushStatus,
      lastFetchedAt: {
        weather: weatherEntry?.fetchedAt ?? null,
        capAlerts: capEntry?.fetchedAt ?? null,
      },
      count: alerts.length,
      alerts,
      warnings: alertOutput.warnings,
    };

    if (!hasWeatherLocations && !hasCapData) {
      return res.status(503).json(payload);
    }
    return res.json(payload);
  });

  router.post("/devices", ...(enableRateLimit ? [devicesLimiter] : []), (req, res) => {
    const { token, district, latitude, longitude } = req.body || {};
    if (typeof token !== "string" || token.trim() === "" || token.length > 512) {
      return res.status(400).json({ error: "A valid FCM device token is required." });
    }
    if (district !== undefined && district !== null && (typeof district !== "string" || district.length > 80)) {
      return res.status(400).json({ error: "district must be a string up to 80 characters." });
    }
    if (latitude !== undefined && latitude !== null && !isValidLat(latitude)) {
      return res.status(400).json({ error: "latitude must be a valid number between -90 and 90." });
    }
    if (longitude !== undefined && longitude !== null && !isValidLon(longitude)) {
      return res.status(400).json({ error: "longitude must be a valid number between -180 and 180." });
    }

    const saved = notificationService.registerDevice({
      token,
      userId: null,
      district: district ?? null,
      latitude: latitude ?? null,
      longitude: longitude ?? null,
    });

    return res.status(201).json({
      status: "registered",
      pushStatus: notificationService.getPushStatus(),
      device: {
        district: saved.district,
        hasCoordinates: saved.latitude !== null && saved.longitude !== null,
        updatedAt: saved.updatedAt,
      },
    });
  });

  router.post("/sos", ...(enableRateLimit ? [sosLimiter] : []), async (req, res) => {
    const { latitude, longitude, accuracy, district, note } = req.body || {};
    if (!isValidLat(latitude) || !isValidLon(longitude)) {
      return res.status(400).json({
        error: "Valid finite latitude (-90..90) and longitude (-180..180) are required for SOS.",
      });
    }
    if (district !== undefined && district !== null && (typeof district !== "string" || district.length > 80)) {
      return res.status(400).json({ error: "district must be a string up to 80 characters." });
    }
    if (note !== undefined && note !== null && (typeof note !== "string" || note.length > 500)) {
      return res.status(400).json({ error: "note must be a string up to 500 characters." });
    }

    const { event, pushStatus } = await notificationService.recordSosEvent({
      userId: null,
      latitude,
      longitude,
      accuracy: typeof accuracy === "number" && Number.isFinite(accuracy) ? accuracy : null,
      district: typeof district === "string" ? district : null,
      note: typeof note === "string" ? note : null,
    });

    return res.status(201).json({
      status: "received",
      eventId: event.eventId,
      receivedAt: event.receivedAt,
      pushStatus,
      coordinates: {
        latitude: event.latitude,
        longitude: event.longitude,
      },
    });
  });

  return router;
}

export default createAlertsRouter;
