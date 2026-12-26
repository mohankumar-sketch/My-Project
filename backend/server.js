// ALERTX backend entry point.
// Loads and validates AP census data on boot, starts live telemetry scheduling,
// and exposes telemetry status health endpoint.

import "dotenv/config";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import cors from "cors";
import { rateLimit } from "express-rate-limit";
import {
  sourceRegistry,
  recordSourceSuccess,
  recordSourceFailure,
  getCachedSource,
  getTelemetryStatus,
  startScheduler,
  stopScheduler,
} from "./config/source-registry.js";
import {
  DEFAULT_CENSUS_PATH,
  loadCensus,
  getDistrictNames,
} from "./services/censusService.js";
import { fetchCoastalWeather } from "./services/weatherService.js";
import { fetchCapAlerts } from "./services/capService.js";
import { createHazardRouter } from "./routes/hazard.js";
import { createRelocationRouter } from "./routes/relocation.js";
import { createAuthRouter } from "./routes/auth.js";
import { createSheltersRouter } from "./routes/shelters.js";
import { createAlertsRouter } from "./routes/alerts.js";
import { createAssistantRouter } from "./routes/assistant.js";
import { createPushRouter, createPushManagementRouter } from "./routes/push.js";

const FAILED_RETRY_COOLDOWN_MS = 15_000;

function isSourceDue(source, entry, nowMs = Date.now()) {
  if (!entry?.lastAttemptAt) return true;
  if (!source.refreshIntervalMs) return false;
  const lastMs = Date.parse(entry.lastAttemptAt);
  if (Number.isNaN(lastMs)) return true;
  // Retry quickly after a cold-start failure/abort instead of staying unavailable for 10-15 min.
  const intervalMs =
    entry.status === "failed" || !entry.value
      ? Math.min(source.refreshIntervalMs, FAILED_RETRY_COOLDOWN_MS)
      : source.refreshIntervalMs;
  return nowMs - lastMs >= intervalMs;
}

export function createApp({ lazyInit = process.env.VERCEL === "1" } = {}) {
  const app = express();
  // Trust Vercel's single edge proxy hop so rate limiters key on each real client IP.
  app.set("trust proxy", 1);

  // Baseline security headers on all API responses.
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    res.setHeader("Permissions-Policy", "camera=(), microphone=()");
    next();
  });

  const isProd = process.env.NODE_ENV === "production" || process.env.VERCEL === "1";
  const allowedOrigins = String(process.env.ALLOWED_ORIGIN || "")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);
  const devFallbackOrigins = ["http://localhost:5173", "http://127.0.0.1:5173"];
  const effectiveOrigins = allowedOrigins.length > 0 ? allowedOrigins : isProd ? [] : devFallbackOrigins;

  app.use(
    cors({
      origin(origin, callback) {
        // Non-browser requests (cron, curl, server-to-server) have no Origin header.
        if (!origin) return callback(null, true);
        if (effectiveOrigins.includes(origin)) return callback(null, true);
        return callback(null, false);
      },
    })
  );
  app.use(express.json({ limit: "32kb" }));
  let censusInitPromise = null;
  let refreshInFlight = null;

  if (lazyInit) {
    app.use(async (_req, _res, next) => {
      try {
        const cachedCensus = getCachedSource(sourceRegistry.apCensus.id);
        if (!cachedCensus.value && !censusInitPromise) {
          censusInitPromise = initializeTelemetry({
            startTelemetryScheduler: false,
          }).finally(() => {
            censusInitPromise = null;
          });
        }
        if (censusInitPromise) {
          await censusInitPromise;
        }

        const nowMs = Date.now();
        const weatherDue = isSourceDue(
          sourceRegistry.openMeteo,
          getCachedSource(sourceRegistry.openMeteo.id),
          nowMs
        );
        const capDue = isSourceDue(
          sourceRegistry.imdCapAlerts,
          getCachedSource(sourceRegistry.imdCapAlerts.id),
          nowMs
        );

        if ((weatherDue || capDue) && !refreshInFlight) {
          const censusNow = getCachedSource(sourceRegistry.apCensus.id);
          const districtNames = getDistrictNames(censusNow.value);
          const tasks = [];
          if (weatherDue) {
            tasks.push(
              fetchCoastalWeather({ censusData: censusNow.value })
                .then((data) => recordSourceSuccess(sourceRegistry.openMeteo.id, data))
                .catch((err) => recordSourceFailure(sourceRegistry.openMeteo.id, err))
            );
          }
          if (capDue) {
            tasks.push(
              fetchCapAlerts({ districtNames })
                .then((res) =>
                  recordSourceSuccess(sourceRegistry.imdCapAlerts.id, res.value, {
                    etag: res.etag,
                  })
                )
                .catch((err) => recordSourceFailure(sourceRegistry.imdCapAlerts.id, err))
            );
          }
          refreshInFlight = Promise.allSettled(tasks).finally(() => {
            refreshInFlight = null;
          });
        }
        if (refreshInFlight) {
          await refreshInFlight;
        }
      } catch {
        // Endpoints expose truthful "unavailable" state on failure.
      }
      next();
    });
  }

  app.get("/api/telemetry/status", (_req, res) => {
    res.json(getTelemetryStatus());
  });

  const readLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 60,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: { error: "Too many requests. Please wait a moment." },
  });
  const relocationLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 30,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: { error: "Too many relocation requests. Please wait a moment." },
  });

  app.use("/api/auth", createAuthRouter());
  app.use("/api/hazard", readLimiter, createHazardRouter());
  app.use("/api/relocation", relocationLimiter, createRelocationRouter());
  app.use("/api/shelters", readLimiter, createSheltersRouter());
  app.use("/api/alerts", createAlertsRouter());
  app.use("/api/assistant", createAssistantRouter());
  app.use("/api/send", createPushRouter());
  app.use("/api/push", createPushManagementRouter());

  return app;
}

