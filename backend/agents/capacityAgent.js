// ShelterCapacityAgent: assesses shelters in RED/ORANGE-adjacent areas,
// excludes shelters inside RED zones, and flags null-capacity shelters as "capacity unknown".
// Never claims unconfirmed shelters are open or safe.

import {
  DEFAULT_ADJACENT_RADIUS_KM,
  evaluateShelterCapacities,
} from "../engine/capacityEngine.js";

export function runShelterCapacityAgent({
  hazardOutput = null,
  sheltersGeoJson = null,
  adjacentRadiusKm = DEFAULT_ADJACENT_RADIUS_KM,
  assignedByShelter = {},
  now = new Date().toISOString(),
} = {}) {
  const points = Array.isArray(hazardOutput?.outputs?.points)
    ? hazardOutput.outputs.points
    : [];
  const gridCellFeatures = Array.isArray(
    hazardOutput?.outputs?.zones?.gridCells?.features
  )
    ? hazardOutput.outputs.zones.gridCells.features
    : [];
  const rawCount = Array.isArray(sheltersGeoJson?.features)
    ? sheltersGeoJson.features.length
    : Array.isArray(sheltersGeoJson)
      ? sheltersGeoJson.length
      : 0;

  const reasoningInputs = {
    shelterFeatureCount: rawCount,
    hazardPointCount: points.length,
    gridCellCount: gridCellFeatures.length,
    adjacentRadiusKm,
    exclusionRules: [
      "missing_coordinates",
      "inside_red_zone",
      "operational_status_closed_or_damaged",
      "capacity unknown",
    ],
    safetyConfirmationRule:
      'safetyConfirmed = (verificationStatus === "verified" && operationalStatus === "open")',
  };

  const result = evaluateShelterCapacities({
    sheltersGeoJson,
    points,
    gridCellFeatures,
    adjacentRadiusKm,
    assignedByShelter,
  });

  const warnings = [];
  if (rawCount === 0) {
    warnings.push(
      "No shelter records loaded from ap_shelters.json; capacity assessment is unavailable."
    );
  }
  if (result.totals.excludedInsideRedCount > 0) {
    warnings.push(
      `${result.totals.excludedInsideRedCount} shelter(s) excluded because they are located inside RED hazard zones.`
    );
  }
  if (result.totals.capacityUnknownCount > 0) {
    warnings.push(
      `${result.totals.capacityUnknownCount} shelter(s) flagged as "capacity unknown" and excluded from numeric assignment.`
    );
  }
  const unconfirmedEligible =
    result.totals.eligibleCount - result.totals.safetyConfirmedCount;
  if (unconfirmedEligible > 0) {
    warnings.push(
      `${unconfirmedEligible} eligible shelter(s) lack verified+open confirmation (safetyConfirmed: false). Do not claim open or safe without confirmation.`
    );
  }

  return {
    agent: "ShelterCapacityAgent",
    status:
      rawCount === 0
        ? "unavailable"
        : result.totals.capacityUnknownCount > 0 || unconfirmedEligible > 0
          ? "partial"
          : "ok",
    timestamp: now,
    reasoningInputs,
    outputs: result,
    warnings,
  };
}
