import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";

import {
  sourceRegistry,
  refreshSource,
  recordSourceSuccess,
  resetTelemetryCache,
} from "../config/source-registry.js";
import { createApp } from "../server.js";

describe("end-to-end failure modes (never invent data)", () => {
  beforeEach(() => resetTelemetryCache());
  afterEach(() => resetTelemetryCache());

  it("exposes unavailable across status, hazard, relocation, and alerts when Open-Meteo and CAP are down", async () => {
    await refreshSource(
      sourceRegistry.openMeteo.id,
      async () => {
        throw new Error("Open-Meteo HTTP 503");
      },
      {
        retryOptions: { maxRetries: 1, baseDelayMs: 1, sleep: async () => {} },
        logger: { warn() {}, error() {} },
      }
    );
    await refreshSource(
      sourceRegistry.imdCapAlerts.id,
      async () => {
        throw new Error("CAP feed timeout");
      },
      {
        retryOptions: { maxRetries: 1, baseDelayMs: 1, sleep: async () => {} },
        logger: { warn() {}, error() {} },
      }
    );

    const app = createApp();
    const server = app.listen(0);
    try {
      const base = `http://127.0.0.1:${server.address().port}`;

      const statusRes = await fetch(`${base}/api/telemetry/status`);
      assert.equal(statusRes.status, 200);
      const statusBody = await statusRes.json();
      const om = statusBody.sources.find((s) => s.id === "open-meteo");
      const cap = statusBody.sources.find((s) => s.id === "imd-cap-alerts");
      assert.equal(om.status, "unavailable");
      assert.equal(om.lastFetchedAt, null);
      assert.equal(cap.status, "unavailable");
      assert.equal(cap.lastFetchedAt, null);

      const hazRes = await fetch(`${base}/api/hazard/zones`);
      assert.equal(hazRes.status, 503);
      const hazBody = await hazRes.json();
      assert.equal(hazBody.status, "unavailable");
      assert.equal(hazBody.pointCount, 0);

      const relRes = await fetch(`${base}/api/relocation/plan`);
      assert.equal(relRes.status, 503);
      const relBody = await relRes.json();
      assert.equal(relBody.status, "unavailable");
      assert.equal(relBody.summary.assignedPopulation, 0);

      const alertRes = await fetch(`${base}/api/alerts`);
      assert.equal(alertRes.status, 503);
      const alertBody = await alertRes.json();
      assert.equal(alertBody.status, "unavailable");
      assert.equal(alertBody.count, 0);

      // No GPS coordinates -> SOS must reject with 400 rather than inventing coordinates.
      const sosRes = await fetch(`${base}/api/alerts/sos`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ latitude: null, longitude: null }),
      });
      assert.equal(sosRes.status, 400);
    } finally {
      server.close();
    }
  });

  it("reports alerts status unavailable (not partial) when stale weather exists and both live sources fail", async () => {
    recordSourceSuccess(sourceRegistry.openMeteo.id, {
      source: "open-meteo",
      locations: [
        {
          latitude: 17.5,
          longitude: 83.2,
          district: "AuditDistrict",
          elevation: 5,
          current: {
            time: "2026-12-20T09:00",
            windGusts10m: 20,
            surfacePressure: 1012,
            precipitation: 0,
          },
        },
      ],
    });
    // Now Open-Meteo fails -> stale (exposedStatus: "unavailable"), CAP never succeeded -> failed.
    await refreshSource(
      sourceRegistry.openMeteo.id,
      async () => {
        throw new Error("upstream down");
      },
      {
        retryOptions: { maxRetries: 0, baseDelayMs: 1, sleep: async () => {} },
        logger: { warn() {}, error() {} },
      }
    );

    const app = createApp();
    const server = app.listen(0);
    try {
      const base = `http://127.0.0.1:${server.address().port}`;
      const alertRes = await fetch(`${base}/api/alerts`);
      const alertBody = await alertRes.json();
      assert.equal(alertBody.status, "unavailable");
      assert.ok(alertBody.lastFetchedAt.weather);
      assert.equal(alertBody.lastFetchedAt.capAlerts, null);
    } finally {
      server.close();
    }
  });
});
