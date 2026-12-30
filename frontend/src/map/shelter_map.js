// Reusable Leaflet map module for ALERTX.
// Renders:
// - User location marker (green dot, white ring)
// - Hazard zone overlays from /api/hazard/zones (red / orange / green)
// - Shelter markers distinguishing verified vs unverified with visible "status unconfirmed" notice
// - Route polyline (solid for road route, dashed for approximate straight-line fallback)

import L from "leaflet";
import { MarkerClusterGroup } from "leaflet.markercluster";
import "leaflet.markercluster/dist/MarkerCluster.Default.css";
import {
  TIER_STYLES,
  composeHazardLayers,
} from "./hazard_polygons.js";
import { MAP_SHELTER_RADIUS_KM } from "../utils/nearby_shelters.js";

export const SMALL_PIN_MAX_ZOOM = 10;
export const MAP_TYPE_STORAGE_KEY = "alertx_map_type_v1";

export const MAP_TYPES = Object.freeze({
  standard: Object.freeze({
    id: "standard",
    label: "Standard",
    url: "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
    options: Object.freeze({ maxZoom: 18 }),
    attribution: "© OpenStreetMap contributors (ODbL)",
  }),
  satellite: Object.freeze({
    id: "satellite",
    label: "Satellite",
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    options: Object.freeze({ maxZoom: 18 }),
    attribution:
      "Tiles © Esri — Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community",
  }),
  windy: Object.freeze({
    id: "windy",
    label: "Windy",
    url: null,
    options: Object.freeze({}),
    attribution: "Weather forecast map © Windy.com",
  }),
});

export function normalizeMapType(value) {
  if (value === "satellite") return "satellite";
  if (value === "windy") return "windy";
  return "standard";
}

export function loadSavedMapType(customStorage) {
  let storage = customStorage;
  if (storage === undefined) {
    try {
      storage = typeof window !== "undefined" ? window.localStorage : null;
    } catch {
      storage = null;
    }
  }
  if (!storage) return "standard";
  try {
    // Always open in Standard instead of restoring Windy automatically on startup.
    const saved = storage.getItem(MAP_TYPE_STORAGE_KEY);
    return saved === "satellite" ? "satellite" : "standard";
  } catch {
    return "standard";
  }
}

export function saveMapType(typeId, customStorage) {
  const clean = normalizeMapType(typeId);
  // Never remember Windy as the saved startup map type.
  if (clean === "windy") return;
  let storage = customStorage;
  if (storage === undefined) {
    try {
      storage = typeof window !== "undefined" ? window.localStorage : null;
    } catch {
      storage = null;
    }
  }
  if (!storage) return;
  try {
    storage.setItem(MAP_TYPE_STORAGE_KEY, clean);
  } catch {
    // Ignore storage errors for display preference.
  }
}

export const NEARBY_RADIUS_CIRCLE_STYLE = Object.freeze({
  color: "#2563EB",
  weight: 1.5,
  opacity: 0.45,
  dashArray: "6 6",
  fillColor: "#2563EB",
  fillOpacity: 0.04,
  interactive: false,
});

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
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function isSafetyConfirmed(shelter) {
  return (
    shelter?.verificationStatus === "verified" &&
    String(shelter?.operationalStatus || "").toLowerCase() === "open"
  );
}

