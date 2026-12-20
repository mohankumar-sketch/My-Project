import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import express from "express";

import { runHazardAgent } from "../agents/hazardAgent.js";
import { runVulnerabilityAgent } from "../agents/vulnerabilityAgent.js";
import { runShelterCapacityAgent } from "../agents/capacityAgent.js";
import { runRelocationAgent } from "../agents/relocationAgent.js";
import { runAlertAgent } from "../agents/alertAgent.js";
import { runMultiAgentPipeline } from "../agents/orchestrator.js";
import { createRelocationRouter } from "../routes/relocation.js";
import { resetTelemetryCache } from "../config/source-registry.js";
import { createApp } from "../server.js";
import {
  TEST_TIMESTAMP,
  fixtureCensusEntry,
  fixtureWeatherEntry,
  fixtureSheltersGeoJson,
  fixtureCapEntry,
} from "./fixtures/multiAgentFixture.js";

describe("individual agents (auditable reasoning inputs)", () => {
  it("HazardAgent identifies RED and ORANGE zones with thresholds in reasoningInputs", () => {
    const out = runHazardAgent({
      weatherEntry: fixtureWeatherEntry,
      censusData: fixtureCensusEntry.value,
      stepDeg: 0.25,
      now: TEST_TIMESTAMP,
    });

    assert.equal(out.agent, "HazardAgent");
    assert.equal(out.status, "ok");
    assert.equal(out.outputs.counts.red, 1);
    assert.equal(out.outputs.counts.orange, 1);
    assert.equal(out.outputs.counts.green, 2);
    assert.ok(out.reasoningInputs.thresholds.cyclone);
    assert.ok(out.reasoningInputs.thresholds.flood);
  });

  it("VulnerabilityAgent computes deterministic exposure and risk score formula", () => {
    const hazard = runHazardAgent({
      weatherEntry: fixtureWeatherEntry,
      censusData: fixtureCensusEntry.value,
      now: TEST_TIMESTAMP,
    });
    const vuln = runVulnerabilityAgent({
      hazardOutput: hazard,
      censusData: fixtureCensusEntry.value,
      now: TEST_TIMESTAMP,
    });

    assert.equal(vuln.agent, "VulnerabilityAgent");
    assert.equal(vuln.status, "ok");
    assert.ok(vuln.reasoningInputs.formula.includes("redPoints / totalPoints"));

    const north = vuln.outputs.districts.find((d) => d.district === "FixtureNorth");
    assert.equal(north.redPopulation, 500);
    assert.equal(north.orangePopulation, 500);
    assert.equal(north.exposedPopulation, 1000);
    assert.equal(north.riskScore, 75);

    const south = vuln.outputs.districts.find((d) => d.district === "FixtureSouth");
    assert.equal(south.redPopulation, 0);
    assert.equal(south.exposedPopulation, 0);
    assert.equal(south.riskScore, 0);
  });

  it("ShelterCapacityAgent excludes RED-zone & closed shelters and flags null capacity", () => {
    const hazard = runHazardAgent({
      weatherEntry: fixtureWeatherEntry,
      censusData: fixtureCensusEntry.value,
      now: TEST_TIMESTAMP,
    });
    const cap = runShelterCapacityAgent({
      hazardOutput: hazard,
      sheltersGeoJson: fixtureSheltersGeoJson,
      now: TEST_TIMESTAMP,
    });

    assert.equal(cap.agent, "ShelterCapacityAgent");
    assert.equal(cap.outputs.totals.totalShelters, 5);
    assert.equal(cap.outputs.totals.eligibleCount, 2);
    assert.equal(cap.outputs.totals.excludedInsideRedCount, 1);
    assert.equal(cap.outputs.totals.capacityUnknownCount, 1);

    const unknownCap = cap.outputs.capacityUnknownShelters[0];
    assert.equal(unknownCap.id, "SH-UNK-CAP");
    assert.equal(unknownCap.capacityStatus, "capacity unknown");
    assert.equal(unknownCap.eligibleForAssignment, false);

    const unconfirmed = cap.outputs.eligibleShelters.find((s) => s.id === "SH-SAFE-2");
    assert.equal(unconfirmed.safetyConfirmed, false);
    const confirmed = cap.outputs.eligibleShelters.find((s) => s.id === "SH-SAFE-1");
    assert.equal(confirmed.safetyConfirmed, true);
  });

  it("RelocationAgent assigns nearest safe shelters greedily and reports unassigned population", () => {
    const hazard = runHazardAgent({
      weatherEntry: fixtureWeatherEntry,
      censusData: fixtureCensusEntry.value,
      now: TEST_TIMESTAMP,
    });
    const vuln = runVulnerabilityAgent({
      hazardOutput: hazard,
      censusData: fixtureCensusEntry.value,
      now: TEST_TIMESTAMP,
    });
    const cap = runShelterCapacityAgent({
      hazardOutput: hazard,
      sheltersGeoJson: fixtureSheltersGeoJson,
      now: TEST_TIMESTAMP,
    });
    const reloc = runRelocationAgent({
      vulnerabilityOutput: vuln,
      capacityOutput: cap,
      now: TEST_TIMESTAMP,
    });

    assert.equal(reloc.agent, "RelocationAgent");
    assert.equal(reloc.status, "partial");
    assert.equal(reloc.outputs.totals.totalDisplacedPopulation, 500);
    assert.equal(reloc.outputs.totals.totalAssignedPopulation, 450);
    assert.equal(reloc.outputs.totals.totalUnassignedPopulation, 50);
    assert.equal(reloc.outputs.totals.capacityInsufficient, true);

    // SH-SAFE-1 is closer than SH-SAFE-2, so it must be filled first (300), then SH-SAFE-2 (150).
    assert.equal(reloc.outputs.allocations[0].shelterId, "SH-SAFE-1");
    assert.equal(reloc.outputs.allocations[0].assignedPopulation, 300);
    assert.equal(reloc.outputs.allocations[1].shelterId, "SH-SAFE-2");
    assert.equal(reloc.outputs.allocations[1].assignedPopulation, 150);
    assert.equal(reloc.outputs.allocations[1].safetyConfirmed, false);
  });

  it("AlertAgent emits zone escalations and CAP alerts", () => {
    const hazard = runHazardAgent({
      weatherEntry: fixtureWeatherEntry,
      censusData: fixtureCensusEntry.value,
      now: TEST_TIMESTAMP,
    });
    const previousZones = {
      "FixtureNorth:17.7:83.25": "ORANGE",
      "FixtureNorth:17.95:83.55": "ORANGE",
      "FixtureSouth:15.75:80.25": "GREEN",
      "FixtureSouth:15.95:80.45": "GREEN",
    };

    const alertOut = runAlertAgent({
      hazardOutput: hazard,
      previousZones,
      capEntry: fixtureCapEntry,
      now: TEST_TIMESTAMP,
    });

    assert.equal(alertOut.agent, "AlertAgent");
    assert.equal(alertOut.status, "ok");
    assert.equal(alertOut.outputs.counts.zoneChanges, 1);
    assert.equal(alertOut.outputs.zoneChangeAlerts[0].changeType, "escalation");
    assert.equal(alertOut.outputs.zoneChangeAlerts[0].previousZone, "ORANGE");
    assert.equal(alertOut.outputs.zoneChangeAlerts[0].currentZone, "RED");
    assert.equal(alertOut.outputs.counts.capAlerts, 1);
  });
});

