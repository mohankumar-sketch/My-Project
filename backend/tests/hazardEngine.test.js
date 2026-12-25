import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import express from "express";

import {
  classifyCyclone,
  classifyFlood,
  evaluatePointHazard,
  buildGridCellPolygon,
  deriveZonePolygons,
} from "../engine/hazardEngine.js";
import { createHazardRouter } from "../routes/hazard.js";
import {
  sourceRegistry,
  recordSourceSuccess,
  recordSourceFailure,
  resetTelemetryCache,
} from "../config/source-registry.js";
import { createApp } from "../server.js";

describe("classifyCyclone threshold boundaries", () => {
  it("triggers RED at gust >= 95 and ORANGE at 94.99", () => {
    assert.equal(classifyCyclone({ effectiveGust: 95, effectivePressure: 1012 }).zone, "RED");
    assert.equal(classifyCyclone({ effectiveGust: 94.99, effectivePressure: 1012 }).zone, "ORANGE");
  });

  it("triggers RED at pressure <= 980 and ORANGE at 980.01", () => {
    assert.equal(classifyCyclone({ effectiveGust: 10, effectivePressure: 980 }).zone, "RED");
    assert.equal(classifyCyclone({ effectiveGust: 10, effectivePressure: 980.01 }).zone, "ORANGE");
  });

  it("triggers ORANGE at gust >= 65 and GREEN at 64.99", () => {
    assert.equal(classifyCyclone({ effectiveGust: 65, effectivePressure: 1012 }).zone, "ORANGE");
    assert.equal(classifyCyclone({ effectiveGust: 64.99, effectivePressure: 1012 }).zone, "GREEN");
  });

  it("triggers ORANGE at pressure <= 995 and GREEN at 995.01", () => {
    assert.equal(classifyCyclone({ effectiveGust: 10, effectivePressure: 995 }).zone, "ORANGE");
    assert.equal(classifyCyclone({ effectiveGust: 10, effectivePressure: 995.01 }).zone, "GREEN");
  });

  it("records all RED thresholds hit simultaneously", () => {
    const res = classifyCyclone({ effectiveGust: 95, effectivePressure: 980 });
    assert.equal(res.zone, "RED");
    assert.equal(res.thresholdsHit.length, 2);
    assert.ok(res.thresholdsHit.includes("gust >= 95 km/h"));
    assert.ok(res.thresholdsHit.includes("pressure <= 980 hPa"));
  });

  it("returns UNAVAILABLE when both inputs are missing, never GREEN", () => {
    assert.equal(classifyCyclone({ effectiveGust: null, effectivePressure: null }).zone, "UNAVAILABLE");
    assert.equal(classifyCyclone({ effectiveGust: undefined, effectivePressure: NaN }).zone, "UNAVAILABLE");
  });

  it("still triggers RED/ORANGE when only one input is present", () => {
    assert.equal(classifyCyclone({ effectiveGust: 95, effectivePressure: null }).zone, "RED");
    assert.equal(classifyCyclone({ effectiveGust: null, effectivePressure: 995 }).zone, "ORANGE");
  });
});

describe("classifyFlood threshold boundaries", () => {
  it("triggers RED at precip >= 25 and ORANGE at 24.99 (high elevation)", () => {
    assert.equal(classifyFlood({ effectivePrecip: 25, elevationM: 50 }).zone, "RED");
    assert.equal(classifyFlood({ effectivePrecip: 24.99, elevationM: 50 }).zone, "ORANGE");
  });

  it("triggers RED at elev <= 3 AND precip >= 15 and ORANGE on either side", () => {
    assert.equal(classifyFlood({ effectivePrecip: 15, elevationM: 3 }).zone, "RED");
    assert.equal(classifyFlood({ effectivePrecip: 15, elevationM: 3.01 }).zone, "ORANGE");
    assert.equal(classifyFlood({ effectivePrecip: 14.99, elevationM: 3 }).zone, "ORANGE");
  });

  it("triggers ORANGE at precip >= 12 and GREEN at 11.99 (high elevation)", () => {
    assert.equal(classifyFlood({ effectivePrecip: 12, elevationM: 50 }).zone, "ORANGE");
    assert.equal(classifyFlood({ effectivePrecip: 11.99, elevationM: 50 }).zone, "GREEN");
  });

  it("triggers ORANGE at elev <= 5 AND precip >= 8 and GREEN on either side", () => {
    assert.equal(classifyFlood({ effectivePrecip: 8, elevationM: 5 }).zone, "ORANGE");
    assert.equal(classifyFlood({ effectivePrecip: 8, elevationM: 5.01 }).zone, "GREEN");
    assert.equal(classifyFlood({ effectivePrecip: 7.99, elevationM: 5 }).zone, "GREEN");
  });

  it("handles missing elevation and precipitation safely without faking GREEN", () => {
    assert.equal(classifyFlood({ effectivePrecip: null, elevationM: 1 }).zone, "UNAVAILABLE");
    assert.equal(classifyFlood({ effectivePrecip: 25, elevationM: null }).zone, "RED");
    assert.equal(classifyFlood({ effectivePrecip: 12, elevationM: null }).zone, "ORANGE");
    assert.equal(classifyFlood({ effectivePrecip: 10, elevationM: null }).zone, "UNAVAILABLE");
    assert.equal(classifyFlood({ effectivePrecip: 5, elevationM: null }).zone, "GREEN");
  });
});

