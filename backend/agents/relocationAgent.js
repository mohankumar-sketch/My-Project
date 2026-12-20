// RelocationAgent: assigns displaced population to nearest safe shelters
// without exceeding capacity using deterministic greedy nearest-safe-shelter allocation.
// Transparently reports any unassigned population when capacity is insufficient.

import {
  DEFAULT_MAX_DISTANCE_KM,
  planRelocation,
} from "../engine/relocationEngine.js";

export function runRelocationAgent({
  vulnerabilityOutput = null,
  capacityOutput = null,
  maxDistanceKm = DEFAULT_MAX_DISTANCE_KM,
  now = new Date().toISOString(),
} = {}) {
  const demands = Array.isArray(vulnerabilityOutput?.outputs?.demandOrigins)
    ? vulnerabilityOutput.outputs.demandOrigins
    : [];
  const eligibleShelters = Array.isArray(capacityOutput?.outputs?.eligibleShelters)
    ? capacityOutput.outputs.eligibleShelters
    : [];

  const reasoningInputs = {
    algorithm: "greedy-nearest-safe-shelter",
    maxDistanceKm,
    demandOriginCount: demands.length,
    eligibleShelterCount: eligibleShelters.length,
    tieBreakOrder: [
      "demand priority: RED before ORANGE, largest population first, originId asc",
      "shelter selection: Haversine distanceKm asc, shelterKey asc",
    ],
  };

  const plan = planRelocation({
    demands,
    eligibleShelters,
    maxDistanceKm,
  });

  const warnings = [];
  if (plan.totals.capacityInsufficient) {
    warnings.push(
      `Insufficient safe shelter capacity: ${plan.totals.totalUnassignedPopulation} displaced person(s) remain unassigned.`
    );
  }
  const unconfirmedAssignments = plan.allocations.filter((a) => !a.safetyConfirmed);
  if (unconfirmedAssignments.length > 0) {
    warnings.push(
      `${unconfirmedAssignments.length} allocation(s) target shelters without verified+open confirmation (safetyConfirmed: false).`
    );
  }

  let status = "ok";
  if (
    vulnerabilityOutput?.status === "unavailable" &&
    demands.length === 0
  ) {
    status = "unavailable";
  } else if (plan.totals.capacityInsufficient || unconfirmedAssignments.length > 0) {
    status = "partial";
  }

  return {
    agent: "RelocationAgent",
    status,
    timestamp: now,
    reasoningInputs,
    outputs: plan,
    warnings,
  };
}
