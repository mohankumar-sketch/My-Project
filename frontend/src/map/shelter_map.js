// Reusable Leaflet map module for ALERTX.
// Renders:
// - User location marker (green dot, white ring)
// - Hazard zone overlays from /api/hazard/zones (red / orange / green)
// - Shelter markers distinguishing verified vs unverified with visible "status unconfirmed" notice
// - Route polyline (solid for road route, dashed for approximate straight-line fallback)

import L from "leaflet";
import {
  TIER_STYLES,
  MARKER_COLORS,
  composeHazardLayers,
} from "./hazard_polygons.js";

export const COASTAL_OVERLAY_STYLE = Object.freeze({
  color: "#2563EB",
  weight: 1.5,
  dashArray: "6 4",
  fillColor: "#10B981",
  fillOpacity: 0.35,
});

export const DISTRICT_BOUNDARY_STYLE = Object.freeze({
  color: "#2563EB",
  weight: 1.5,
  dashArray: "6 4",
});

export const AP_STATE_BORDER_STYLE = Object.freeze({
  color: "#2563EB",
  weight: 2.5,
  opacity: 0.9,
  fill: false,
  interactive: false,
});

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function isSafetyConfirmed(shelter) {
  return (
    shelter?.verificationStatus === "verified" &&
    String(shelter?.operationalStatus || "").toLowerCase() === "open"
  );
}

export function buildShelterPopupHtml(shelter) {
  const confirmed = isSafetyConfirmed(shelter);
  const name = shelter?.name || "Unnamed shelter";
  const locationParts = [shelter?.district, shelter?.mandal, shelter?.village]
    .filter((part) => typeof part === "string" && part.trim() !== "");
  const locationText = locationParts.length > 0 ? locationParts.join(" / ") : "Unknown";
  const capacityText =
    Number.isInteger(shelter?.capacity) && shelter.capacity > 0
      ? String(shelter.capacity)
      : "Unknown";
  const facilitiesText =
    Array.isArray(shelter?.facilities) && shelter.facilities.length > 0
      ? shelter.facilities.join(", ")
      : "None listed";
  const sourceText = shelter?.dataSource || "Unknown";
  const isVerified = shelter?.verificationStatus === "verified";

  const badgeStyle = isVerified
    ? "background:#dcfce7;color:#166534;border:1px solid #86efac;"
    : "background:#fef3c7;color:#92400e;border:1px solid #fcd34d;";
  const badgeLabel = isVerified ? "Verified" : "Unverified";

  const unconfirmedNote = confirmed
    ? ""
    : `<div style="margin-top:6px;padding:4px 6px;border-radius:4px;background:#fff7ed;color:#9a3412;border:1px solid #fdba74;font-size:12px;"><strong>status unconfirmed</strong> — do not assume open or safe without official confirmation.</div>`;

  return [
    `<div style="min-width:190px;line-height:1.4;font-size:13px;">`,
    `<div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:4px;">`,
    `<strong>${escapeHtml(name)}</strong>`,
    `<span style="padding:1px 6px;border-radius:999px;font-size:11px;font-weight:600;white-space:nowrap;${badgeStyle}">${badgeLabel}</span>`,
    `</div>`,
    `<div><strong>Location:</strong> ${escapeHtml(locationText)}</div>`,
    `<div><strong>Capacity:</strong> ${escapeHtml(capacityText)}</div>`,
    `<div><strong>Facilities:</strong> ${escapeHtml(facilitiesText)}</div>`,
    `<div><strong>Source:</strong> ${escapeHtml(sourceText)}</div>`,
    unconfirmedNote,
    `</div>`,
  ].join("");
}

export function getShelterMarkerStyle(shelter) {
  const isVerified = shelter?.verificationStatus === "verified";
  const confirmed = isSafetyConfirmed(shelter);

  if (isVerified && confirmed) {
    return {
      radius: 9,
      color: "#ffffff",
      weight: 2.5,
      fillColor: "#0b57d0",
      fillOpacity: 1,
    };
  }
  if (isVerified) {
    return {
      radius: 8,
      color: "#0b57d0",
      weight: 2.5,
      fillColor: "#60a5fa",
      fillOpacity: 0.85,
    };
  }
  return {
    radius: 7.5,
    color: "#92400e",
    weight: 2,
    dashArray: "3 3",
    fillColor: "#f59e0b",
    fillOpacity: 0.7,
  };
}

