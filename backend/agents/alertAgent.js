// AlertAgent: generates auditable alert payloads from hazard zone changes
// and live AP-relevant CAP alerts from SACHET NDMA. Never fabricates alerts.

import {
  ZONE_RANK,
  RECOMMENDED_ACTION_BY_ZONE,
  SEVERITY_BY_ZONE,
} from "../engine/hazardEngine.js";

function pointKey(point) {
  if (typeof point?.latitude === "number" && typeof point?.longitude === "number") {
    return `${point.district ?? "unknown"}:${point.latitude}:${point.longitude}`;
  }
  return null;
}

function classifyTransition(prevZone, currZone) {
  const prevRank = ZONE_RANK[prevZone] ?? ZONE_RANK.UNAVAILABLE;
  const currRank = ZONE_RANK[currZone] ?? ZONE_RANK.UNAVAILABLE;

  if (!prevZone) {
    return currRank >= ZONE_RANK.ORANGE ? "active_hazard" : null;
  }
  if (prevZone === currZone) return null;
  if (currRank > prevRank) return "escalation";
  if (currRank < prevRank) return "deescalation";
  return null;
}

export function runAlertAgent({
  hazardOutput = null,
  previousZones = null,
  capEntry = null,
  districtFilter = null,
  now = new Date().toISOString(),
} = {}) {
  const points = Array.isArray(hazardOutput?.outputs?.points)
    ? hazardOutput.outputs.points
    : [];
  const capAlertsRaw = Array.isArray(capEntry?.value?.alerts)
    ? capEntry.value.alerts
    : [];
  const capStatus =
    capEntry?.exposedStatus ?? (capEntry?.status === "ok" ? "ok" : "unavailable");

  const filterLower =
    typeof districtFilter === "string" && districtFilter.trim() !== ""
      ? districtFilter.trim().toLowerCase()
      : null;

  const reasoningInputs = {
    hazardPointCount: points.length,
    hadPreviousZoneSnapshot: previousZones !== null && typeof previousZones === "object",
    capSourceId: "imd-cap-alerts",
    capSourceStatus: capStatus,
    capLastFetchedAt: capEntry?.fetchedAt ?? null,
    capAlertInputCount: capAlertsRaw.length,
    districtFilter: districtFilter ?? null,
  };

  const zoneChangeAlerts = [];
  const nextZoneSnapshot = {};

  for (const pt of points) {
    const key = pointKey(pt);
    if (!key) continue;
    nextZoneSnapshot[key] = pt.zone;

    if (
      filterLower &&
      String(pt.district ?? "").trim().toLowerCase() !== filterLower
    ) {
      continue;
    }

    const prevZone =
      previousZones && typeof previousZones === "object"
        ? previousZones[key] ?? null
        : null;
    const changeType = classifyTransition(prevZone, pt.zone);
    if (!changeType) continue;

    zoneChangeAlerts.push({
      id: `zone:${changeType}:${key}:${pt.dataTimestamp ?? now}`,
      source: "hazard-engine",
      changeType,
      district: pt.district ?? null,
      latitude: pt.latitude ?? null,
      longitude: pt.longitude ?? null,
      previousZone: prevZone,
      currentZone: pt.zone,
      hazard: pt.hazard ?? null,
      severity: pt.severity ?? SEVERITY_BY_ZONE[pt.zone] ?? null,
      thresholdsHit: Array.isArray(pt.thresholdsHit) ? [...pt.thresholdsHit] : [],
      recommendedAction:
        pt.recommendedAction ?? RECOMMENDED_ACTION_BY_ZONE[pt.zone] ?? null,
      dataTimestamp: pt.dataTimestamp ?? null,
    });
  }

  const capAlerts = capAlertsRaw
    .filter((alert) => {
      if (!filterLower) return true;
      const areaText = [
        alert?.headline,
        alert?.description,
        ...(Array.isArray(alert?.areas) ? alert.areas.map((a) => a?.areaDesc) : []),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return areaText.includes(filterLower);
    })
    .map((alert) => ({
      id: alert.identifier ?? null,
      source: "imd-cap-alerts",
      changeType: "cap_alert",
      event: alert.event ?? null,
      headline: alert.headline ?? null,
      description: alert.description ?? null,
      instruction: alert.instruction ?? null,
      severity: alert.severity ?? null,
      urgency: alert.urgency ?? null,
      certainty: alert.certainty ?? null,
      sent: alert.sent ?? null,
      onset: alert.onset ?? null,
      expires: alert.expires ?? null,
      areas: Array.isArray(alert.areas) ? alert.areas : [],
      link: alert.link ?? alert.web ?? null,
    }));

  const warnings = [];
  if (capStatus !== "ok") {
    warnings.push(
      `IMD CAP Alerts source status is "${capStatus}" (lastFetchedAt: ${capEntry?.fetchedAt ?? "null"}).`
    );
  }
  if (points.length === 0) {
    warnings.push("No hazard zone evaluations available for zone-change alerts.");
  }

  const alerts = [...zoneChangeAlerts, ...capAlerts];
  let status = "ok";
  if (points.length === 0 && capStatus !== "ok") {
    status = "unavailable";
  } else if (capStatus !== "ok" || points.length === 0) {
    status = "partial";
  }

  return {
    agent: "AlertAgent",
    status,
    timestamp: now,
    reasoningInputs,
    outputs: {
      alerts,
      zoneChangeAlerts,
      capAlerts,
      nextZoneSnapshot,
      counts: {
        total: alerts.length,
        zoneChanges: zoneChangeAlerts.length,
        capAlerts: capAlerts.length,
      },
    },
    warnings,
  };
}
