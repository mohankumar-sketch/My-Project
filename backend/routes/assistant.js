// Rule-based AlertX AI endpoint: POST /api/assistant/chat
// No LLM, no API keys, strict input validation and rate limiting.

import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { sourceRegistry, getCachedSource } from "../config/source-registry.js";
import {
  DEFAULT_OSRM_BASE_URL,
  DEFAULT_ROUTING_TIMEOUT_MS,
  fetchOsrmRoadRoute,
  planAssistantResponse,
} from "../services/assistantService.js";
import { ALLOWED_COMMANDS, MAX_MESSAGE_LENGTH } from "../services/assistantParser.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_SHELTERS_PATH = path.resolve(
  __dirname,
  "..",
  "data",
  "ap_shelters.json"
);

async function defaultLoadSheltersGeoJson(sheltersPath = DEFAULT_SHELTERS_PATH) {
  try {
    const raw = await readFile(sheltersPath, "utf8");
    return JSON.parse(raw);
  } catch {
    return { type: "FeatureCollection", features: [] };
  }
}

function validatePosition(pos) {
  if (pos === undefined || pos === null) return { ok: true, value: null };
  if (typeof pos !== "object" || Array.isArray(pos)) {
    return { ok: false, error: "position must be an object with latitude and longitude." };
  }
  const { latitude, longitude } = pos;
  if (
    typeof latitude !== "number" ||
    !Number.isFinite(latitude) ||
    latitude < -90 ||
    latitude > 90 ||
    typeof longitude !== "number" ||
    !Number.isFinite(longitude) ||
    longitude < -180 ||
    longitude > 180
  ) {
    return {
      ok: false,
      error: "position.latitude (-90..90) and position.longitude (-180..180) must be finite numbers.",
    };
  }
  return { ok: true, value: { latitude, longitude } };
}

export function createAssistantRouter({
  getWeatherEntry = () => getCachedSource(sourceRegistry.openMeteo.id),
  getCensusEntry = () => getCachedSource(sourceRegistry.apCensus.id),
  loadShelters = () => defaultLoadSheltersGeoJson(),
  routeFetcher = fetchOsrmRoadRoute,
  osrmBaseUrl = DEFAULT_OSRM_BASE_URL,
  routingTimeoutMs = DEFAULT_ROUTING_TIMEOUT_MS,
  enableRateLimit = true,
} = {}) {
  const router = Router();

  const limiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 30,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: { error: "Too many AlertX AI requests. Please wait a moment and try again." },
  });

  if (enableRateLimit) {
    router.use(limiter);
  }

  router.post("/chat", async (req, res) => {
    const body = req.body;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return res.status(400).json({ error: "Request body must be a JSON object." });
    }

    const {
      message = "",
      command = null,
      position = null,
      excludedShelterIds = [],
      lastShelterId = null,
      lastPlace = null,
    } = body;
    if (typeof message !== "string") {
      return res.status(400).json({ error: "message must be a string." });
    }

    let cleanCommand = null;
    if (command !== null && command !== undefined) {
      if (typeof command !== "string") {
        return res.status(400).json({ error: "command must be a string or null." });
      }
      const lowerCmd = command.trim().toLowerCase();
      if (lowerCmd !== "" && !ALLOWED_COMMANDS.includes(lowerCmd)) {
        return res.status(400).json({
          error: `command must be one of: ${ALLOWED_COMMANDS.join(", ")}.`,
        });
      }
      cleanCommand = lowerCmd === "" ? null : lowerCmd;
    }

    if (lastShelterId !== null && lastShelterId !== undefined && typeof lastShelterId !== "string") {
      return res.status(400).json({ error: "lastShelterId must be a string or null." });
    }
    const cleanLastShelterId =
      typeof lastShelterId === "string" && lastShelterId.trim() !== ""
        ? lastShelterId.trim()
        : null;

    const posCheck = validatePosition(position);
    if (!posCheck.ok) {
      return res.status(400).json({ error: posCheck.error });
    }

    let cleanLastPlace = null;
    if (lastPlace !== null && lastPlace !== undefined) {
      const lpCheck = validatePosition(lastPlace);
      if (!lpCheck.ok) {
        return res.status(400).json({ error: `lastPlace: ${lpCheck.error}` });
      }
      cleanLastPlace = lpCheck.value
        ? {
            name:
              typeof lastPlace.name === "string" && lastPlace.name.trim()
                ? lastPlace.name.trim().slice(0, 120)
                : null,
            latitude: lpCheck.value.latitude,
            longitude: lpCheck.value.longitude,
          }
        : null;
    }

    if (!Array.isArray(excludedShelterIds) || excludedShelterIds.length > 100) {
      return res.status(400).json({
        error: "excludedShelterIds must be an array of at most 100 shelter IDs.",
      });
    }
    const cleanExcluded = excludedShelterIds.filter(
      (id) => typeof id === "string" && id.trim() !== ""
    );

    const wantsStream =
      body.stream === true ||
      String(req.headers.accept || "").includes("application/x-ndjson");

    if (wantsStream) {
      res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache, no-transform");
      res.setHeader("Connection", "keep-alive");
      res.flushHeaders?.();
    }

    const writeLine = (obj) => {
      if (!res.writableEnded) {
        res.write(`${JSON.stringify(obj)}\n`);
      }
    };

    try {
      const sheltersGeoJson = await loadShelters();
      const result = await planAssistantResponse({
        message: message.slice(0, MAX_MESSAGE_LENGTH),
        command: cleanCommand,
        position: posCheck.value,
        excludedShelterIds: cleanExcluded,
        lastShelterId: cleanLastShelterId,
        lastPlace: cleanLastPlace,
        weatherEntry: getWeatherEntry(),
        censusData: getCensusEntry()?.value ?? null,
        sheltersGeoJson,
        routeFetcher,
        osrmBaseUrl,
        routingTimeoutMs,
        onProgress: wantsStream
          ? (step) => writeLine({ type: "progress", step })
          : null,
      });

      if (wantsStream) {
        writeLine({ type: "result", data: result });
        return res.end();
      }
      return res.json(result);
    } catch {
      const errMsg = "AlertX AI encountered an unexpected error.";
      if (wantsStream) {
        writeLine({ type: "error", error: errMsg });
        return res.end();
      }
      return res.status(500).json({ error: errMsg });
    }
  });

  return router;
}

export default createAssistantRouter;