export function buildShelterPopupHtml(shelter) {
  const confirmed = isSafetyConfirmed(shelter);
  const inRedZone = Boolean(shelter?.inRedZone);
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
      : "Not listed";
  const isVerified = shelter?.verificationStatus === "verified";
  const isSample = Boolean(shelter?.isSample);
  const sampleLabel = shelter?.sampleLabel || "Sample - not a real shelter";

  const badgeStyle = isVerified
    ? "background:#dcfce7;color:#166534;border:1px solid #86efac;"
    : "background:#f3f4f6;color:#374151;border:1px solid #d1d5db;";
  const badgeLabel = isVerified ? "Verified" : "Unverified";

  const sampleNote = isSample
    ? `<div style="margin-bottom:6px;padding:3px 6px;border-radius:4px;background:#fef3c7;color:#92400e;border:1px solid #fcd34d;font-size:11px;font-weight:700;">${escapeHtml(sampleLabel)}</div>`
    : "";

  const statusNote = inRedZone
    ? `<div style="margin-top:6px;padding:4px 6px;border-radius:4px;background:#fee2e2;color:#b91c1c;border:1px solid #f87171;font-size:12px;"><strong>Inside red zone, not recommended</strong></div>`
    : confirmed
      ? ""
      : `<div style="margin-top:6px;padding:4px 6px;border-radius:4px;background:#fff7ed;color:#9a3412;border:1px solid #fdba74;font-size:12px;"><strong>Operational status unconfirmed</strong> — status unconfirmed; do not assume open or safe.</div>`;

  return [
    `<div style="min-width:190px;line-height:1.4;font-size:13px;">`,
    sampleNote,
    `<div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:4px;">`,
    `<strong>${escapeHtml(name)}</strong>`,
    `<span style="padding:1px 6px;border-radius:999px;font-size:11px;font-weight:600;white-space:nowrap;${badgeStyle}">${badgeLabel}</span>`,
    `</div>`,
    `<div><strong>Location:</strong> ${escapeHtml(locationText)}</div>`,
    `<div><strong>Capacity:</strong> ${escapeHtml(capacityText)}</div>`,
    `<div><strong>Facilities:</strong> ${escapeHtml(facilitiesText)}</div>`,
    statusNote,
    `</div>`,
  ].join("");
}

export function getShelterPinDimensions({ highlighted = false, zoom = 12 } = {}) {
  const z = typeof zoom === "number" ? zoom : 12;
  if (z <= 7) {
    return highlighted ? { width: 16, height: 21 } : { width: 12, height: 16 };
  }
  if (z <= 9) {
    return highlighted ? { width: 22, height: 29 } : { width: 16, height: 21 };
  }
  if (z <= 11) {
    return highlighted ? { width: 28, height: 36 } : { width: 22, height: 28 };
  }
  return highlighted ? { width: 34, height: 44 } : { width: 28, height: 36 };
}

export function buildShelterIconSvg(
  shelter,
  { inRedZone = false, highlighted = false, zoom = 12 } = {}
) {
  const dimmed = Boolean(inRedZone || shelter?.inRedZone);
  const statusUnknown = Boolean(shelter?.hazardStatusUnknown);
  const opacity = dimmed && !highlighted ? "0.4" : "1";
  const { width, height } = getShelterPinDimensions({ highlighted, zoom });
  const pinColor = statusUnknown ? "#6B7280" : "#16A34A";

  const highlightRing = highlighted
    ? `<circle cx="16" cy="40" r="3.8" fill="rgba(37,99,235,0.28)" stroke="#2563EB" stroke-width="1.3"/>`
    : "";

  const pinStroke = highlighted ? "#2563EB" : "#FFFFFF";
  const pinStrokeWidth = highlighted ? "2.4" : "2";
  const unknownBadge = statusUnknown
    ? `<circle cx="25" cy="7" r="5.5" fill="#FFFFFF" stroke="#4B5563" stroke-width="1.2"/><text x="25" y="10.2" text-anchor="middle" font-size="8.2" font-weight="800" font-family="system-ui,sans-serif" fill="#374151">?</text>`
    : "";
  const sampleBadge = shelter?.isSample
    ? `<circle cx="7" cy="7" r="5.5" fill="#FEF3C7" stroke="#D97706" stroke-width="1.2"/><text x="7" y="10" text-anchor="middle" font-size="7.5" font-weight="800" font-family="system-ui,sans-serif" fill="#92400E">S</text>`
    : "";

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 32 42" style="opacity:${opacity};display:block;filter:drop-shadow(0 2px 4px rgba(15,23,42,0.28));" aria-hidden="true">` +
    highlightRing +
    `<path d="M16 40.5C16 40.5 29.5 26.2 29.5 15.8C29.5 8.2 23.5 2 16 2C8.5 2 2.5 8.2 2.5 15.8C2.5 26.2 16 40.5 16 40.5Z" fill="${pinColor}" stroke="${pinStroke}" stroke-width="${pinStrokeWidth}" stroke-linejoin="round"${shelter?.isSample ? ' stroke-dasharray="3 2"' : ""}/>` +
    `<path d="M9.5 16.5L16 10.6L22.5 16.5V22.8H18.4V18.2H13.6V22.8H9.5V16.5Z" fill="#FFFFFF" stroke="#FFFFFF" stroke-width="0.6" stroke-linejoin="round"/>` +
    unknownBadge +
    sampleBadge +
    `</svg>`
  );
}

