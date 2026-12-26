import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import {
  sourceRegistry,
  retryWithBackoff,
  recordSourceSuccess,
  recordSourceFailure,
  getCachedSource,
  getTelemetryStatus,
  refreshSource,
  resetTelemetryCache,
} from "../config/source-registry.js";
import {
  DEFAULT_CENSUS_PATH,
  loadCensus,
  validateCensusSchema,
  deriveCoastalGridPoints,
} from "../services/censusService.js";
import { fetchCoastalWeather, buildOpenMeteoUrl } from "../services/weatherService.js";
import {
  parseCapOrRssXml,
  isAndhraPradeshAlert,
  fetchCapAlerts,
} from "../services/capService.js";
import { createApp, initializeTelemetry } from "../server.js";

describe("source-registry", () => {
  beforeEach(() => resetTelemetryCache());
  afterEach(() => resetTelemetryCache());

  it("defines the three required sources with exact refresh intervals", () => {
    assert.equal(sourceRegistry.openMeteo.refreshIntervalMs, 10 * 60 * 1000);
    assert.equal(sourceRegistry.openMeteo.fetchedBy, "source-registry.js");
    assert.match(sourceRegistry.openMeteo.url, /api\.open-meteo\.com/);

    assert.equal(sourceRegistry.imdCapAlerts.refreshIntervalMs, 15 * 60 * 1000);
    assert.equal(sourceRegistry.imdCapAlerts.fetchedBy, "source-registry.js");
    assert.match(sourceRegistry.imdCapAlerts.url, /sachet\.ndma\.gov\.in/);

    assert.equal(sourceRegistry.apCensus.refreshIntervalMs, null);
    assert.equal(sourceRegistry.apCensus.fetchedBy, "server.js");
    assert.equal(sourceRegistry.apCensus.url, "data/ap_districts_census.json");
  });

  it("retries with exponential backoff and succeeds on later attempt", async () => {
    const delays = [];
    let calls = 0;
    const result = await retryWithBackoff(
      async () => {
        calls += 1;
        if (calls < 3) throw new Error(`fail-${calls}`);
        return "ok-value";
      },
      {
        maxRetries: 3,
        baseDelayMs: 100,
        maxDelayMs: 1000,
        sleep: async (ms) => delays.push(ms),
      }
    );

    assert.equal(result, "ok-value");
    assert.equal(calls, 3);
    assert.deepEqual(delays, [100, 200]);
  });

  it("stops retrying immediately for nonRetryable errors", async () => {
    let calls = 0;
    await assert.rejects(
      () =>
        retryWithBackoff(
          async () => {
            calls += 1;
            const err = new Error("missing geometry");
            err.nonRetryable = true;
            throw err;
          },
          { maxRetries: 3, baseDelayMs: 10, sleep: async () => {} }
        ),
      /missing geometry/
    );
    assert.equal(calls, 1);
  });

  it("transitions cache ok -> stale -> unavailable exposed status without faking values", () => {
    recordSourceFailure(sourceRegistry.openMeteo.id, new Error("network down"));
    let entry = getCachedSource(sourceRegistry.openMeteo.id);
    assert.equal(entry.status, "failed");
    assert.equal(entry.exposedStatus, "unavailable");
    assert.equal(entry.value, null);
    assert.equal(entry.fetchedAt, null);

    recordSourceSuccess(sourceRegistry.openMeteo.id, { pointCount: 1 });
    entry = getCachedSource(sourceRegistry.openMeteo.id);
    assert.equal(entry.status, "ok");
    assert.equal(entry.exposedStatus, "ok");
    assert.ok(entry.fetchedAt);

    const priorFetchedAt = entry.fetchedAt;
    recordSourceFailure(sourceRegistry.openMeteo.id, new Error("timeout"));
    entry = getCachedSource(sourceRegistry.openMeteo.id);
    assert.equal(entry.status, "stale");
    assert.equal(entry.exposedStatus, "unavailable");
    assert.equal(entry.fetchedAt, priorFetchedAt);
    assert.deepEqual(entry.value, { pointCount: 1 });
  });

  it("handles 304 Not Modified via refreshSource", async () => {
    recordSourceSuccess(sourceRegistry.imdCapAlerts.id, { alerts: [] }, { etag: "v1" });
    await refreshSource(
      sourceRegistry.imdCapAlerts.id,
      async ({ etag }) => {
        assert.equal(etag, "v1");
        return { notModified: true, etag: "v1" };
      },
      { logger: { warn() {}, error() {} } }
    );
    const entry = getCachedSource(sourceRegistry.imdCapAlerts.id);
    assert.equal(entry.status, "ok");
    assert.equal(entry.exposedStatus, "ok");
    assert.equal(entry.etag, "v1");
  });
});

