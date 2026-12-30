import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  formatIstTimestamp,
  planAssistantResponse,
} from "../services/assistantService.js";
import { ACTION_IDS } from "../services/assistantActionRegistry.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SHELTERS_PATH = path.resolve(__dirname, "..", "data", "ap_shelters.json");
const CENSUS_PATH = path.resolve(__dirname, "..", "data", "ap_districts_census.json");

async function loadRealData() {
  const sheltersGeoJson = JSON.parse(await readFile(SHELTERS_PATH, "utf8"));
  const censusData = JSON.parse(await readFile(CENSUS_PATH, "utf8"));
  return { sheltersGeoJson, censusData };
}

describe("Phase 2: District shelters, hiding samples, IST, route there", () => {
  it("formats timestamps in IST (Asia/Kolkata)", () => {
    const ist = formatIstTimestamp("2026-12-30T00:30:00.000Z");
    assert.match(ist, /IST$/);
    assert.match(ist, /06:00/);
  });

  it("'nellore safe shelters' works without GPS and shows its 2 samples labelled 'Sample - not a real shelter'", async () => {
    const { sheltersGeoJson, censusData } = await loadRealData();
    const res = await planAssistantResponse({
      message: "nellore safe shelters",
      position: null,
      weatherEntry: {
        status: "ok",
        fetchedAt: "2026-12-30T00:30:00.000Z",
        value: { locations: [] },
      },
      censusData,
      sheltersGeoJson,
      nowMs: Date.parse("2026-12-30T00:35:00.000Z"),
    });

    assert.equal(res.place, "Sri Potti Sriramulu Nellore");
    assert.equal(res.needsClarification, false);
    assert.equal(res.listedShelters.length, 2);
    assert.ok(res.listedShelters.every((s) => s.isSample && s.sampleLabel === "Sample - not a real shelter"));
    assert.match(res.reply, /Sample - not a real shelter/);
    assert.match(res.reply, /Demo data/i);
    assert.match(res.reply, /IST/);
  });

  it("'konaseema safe shelters' lists 3 real unverified shelters FIRST, then 2 labelled samples without GPS", async () => {
    const { sheltersGeoJson, censusData } = await loadRealData();
    const res = await planAssistantResponse({
      message: "konaseema safe shelters",
      position: null,
      weatherEntry: {
        status: "ok",
        fetchedAt: "2026-12-30T00:30:00.000Z",
        value: { locations: [] },
      },
      censusData,
      sheltersGeoJson,
      nowMs: Date.parse("2026-12-30T00:35:00.000Z"),
    });

    assert.equal(res.place, "Dr. B.R. Ambedkar Konaseema");
    assert.equal(res.listedShelters.length, 5);
    assert.ok(res.listedShelters.slice(0, 3).every((s) => s.district === "Dr. B.R. Ambedkar Konaseema" && !s.isSample));
    assert.ok(res.listedShelters.slice(3, 5).every((s) => s.district === "Dr. B.R. Ambedkar Konaseema" && s.isSample));
    assert.match(res.reply, /Unverified/);
    assert.match(res.reply, /Status unconfirmed/);
    assert.match(res.reply, /Sample - not a real shelter/);
    assert.match(res.reply, /IST/);
    assert.match(res.reply, /Antarvedi Cyclone Shelter/);

    // Real shelters must appear before Antarvedi Cyclone Shelter in the text too.
    const firstRealIdx = res.reply.indexOf("Cyclone Shelter (");
    const firstSampleIdx = res.reply.indexOf("Antarvedi Cyclone Shelter");
    assert.ok(firstRealIdx >= 0 && firstSampleIdx > firstRealIdx);
  });

  it("urgent flood/cyclone replies show Call 112 first and do NOT direct user to a sample shelter", async () => {
    const { sheltersGeoJson, censusData } = await loadRealData();
    // Filter down to only Nellore sample shelters to prove urgent replies refuse to direct to samples.
    const nelloreSamplesOnly = {
      type: "FeatureCollection",
      features: sheltersGeoJson.features.filter(
        (f) => f.properties?.district === "Sri Potti Sriramulu Nellore"
      ),
    };
    const res = await planAssistantResponse({
      message: "water is entering my house",
      position: { latitude: 14.44, longitude: 79.98 },
      weatherEntry: {
        status: "ok",
        fetchedAt: "2026-12-30T00:30:00.000Z",
        value: { locations: [] },
      },
      censusData,
      sheltersGeoJson: nelloreSamplesOnly,
      nowMs: Date.parse("2026-12-30T00:35:00.000Z"),
    });

    assert.equal(res.intent, "emergency");
    assert.match(res.reply, /^Call 112 now\./);
    assert.equal(res.chosenShelter, null);
    assert.match(res.reply, /will not direct you to a sample shelter/i);
    assert.ok(res.proposedActions.some((a) => a.id === ACTION_IDS.CALL_EMERGENCY));
  });

  it("'route there' asks when no shelter is selected yet", async () => {
    const { sheltersGeoJson, censusData } = await loadRealData();
    const res = await planAssistantResponse({
      message: "route there",
      position: { latitude: 16.58, longitude: 82.0 },
      lastShelterId: null,
      censusData,
      sheltersGeoJson,
    });

    assert.equal(res.needsClarification, true);
    assert.match(res.reply, /Which shelter or town/i);
  });

  it("'route there' uses lastShelterId when selected and warns about floods/blocked roads", async () => {
    const { sheltersGeoJson, censusData } = await loadRealData();
    const firstReal = sheltersGeoJson.features.find(
      (f) => f.properties?.dataSource?.includes("OpenStreetMap")
    );
    assert.ok(firstReal);

    const res = await planAssistantResponse({
      message: "route there",
      position: {
        latitude: firstReal.geometry.coordinates[1] + 0.02,
        longitude: firstReal.geometry.coordinates[0] + 0.02,
      },
      lastShelterId: firstReal.properties.id,
      weatherEntry: {
        status: "ok",
        fetchedAt: "2026-12-30T00:30:00.000Z",
        value: { locations: [] },
      },
      censusData,
      sheltersGeoJson,
      routeFetcher: async () => [
        {
          geometry: [
            [firstReal.geometry.coordinates[1] + 0.02, firstReal.geometry.coordinates[0] + 0.02],
            [firstReal.geometry.coordinates[1], firstReal.geometry.coordinates[0]],
          ],
          distanceKm: 3.1,
          etaMinutes: 7,
        },
      ],
      nowMs: Date.parse("2026-12-30T00:35:00.000Z"),
    });

    assert.equal(res.chosenShelter.id, firstReal.properties.id);
    assert.match(res.reply, /floods|blocked roads/i);
  });

  it("asks which place when multiple districts match", async () => {
    const { sheltersGeoJson, censusData } = await loadRealData();
    const res = await planAssistantResponse({
      message: "shelters in Nellore and Bapatla",
      censusData,
      sheltersGeoJson,
    });

    assert.equal(res.needsClarification, true);
    assert.match(res.reply, /Multiple places matched/i);
  });

  it("answers 'cyclone eppudu vastundi' and 'is the road flooded' honestly from live data only", async () => {
    const { sheltersGeoJson, censusData } = await loadRealData();
    const eta = await planAssistantResponse({
      message: "cyclone eppudu vastundi",
      weatherEntry: { status: "failed", fetchedAt: null, value: null },
      censusData,
      sheltersGeoJson,
    });
    assert.equal(eta.intent, "check_hazard");
    assert.match(eta.reply, /not available/i);
    assert.match(eta.reply, /IMD|APSDMA/);
    assert.equal(eta.chosenShelter, null);

    const road = await planAssistantResponse({
      message: "is the road flooded",
      weatherEntry: { status: "failed", fetchedAt: null, value: null },
      censusData,
      sheltersGeoJson,
    });
    assert.equal(road.intent, "check_hazard");
    assert.match(road.reply, /road-flooding|not available/i);
    assert.doesNotMatch(road.reply, /road is clear|road is safe/i);
  });

  it("keeps fire as unsupported_disaster with Call 112 and zero cyclone shelters suggested", async () => {
    const { sheltersGeoJson, censusData } = await loadRealData();
    const res = await planAssistantResponse({
      message: "fire in my house",
      position: { latitude: 16.58, longitude: 82.0 },
      censusData,
      sheltersGeoJson,
    });
    assert.equal(res.intent, "unsupported_disaster");
    assert.match(res.reply, /Call 112/);
    assert.match(res.reply, /cyclones and floods/i);
    assert.equal(res.chosenShelter, null);
    assert.equal(res.listedShelters.length, 0);
    assert.ok(res.proposedActions.some((a) => a.id === ACTION_IDS.CALL_EMERGENCY));
  });
});
