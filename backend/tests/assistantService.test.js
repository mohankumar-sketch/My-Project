import { describe, it } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { planAssistantResponse } from "../services/assistantService.js";
import { createAssistantRouter } from "../routes/assistant.js";

// Test fixtures live exclusively in tests/ — never in runtime code.
const TEST_NOW = Date.parse("2026-12-25T10:00:00.000Z");

const TEST_CENSUS = {
  districts: [
    {
      name: "Anakapalli",
      population: 1000,
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [82.8, 17.3],
            [83.3, 17.3],
            [83.3, 17.8],
            [82.8, 17.8],
            [82.8, 17.3],
          ],
        ],
      },
    },
    {
      name: "Bapatla",
      population: 1000,
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [80.2, 15.6],
            [80.9, 15.6],
            [80.9, 16.2],
            [80.2, 16.2],
            [80.2, 15.6],
          ],
        ],
      },
    },
  ],
};

const TEST_SHELTERS = {
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      geometry: { type: "Point", coordinates: [83.05, 17.55] }, // Inside RED cell (17.425..17.675, 82.925..83.175)
      properties: { id: "S-RED", name: "Red Zone Hall", district: "Anakapalli", capacity: null, verificationStatus: "unverified" },
    },
    {
      type: "Feature",
      geometry: { type: "Point", coordinates: [83.05, 17.10] }, // Inside ORANGE cell (16.975..17.225, 82.925..83.175)
      properties: { id: "S-ORANGE", name: "Orange School", district: "Anakapalli", capacity: 100, verificationStatus: "unverified" },
    },
    {
      type: "Feature",
      geometry: { type: "Point", coordinates: [83.02, 16.88] }, // Clear
      properties: { id: "S-CLEAR-1", name: "Clear Shelter 1", district: "Anakapalli", capacity: 200, verificationStatus: "unverified" },
    },
    {
      type: "Feature",
      geometry: { type: "Point", coordinates: [83.08, 16.85] }, // Clear
      properties: { id: "S-CLEAR-2", name: "Clear Shelter 2", district: "Anakapalli", capacity: 300, verificationStatus: "unverified" },
    },
    {
      type: "Feature",
      geometry: { type: "Point", coordinates: [83.18, 16.82] }, // Clear
      properties: { id: "S-CLEAR-3", name: "Clear Shelter 3", district: "Anakapalli", capacity: 400, verificationStatus: "unverified" },
    },
  ],
};

function makeWeather(locations, { status = "ok", fetchedAt = "2026-12-25T09:55:00.000Z" } = {}) {
  return {
    status,
    exposedStatus: status === "ok" ? "ok" : "unavailable",
    fetchedAt,
    value: { locations },
  };
}

const GREEN_WEATHER = makeWeather([
  {
    latitude: 17.5,
    longitude: 83.0,
    district: "Anakapalli",
    elevation: 10,
    current: { time: "2026-12-25T09:55", windGusts10m: 20, pressureMsl: 1014, precipitation: 0 },
  },
]);

const MIXED_HAZARD_WEATHER = makeWeather([
  {
    latitude: 17.55,
    longitude: 83.05,
    district: "Anakapalli",
    elevation: 2,
    current: { time: "2026-12-25T09:55", windGusts10m: 100, pressureMsl: 975, precipitation: 30 }, // RED
  },
  {
    latitude: 17.10,
    longitude: 83.05,
    district: "Anakapalli",
    elevation: 4,
    current: { time: "2026-12-25T09:55", windGusts10m: 70, pressureMsl: 990, precipitation: 14 }, // ORANGE
  },
]);

function makeSimpleRouter(distanceById = {}) {
  return async ({ origin, destination }) => [
    {
      geometry: [
        [origin.latitude, origin.longitude],
        [destination.latitude, destination.longitude],
      ],
      distanceKm: distanceById[destination.id] ?? 10,
      etaMinutes: Math.round((distanceById[destination.id] ?? 10) * 2),
    },
  ];
}