describe("censusService", () => {
  it("loads and validates the repository ap_districts_census.json file", async () => {
    const data = await loadCensus(DEFAULT_CENSUS_PATH);
    assert.equal(validateCensusSchema(data).valid, true);
    assert.ok(Array.isArray(data.districts));
  });

  it("rejects invalid census schemas", () => {
    const invalid = validateCensusSchema({
      metadata: { source: 123, lastUpdated: null },
      districts: [{ name: "", population: -5, geometry: { type: "Point", coordinates: [0, 0] } }],
    });
    assert.equal(invalid.valid, false);
    assert.ok(invalid.errors.length >= 4);
  });

  it("derives coastal grid points purely from polygon geometry", () => {
    const sampleCensus = {
      metadata: { source: "test-fixture", lastUpdated: null },
      districts: [
        {
          name: "TestCoastal",
          population: 1000,
          coastal: true,
          geometry: {
            type: "Polygon",
            coordinates: [
              [
                [80.0, 16.0],
                [80.6, 16.0],
                [80.6, 16.6],
                [80.0, 16.6],
                [80.0, 16.0],
              ],
            ],
          },
        },
        {
          name: "TestInland",
          population: 500,
          coastal: false,
          geometry: {
            type: "Polygon",
            coordinates: [
              [
                [78.0, 15.0],
                [78.5, 15.0],
                [78.5, 15.5],
                [78.0, 15.5],
                [78.0, 15.0],
              ],
            ],
          },
        },
      ],
    };

    const points = deriveCoastalGridPoints(sampleCensus, { stepDeg: 0.25 });
    assert.ok(points.length > 0);
    for (const pt of points) {
      assert.equal(pt.district, "TestCoastal");
      assert.ok(pt.longitude >= 80.0 && pt.longitude <= 80.6);
      assert.ok(pt.latitude >= 16.0 && pt.latitude <= 16.6);
    }
  });
});

describe("weatherService", () => {
  it("fails cleanly without hardcoded coordinates when census has no geometry", async () => {
    await assert.rejects(
      () =>
        fetchCoastalWeather({
          censusData: { metadata: { source: null, lastUpdated: null }, districts: [] },
          fetchImpl: async () => {
            throw new Error("should not call network");
          },
        }),
      (err) => err.nonRetryable === true && /No coastal AP grid points/.test(err.message)
    );
  });

  it("builds Open-Meteo query URL with required fields and normalizes response", async () => {
    const sampleCensus = {
      metadata: { source: "test-fixture", lastUpdated: null },
      districts: [
        {
          name: "FixtureDistrict",
          population: null,
          coastal: true,
          geometry: {
            type: "Polygon",
            coordinates: [
              [
                [80.1, 16.1],
                [80.3, 16.1],
                [80.3, 16.3],
                [80.1, 16.3],
                [80.1, 16.1],
              ],
            ],
          },
        },
      ],
    };

    const urlStr = buildOpenMeteoUrl([{ latitude: 16.2, longitude: 80.2 }]);
    const parsedUrl = new URL(urlStr);
    assert.equal(parsedUrl.hostname, "api.open-meteo.com");
    assert.match(parsedUrl.searchParams.get("current"), /wind_speed_10m/);
    assert.match(parsedUrl.searchParams.get("current"), /wind_gusts_10m/);
    assert.match(parsedUrl.searchParams.get("current"), /precipitation/);
    assert.match(parsedUrl.searchParams.get("current"), /pressure_msl/);

    const result = await fetchCoastalWeather({
      censusData: sampleCensus,
      stepDeg: 0.25,
      fetchImpl: async () => ({
        ok: true,
        json: async () => ({
          latitude: 16.2,
          longitude: 80.2,
          elevation: 12,
          timezone: "UTC",
          utc_offset_seconds: 0,
          current: {
            time: "2026-12-20T08:00",
            wind_speed_10m: 22.4,
            wind_gusts_10m: 38.1,
            precipitation: 0,
            pressure_msl: 1011.2,
          },
          hourly: {
            time: ["2026-12-20T08:00"],
            wind_speed_10m: [22.4],
            wind_gusts_10m: [38.1],
            precipitation: [0],
            pressure_msl: [1011.2],
          },
        }),
      }),
    });

    assert.equal(result.pointCount, 1);
    assert.equal(result.locations[0].elevation, 12);
    assert.equal(result.locations[0].current.windGusts10m, 38.1);
    assert.equal(result.locations[0].current.pressureMsl, 1011.2);
  });

  it("requests up to 100 points per batch and fetches multiple batches concurrently", async () => {
    const points = Array.from({ length: 120 }, (_, i) => ({
      latitude: Number((14 + i * 0.01).toFixed(4)),
      longitude: 80.5,
      district: "Fixture",
    }));
    const batchSizes = [];
    let inFlight = 0;
    let maxInFlight = 0;

    const result = await fetchCoastalWeather({
      points,
      fetchImpl: async (url) => {
        const parsed = new URL(url);
        const lats = parsed.searchParams.get("latitude").split(",");
        batchSizes.push(lats.length);
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((r) => setTimeout(r, 20));
        inFlight -= 1;
        return {
          ok: true,
          json: async () =>
            lats.map((lat) => ({
              latitude: Number(lat),
              longitude: 80.5,
              elevation: 5,
              current: { wind_speed_10m: 10, wind_gusts_10m: 15, precipitation: 0, pressure_msl: 1012 },
            })),
        };
      },
    });

    assert.deepEqual(batchSizes, [100, 20]);
    assert.equal(maxInFlight, 2);
    assert.equal(result.pointCount, 120);
    assert.equal(result.locations[0].latitude, points[0].latitude);
    assert.equal(result.locations[119].latitude, points[119].latitude);
  });
});

