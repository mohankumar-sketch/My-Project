// Pure proactive relocation planning engine.
// Deterministic greedy nearest-safe-shelter assignment honoring shelter capacity strictly.
// Reports unassigned population transparently whenever capacity is insufficient.

import { haversineKm } from "./capacityEngine.js";

export const DEFAULT_MAX_DISTANCE_KM = 100;

function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function compareText(a, b) {
  return String(a ?? "").localeCompare(String(b ?? ""));
}

export function planRelocation({
  demands = [],
  eligibleShelters = [],
  maxDistanceKm = DEFAULT_MAX_DISTANCE_KM,
} = {}) {
  const remaining = new Map();
  const shelterIndex = new Map();

  for (const shelter of eligibleShelters) {
    if (
      !shelter ||
      shelter.eligibleForAssignment === false ||
      !isFiniteNumber(shelter.capacity) ||
      shelter.capacity <= 0 ||
      !isFiniteNumber(shelter.latitude) ||
      !isFiniteNumber(shelter.longitude)
    ) {
      continue;
    }
    const key = shelter.shelterKey ?? shelter.id;
    if (!key) continue;
    remaining.set(key, shelter.capacity);
    shelterIndex.set(key, shelter);
  }

  const orderedDemands = [...demands]
    .filter((d) => isFiniteNumber(d?.population) && d.population > 0)
    .sort((a, b) => {
      const zonePriority = (z) => (z === "RED" ? 0 : z === "ORANGE" ? 1 : 2);
      const zDiff = zonePriority(a.zone) - zonePriority(b.zone);
      if (zDiff !== 0) return zDiff;
      if (b.population !== a.population) return b.population - a.population;
      return compareText(a.originId, b.originId);
    });

  const allocations = [];
  const unassigned = [];
  const assignedByShelter = new Map();

  let totalDisplacedPopulation = 0;
  let totalAssignedPopulation = 0;
  let totalUnassignedPopulation = 0;

  for (const demand of orderedDemands) {
    totalDisplacedPopulation += demand.population;
    let demandLeft = demand.population;

    if (!isFiniteNumber(demand.latitude) || !isFiniteNumber(demand.longitude)) {
      totalUnassignedPopulation += demandLeft;
      unassigned.push({
        originId: demand.originId ?? null,
        district: demand.district ?? null,
        zone: demand.zone ?? null,
        unassignedPopulation: demandLeft,
        reason: "missing_origin_coordinates",
      });
      continue;
    }

    const candidates = [];
    for (const [key, capLeft] of remaining.entries()) {
      if (capLeft <= 0) continue;
      const shelter = shelterIndex.get(key);
      const distanceKm = Number(
        haversineKm(
          demand.latitude,
          demand.longitude,
          shelter.latitude,
          shelter.longitude
        ).toFixed(2)
      );
      if (maxDistanceKm !== null && Number.isFinite(maxDistanceKm) && distanceKm > maxDistanceKm) {
        continue;
      }
      candidates.push({ key, shelter, distanceKm });
    }

    candidates.sort(
      (a, b) => a.distanceKm - b.distanceKm || compareText(a.key, b.key)
    );

    for (const candidate of candidates) {
      if (demandLeft <= 0) break;
      const capLeft = remaining.get(candidate.key);
      if (capLeft <= 0) continue;

      const assigned = Math.min(demandLeft, capLeft);
      remaining.set(candidate.key, capLeft - assigned);
      assignedByShelter.set(
        candidate.key,
        (assignedByShelter.get(candidate.key) ?? 0) + assigned
      );
      demandLeft -= assigned;
      totalAssignedPopulation += assigned;

      allocations.push({
        originId: demand.originId ?? null,
        district: demand.district ?? null,
        zone: demand.zone ?? null,
        shelterKey: candidate.key,
        shelterId: candidate.shelter.id ?? null,
        shelterName: candidate.shelter.name ?? null,
        shelterDistrict: candidate.shelter.district ?? null,
        distanceKm: candidate.distanceKm,
        assignedPopulation: assigned,
        operationalStatus: candidate.shelter.operationalStatus ?? "unknown",
        verificationStatus: candidate.shelter.verificationStatus ?? "unverified",
        safetyConfirmed: Boolean(candidate.shelter.safetyConfirmed),
      });
    }

    if (demandLeft > 0) {
      totalUnassignedPopulation += demandLeft;
      const reason =
        shelterIndex.size === 0
          ? "no_eligible_shelters_available"
          : "insufficient_safe_shelter_capacity_within_range";
      unassigned.push({
        originId: demand.originId ?? null,
        district: demand.district ?? null,
        zone: demand.zone ?? null,
        unassignedPopulation: demandLeft,
        reason,
      });
    }
  }

  const shelterUtilization = [...shelterIndex.entries()]
    .map(([key, shelter]) => {
      const assigned = assignedByShelter.get(key) ?? 0;
      const capacity = shelter.capacity;
      return {
        shelterKey: key,
        shelterId: shelter.id ?? null,
        shelterName: shelter.name ?? null,
        district: shelter.district ?? null,
        capacity,
        assignedPopulation: assigned,
        remainingCapacity: capacity - assigned,
        utilizationRatio: Number((assigned / capacity).toFixed(4)),
        operationalStatus: shelter.operationalStatus ?? "unknown",
        verificationStatus: shelter.verificationStatus ?? "unverified",
        safetyConfirmed: Boolean(shelter.safetyConfirmed),
      };
    })
    .sort((a, b) => compareText(a.shelterKey, b.shelterKey));

  return {
    algorithm: "greedy-nearest-safe-shelter",
    maxDistanceKm,
    allocations,
    unassigned,
    shelterUtilization,
    totals: {
      totalDisplacedPopulation,
      totalAssignedPopulation,
      totalUnassignedPopulation,
      capacityInsufficient: totalUnassignedPopulation > 0,
      sheltersUsedCount: shelterUtilization.filter((s) => s.assignedPopulation > 0).length,
      allocationCount: allocations.length,
    },
  };
}