describe("evaluatePointHazard", () => {
  const ts = "2026-12-20T09:00";

  it("returns exact schema and actions for RED, ORANGE, and GREEN", () => {
    const red = evaluatePointHazard({
      effectiveGust: 100,
      effectivePressure: 1005,
      effectivePrecip: 0,
      elevationM: 10,
      dataTimestamp: ts,
    });
    assert.equal(red.zone, "RED");
    assert.equal(red.hazard, "cyclone");
    assert.equal(red.severity, "High");
    assert.equal(red.recommendedAction, "Evacuate immediately to a safe shelter.");
    assert.equal(red.dataTimestamp, ts);
    assert.deepEqual(red.triggeringValues, {
      windSpeed10m: null,
      effectiveGust: 100,
      effectivePressure: 1005,
      effectivePrecip: 0,
      precipIntervalSec: null,
      elevationM: 10,
    });
    assert.deepEqual(red.thresholdsHit, ["gust >= 95 km/h"]);

    const orange = evaluatePointHazard({
      effectiveGust: 20,
      effectivePressure: 1010,
      effectivePrecip: 9,
      elevationM: 4,
      dataTimestamp: ts,
    });
    assert.equal(orange.zone, "ORANGE");
    assert.equal(orange.hazard, "flood");
    assert.equal(orange.severity, "Medium");
    assert.equal(orange.recommendedAction, "Prepare emergency kits and be ready to evacuate.");
    assert.deepEqual(orange.thresholdsHit, ["elevation <= 5 m AND precip >= 8 mm"]);

    const green = evaluatePointHazard({
      effectiveGust: 20,
      effectivePressure: 1012,
      effectivePrecip: 2,
      elevationM: 15,
      dataTimestamp: ts,
    });
    assert.equal(green.zone, "GREEN");
    assert.equal(green.hazard, "none");
    assert.equal(green.severity, "Low");
    assert.equal(green.recommendedAction, "Normal activities.");
    assert.deepEqual(green.thresholdsHit, []);
  });

  it("picks worst hazard and combines ties as cyclone+flood", () => {
    const bothRed = evaluatePointHazard({
      effectiveGust: 96,
      effectivePressure: 979,
      effectivePrecip: 16,
      elevationM: 2,
      dataTimestamp: ts,
    });
    assert.equal(bothRed.zone, "RED");
    assert.equal(bothRed.hazard, "cyclone+flood");
    assert.equal(bothRed.thresholdsHit.length, 3);

    const bothOrange = evaluatePointHazard({
      effectiveGust: 65,
      effectivePressure: 1000,
      effectivePrecip: 12,
      elevationM: 10,
      dataTimestamp: ts,
    });
    assert.equal(bothOrange.zone, "ORANGE");
    assert.equal(bothOrange.hazard, "cyclone+flood");
  });

  it("never masks missing data as GREEN, while still elevating confirmed RED", () => {
    const unassessable = evaluatePointHazard({
      effectiveGust: 10,
      effectivePressure: 1012,
      effectivePrecip: null,
      elevationM: 5,
      dataTimestamp: ts,
    });
    assert.equal(unassessable.zone, "UNAVAILABLE");
    assert.equal(unassessable.severity, null);
    assert.equal(unassessable.recommendedAction, null);

    const confirmedRed = evaluatePointHazard({
      effectiveGust: 98,
      effectivePressure: null,
      effectivePrecip: null,
      elevationM: null,
      dataTimestamp: ts,
    });
    assert.equal(confirmedRed.zone, "RED");
    assert.equal(confirmedRed.hazard, "cyclone");
    assert.equal(confirmedRed.severity, "High");
  });
});