export async function initializeTelemetry({
  censusPath = DEFAULT_CENSUS_PATH,
  logger = console,
  retryOptions,
  startTelemetryScheduler = true,
  fetchImpl,
} = {}) {
  // 1. Load and validate static AP district census on boot.
  let censusData = null;
  try {
    censusData = await loadCensus(censusPath);
    recordSourceSuccess(sourceRegistry.apCensus.id, censusData);
    logger.info?.(
      `[census] loaded and validated ${censusData.districts.length} district(s) from ${censusPath}`
    );
    if (censusData.districts.length === 0) {
      logger.warn?.(
        "[census] ap_districts_census.json contains 0 districts; Open-Meteo grid derivation will report unavailable until geometry is populated"
      );
    }
  } catch (err) {
    recordSourceFailure(sourceRegistry.apCensus.id, err);
    logger.error?.(`[census] failed to load or validate: ${err.message}`);
  }

  // 2. Start scheduled live telemetry fetchers.
  if (startTelemetryScheduler) {
    void startScheduler({
      logger,
      retryOptions,
      fetchers: {
        [sourceRegistry.openMeteo.id]: async () => {
          const cachedCensus = getCachedSource(sourceRegistry.apCensus.id);
          return fetchCoastalWeather({
            censusData: cachedCensus.value,
            fetchImpl,
          });
        },
        [sourceRegistry.imdCapAlerts.id]: async ({ etag }) => {
          const cachedCensus = getCachedSource(sourceRegistry.apCensus.id);
          const districtNames = getDistrictNames(cachedCensus.value);
          return fetchCapAlerts({
            etag,
            districtNames,
            fetchImpl,
          });
        },
      },
    });
  }

  return { censusData };
}

export async function startServer({
  port = Number(process.env.PORT) || 3000,
  censusPath = DEFAULT_CENSUS_PATH,
  logger = console,
} = {}) {
  await initializeTelemetry({ censusPath, logger });

  const app = createApp();
  const server = app.listen(port, () => {
    logger.info?.(`[alertx] backend listening on port ${port}`);
  });

  const shutdown = () => {
    stopScheduler();
    server.close(() => {
      logger.info?.("[alertx] server closed");
    });
  };

  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);

  return { app, server };
}

const app = createApp();
export default app;

const isMainModule =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  startServer().catch((err) => {
    console.error("[alertx] fatal startup error:", err);
    process.exitCode = 1;
  });
}