function startServer(router) {
  const app = express();
  app.use(express.json());
  app.use("/api/assistant", router);
  return new Promise((resolve) => {
    const server = app.listen(0, () => {
      const { port } = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${port}`,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

describe("assistantService (Phase 2 rules)", () => {
  it("R1 & R21: emergency starts with Call 112 now and special needs advises vehicle + 112", async () => {
    const res = await planAssistantResponse({
      message: "I am trapped and my grandmother can't walk",
      position: { latitude: 17.5, longitude: 83.0 },
      weatherEntry: GREEN_WEATHER,
      censusData: TEST_CENSUS,
      sheltersGeoJson: TEST_SHELTERS,
      routeFetcher: makeSimpleRouter({ "S-CLEAR-1": 5 }),
      nowMs: TEST_NOW,
    });

    assert.match(res.reply, /^Call 112 now\./);
    assert.ok(res.reply.includes("**Shelter**"));
    assert.ok(res.reply.includes("**Distance and ETA**"));
    assert.ok(res.reply.includes("**Warning**"));
    assert.ok(res.reply.includes("**Next step**"));
    assert.ok(res.reply.includes("vehicle"));
    assert.ok(res.reply.includes("Status unconfirmed"));
    assert.ok(res.chosenShelter);
  });

  it("uses only non-sample OpenStreetMap shelters in emergency replies", async () => {
    const mixedShelters = {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          geometry: { type: "Point", coordinates: [83.001, 17.501] },
          properties: {
            id: "SAMPLE-NEAR",
            name: "Sample Shelter",
            district: "Anakapalli",
            dataSource: "Illustrative — not live APSDMA data",
            verificationStatus: "unverified",
          },
        },
        {
          type: "Feature",
          geometry: { type: "Point", coordinates: [83.05, 17.52] },
          properties: {
            id: "OSM-REAL",
            name: "Real OSM Shelter",
            district: "Anakapalli",
            dataSource: "OpenStreetMap contributors (ODbL)",
            verificationStatus: "unverified",
          },
        },
      ],
    };

    const nonEmergency = await planAssistantResponse({
      message: "find shelter",
      position: { latitude: 17.5, longitude: 83.0 },
      weatherEntry: GREEN_WEATHER,
      censusData: TEST_CENSUS,
      sheltersGeoJson: mixedShelters,
      routeFetcher: makeSimpleRouter({ "SAMPLE-NEAR": 1, "OSM-REAL": 8 }),
      nowMs: TEST_NOW,
    });
    assert.equal(nonEmergency.chosenShelter.id, "SAMPLE-NEAR");
    assert.doesNotMatch(nonEmergency.reply, /Sample - not a real shelter/);
    assert.ok(nonEmergency.reply.includes("**Shelter**"));
    assert.ok(nonEmergency.reply.includes("**Distance and ETA**"));
    assert.ok(nonEmergency.reply.includes("**Next step**"));
    // Empty Warning section must be omitted when no warnings apply.
    assert.ok(!nonEmergency.reply.includes("**Warning**"));

    const emergency = await planAssistantResponse({
      message: "I am trapped",
      position: { latitude: 17.5, longitude: 83.0 },
      weatherEntry: GREEN_WEATHER,
      censusData: TEST_CENSUS,
      sheltersGeoJson: mixedShelters,
      routeFetcher: makeSimpleRouter({ "SAMPLE-NEAR": 1, "OSM-REAL": 8 }),
      nowMs: TEST_NOW,
    });
    assert.match(emergency.reply, /^Call 112 now\./);
    assert.equal(emergency.chosenShelter.id, "OSM-REAL");
    assert.doesNotMatch(emergency.reply, /Sample - not a real shelter/);
  });

  it("R2, R3, R4: handles greeting, unrelated, and unsupported disaster", async () => {
    const greet = await planAssistantResponse({ message: "hello", censusData: TEST_CENSUS, sheltersGeoJson: TEST_SHELTERS });
    assert.equal(greet.intent, "greeting");
    assert.match(greet.reply, /AlertX AI/i);

    const unrelated = await planAssistantResponse({ message: "cricket score?", censusData: TEST_CENSUS, sheltersGeoJson: TEST_SHELTERS });
    assert.equal(unrelated.intent, "unrelated");
    assert.match(unrelated.reply, /only help/i);

    const quake = await planAssistantResponse({ message: "earthquake here", censusData: TEST_CENSUS, sheltersGeoJson: TEST_SHELTERS });
    assert.equal(quake.intent, "unsupported_disaster");
    assert.match(quake.reply, /112/);
  });

  it("R5-R8: asks for town or GPS when district has no exact point, multiple match, or no location", async () => {
    const distOnly = await planAssistantResponse({
      message: "flood near Anakapalli",
      censusData: TEST_CENSUS,
      sheltersGeoJson: TEST_SHELTERS,
    });
    assert.equal(distOnly.needsClarification, true);
    assert.match(distOnly.reply, /town|village|GPS/i);

    const multi = await planAssistantResponse({
      message: "shelter between Anakapalli and Bapatla",
      censusData: TEST_CENSUS,
      sheltersGeoJson: TEST_SHELTERS,
    });
    assert.equal(multi.needsClarification, true);

    const none = await planAssistantResponse({
      message: "find a shelter",
      censusData: TEST_CENSUS,
      sheltersGeoJson: TEST_SHELTERS,
    });
    assert.equal(none.needsClarification, true);
  });

  it("R9: rejects coordinates outside Andhra Pradesh", async () => {
    const res = await planAssistantResponse({
      message: "find shelter",
      position: { latitude: 28.6139, longitude: 77.209 }, // Delhi
      weatherEntry: GREEN_WEATHER,
      censusData: TEST_CENSUS,
      sheltersGeoJson: TEST_SHELTERS,
      nowMs: TEST_NOW,
    });
    assert.match(res.reply, /Andhra Pradesh only/i);
    assert.equal(res.chosenShelter, null);
  });

  it("R10 & R11: reports hazard status unknown when unavailable and warns when stale", async () => {
    const unavailable = await planAssistantResponse({
      message: "find shelter",
      position: { latitude: 17.5, longitude: 83.0 },
      weatherEntry: { status: "failed", exposedStatus: "unavailable", fetchedAt: null, value: null },
      censusData: TEST_CENSUS,
      sheltersGeoJson: TEST_SHELTERS,
      routeFetcher: makeSimpleRouter(),
      nowMs: TEST_NOW,
    });
    assert.equal(unavailable.hazardStatus, "unavailable");
    assert.match(unavailable.reply, /unknown/i);
    assert.match(unavailable.reply, /never assume the area is safe/i);
    assert.doesNotMatch(unavailable.reply, /area is currently safe|zone is safe/i);

    const stale = await planAssistantResponse({
      message: "find shelter",
      position: { latitude: 17.5, longitude: 83.0 },
      weatherEntry: makeWeather(GREEN_WEATHER.value.locations, {
        status: "stale",
        fetchedAt: "2026-12-25T08:00:00.000Z",
      }),
      censusData: TEST_CENSUS,
      sheltersGeoJson: TEST_SHELTERS,
      routeFetcher: makeSimpleRouter(),
      nowMs: TEST_NOW,
    });
    assert.equal(stale.hazardStatus, "stale");
    assert.ok(stale.warnings.some((w) => w.includes("2026-12-25T08:00:00.000Z")));
  });

  it("R12, R13, R14, R22: excludes RED-zone shelters, prefers clear over ORANGE, picks shortest road route, shows Status unconfirmed", async () => {
    const res = await planAssistantResponse({
      message: "find shelter",
      position: { latitude: 16.85, longitude: 82.95 },
      weatherEntry: MIXED_HAZARD_WEATHER,
      censusData: TEST_CENSUS,
      sheltersGeoJson: TEST_SHELTERS,
      routeFetcher: makeSimpleRouter({
        "S-ORANGE": 2,
        "S-CLEAR-1": 12,
        "S-CLEAR-2": 6,
        "S-CLEAR-3": 18,
      }),
      nowMs: TEST_NOW,
    });

    assert.equal(res.chosenShelter.id, "S-CLEAR-2");
    assert.equal(res.chosenShelter.statusLabel, "Status unconfirmed");
    assert.ok(res.reply.includes("Status unconfirmed"));
    assert.ok(res.warnings.some((w) => /Excluded 1 shelter/i.test(w)));
  });

  it("R15 & R18: rejects routes crossing RED zone, tries additional shelters, and calls 112 when all cross RED", async () => {
    const res1 = await planAssistantResponse({
      message: "find shelter",
      position: { latitude: 16.85, longitude: 82.95 },
      weatherEntry: MIXED_HAZARD_WEATHER,
      censusData: TEST_CENSUS,
      sheltersGeoJson: TEST_SHELTERS,
      routeFetcher: async ({ destination }) => {
        if (destination.id === "S-CLEAR-1") {
          return [{ geometry: [[16.85, 82.95], [17.55, 83.05], [16.88, 83.02]], distanceKm: 4, etaMinutes: 8 }];
        }
        return [{ geometry: [[16.85, 82.95], [16.85, 83.02], [destination.latitude, destination.longitude]], distanceKm: 15, etaMinutes: 25 }];
      },
      nowMs: TEST_NOW,
    });
    assert.notEqual(res1.chosenShelter?.id, "S-CLEAR-1");
    assert.ok(res1.chosenShelter);

    const allRed = await planAssistantResponse({
      message: "find shelter",
      position: { latitude: 16.85, longitude: 82.95 },
      weatherEntry: MIXED_HAZARD_WEATHER,
      censusData: TEST_CENSUS,
      sheltersGeoJson: TEST_SHELTERS,
      routeFetcher: async () => [
        { geometry: [[16.85, 82.95], [17.55, 83.05], [16.88, 83.02]], distanceKm: 5, etaMinutes: 10 },
      ],
      nowMs: TEST_NOW,
    });
    assert.equal(allRed.chosenShelter, null);
    assert.match(allRed.reply, /112/);
  });

  it("R16, R17, R19: falls back to straight-line labelled 'not a road route' on routing failure and warns if > 25 km", async () => {
    const res = await planAssistantResponse({
      message: "find shelter",
      position: { latitude: 16.5, longitude: 83.0 }, // > 25 km from all test shelters
      weatherEntry: GREEN_WEATHER,
      censusData: TEST_CENSUS,
      sheltersGeoJson: TEST_SHELTERS,
      routeFetcher: async () => {
        throw new Error("timeout");
      },
      nowMs: TEST_NOW,
    });

    assert.equal(res.route.mode, "straight-line");
    assert.equal(res.route.label, "not a road route");
    assert.match(res.reply, /not a road route/i);
    assert.ok(res.warnings.some((w) => /far/i.test(w)));
  });

  it("R20: 'another shelter' skips excluded IDs and says none remain when exhausted", async () => {
    const next = await planAssistantResponse({
      message: "another shelter",
      position: { latitude: 17.5, longitude: 83.0 },
      excludedShelterIds: ["S-CLEAR-1", "S-CLEAR-2"],
      weatherEntry: GREEN_WEATHER,
      censusData: TEST_CENSUS,
      sheltersGeoJson: TEST_SHELTERS,
      routeFetcher: makeSimpleRouter(),
      nowMs: TEST_NOW,
    });
    assert.notEqual(next.chosenShelter.id, "S-CLEAR-1");
    assert.notEqual(next.chosenShelter.id, "S-CLEAR-2");

    const noneLeft = await planAssistantResponse({
      message: "another shelter",
      position: { latitude: 17.5, longitude: 83.0 },
      excludedShelterIds: ["S-RED", "S-ORANGE", "S-CLEAR-1", "S-CLEAR-2", "S-CLEAR-3"],
      weatherEntry: GREEN_WEATHER,
      censusData: TEST_CENSUS,
      sheltersGeoJson: TEST_SHELTERS,
      routeFetcher: makeSimpleRouter(),
      nowMs: TEST_NOW,
    });
    assert.equal(noneLeft.chosenShelter, null);
    assert.match(noneLeft.reply, /no other suitable shelters/i);
  });
});

describe("POST /api/assistant/chat route validation", () => {
  it("validates inputs and returns structured JSON", async () => {
    const srv = await startServer(
      createAssistantRouter({
        getWeatherEntry: () => GREEN_WEATHER,
        getCensusEntry: () => ({ value: TEST_CENSUS, fetchedAt: null }),
        loadShelters: async () => TEST_SHELTERS,
        routeFetcher: makeSimpleRouter(),
        enableRateLimit: false,
      })
    );

    try {
      const badPos = await fetch(`${srv.baseUrl}/api/assistant/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: "find shelter", position: { latitude: 200, longitude: 80 } }),
      });
      assert.equal(badPos.status, 400);

      const badMsg = await fetch(`${srv.baseUrl}/api/assistant/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: 123 }),
      });
      assert.equal(badMsg.status, 400);

      const ok = await fetch(`${srv.baseUrl}/api/assistant/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: "find shelter",
          position: { latitude: 17.5, longitude: 83.0 },
        }),
      });
      assert.equal(ok.status, 200);
      const body = await ok.json();
      assert.ok(Array.isArray(body.steps));
      assert.ok(body.chosenShelter);
      assert.ok(body.route);
    } finally {
      await srv.close();
    }
  });

  it("streams NDJSON live progress events for success, warning, and skipped steps", async () => {
    const events = [];
    const okRes = await planAssistantResponse({
      message: "find shelter",
      position: { latitude: 16.85, longitude: 82.95 },
      weatherEntry: GREEN_WEATHER,
      censusData: TEST_CENSUS,
      sheltersGeoJson: TEST_SHELTERS,
      routeFetcher: makeSimpleRouter(),
      nowMs: TEST_NOW,
      onProgress: (step) => events.push({ ...step }),
    });

    assert.deepEqual(
      okRes.progressSteps.map((s) => [s.id, s.label, s.status]),
      [
        ["location", "Finding your location...", "done"],
        ["hazards", "Checking hazard zones...", "done"],
        ["shelters", "Screening shelters against hazard zones...", "done"],
        ["routes", "Comparing road routes to shelters...", "done"],
      ]
    );
    assert.ok(events.some((e) => e.id === "location" && e.status === "running"));
    assert.ok(events.some((e) => e.id === "routes" && e.status === "running"));

    // Greeting must skip all 4 steps completely.
    const skippedEvents = [];
    const greetRes = await planAssistantResponse({
      message: "hello",
      censusData: TEST_CENSUS,
      sheltersGeoJson: TEST_SHELTERS,
      onProgress: (step) => skippedEvents.push(step),
    });
    assert.equal(skippedEvents.length, 0);
    assert.equal(greetRes.progressSteps.length, 0);

    // Failure/warning state over live HTTP NDJSON stream (weather down + routing fails).
    const srv = await startServer(
      createAssistantRouter({
        getWeatherEntry: () => ({ status: "failed", exposedStatus: "unavailable", fetchedAt: null, value: null }),
        getCensusEntry: () => ({ value: TEST_CENSUS, fetchedAt: null }),
        loadShelters: async () => TEST_SHELTERS,
        routeFetcher: async () => {
          throw new Error("OSRM down");
        },
        enableRateLimit: false,
      })
    );

    try {
      const resp = await fetch(`${srv.baseUrl}/api/assistant/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/x-ndjson",
        },
        body: JSON.stringify({
          message: "find shelter",
          position: { latitude: 16.85, longitude: 82.95 },
          stream: true,
        }),
      });
      assert.equal(resp.status, 200);
      assert.match(resp.headers.get("content-type"), /application\/x-ndjson/);
      const text = await resp.text();
      const lines = text.trim().split("\n").map((l) => JSON.parse(l));
      const progressLines = lines.filter((l) => l.type === "progress").map((l) => l.step);
      const resultLine = lines.find((l) => l.type === "result");

      assert.ok(progressLines.some((s) => s.id === "hazards" && s.status === "warning" && s.reason));
      assert.ok(progressLines.some((s) => s.id === "routes" && s.status === "warning" && s.reason));
      assert.ok(resultLine?.data?.route?.mode === "straight-line");
    } finally {
      await srv.close();
    }
  });
});