describe("GeoJSON zone polygon derivation", () => {
  it("builds a closed GeoJSON grid cell polygon in [lon, lat] order", () => {
    const poly = buildGridCellPolygon(16.5, 80.5, 0.25);
    assert.equal(poly.type, "Polygon");
    const ring = poly.coordinates[0];
    assert.equal(ring.length, 5);
    assert.deepEqual(ring[0], ring[4]);
    assert.deepEqual(ring[0], [80.375, 16.375]);
    assert.deepEqual(ring[2], [80.625, 16.625]);
  });

  it("aggregates district polygons to worst evaluated zone across member points", () => {
    const censusData = {
      metadata: { source: "fixture", lastUpdated: null },
      districts: [
        {
          name: "DistrictA",
          population: 100000,
          coastal: true,
          geometry: {
            type: "Polygon",
            coordinates: [
              [
                [80.0, 16.0],
                [81.0, 16.0],
                [81.0, 17.0],
                [80.0, 17.0],
                [80.0, 16.0],
              ],
            ],
          },
        },
      ],
    };

    const locations = [
      {
        latitude: 16.25,
        longitude: 80.25,
        district: "DistrictA",
        elevation: 10,
        current: {
          time: "2026-12-20T09:00",
          windGusts10m: 20,
          surfacePressure: 1012,
          precipitation: 0,
        },
      },
      {
        latitude: 16.75,
        longitude: 80.75,
        district: "DistrictA",
        elevation: 2,
        current: {
          time: "2026-12-20T09:00",
          windGusts10m: 30,
          surfacePressure: 1005,
          precipitation: 16,
        },
      },
    ];

    const derived = deriveZonePolygons({ locations, censusData, stepDeg: 0.25 });
    assert.equal(derived.zones.gridCells.features.length, 2);
    assert.equal(derived.zones.districts.features.length, 1);
    const distProps = derived.zones.districts.features[0].properties;
    assert.equal(distProps.district, "DistrictA");
    assert.equal(distProps.pointCount, 2);
    assert.equal(distProps.zone, "RED");
    assert.equal(distProps.hazard, "flood");
    assert.equal(distProps.severity, "High");
  });
});

describe("GET /api/hazard/zones", () => {
  beforeEach(() => resetTelemetryCache());
  afterEach(() => resetTelemetryCache());

  it("returns 503 unavailable when Open-Meteo cache is empty", async () => {
    const app = createApp();
    const server = app.listen(0);
    try {
      const addr = server.address();
      const res = await fetch(`http://127.0.0.1:${addr.port}/api/hazard/zones`);
      assert.equal(res.status, 503);
      const body = await res.json();
      assert.equal(body.status, "unavailable");
      assert.equal(body.lastFetchedAt, null);
      assert.equal(body.pointCount, 0);
      assert.deepEqual(body.zones.gridCells.features, []);
    } finally {
      server.close();
    }
  });

  it("returns evaluated zones for ok and stale telemetry states", async () => {
    recordSourceSuccess(sourceRegistry.apCensus.id, {
      metadata: { source: "fixture", lastUpdated: null },
      districts: [
        {
          name: "TestCoast",
          population: 50000,
          coastal: true,
          geometry: {
            type: "Polygon",
            coordinates: [
              [
                [83.0, 17.5],
                [83.5, 17.5],
                [83.5, 18.0],
                [83.0, 18.0],
                [83.0, 17.5],
              ],
            ],
          },
        },
      ],
    });
    recordSourceSuccess(sourceRegistry.openMeteo.id, {
      source: "open-meteo",
      pointCount: 1,
      locations: [
        {
          latitude: 17.75,
          longitude: 83.25,
          district: "TestCoast",
          elevation: 3,
          current: {
            time: "2026-12-20T09:00",
            windGusts10m: 70,
            surfacePressure: 998,
            precipitation: 10,
          },
        },
      ],
    });

    const app = express();
    app.use("/api/hazard", createHazardRouter());
    const server = app.listen(0);
    try {
      const addr = server.address();
      const okRes = await fetch(`http://127.0.0.1:${addr.port}/api/hazard/zones`);
      assert.equal(okRes.status, 200);
      const okBody = await okRes.json();
      assert.equal(okBody.status, "ok");
      assert.equal(okBody.pointCount, 1);
      assert.equal(okBody.points[0].zone, "ORANGE");
      assert.equal(okBody.points[0].hazard, "cyclone+flood");
      assert.equal(okBody.zones.districts.features[0].properties.zone, "ORANGE");

      recordSourceFailure(sourceRegistry.openMeteo.id, new Error("upstream down"));
      const staleRes = await fetch(`http://127.0.0.1:${addr.port}/api/hazard/zones`);
      assert.equal(staleRes.status, 200);
      const staleBody = await staleRes.json();
      assert.equal(staleBody.status, "unavailable");
      assert.equal(staleBody.cacheStatus, "stale");
      assert.ok(staleBody.lastFetchedAt);
      assert.match(staleBody.error, /upstream down/);
    } finally {
      server.close();
    }
  });
});
