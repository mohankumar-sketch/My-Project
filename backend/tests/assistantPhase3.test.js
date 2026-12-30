import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { planAssistantResponse } from "../services/assistantService.js";
import { ACTION_IDS } from "../services/assistantActionRegistry.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SHELTERS_PATH = path.resolve(__dirname, "..", "data", "ap_shelters.json");
const CENSUS_PATH = path.resolve(__dirname, "..", "data", "ap_districts_census.json");

async function loadRealData() {
  const sheltersGeoJson = JSON.parse(await readFile(SHELTERS_PATH, "utf8"));
  const censusData = JSON.parse(await readFile(CENSUS_PATH, "utf8"));
  return { sheltersGeoJson, censusData };
}

describe("Phase 3: UI control actions & lastPlace memory", () => {
  it("handles 'switch to windy' using URL-only params without requiring GPS", async () => {
    const { sheltersGeoJson, censusData } = await loadRealData();
    const res = await planAssistantResponse({
      message: "switch to windy",
      position: { latitude: 17.69, longitude: 83.22 },
      censusData,
      sheltersGeoJson,
    });
    assert.equal(res.intent, "switch_map_type");
    assert.equal(res.proposedActions[0].id, ACTION_IDS.SWITCH_MAP_TYPE);
    assert.deepEqual(res.proposedActions[0].params, {
      mapType: "windy",
      lat: 17.69,
      lon: 83.22,
      zoom: 8,
      overlay: "wind",
      marker: true,
    });
  });

  it("handles show alerts, open history, share location, and open telemetry cleanly", async () => {
    const { sheltersGeoJson, censusData } = await loadRealData();

    const alerts = await planAssistantResponse({ message: "show alerts", censusData, sheltersGeoJson });
    assert.equal(alerts.intent, "show_alerts");
    assert.equal(alerts.proposedActions[0].id, ACTION_IDS.SHOW_ALERTS);

    const history = await planAssistantResponse({ message: "open history", censusData, sheltersGeoJson });
    assert.equal(history.intent, "open_history");
    assert.equal(history.proposedActions[0].id, ACTION_IDS.OPEN_HISTORY);

    const share = await planAssistantResponse({ message: "share my location", censusData, sheltersGeoJson });
    assert.equal(share.intent, "share_location");
    assert.equal(share.proposedActions[0].id, ACTION_IDS.SHARE_LOCATION);

    const telemetry = await planAssistantResponse({ message: "open telemetry", censusData, sheltersGeoJson });
    assert.equal(telemetry.intent, "open_telemetry");
    assert.equal(telemetry.proposedActions[0].id, ACTION_IDS.OPEN_TELEMETRY);
  });

  it("'route there' remembers lastPlace when GPS and lastShelterId are missing", async () => {
    const { sheltersGeoJson, censusData } = await loadRealData();
    const res = await planAssistantResponse({
      message: "route there",
      position: null,
      lastShelterId: null,
      lastPlace: { name: "Amalapuram, Konaseema", latitude: 16.58, longitude: 82.0 },
      weatherEntry: { status: "ok", fetchedAt: "2026-12-30T00:30:00.000Z", value: { locations: [] } },
      censusData,
      sheltersGeoJson,
      routeFetcher: async ({ origin, destination }) => [
        {
          geometry: [
            [origin.latitude, origin.longitude],
            [destination.latitude, destination.longitude],
          ],
          distanceKm: 5.2,
          etaMinutes: 10,
        },
      ],
      nowMs: Date.parse("2026-12-30T00:35:00.000Z"),
    });
    assert.equal(res.needsClarification, false);
    assert.ok(res.chosenShelter);
    assert.equal(res.route.mode, "road");
  });
});