export function buildShelterMarkerIconOptions(shelter, options = {}) {
  const dimmed = Boolean(options.inRedZone || shelter?.inRedZone);
  const highlighted = Boolean(options.highlighted);
  const { width, height } = getShelterPinDimensions({
    highlighted,
    zoom: options.zoom,
  });
  // Exact bottom tip of the pin anchors directly on the shelter's [lat, lon].
  return {
    className: [
      "ds-shelter-svg-marker",
      dimmed ? "ds-shelter-svg-marker--red" : "",
      highlighted ? "ds-shelter-svg-marker--highlighted" : "",
      shelter?.isSample ? "ds-shelter-svg-marker--sample" : "",
    ]
      .filter(Boolean)
      .join(" "),
    html: buildShelterIconSvg(shelter, options),
    iconSize: [width, height],
    iconAnchor: [width / 2, height - 1],
  };
}

export function buildClusterIconOptions(cluster) {
  const count = cluster?.count ?? 0;
  const anyRed = Boolean(cluster?.anyInRedZone);
  const size = count >= 100 ? 48 : count >= 10 ? 44 : 40;
  const houseSvg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 20 20" aria-hidden="true">` +
    `<path d="M2.5 9.8L10 3L17.5 9.8V17.2H12.5V12.2H7.5V17.2H2.5V9.8Z" fill="#FFFFFF" stroke="#FFFFFF" stroke-width="0.6" stroke-linejoin="round"/>` +
    `</svg>`;
  return {
    className: `ds-shelter-cluster-marker ${anyRed ? "ds-shelter-cluster-marker--red" : ""}`,
    html: `<span class="ds-shelter-cluster-badge">${houseSvg}<span class="ds-shelter-cluster-count">${escapeHtml(String(count))}</span></span>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  };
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

export function collectLayerBounds(layers = [], leafletLib = L) {
  if (!Array.isArray(layers) || typeof leafletLib?.latLngBounds !== "function") {
    return null;
  }

  const combined = leafletLib.latLngBounds([]);
  const visited = new Set();

  function extendWithBounds(candidate) {
    if (!candidate) return;
    try {
      const valid =
        typeof candidate.isValid === "function" ? candidate.isValid() : true;
      if (valid) {
        combined.extend(candidate);
      }
    } catch {
      // Skip invalid bounds.
    }
  }

  function visit(layer) {
    if (!layer || typeof layer !== "object" || visited.has(layer)) return;
    visited.add(layer);

    // LayerGroup / FeatureGroup / MarkerClusterGroup: recurse into child layers
    // because L.LayerGroup has neither getBounds() nor getLatLng().
    if (typeof layer.getLayers === "function") {
      let children = [];
      try {
        const res = layer.getLayers();
        children = Array.isArray(res) ? res : [];
      } catch {
        children = [];
      }
      if (children.length > 0) {
        for (const child of children) {
          visit(child);
        }
        return;
      }
      // Fall through only if an empty-looking group still exposes direct bounds.
    }

    // Polygons, polylines, rectangles, circles, GeoJSON, and FeatureGroups.
    if (typeof layer.getBounds === "function") {
      try {
        const layerBounds = layer.getBounds();
        extendWithBounds(layerBounds);
      } catch {
        // E.g. Circle not yet attached to a map may throw in getBounds(); fall through to getLatLng().
        if (typeof layer.getLatLng === "function") {
          try {
            const pt = layer.getLatLng();
            if (pt && typeof pt.lat === "number" && typeof pt.lng === "number") {
              combined.extend(pt);
            }
          } catch {
            // Skip invalid point.
          }
        }
      }
      return;
    }

    // Markers, CircleMarkers, and Circles without getBounds().
    if (typeof layer.getLatLng === "function") {
      try {
        const pt = layer.getLatLng();
        if (
          pt &&
          typeof pt.lat === "number" &&
          Number.isFinite(pt.lat) &&
          typeof pt.lng === "number" &&
          Number.isFinite(pt.lng)
        ) {
          combined.extend(pt);
        }
      } catch {
        // Skip invalid marker.
      }
    }
    // Non-spatial layers (e.g. tileLayer, empty groups, custom controls) are skipped.
  }

  for (const layer of layers) {
    visit(layer);
  }

  return combined;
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

  let currentMapType =
    options.initialMapType === "satellite" ? "satellite" : "standard";
  let baseTileLayer = null;
  let satelliteErrorCount = 0;
  let satelliteLoadedAny = false;
  let satelliteFallbackTriggered = false;
  const onMapTypeFallback =
    typeof options.onMapTypeFallback === "function"
      ? options.onMapTypeFallback
      : null;

  function applyBaseContainerClass(typeId) {
    const el =
      typeof map.getContainer === "function" ? map.getContainer() : container;
    if (el?.classList) {
      el.classList.toggle("map-base--satellite", typeId === "satellite");
    }
  }

  function setMapType(nextTypeId, { fromFallback = false } = {}) {
    const normalized = normalizeMapType(nextTypeId);
    // Windy renders inside its own isolated iframe; keep the Leaflet base tile layer untouched.
    const typeId = normalized === "windy" ? currentMapType : normalized;
    const def = MAP_TYPES[typeId];
    if (baseTileLayer && currentMapType === typeId && !fromFallback) {
      return currentMapType;
    }

    const oldLayer = baseTileLayer;
    satelliteErrorCount = 0;
    satelliteLoadedAny = false;
    if (typeId === "satellite") {
      satelliteFallbackTriggered = false;
    }

    const nextLayer = L.tileLayer(def.url, { ...def.options });
    if (typeId === "satellite") {
      nextLayer.on("tileload", () => {
        satelliteLoadedAny = true;
      });
      nextLayer.on("tileerror", () => {
        if (currentMapType !== "satellite" || satelliteFallbackTriggered) return;
        satelliteErrorCount += 1;
        // Fall back to Standard if satellite tiles repeatedly fail without loading.
        if (!satelliteLoadedAny && satelliteErrorCount >= 3) {
          satelliteFallbackTriggered = true;
          setMapType("standard", { fromFallback: true });
          onMapTypeFallback?.(
            "Satellite tiles failed to load. Switched back to Standard."
          );
        }
      });
    }

    nextLayer.addTo(map);
    if (typeof nextLayer.bringToBack === "function") {
      nextLayer.bringToBack();
    }
    if (oldLayer && oldLayer !== nextLayer) {
      map.removeLayer(oldLayer);
    }

    baseTileLayer = nextLayer;
    currentMapType = typeId;
    applyBaseContainerClass(typeId);
    return currentMapType;
  }

  function getMapType() {
    return currentMapType;
  }

  function getView() {
    try {
      const c = typeof map.getCenter === "function" ? map.getCenter() : null;
      const z = typeof map.getZoom === "function" ? map.getZoom() : null;
      if (
        c &&
        typeof c.lat === "number" &&
        Number.isFinite(c.lat) &&
        typeof c.lng === "number" &&
        Number.isFinite(c.lng) &&
        typeof z === "number" &&
        Number.isFinite(z)
      ) {
        return { lat: c.lat, lon: c.lng, zoom: z };
      }
    } catch {
      // map not initialized yet
    }
    return null;
  }

  function setViewSafe(view) {
    if (
      !view ||
      typeof view.lat !== "number" ||
      typeof view.lon !== "number" ||
      typeof view.zoom !== "number"
    ) {
      return;
    }
    map.setView([view.lat, view.lon], view.zoom, { animate: false });
  }

  setMapType(currentMapType, { fromFallback: true });

  // Strict z-order layer stacks: green hull (bottom) < yellow < orange < red < border < 15km radius < route < shelters < user
  const greenHullLayer = L.layerGroup().addTo(map);
  const yellowLayer = L.layerGroup().addTo(map);
  const orangeLayer = L.layerGroup().addTo(map);
  const redLayer = L.layerGroup().addTo(map);
  const stateBorderLayer = L.layerGroup().addTo(map);
  const radiusCircleLayer = L.layerGroup().addTo(map);
  const routeLayer = L.layerGroup().addTo(map);
  const sheltersLayer =
    typeof MarkerClusterGroup === "function"
      ? new MarkerClusterGroup({
          showCoverageOnHover: false,
          zoomToBoundsOnClick: true,
          spiderfyOnMaxZoom: true,
          spiderfyDistanceMultiplier: 1.5,
          maxClusterRadius: 48,
          iconCreateFunction: (cluster) => {
            const children = cluster.getAllChildMarkers();
            const anyInRedZone = children.some((m) => Boolean(m?.options?.inRedZone));
            return L.divIcon(
              buildClusterIconOptions({
                count: cluster.getChildCount(),
                anyInRedZone,
              })
            );
          },
        }).addTo(map)
      : L.layerGroup().addTo(map);
  // Selected shelter renders outside the cluster group so it is always separate, larger, and on top.
  const selectedShelterLayer = L.layerGroup().addTo(map);
  const userLayer = L.layerGroup().addTo(map);
  const searchedLayer = L.layerGroup().addTo(map);

  const zonesLayer = L.featureGroup([greenHullLayer, yellowLayer, orangeLayer, redLayer]);
  let radiusCircle = null;
  let radiusLabelMarker = null;

  function syncRadiusLabelVisibility() {
    if (!radiusLabelMarker) return;
    const z = typeof map.getZoom === "function" ? map.getZoom() : 12;
    if (typeof radiusLabelMarker.setOpacity === "function") {
      radiusLabelMarker.setOpacity(z <= 8 ? 0 : 1);
    }
  }

  function setUserRadiusCircle(position, { visible = true, radiusKm = MAP_SHELTER_RADIUS_KM } = {}) {
    if (
      !visible ||
      !position ||
      typeof position.latitude !== "number" ||
      typeof position.longitude !== "number"
    ) {
      radiusCircleLayer.clearLayers();
      radiusCircle = null;
      radiusLabelMarker = null;
      return;
    }

    const latLng = [position.latitude, position.longitude];
    const radiusMeters = radiusKm * 1000;
    const labelLatLng = [position.latitude + radiusKm / 111.32, position.longitude];

    if (radiusCircle) {
      radiusCircle.setLatLng(latLng);
      radiusCircle.setRadius(radiusMeters);
    } else {
      radiusCircle = L.circle(latLng, {
        ...NEARBY_RADIUS_CIRCLE_STYLE,
        radius: radiusMeters,
      }).addTo(radiusCircleLayer);
    }

    if (radiusLabelMarker) {
      radiusLabelMarker.setLatLng(labelLatLng);
    } else {
      radiusLabelMarker = L.marker(labelLatLng, {
        interactive: false,
        keyboard: false,
        zIndexOffset: -100,
        icon: L.divIcon({
          className: "ds-radius-label-marker",
          html: `<span class="ds-radius-label-pill">${escapeHtml(String(radiusKm))} km</span>`,
          iconSize: [52, 20],
          iconAnchor: [26, 10],
        }),
      }).addTo(radiusCircleLayer);
    }
    syncRadiusLabelVisibility();
  }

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
  let currentUserPosition = null;
  let searchedMarker = null;
  let searchedHalo = null;
  let currentSearchedPosition = null;
  const userPointListeners = new Set();
  const userMarkerClickListeners = new Set();
  const searchedPointListeners = new Set();
  const searchedMarkerClickListeners = new Set();

  function getLatLngContainerPoint(latitude, longitude) {
    if (typeof latitude !== "number" || typeof longitude !== "number") {
      return null;
    }
    const size = map.getSize();
    const pt = map.latLngToContainerPoint([latitude, longitude]);
    return {
      x: pt.x,
      y: pt.y,
      width: size.x,
      height: size.y,
    };
  }

  function getUserContainerPoint() {
    if (!currentUserPosition) return null;
    return getLatLngContainerPoint(
      currentUserPosition.latitude,
      currentUserPosition.longitude
    );
  }

  function getSearchedContainerPoint() {
    if (!currentSearchedPosition) return null;
    return getLatLngContainerPoint(
      currentSearchedPosition.latitude,
      currentSearchedPosition.longitude
    );
  }

  function onMapViewChange(cb) {
    if (typeof cb !== "function") return () => { };
    map.on("move zoom resize moveend zoomend", cb);
    return () => {
      map.off("move zoom resize moveend zoomend", cb);
    };
  }

  function emitUserPoint() {
    if (userPointListeners.size > 0) {
      const pt = getUserContainerPoint();
      for (const cb of userPointListeners) {
        cb(pt);
      }
    }
    if (searchedPointListeners.size > 0) {
      const sPt = getSearchedContainerPoint();
      for (const cb of searchedPointListeners) {
        cb(sPt);
      }
    }
  }

  map.on("move zoom resize moveend zoomend", emitUserPoint);

  function onUserPointChange(cb) {
    if (typeof cb !== "function") return () => { };
    userPointListeners.add(cb);
    cb(getUserContainerPoint());
    return () => {
      userPointListeners.delete(cb);
    };
  }

  function onSearchedPointChange(cb) {
    if (typeof cb !== "function") return () => { };
    searchedPointListeners.add(cb);
    cb(getSearchedContainerPoint());
    return () => {
      searchedPointListeners.delete(cb);
    };
  }

  function onSearchedMarkerClick(cb) {
    if (typeof cb !== "function") return () => { };
    searchedMarkerClickListeners.add(cb);
    return () => {
      searchedMarkerClickListeners.delete(cb);
    };
  }

  function setSearchedLocation(place, { pan = false, zoom = 13 } = {}) {
    if (
      !place ||
      typeof place.latitude !== "number" ||
      typeof place.longitude !== "number"
    ) {
      searchedLayer.clearLayers();
      searchedMarker = null;
      searchedHalo = null;
      currentSearchedPosition = null;
      emitUserPoint();
      return;
    }

    currentSearchedPosition = place;
    const latLng = [place.latitude, place.longitude];

    if (searchedHalo) {
      searchedHalo.setLatLng(latLng);
    } else {
      searchedHalo = L.circleMarker(latLng, {
        radius: 16,
        color: "#2563eb",
        weight: 1.5,
        fillColor: "#2563eb",
        fillOpacity: 0.14,
        interactive: false,
      }).addTo(searchedLayer);
    }

    if (searchedMarker) {
      searchedMarker.setLatLng(latLng);
    } else {
      searchedMarker = L.circleMarker(latLng, {
        radius: 8,
        color: "#ffffff",
        weight: 3,
        fillColor: "#2563eb",
        fillOpacity: 1,
      }).addTo(searchedLayer);
      searchedMarker.on("click", (ev) => {
        L.DomEvent.stopPropagation(ev);
        for (const cb of searchedMarkerClickListeners) {
          cb();
        }
      });
    }

    if (pan) {
      map.setView(latLng, zoom);
    }
    emitUserPoint();
  }

  function onMapClick(cb) {
    if (typeof cb !== "function") return () => { };
    map.on("click", cb);
    return () => {
      map.off("click", cb);
    };
  }

  function onUserMarkerClick(cb) {
    if (typeof cb !== "function") return () => { };
    userMarkerClickListeners.add(cb);
    return () => {
      userMarkerClickListeners.delete(cb);
    };
  }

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
      currentUserPosition = null;
      emitUserPoint();
      return;
    }

    currentUserPosition = position;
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
          fillOpacity: 0.14,
          weight: 1.5,
          dashArray: "4 3",
          interactive: false,
        }).addTo(userLayer);
      }
    }

    if (userDotMarker) {
      // Smoothly move existing marker in place as live GPS updates arrive.
      userDotMarker.setLatLng(latLng);
    } else {
      // Green dot with white ring for live user location.
      userDotMarker = L.circleMarker(latLng, {
        radius: 8,
        color: "#ffffff",
        weight: 3,
        fillColor: "#16a34a",
        fillOpacity: 1,
      }).addTo(userLayer);
      userDotMarker.on("click", (ev) => {
        L.DomEvent.stopPropagation(ev);
        for (const cb of userMarkerClickListeners) {
          cb();
        }
      });
    }

    if (pan || !hasCenteredOnUser) {
      map.setView(latLng, Math.max(map.getZoom() || 0, 13));
      hasCenteredOnUser = true;
    }
    emitUserPoint();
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
  }

  let clusteredMarkerRecords = [];
  let selectedMarkerRecord = null;
  let lastPinBucket = null;

  function getZoomPinBucket() {
    const z = typeof map.getZoom === "function" ? map.getZoom() : 12;
    if (typeof z !== "number") return "z12";
    if (z <= 7) return "z7";
    if (z <= 9) return "z9";
    if (z <= 11) return "z11";
    return "z12";
  }

  function refreshMarkerSizesForZoom() {
    syncRadiusLabelVisibility();
    const bucket = getZoomPinBucket();
    if (bucket === lastPinBucket) return;
    lastPinBucket = bucket;
    const zoom = typeof map.getZoom === "function" ? map.getZoom() : 12;
    for (const rec of clusteredMarkerRecords) {
      rec.marker.setIcon(
        L.divIcon(
          buildShelterMarkerIconOptions(rec.shelter, {
            inRedZone: rec.inRed,
            highlighted: false,
            zoom,
          })
        )
      );
    }
    if (selectedMarkerRecord) {
      selectedMarkerRecord.marker.setIcon(
        L.divIcon(
          buildShelterMarkerIconOptions(selectedMarkerRecord.shelter, {
            inRedZone: selectedMarkerRecord.inRed,
            highlighted: true,
            zoom,
          })
        )
      );
    }
  }

  map.on("zoomend zoom", refreshMarkerSizesForZoom);

  function setShelters(
    shelters = [],
    { onShelterClick, highlightedKey = null } = {}
  ) {
    sheltersLayer.clearLayers();
    selectedShelterLayer.clearLayers();
    clusteredMarkerRecords = [];
    selectedMarkerRecord = null;
    if (!Array.isArray(shelters) || shelters.length === 0) {
      return;
    }

    const zoom = typeof map.getZoom === "function" ? map.getZoom() : 12;
    lastPinBucket = getZoomPinBucket();
    const toCluster = [];

    for (const shelter of shelters) {
      if (
        typeof shelter?.latitude !== "number" ||
        typeof shelter?.longitude !== "number"
      ) {
        continue;
      }

      const key =
        shelter.id ??
        `${shelter.name ?? "shelter"}-${shelter.latitude}-${shelter.longitude}`;
      const highlighted = Boolean(highlightedKey && key === highlightedKey);
      const inRed = Boolean(shelter.inRedZone);

      const marker = L.marker([shelter.latitude, shelter.longitude], {
        icon: L.divIcon(
          buildShelterMarkerIconOptions(shelter, {
            inRedZone: inRed,
            highlighted,
            zoom,
          })
        ),
        title: shelter.isSample
          ? `${shelter.name || "Shelter"} (${shelter.sampleLabel || "Sample - not a real shelter"})`
          : shelter.name || "Shelter",
        inRedZone: inRed,
        opacity: 1,
        zIndexOffset: highlighted ? 1000 : 0,
      });

      if (typeof onShelterClick === "function") {
        marker.on("click", () => onShelterClick(shelter));
      } else {
        marker.bindPopup(buildShelterPopupHtml(shelter));
      }

      if (highlighted) {
        marker.addTo(selectedShelterLayer);
        selectedMarkerRecord = { marker, shelter, inRed };
      } else {
        toCluster.push(marker);
        clusteredMarkerRecords.push({ marker, shelter, inRed });
      }
    }

    if (typeof sheltersLayer.addLayers === "function") {
      sheltersLayer.addLayers(toCluster);
    } else {
      for (const m of toCluster) m.addTo(sheltersLayer);
    }
  }

  function focusShelter(shelter, { zoom = 14 } = {}) {
    if (
      !shelter ||
      typeof shelter.latitude !== "number" ||
      typeof shelter.longitude !== "number"
    ) {
      return;
    }
    const targetZoom = Math.max(map.getZoom() || 0, zoom);
    if (typeof map.flyTo === "function") {
      map.flyTo([shelter.latitude, shelter.longitude], targetZoom, { duration: 0.45 });
    } else {
      map.setView([shelter.latitude, shelter.longitude], targetZoom);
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
      routeResult.isSample
        ? `<strong style="color:#92400e;">${escapeHtml(routeResult.sampleLabel || "Sample - not a real shelter")}</strong>`
        : null,
      `Distance: ${escapeHtml(routeResult.distanceKm)} km`,
      routeResult.etaMinutes !== null && routeResult.etaMinutes !== undefined
        ? `ETA: ${escapeHtml(routeResult.etaMinutes)} min`
        : "ETA: Unavailable (straight-line)",
      routeResult.warning ? `<em>${escapeHtml(routeResult.warning)}</em>` : null,
    ].filter(Boolean);

    polyline.bindPopup(summaryLines.join("<br/>"));
    polyline.addTo(routeLayer);
    if (typeof polyline.bringToFront === "function") {
      polyline.bringToFront();
    }
    if (typeof map.stop === "function") {
      map.stop();
    }
    map.fitBounds(polyline.getBounds(), {
      paddingTopLeft: [28, 96],
      paddingBottomRight: [28, 220],
      animate: true,
    });
  }

  function fitToContent() {
    const bounds = collectLayerBounds(
      [
        stateBorderLayer,
        zonesLayer,
        sheltersLayer,
        selectedShelterLayer,
        userLayer,
        routeLayer,
      ],
      L
    );
    if (bounds && bounds.isValid()) {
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
    userPointListeners.clear();
    userMarkerClickListeners.clear();
    searchedPointListeners.clear();
    searchedMarkerClickListeners.clear();
    map.remove();
  }

  return {
    map,
    setStateBoundary,
    setUserLocation,
    setSearchedLocation,
    setUserRadiusCircle,
    getLatLngContainerPoint,
    getUserContainerPoint,
    getSearchedContainerPoint,
    onMapViewChange,
    onUserPointChange,
    onSearchedPointChange,
    onUserMarkerClick,
    onSearchedMarkerClick,
    onMapClick,
    setHazardZones,
    setShelters,
    setMapType,
    getMapType,
    getView,
    setViewSafe,
    focusShelter,
    setRoute,
    focusGeometry,
    fitToContent,
    destroy,
  };
}