describe("capService", () => {
  it("parses SACHET RSS XML, keeps only AP-relevant alerts, and enriches from CAP XML", async () => {
    const rssXml = `<?xml version="1.0" encoding="UTF-8"?>
      <rss version="2.0">
        <channel>
          <title>SACHET Alerts</title>
          <item>
            <title>Heavy rainfall alert in Andhra Pradesh</title>
            <link>https://sachet.ndma.gov.in/cap_public_website/FetchXMLFile?identifier=AP-1</link>
            <description>Heavy rain expected in coastal Andhra Pradesh</description>
            <pubDate>Sun, 20 Dec 2026 08:00:00 GMT</pubDate>
            <guid>AP-1</guid>
          </item>
          <item>
            <title>Snowfall warning in Himachal Pradesh</title>
            <link>https://sachet.ndma.gov.in/cap_public_website/FetchXMLFile?identifier=HP-1</link>
            <description>Snow expected in Shimla</description>
            <pubDate>Sun, 20 Dec 2026 08:00:00 GMT</pubDate>
            <guid>HP-1</guid>
          </item>
        </channel>
      </rss>`;

    const capDetailXml = `<?xml version="1.0" encoding="UTF-8"?>
      <alert xmlns="urn:oasis:names:tc:emergency:cap:1.2">
        <identifier>AP-1</identifier>
        <sender>apsdma@ap.gov.in</sender>
        <sent>2026-12-20T08:00:00+05:30</sent>
        <status>Actual</status>
        <msgType>Alert</msgType>
        <info>
          <language>en-IN</language>
          <category>Met</category>
          <event>Heavy Rain</event>
          <urgency>Immediate</urgency>
          <severity>Severe</severity>
          <certainty>Likely</certainty>
          <headline>Heavy rain alert</headline>
          <description>Coastal AP heavy rain</description>
          <area>
            <areaDesc>Visakhapatnam, Andhra Pradesh</areaDesc>
            <polygon>17.5,83.0 17.9,83.0 17.9,83.5 17.5,83.5 17.5,83.0</polygon>
          </area>
        </info>
      </alert>`;

    const parsed = parseCapOrRssXml(rssXml);
    assert.equal(parsed.format, "rss");
    assert.equal(parsed.totalFeedItems, 2);
    assert.equal(isAndhraPradeshAlert(parsed.alerts[0]), true);
    assert.equal(isAndhraPradeshAlert(parsed.alerts[1]), false);

    const res = await fetchCapAlerts({
      fetchImpl: async (url) => ({
        status: 200,
        ok: true,
        headers: { get: (h) => (h.toLowerCase() === "etag" ? '"etag-1"' : null) },
        text: async () => (url.includes("FetchXMLFile") ? capDetailXml : rssXml),
      }),
    });

    assert.equal(res.etag, '"etag-1"');
    assert.equal(res.value.totalFeedItems, 2);
    assert.equal(res.value.alertCount, 1);
    assert.equal(res.value.alerts[0].severity, "Severe");
    assert.equal(res.value.alerts[0].areas[0].areaDesc, "Visakhapatnam, Andhra Pradesh");
    assert.equal(res.value.alerts[0].areas[0].polygons.length, 1);
  });

  it("parses SACHET FetchAllAlertDetails JSON and HTML-rendered RSS feeds", () => {
    const jsonFeed = JSON.stringify([
      {
        identifier: 12345,
        severity: "HIGH",
        disaster_type: "Cyclone",
        area_description: "Visakhapatnam, Andhra Pradesh",
        effective_start_time: "Sun Dec 20 17:30:00 IST 2026",
        effective_end_time: "Mon Dec 21 17:30:00 IST 2026",
        warning_message: "Cyclone watch for Visakhapatnam coast",
        alert_source: "IMD",
      },
      {
        identifier: 67890,
        severity: "LOW",
        disaster_type: "Fog",
        area_description: "Shimla, Himachal Pradesh",
        warning_message: "Dense fog in Shimla",
      },
    ]);
    const parsedJson = parseCapOrRssXml(jsonFeed);
    assert.equal(parsedJson.format, "sachet-json");
    assert.equal(parsedJson.totalFeedItems, 2);
    assert.equal(isAndhraPradeshAlert(parsedJson.alerts[0]), true);
    assert.equal(isAndhraPradeshAlert(parsedJson.alerts[1]), false);

    const htmlFeed = `<html><body><dl>
      <dd><a href="https://sachet.ndma.gov.in/cap_public_website/FetchXMLFile?identifier=AP999">Heavy rain in Andhra Pradesh</a></dd>
      <dt><span class="comments">Sun, 20 Dec 2026 10:00:00 GMT</span></dt>
    </dl></body></html>`;
    const parsedHtml = parseCapOrRssXml(htmlFeed);
    assert.equal(parsedHtml.format, "sachet-html");
    assert.equal(parsedHtml.totalFeedItems, 1);
    assert.equal(parsedHtml.alerts[0].identifier, "AP999");
    assert.equal(isAndhraPradeshAlert(parsedHtml.alerts[0]), true);
  });

  it("preserves severityColor from SACHET JSON when enriching with CAP XML", async () => {
    const sachetJson = JSON.stringify([
      {
        identifier: "AP-COLOR-1",
        alert_source: "IMD Visakhapatnam",
        disaster_type: "Heavy Rain",
        severity: "MEDIUM",
        severity_color: "orange",
        severity_level: "Possible",
        area_description: "Visakhapatnam, Andhra Pradesh",
        warning_message: "Heavy rain alert over Visakhapatnam",
        effective_start_time: "2026-12-26T10:00:00+05:30",
        effective_end_time: "2026-12-27T10:00:00+05:30",
      },
    ]);
    const capXml = `<?xml version="1.0" encoding="UTF-8"?>
      <cap:alert xmlns:cap="urn:oasis:names:tc:emergency:cap:1.2">
        <cap:identifier>AP-COLOR-1</cap:identifier>
        <cap:info>
          <cap:language>en-IN</cap:language>
          <cap:event>Heavy Rain</cap:event>
          <cap:severity>Moderate</cap:severity>
          <cap:headline>Heavy rain alert over Visakhapatnam</cap:headline>
          <cap:area>
            <cap:areaDesc>Visakhapatnam district</cap:areaDesc>
            <cap:polygon>17.6,83.1 17.6,83.4 17.9,83.4 17.9,83.1 17.6,83.1</cap:polygon>
          </cap:area>
        </cap:info>
      </cap:alert>`;

    const res = await fetchCapAlerts({
      districtNames: ["Visakhapatnam"],
      fetchImpl: async (url) => ({
        status: 200,
        ok: true,
        headers: {
          get: () =>
            String(url).includes("FetchXMLFile")
              ? "application/xml"
              : "application/json",
        },
        text: async () =>
          String(url).includes("FetchXMLFile") ? capXml : sachetJson,
      }),
    });

    assert.equal(res.value.alerts.length, 1);
    assert.equal(res.value.alerts[0].severity, "Moderate");
    assert.equal(res.value.alerts[0].severityColor, "orange");
    assert.equal(res.value.alerts[0].areas[0].polygons.length, 1);
  });
});

describe("server telemetry status endpoint", () => {
  beforeEach(() => resetTelemetryCache());
  afterEach(() => resetTelemetryCache());

  it("exposes GET /api/telemetry/status and records invalid census failures", async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "alertx-census-"));
    const badPath = path.join(tmpDir, "bad_census.json");
    await writeFile(badPath, "{ invalid json", "utf8");

    try {
      await initializeTelemetry({
        censusPath: badPath,
        startTelemetryScheduler: false,
        logger: { info() {}, warn() {}, error() {} },
      });

      const app = createApp();
      const server = app.listen(0);
      try {
        const addr = server.address();
        const response = await fetch(`http://127.0.0.1:${addr.port}/api/telemetry/status`);
        assert.equal(response.status, 200);
        const body = await response.json();
        assert.equal(body.sources.length, 3);
        const census = body.sources.find((s) => s.id === "ap-census");
        assert.equal(census.status, "unavailable");
        assert.equal(census.cacheStatus, "failed");
        assert.equal(census.lastFetchedAt, null);
        assert.match(census.error, /Invalid JSON/);
      } finally {
        server.close();
      }

      const status = getTelemetryStatus();
      assert.ok(status.generatedAt);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});