describe("orchestrator & GET /api/relocation/plan", () => {
  beforeEach(() => resetTelemetryCache());
  afterEach(() => resetTelemetryCache());

  it("reconciles post-assignment shelter capacity inside orchestrator output", () => {
    const plan = runMultiAgentPipeline({
      weatherEntry: fixtureWeatherEntry,
      censusEntry: fixtureCensusEntry,
      capEntry: fixtureCapEntry,
      sheltersGeoJson: fixtureSheltersGeoJson,
      district: "FixtureNorth",
      now: TEST_TIMESTAMP,
    });

    assert.equal(plan.status, "ok");
    assert.equal(plan.requestedDistrict, "FixtureNorth");
    assert.equal(plan.summary.assignedPopulation, 450);
    assert.equal(plan.summary.unassignedPopulation, 50);
    assert.equal(plan.summary.capacityInsufficient, true);

    const safe1 = plan.agents.shelterCapacity.outputs.shelters.find(
      (s) => s.id === "SH-SAFE-1"
    );
    assert.equal(safe1.assignedPopulation, 300);
    assert.equal(safe1.remainingCapacity, 0);
  });

  it("returns 503 unavailable when Open-Meteo telemetry is missing", async () => {
    const app = createApp();
    const server = app.listen(0);
    try {
      const addr = server.address();
      const res = await fetch(`http://127.0.0.1:${addr.port}/api/relocation/plan`);
      assert.equal(res.status, 503);
      const body = await res.json();
      assert.equal(body.status, "unavailable");
      assert.equal(body.agents.hazard.status, "unavailable");
      assert.equal(body.agents.relocation.outputs.allocations.length, 0);
    } finally {
      server.close();
    }
  });

  it("serves district-filtered relocation plans over HTTP and tracks zone changes", async () => {
    const app = express();
    app.use(
      "/api/relocation",
      createRelocationRouter({
        getWeatherEntry: () => fixtureWeatherEntry,
        getCensusEntry: () => fixtureCensusEntry,
        getCapEntry: () => fixtureCapEntry,
        loadShelters: async () => fixtureSheltersGeoJson,
      })
    );
    const server = app.listen(0);
    try {
      const addr = server.address();
      const r1 = await fetch(
        `http://127.0.0.1:${addr.port}/api/relocation/plan?district=FixtureNorth`
      );
      assert.equal(r1.status, 200);
      const b1 = await r1.json();
      assert.equal(b1.requestedDistrict, "FixtureNorth");
      assert.equal(b1.summary.exposedPopulation, 1000);
      assert.equal(b1.summary.assignedPopulation, 450);
      assert.equal(b1.summary.unassignedPopulation, 50);
      assert.equal(b1.agents.alert.outputs.counts.zoneChanges, 2); // initial active RED + ORANGE

      // Second identical call should report 0 new zone changes because snapshot is unchanged.
      const r2 = await fetch(
        `http://127.0.0.1:${addr.port}/api/relocation/plan?district=FixtureNorth`
      );
      const b2 = await r2.json();
      assert.equal(b2.agents.alert.outputs.counts.zoneChanges, 0);
    } finally {
      server.close();
    }
  });
});
