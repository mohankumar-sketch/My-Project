// Live telemetry source registry, in-memory cache, retry/backoff, and refresh scheduler.
// Strictly follows the zero-mock policy: failures expose status "unavailable" and never substitute fake values.

export const sourceRegistry = Object.freeze({
  openMeteo: Object.freeze({
    id: "open-meteo",
    name: "Open-Meteo",
    url: process.env.OPEN_METEO_URL || "https://api.open-meteo.com/v1/forecast",
    fields: Object.freeze([
      "wind_speed_10m",
      "wind_gusts_10m",
      "precipitation",
      "surface_pressure",
      "elevation",
    ]),
    refreshIntervalMs: 10 * 60 * 1000, // 10 min
    fetchedBy: "source-registry.js",
    mode: "scheduled",
  }),
  imdCapAlerts: Object.freeze({
    id: "imd-cap-alerts",
    name: "IMD CAP Alerts",
    url:
      process.env.CAP_FEED_URL ||
      "https://sachet.ndma.gov.in/cap_public_website/FetchAllAlertDetails",
    fetchXmlBaseUrl:
      "https://sachet.ndma.gov.in/cap_public_website/FetchXMLFile",
    fields: Object.freeze(["cap_xml_alerts"]),
    refreshIntervalMs: 15 * 60 * 1000, // 15 min
    fetchedBy: "source-registry.js",
    mode: "scheduled",
  }),
  apCensus: Object.freeze({
    id: "ap-census",
    name: "AP Census",
    url: "data/ap_districts_census.json",
    fields: Object.freeze(["district_population", "geometry"]),
    refreshIntervalMs: null, // on boot
    fetchedBy: "server.js",
    mode: "boot",
  }),
});

const SOURCES_BY_ID = new Map(
  Object.values(sourceRegistry).map((source) => [source.id, source])
);

const DEFAULT_RETRY_OPTIONS = Object.freeze({
  maxRetries: 3,
  baseDelayMs: 500,
  maxDelayMs: 10_000,
});

function createInitialCacheEntry() {
  return {
    value: null,
    fetchedAt: null,
    lastAttemptAt: null,
    status: "failed", // internal cache status: "ok" | "stale" | "failed"
    error: null,
    etag: null,
    consecutiveFailures: 0,
  };
}

const cache = new Map();
const inFlight = new Map();
const timers = new Map();

function ensureSource(sourceId) {
  const source = SOURCES_BY_ID.get(sourceId);
  if (!source) {
    throw new Error(`Unknown telemetry source: ${sourceId}`);
  }
  if (!cache.has(sourceId)) {
    cache.set(sourceId, createInitialCacheEntry());
  }
  return source;
}

// Initialize cache entries for all registered sources.
for (const source of Object.values(sourceRegistry)) {
  cache.set(source.id, createInitialCacheEntry());
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function retryWithBackoff(fn, options = {}) {
  const maxRetries = options.maxRetries ?? DEFAULT_RETRY_OPTIONS.maxRetries;
  const baseDelayMs = options.baseDelayMs ?? DEFAULT_RETRY_OPTIONS.baseDelayMs;
  const maxDelayMs = options.maxDelayMs ?? DEFAULT_RETRY_OPTIONS.maxDelayMs;
  const sleep = options.sleep ?? defaultSleep;
  const onRetry = options.onRetry;

  let lastError;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      return await fn(attempt);
    } catch (err) {
      lastError = err;
      if (attempt >= maxRetries || err?.nonRetryable) {
        break;
      }
      const delayMs = Math.min(maxDelayMs, baseDelayMs * 2 ** attempt);
      if (typeof onRetry === "function") {
        onRetry({ attempt: attempt + 1, delayMs, error: err });
      }
      await sleep(delayMs);
    }
  }
  throw lastError;
}

export function recordSourceSuccess(sourceId, value, meta = {}) {
  ensureSource(sourceId);
  const now = new Date().toISOString();
  const entry = {
    value,
    fetchedAt: meta.fetchedAt || now,
    lastAttemptAt: now,
    status: "ok",
    error: null,
    etag: meta.etag ?? null,
    consecutiveFailures: 0,
  };
  cache.set(sourceId, entry);
  return { ...entry };
}

export function recordSourceNotModified(sourceId, meta = {}) {
  ensureSource(sourceId);
  const existing = cache.get(sourceId);
  const now = new Date().toISOString();
  const entry = {
    ...existing,
    lastAttemptAt: now,
    status: existing.fetchedAt ? "ok" : "failed",
    error: existing.fetchedAt ? null : "Received 304 Not Modified without cached value",
    etag: meta.etag ?? existing.etag,
    consecutiveFailures: existing.fetchedAt ? 0 : existing.consecutiveFailures + 1,
  };
  cache.set(sourceId, entry);
  return { ...entry };
}

