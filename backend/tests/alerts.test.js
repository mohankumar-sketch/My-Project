import { describe, it } from "node:test";
import assert from "node:assert/strict";
import express from "express";

import {
  createNotificationService,
  deduplicateAlerts,
} from "../services/notificationService.js";
import { createAlertsRouter } from "../routes/alerts.js";
import {
  TEST_TIMESTAMP,
  fixtureWeatherEntry,
  fixtureCensusEntry,
  fixtureCapEntry,
} from "./fixtures/multiAgentFixture.js";

describe("notificationService & deduplication", () => {
  it("deduplicates IMD CAP and computed zone alerts and preserves source/timestamp", () => {
    const deduped = deduplicateAlerts([
      {
        source: "imd-cap-alerts",
        identifier: "CAP-1",
        headline: "Heavy rain warning",
        sent: TEST_TIMESTAMP,
        severity: "Severe",
      },
      {
        source: "IMD",
        identifier: "CAP-1",
        headline: "Heavy rain warning duplicate",
        sent: TEST_TIMESTAMP,
        severity: "Severe",
      },
      {
        source: "hazard-engine",
        changeType: "escalation",
        district: "FixtureNorth",
        latitude: 17.7,
        longitude: 83.25,
        previousZone: "ORANGE",
        currentZone: "RED",
        severity: "High",
        recommendedAction: "Evacuate immediately to a safe shelter.",
        dataTimestamp: TEST_TIMESTAMP,
      },
      {
        source: "hazard-engine",
        changeType: "escalation",
        district: "FixtureNorth",
        latitude: 17.7,
        longitude: 83.25,
        previousZone: "ORANGE",
        currentZone: "RED",
        severity: "High",
        recommendedAction: "Evacuate immediately to a safe shelter.",
        dataTimestamp: TEST_TIMESTAMP,
      },
    ]);

    assert.equal(deduped.length, 2);
    assert.equal(deduped[0].source, "IMD");
    assert.equal(deduped[0].timestamp, TEST_TIMESTAMP);
    assert.equal(deduped[1].source, "computed");
    assert.equal(deduped[1].timestamp, TEST_TIMESTAMP);
  });

  it("reports pushStatus unavailable when FCM is not configured", async () => {
    const service = createNotificationService({ messagingClient: null });
    const res = await service.dispatchAlerts(
      deduplicateAlerts([
        {
          source: "IMD",
          identifier: "CAP-X",
          headline: "Test",
          sent: TEST_TIMESTAMP,
        },
      ])
    );
    assert.equal(res.pushStatus, "unavailable");
    assert.equal(res.sentCount, 0);
  });

  it("dispatches FCM pushes once per dedupeKey and matches subscriber district", async () => {
    const sentPayloads = [];
    const mockMessaging = {
      async sendEachForMulticast(payload) {
        sentPayloads.push(payload);
        return { successCount: payload.tokens.length, failureCount: 0 };
      },
      async send(payload) {
        sentPayloads.push(payload);
        return "msg-id-1";
      },
    };

    const service = createNotificationService({
      messagingClient: mockMessaging,
      sosTopic: "responders-ap",
    });

    service.registerDevice({ token: "tok-north", district: "FixtureNorth" });
    service.registerDevice({ token: "tok-south", district: "FixtureSouth" });

    const alerts = deduplicateAlerts([
      {
        source: "hazard-engine",
        changeType: "escalation",
        district: "FixtureNorth",
        latitude: 17.7,
        longitude: 83.25,
        previousZone: "ORANGE",
        currentZone: "RED",
        severity: "High",
        recommendedAction: "Evacuate immediately to a safe shelter.",
        dataTimestamp: TEST_TIMESTAMP,
      },
    ]);

    const first = await service.dispatchAlerts(alerts);
    assert.equal(first.pushStatus, "ok");
    assert.equal(first.sentCount, 1);
    assert.deepEqual(sentPayloads[0].tokens, ["tok-north"]);

    // Second dispatch of exact same alert MUST skip duplicate
    const second = await service.dispatchAlerts(alerts);
    assert.equal(second.sentCount, 0);
    assert.equal(second.skippedDuplicates, 1);
    assert.equal(sentPayloads.length, 1);

    // SOS dispatch sends to topic
    const sos = await service.recordSosEvent({
      latitude: 17.7,
      longitude: 83.25,
      district: "FixtureNorth",
    });
    assert.equal(sos.pushStatus, "ok");
    assert.equal(sentPayloads[1].topic, "responders-ap");
  });
});

describe("alerts HTTP routes", () => {
  it("returns 503 unavailable when both weather and CAP feeds are down", async () => {
    const app = express();
    app.use(express.json());
    app.use(
      "/api/alerts",
      createAlertsRouter({
        getWeatherEntry: () => ({ status: "failed", exposedStatus: "unavailable", value: null, fetchedAt: null }),
        getCapEntry: () => ({ status: "failed", exposedStatus: "unavailable", value: null, fetchedAt: null }),
        getCensusEntry: () => ({ status: "ok", value: { districts: [] } }),
        notificationService: createNotificationService({ messagingClient: null }),
      })
    );

    const server = app.listen(0);
    try {
      const addr = server.address();
      const res = await fetch(`http://127.0.0.1:${addr.port}/api/alerts`);
      assert.equal(res.status, 503);
      const body = await res.json();
      assert.equal(body.status, "unavailable");
      assert.equal(body.count, 0);
    } finally {
      server.close();
    }
  });

  it("serves deduplicated IMD + computed alerts and accepts valid SOS coordinates", async () => {
    const app = express();
    app.use(express.json());
    app.use(
      "/api/alerts",
      createAlertsRouter({
        getWeatherEntry: () => fixtureWeatherEntry,
        getCensusEntry: () => fixtureCensusEntry,
        getCapEntry: () => fixtureCapEntry,
        notificationService: createNotificationService({ messagingClient: null }),
      })
    );

    const server = app.listen(0);
    try {
      const addr = server.address();
      const base = `http://127.0.0.1:${addr.port}/api/alerts`;

      const res = await fetch(base);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.status, "ok");
      assert.ok(body.alerts.some((a) => a.source === "IMD"));
      assert.ok(body.alerts.some((a) => a.source === "computed"));
      for (const a of body.alerts) {
        assert.ok(a.source === "IMD" || a.source === "computed");
        assert.ok(a.timestamp);
      }

      // Invalid SOS coords rejected
      const badSos = await fetch(`${base}/sos`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ latitude: 999, longitude: 80 }),
      });
      assert.equal(badSos.status, 400);

      // Valid SOS coords accepted
      const okSos = await fetch(`${base}/sos`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ latitude: 17.7, longitude: 83.25, district: "FixtureNorth" }),
      });
      assert.equal(okSos.status, 201);
      const sosBody = await okSos.json();
      assert.equal(sosBody.status, "received");
      assert.ok(sosBody.receivedAt);
    } finally {
      server.close();
    }
  });
});