export function createShelterMap(container, options = {}) {
  const map = L.map(container, {
    zoomControl: false,
    touchZoom: true,
    doubleClickZoom: true,
    scrollWheelZoom: true,
    attributionControl: false,
    ...options.mapOptions,
  });

  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 18,
  }).addTo(map);

  // Strict z-order layer stacks: green hull (bottom) < yellow < orange < red < border < route < shelters < markers < user
  const greenHullLayer = L.layerGroup().addTo(map);
  const yellowLayer = L.layerGroup().addTo(map);
  const orangeLayer = L.layerGroup().addTo(map);
  const redLayer = L.layerGroup().addTo(map);
  const stateBorderLayer = L.layerGroup().addTo(map);
  const routeLayer = L.layerGroup().addTo(map);
  const sheltersLayer = L.layerGroup().addTo(map);
  const greenDotsLayer = L.layerGroup().addTo(map);
  const dangerMarkersLayer = L.layerGroup().addTo(map);
  const userLayer = L.layerGroup().addTo(map);

  const zonesLayer = L.featureGroup([greenHullLayer, yellowLayer, orangeLayer, redLayer]);

  function setStateBoundary(featureOrGeoJson) {
    stateBorderLayer.clearLayers();
    if (!featureOrGeoJson) return;
    const geometry = featureOrGeoJson.geometry || featureOrGeoJson;
    if (!geometry || (geometry.type !== "Polygon" && geometry.type !== "MultiPolygon")) {
      return;
    }
    const feature =
      featureOrGeoJson.type === "Feature"
        ? featureOrGeoJson
        : { type: "Feature", properties: {}, geometry };
    L.geoJSON(feature, {
      style: () => AP_STATE_BORDER_STYLE,
      interactive: false,
    }).addTo(stateBorderLayer);
  }

  let userDotMarker = null;
  let userAccuracyCircle = null;
  let hasCenteredOnUser = false;

  function setUserLocation(position, { pan = false } = {}) {
    if (
      !position ||
      typeof position.latitude !== "number" ||
      typeof position.longitude !== "number"
    ) {
      userLayer.clearLayers();
      userDotMarker = null;
      userAccuracyCircle = null;
      hasCenteredOnUser = false;
      return;
    }

    const latLng = [position.latitude, position.longitude];
    const hasAccuracy =
      typeof position.accuracy === "number" && Number.isFinite(position.accuracy);

    if (hasAccuracy) {
      if (userAccuracyCircle) {
        userAccuracyCircle.setLatLng(latLng);
        userAccuracyCircle.setRadius(position.accuracy);
      } else {
        userAccuracyCircle = L.circle(latLng, {
          radius: position.accuracy,
          color: "#16a34a",
          fillColor: "#16a34a",
          fillOpacity: 0.12,
          weight: 1,
        }).addTo(userLayer);
      }
    }

    const popupHtml = `<strong>You are here</strong><br/>${position.latitude.toFixed(5)}, ${position.longitude.toFixed(5)}`;
    if (userDotMarker) {
      // Smoothly move existing marker in place as live GPS updates arrive.
      userDotMarker.setLatLng(latLng);
      userDotMarker.setPopupContent(popupHtml);
    } else {
      // Green dot with white ring for live user location.
      userDotMarker = L.circleMarker(latLng, {
        radius: 8,
        color: "#ffffff",
        weight: 3,
        fillColor: "#16a34a",
        fillOpacity: 1,
      })
        .bindPopup(popupHtml)
        .addTo(userLayer);
    }

    if (pan || !hasCenteredOnUser) {
      map.setView(latLng, Math.max(map.getZoom() || 0, 13));
      hasCenteredOnUser = true;
    }
  }

  function buildDangerPopupHtml(p = {}) {
    const lines = [
      `<strong>${escapeHtml(p.district || "Hazard Zone")}</strong>`,
      `Zone: ${escapeHtml(p.zone || "UNAVAILABLE")}`,
      p.hazard ? `Hazard: ${escapeHtml(p.hazard)}` : null,
      p.severity ? `Severity: ${escapeHtml(p.severity)}` : null,
      p.recommendedAction ? `Action: ${escapeHtml(p.recommendedAction)}` : null,
      p.dataTimestamp ? `Timestamp: ${escapeHtml(p.dataTimestamp)}` : null,
    ].filter(Boolean);
    return lines.join("<br/>");
  }

  function setHazardZones(hazardData, { boundaryFeature = null } = {}) {
    greenHullLayer.clearLayers();
    yellowLayer.clearLayers();
    orangeLayer.clearLayers();
    redLayer.clearLayers();
    greenDotsLayer.clearLayers();
    dangerMarkersLayer.clearLayers();

    const points = Array.isArray(hazardData?.points) ? hazardData.points : [];
    if (points.length === 0 || !boundaryFeature) {
      // Fail-closed: never draw unclipped polygons before authoritative state/land boundary loads.
      return;
    }

    const composed = composeHazardLayers({
      points,
      boundaryFeature,
      boundaryKey: "ap-state",
    });

    // 1. Merged GREEN safe-zone hull (bottom, non-interactive, dashed border)
    if (composed.greenHull) {
      const greenGeo = L.geoJSON(composed.greenHull, {
        style: () => TIER_STYLES.GREEN,
        interactive: false,
      });
      greenGeo.addTo(greenHullLayer);
      if (typeof greenGeo.bringToBack === "function") {
        greenGeo.bringToBack();
      }
    }

    // 2. Danger tiers carved hierarchically: YELLOW < ORANGE < RED
    const renderTier = (features, style, targetLayer) => {
      if (!Array.isArray(features) || features.length === 0) return;
      const layer = L.geoJSON(
        { type: "FeatureCollection", features },
        {
          style: () => style,
          interactive: style.interactive,
          onEachFeature: (feature, fLayer) => {
            if (style.interactive) {
              fLayer.bindPopup(buildDangerPopupHtml(feature?.properties));
            }
          },
        }
      );
      layer.addTo(targetLayer);
      if (typeof layer.bringToFront === "function") {
        layer.bringToFront();
      }
    };

    renderTier(composed.yellowFeatures, TIER_STYLES.YELLOW, yellowLayer);
    renderTier(composed.orangeFeatures, TIER_STYLES.ORANGE, orangeLayer);
    renderTier(composed.redFeatures, TIER_STYLES.RED, redLayer);

    // 3. Minimal decluttered markers on top
    for (const pt of composed.greenPoints) {
      const tooltipText = `${pt.district || "Coastal AP"} · GREEN (Low Risk)`;
      L.circleMarker([pt.latitude, pt.longitude], {
        radius: 2, // 4px diameter
        color: MARKER_COLORS.GREEN,
        weight: 0,
        fillColor: MARKER_COLORS.GREEN,
        fillOpacity: 0.85,
      })
        .bindTooltip(escapeHtml(tooltipText), { direction: "top", offset: [0, -4] })
        .addTo(greenDotsLayer);
    }

    for (const pt of composed.dangerCenters) {
      const zone = String(pt.zone || "").toUpperCase();
      const fill = MARKER_COLORS[zone] || "#ef4444";
      L.circleMarker([pt.latitude, pt.longitude], {
        radius: 5, // 10px diameter
        color: "#ffffff",
        weight: 2,
        fillColor: fill,
        fillOpacity: 1,
      })
        .bindPopup(buildDangerPopupHtml(pt))
        .addTo(dangerMarkersLayer);
    }
  }

  function setShelters(shelters = [], { onShelterClick } = {}) {
    sheltersLayer.clearLayers();
    for (const shelter of shelters) {
      if (
        typeof shelter?.latitude !== "number" ||
        typeof shelter?.longitude !== "number"
      ) {
        continue;
      }
      const marker = L.circleMarker(
        [shelter.latitude, shelter.longitude],
        getShelterMarkerStyle(shelter)
      ).bindPopup(buildShelterPopupHtml(shelter));

      if (typeof onShelterClick === "function") {
        marker.on("click", () => onShelterClick(shelter));
      }
      marker.addTo(sheltersLayer);
    }
  }

  function setRoute(routeResult) {
    routeLayer.clearLayers();
    if (!routeResult || !Array.isArray(routeResult.geometry) || routeResult.geometry.length < 2) {
      return;
    }

    const isApprox = Boolean(routeResult.approximate);
    const lineColor = routeResult.avoidsRedZones ? "#0b57d0" : "#b91c1c";

    const polyline = L.polyline(routeResult.geometry, {
      color: lineColor,
      weight: isApprox ? 3 : 4,
      opacity: 0.9,
      dashArray: isApprox ? "8 8" : undefined,
    });

    const summaryLines = [
      `<strong>${escapeHtml(routeResult.label || (isApprox ? "approximate, not road route" : "Route"))}</strong>`,
      `Distance: ${escapeHtml(routeResult.distanceKm)} km`,
      routeResult.etaMinutes !== null && routeResult.etaMinutes !== undefined
        ? `ETA: ${escapeHtml(routeResult.etaMinutes)} min`
        : "ETA: Unavailable (straight-line)",
      routeResult.warning ? `<em>${escapeHtml(routeResult.warning)}</em>` : null,
    ].filter(Boolean);

    polyline.bindPopup(summaryLines.join("<br/>"));
    polyline.addTo(routeLayer);
    map.fitBounds(polyline.getBounds(), { padding: [32, 32] });
  }

  function fitToContent() {
    const group = L.featureGroup([stateBorderLayer, zonesLayer, sheltersLayer, userLayer, routeLayer]);
    const bounds = group.getBounds();
    if (bounds.isValid()) {
      map.fitBounds(bounds, { padding: [24, 24] });
    }
  }

  function focusGeometry(geometry) {
    if (!geometry) return;
    const tempLayer = L.geoJSON(
      geometry.type === "Feature" ? geometry : { type: "Feature", properties: {}, geometry }
    );
    const bounds = tempLayer.getBounds();
    if (bounds.isValid()) {
      map.fitBounds(bounds, { padding: [36, 36] });
    }
  }

  function destroy() {
    map.remove();
  }

  return {
    map,
    setStateBoundary,
    setUserLocation,
    setHazardZones,
    setShelters,
    setRoute,
    focusGeometry,
    fitToContent,
    destroy,
  };
}