export function recordSourceFailure(sourceId, error) {
  ensureSource(sourceId);
  const existing = cache.get(sourceId);
  const now = new Date().toISOString();
  const hasPreviousValue = existing.value !== null && existing.fetchedAt !== null;
  const errorMessage =
    error instanceof Error ? error.message : String(error || "Unknown error");

  const entry = {
    value: hasPreviousValue ? existing.value : null,
    fetchedAt: hasPreviousValue ? existing.fetchedAt : null,
    lastAttemptAt: now,
    status: hasPreviousValue ? "stale" : "failed",
    error: errorMessage,
    etag: existing.etag,
    consecutiveFailures: existing.consecutiveFailures + 1,
  };
  cache.set(sourceId, entry);
  return { ...entry };
}

export function getCachedSource(sourceId) {
  ensureSource(sourceId);
  const entry = cache.get(sourceId);
  const exposedStatus = entry.status === "ok" ? "ok" : "unavailable";
  return {
    value: entry.value,
    fetchedAt: entry.fetchedAt,
    lastAttemptAt: entry.lastAttemptAt,
    status: entry.status,
    exposedStatus,
    error: entry.error,
    etag: entry.etag,
    consecutiveFailures: entry.consecutiveFailures,
  };
}

export function getTelemetryStatus() {
  const sources = Object.values(sourceRegistry).map((source) => {
    const entry = getCachedSource(source.id);
    return {
      id: source.id,
      name: source.name,
      url: source.url,
      fields: [...source.fields],
      refreshIntervalMs: source.refreshIntervalMs,
      fetchedBy: source.fetchedBy,
      mode: source.mode,
      status: entry.exposedStatus, // "ok" or "unavailable"
      cacheStatus: entry.status, // "ok" | "stale" | "failed"
      lastFetchedAt: entry.fetchedAt,
      lastAttemptAt: entry.lastAttemptAt,
      consecutiveFailures: entry.consecutiveFailures,
      error: entry.error,
      hasValue: entry.value !== null,
    };
  });

  return {
    generatedAt: new Date().toISOString(),
    sources,
  };
}

export async function refreshSource(sourceId, fetcher, options = {}) {
  ensureSource(sourceId);
  if (inFlight.has(sourceId)) {
    return inFlight.get(sourceId);
  }

  const logger = options.logger ?? console;
  const run = (async () => {
    try {
      const current = getCachedSource(sourceId);
      const result = await retryWithBackoff(
        () => fetcher({ etag: current.etag, previousValue: current.value }),
        {
          ...options.retryOptions,
          onRetry: ({ attempt, delayMs, error }) => {
            logger.warn?.(
              `[telemetry:${sourceId}] attempt ${attempt} failed (${error.message}); retrying in ${delayMs}ms`
            );
          },
        }
      );

      if (result && result.notModified) {
        return recordSourceNotModified(sourceId, { etag: result.etag });
      }

      if (
        result &&
        typeof result === "object" &&
        Object.prototype.hasOwnProperty.call(result, "value") &&
        Object.prototype.hasOwnProperty.call(result, "etag")
      ) {
        return recordSourceSuccess(sourceId, result.value, {
          etag: result.etag,
          fetchedAt: result.fetchedAt,
        });
      }

      return recordSourceSuccess(sourceId, result);
    } catch (err) {
      logger.error?.(
        `[telemetry:${sourceId}] refresh failed: ${err instanceof Error ? err.message : String(err)}`
      );
      return recordSourceFailure(sourceId, err);
    } finally {
      inFlight.delete(sourceId);
    }
  })();

  inFlight.set(sourceId, run);
  return run;
}

export function startScheduler({
  fetchers = {},
  retryOptions,
  logger = console,
  runImmediately = true,
} = {}) {
  stopScheduler();

  const initialRuns = [];

  for (const source of Object.values(sourceRegistry)) {
    if (source.mode !== "scheduled" || !source.refreshIntervalMs) {
      continue;
    }
    const fetcher = fetchers[source.id];
    if (typeof fetcher !== "function") {
      recordSourceFailure(
        source.id,
        new Error(`No fetcher registered for scheduled source "${source.id}"`)
      );
      continue;
    }

    if (runImmediately) {
      initialRuns.push(refreshSource(source.id, fetcher, { retryOptions, logger }));
    }

    const handle = setInterval(() => {
      void refreshSource(source.id, fetcher, { retryOptions, logger });
    }, source.refreshIntervalMs);

    if (typeof handle.unref === "function") {
      handle.unref();
    }
    timers.set(source.id, handle);
  }

  return Promise.allSettled(initialRuns);
}

export function stopScheduler() {
  for (const handle of timers.values()) {
    clearInterval(handle);
  }
  timers.clear();
}

export function resetTelemetryCache() {
  stopScheduler();
  inFlight.clear();
  for (const source of Object.values(sourceRegistry)) {
    cache.set(source.id, createInitialCacheEntry());
  }
}
