// Multi-agent orchestrator coordinating Hazard, Vulnerability, ShelterCapacity,
// Relocation, and Alert agents with full auditable reasoning inputs.

import { runHazardAgent } from "./hazardAgent.js";
import { runVulnerabilityAgent } from "./vulnerabilityAgent.js";
import { runShelterCapacityAgent } from "./capacityAgent.js";
import { runRelocationAgent } from "./relocationAgent.js";
import { runAlertAgent } from "./alertAgent.js";

export function runMultiAgentPipeline({
  weatherEntry = null,
  censusEntry = null,
  capEntry = null,
  sheltersGeoJson = null,
  previousZones = null,
  district = null,
  stepDeg = 0.25,
  adjacentRadiusKm = 50,
  maxDistanceKm = 100,
  includeOrange = false,
  now = new Date().toISOString(),
} = {}) {
  const censusData = censusEntry?.value ?? null;
  const requestedDistrict =
    typeof district === "string" && district.trim() !== ""
      ? district.trim()
      : null;

  // 1. Identify RED/ORANGE hazard zones from live weather telemetry.
  const hazard = runHazardAgent({
    weatherEntry,
    censusData,
    stepDeg,
    now,
  });

  // 2. Compute exposed population and deterministic risk score per district.
  const vulnerability = runVulnerabilityAgent({
    hazardOutput: hazard,
    censusData,
    districtFilter: requestedDistrict,
    includeOrange,
    now,
  });

  // 3. Evaluate shelter capacity (excluding RED zones, flagging null capacities).
  const initialCapacity = runShelterCapacityAgent({
    hazardOutput: hazard,
    sheltersGeoJson,
    adjacentRadiusKm,
    now,
  });

  // 4. Assign displaced population to nearest safe shelters without exceeding capacity.
  const relocation = runRelocationAgent({
    vulnerabilityOutput: vulnerability,
    capacityOutput: initialCapacity,
    maxDistanceKm,
    now,
  });

  // Reconcile ShelterCapacityAgent output with post-assignment utilization for auditability.
  const assignedByShelter = {};
  for (const util of relocation.outputs.shelterUtilization) {
    assignedByShelter[util.shelterKey] = util.assignedPopulation;
  }
  const shelterCapacity = runShelterCapacityAgent({
    hazardOutput: hazard,
    sheltersGeoJson,
    adjacentRadiusKm,
    assignedByShelter,
    now,
  });

  // 5. Generate auditable alert payloads from zone changes and live CAP alerts.
  const alert = runAlertAgent({
    hazardOutput: hazard,
    previousZones,
    capEntry,
    districtFilter: requestedDistrict,
    now,
  });

  const weatherStatus =
    weatherEntry?.exposedStatus ??
    (weatherEntry?.status === "ok" ? "ok" : "unavailable");

  return {
    status: weatherStatus,
    cacheStatus: weatherEntry?.status ?? "failed",
    generatedAt: now,
    requestedDistrict,
    dataAvailability: {
      weather: {
        status: weatherStatus,
        cacheStatus: weatherEntry?.status ?? "failed",
        lastFetchedAt: weatherEntry?.fetchedAt ?? null,
        error: weatherEntry?.error ?? null,
      },
      census: {
        status: censusEntry?.exposedStatus ?? (censusEntry?.status === "ok" ? "ok" : "unavailable"),
        districtCount: Array.isArray(censusData?.districts) ? censusData.districts.length : 0,
        lastFetchedAt: censusEntry?.fetchedAt ?? null,
      },
      shelters: {
        status: shelterCapacity.outputs.totals.totalShelters > 0 ? "ok" : "unavailable",
        shelterCount: shelterCapacity.outputs.totals.totalShelters,
        eligibleCount: shelterCapacity.outputs.totals.eligibleCount,
        capacityUnknownCount: shelterCapacity.outputs.totals.capacityUnknownCount,
      },
      capAlerts: {
        status:
          capEntry?.exposedStatus ??
          (capEntry?.status === "ok" ? "ok" : "unavailable"),
        lastFetchedAt: capEntry?.fetchedAt ?? null,
        alertCount: alert.outputs.counts.capAlerts,
      },
    },
    agents: {
      hazard,
      vulnerability,
      shelterCapacity,
      relocation,
      alert,
    },
    summary: {
      redZones: hazard.outputs.counts.red,
      orangeZones: hazard.outputs.counts.orange,
      exposedPopulation: vulnerability.outputs.totals.exposedPopulation,
      displacedPopulation: vulnerability.outputs.totals.displacedPopulation,
      assignedPopulation: relocation.outputs.totals.totalAssignedPopulation,
      unassignedPopulation: relocation.outputs.totals.totalUnassignedPopulation,
      capacityInsufficient: relocation.outputs.totals.capacityInsufficient,
      activeAlerts: alert.outputs.counts.total,
    },
  };
}
