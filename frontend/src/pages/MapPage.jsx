import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import TopBar from "../components/TopBar.jsx";
import PopupCard from "../components/PopupCard.jsx";
import AlertsPanel from "../components/AlertsPanel.jsx";
import FloatingControls from "../components/FloatingControls.jsx";
import NearbySheltersPanel from "../components/NearbySheltersPanel.jsx";
import { createShelterMap } from "../map/shelter_map.js";
import { loadShelters } from "../utils/shelter_loader.js";
import {
  extractRedZoneFeatures,
  findNearestSafeShelters,
  calculateShortestRoute,
  haversineKm,
} from "../utils/route_calculator.js";
import {
  NEARBY_RADIUS_KM,
  computeNearbyShelters,
  hasOsmShelterSource,
  shouldRecomputeLocation,
} from "../utils/nearby_shelters.js";
import { createNotificationDispatcher } from "../utils/notifications.js";
import {
  cacheSheltersSnapshot,
  loadCachedShelters,
  cacheHazardSnapshot,
  loadCachedHazard,
  cacheAlertsSnapshot,
  loadCachedAlerts,
  cacheApBoundary,
  loadCachedApBoundary,
} from "../utils/offlineCache.js";
import {
  getNetworkConnected,
  subscribeNetworkStatus,
} from "../services/networkService.js";
import { watchUserLocation } from "../services/locationService.js";
import {
  fetchHazardZones,
  fetchAlerts,
  fetchApBoundary,
  fetchRegions,
} from "../services/apiClient.js";

function getShelterKey(shelter) {
  return shelter?.id ?? `${shelter?.name ?? "shelter"}-${shelter?.latitude ?? 0}-${shelter?.longitude ?? 0}`;
}

function getDistrictReferenceLocation(hazardData, districtName) {
  if (!districtName) return null;
  const target = districtName.trim().toLowerCase();
  const points = Array.isArray(hazardData?.points) ? hazardData.points : [];
  const matching = points.filter(
    (pt) =>
      String(pt?.district || "").trim().toLowerCase() === target &&
      typeof pt?.latitude === "number" &&
      typeof pt?.longitude === "number"
  );
  if (matching.length === 0) return null;
  const sumLat = matching.reduce((acc, pt) => acc + pt.latitude, 0);
  const sumLon = matching.reduce((acc, pt) => acc + pt.longitude, 0);
  return {
    latitude: sumLat / matching.length,
    longitude: sumLon / matching.length,
    accuracy: null,
  };
}

function formatTimestamp(ts) {
  if (!ts) return "never";
  const parsed = new Date(ts);
  return Number.isNaN(parsed.getTime()) ? String(ts) : parsed.toLocaleString();
}

function getNearestHazardPoint(hazardData, position, manualLocation) {
  const points = Array.isArray(hazardData?.points) ? hazardData.points : [];
  if (points.length === 0) return null;

  if (position) {
    let best = null;
    let bestDist = Infinity;
    for (const pt of points) {
      if (typeof pt?.latitude !== "number" || typeof pt?.longitude !== "number") continue;
      const dist = haversineKm(position.latitude, position.longitude, pt.latitude, pt.longitude);
      if (dist < bestDist) {
        bestDist = dist;
        best = pt;
      }
    }
    return best;
  }

  if (manualLocation?.district) {
    const target = manualLocation.district.toLowerCase();
    const matching = points.filter(
      (pt) => String(pt?.district || "").toLowerCase() === target
    );
    if (matching.length === 0) return null;
    const rank = { RED: 3, ORANGE: 2, GREEN: 1, UNAVAILABLE: 0 };
    return [...matching].sort((a, b) => (rank[b.zone] || 0) - (rank[a.zone] || 0))[0];
  }

  return null;
}

export default function MapPage({
  position,
  manualLocation,
  locationNotice = null,
  onHomeClick,
  onChangeLocation,
  registerBackHandler,
}) {
  const mapContainerRef = useRef(null);
  const mapCtrlRef = useRef(null);
  const toastTimerRef = useRef(null);
  const seenAlertKeysRef = useRef(new Set());
  const showAlertsRef = useRef(false);
  const lastNearbyUpdateRef = useRef(0);

  const [livePosition, setLivePosition] = useState(position);
  const [nearbyPosition, setNearbyPosition] = useState(position);
  const [isTrackingLive, setIsTrackingLive] = useState(false);
  const [liveLocationError, setLiveLocationError] = useState(locationNotice);
  const [availableDistricts, setAvailableDistricts] = useState([]);
  const [manualDistrict, setManualDistrict] = useState(manualLocation?.district || "");

  const [isOnline, setIsOnline] = useState(true);
  const [sheltersCachedAt, setSheltersCachedAt] = useState(null);
  const [hazardState, setHazardState] = useState({
    loading: true,
    data: null,
    error: null,
    fromCache: false,
    cachedAt: null,
  });
  const [alertsState, setAlertsState] = useState({
    loading: true,
    status: "unavailable",
    alerts: [],
    lastFetchedAt: null,
    fromCache: false,
  });
  const [unreadCount, setUnreadCount] = useState(0);
  const [showAlerts, setShowAlerts] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [toast, setToast] = useState(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [showPopup, setShowPopup] = useState(false);
  const [showSheltersPanel, setShowSheltersPanel] = useState(false);
  const [selectedShelter, setSelectedShelter] = useState(null);
  const [expandedShelterKey, setExpandedShelterKey] = useState(null);
  const [routeInfo, setRouteInfo] = useState(null);
  const [routeShelterKey, setRouteShelterKey] = useState(null);
  const [apBoundary, setApBoundary] = useState(null);

  useEffect(() => {
    showAlertsRef.current = showAlerts;
  }, [showAlerts]);

  const shelterBundle = useMemo(() => loadShelters(), []);
  const osmSourcePresent = useMemo(
    () => hasOsmShelterSource(shelterBundle.shelters),
    [shelterBundle.shelters]
  );

  // Load real district list from AP census for manual fallback when GPS is unavailable.
  useEffect(() => {
    let active = true;
    fetchRegions()
      .then((res) => {
        if (active && Array.isArray(res?.districts)) {
          setAvailableDistricts(res.districts);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // Throttle nearby-shelter recomputation to once per 5 s or movement > 100 m.
  useEffect(() => {
    if (!livePosition) {
      setNearbyPosition(null);
      lastNearbyUpdateRef.current = 0;
      return;
    }
    const nowMs = Date.now();
    setNearbyPosition((prev) => {
      if (shouldRecomputeLocation(prev, livePosition, nowMs, lastNearbyUpdateRef.current)) {
        lastNearbyUpdateRef.current = nowMs;
        return livePosition;
      }
      return prev;
    });
  }, [livePosition]);

  useEffect(() => {
    if (position) {
      setLivePosition(position);
      setLiveLocationError(null);
    }
  }, [position]);

  useEffect(() => {
    setLiveLocationError(locationNotice);
  }, [locationNotice]);

  // Continuously watch real-time GPS location as the user moves.
  useEffect(() => {
    if (!position && locationNotice?.code === "PERMISSION_DENIED") {
      setIsTrackingLive(false);
      return undefined;
    }

    const stopWatch = watchUserLocation({
      onUpdate: (coords) => {
        setLivePosition(coords);
        setIsTrackingLive(true);
        setLiveLocationError(null);
      },
      onError: (err) => {
        setIsTrackingLive(false);
        setLiveLocationError({ code: err.errorCode, message: err.message });
      },
    });

    return () => {
      stopWatch();
      setIsTrackingLive(false);
    };
  }, [position, locationNotice?.code]);

  // Persist shelters snapshot locally for offline access.
  useEffect(() => {
    let active = true;
    cacheSheltersSnapshot(shelterBundle)
      .then((entry) => {
        if (active && entry?.fetchedAt) {
          setSheltersCachedAt(entry.fetchedAt);
        }
      })
      .catch(() => {
        loadCachedShelters().then((cached) => {
          if (active && cached?.fetchedAt) setSheltersCachedAt(cached.fetchedAt);
        });
      });
    return () => {
      active = false;
    };
  }, [shelterBundle]);

  // Monitor network state.
  useEffect(() => {
    let active = true;
    getNetworkConnected().then((connected) => {
      if (active) setIsOnline(connected);
    });
    const unsubscribe = subscribeNetworkStatus((connected) => {
      if (active) setIsOnline(connected);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  // Android hardware back button closes overlays before leaving map screen.
  useEffect(() => {
    if (typeof registerBackHandler !== "function") return undefined;
    registerBackHandler(() => {
      if (searchOpen) {
        setSearchOpen(false);
        return true;
      }
      if (showAlerts) {
        setShowAlerts(false);
        return true;
      }
      if (showSheltersPanel) {
        setShowSheltersPanel(false);
        return true;
      }
      if (showPopup) {
        setShowPopup(false);
        return true;
      }
      return false;
    });
    return () => registerBackHandler(null);
  }, [registerBackHandler, searchOpen, showAlerts, showSheltersPanel, showPopup]);

  const notifier = useMemo(
    () =>
      createNotificationDispatcher({
        onInAppToast: (item) => {
          setToast(item);
          if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
          toastTimerRef.current = setTimeout(() => setToast(null), 6000);
        },
      }),
    []
  );

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const loadZones = useCallback(async () => {
    setHazardState((prev) => ({ ...prev, loading: true, error: null }));
    try {
      const data = await fetchHazardZones();
      setHazardState({
        loading: false,
        data,
        error: null,
        fromCache: false,
        cachedAt: data?.lastFetchedAt ?? null,
      });
      if (data && data.pointCount > 0) {
        await cacheHazardSnapshot(data, data.lastFetchedAt ?? null);
      }
    } catch (err) {
      const cached = await loadCachedHazard();
      if (cached?.data) {
        setHazardState({
          loading: false,
          data: { ...cached.data, status: "unavailable" },
          error: err instanceof Error ? err.message : "data unavailable",
          fromCache: true,
          cachedAt: cached.fetchedAt ?? cached.savedAt ?? null,
        });
      } else {
        setHazardState({
          loading: false,
          data: null,
          error: err instanceof Error ? err.message : "data unavailable",
          fromCache: false,
          cachedAt: null,
        });
      }
    }
  }, []);

  const loadAlerts = useCallback(async () => {
    setAlertsState((prev) => ({ ...prev, loading: true }));
    try {
      const data = await fetchAlerts({
        district: manualLocation?.district || undefined,
      });
      const list = Array.isArray(data?.alerts) ? data.alerts : [];
      setAlertsState({
        loading: false,
        status: data?.status || "unavailable",
        alerts: list,
        lastFetchedAt: data?.lastFetchedAt || null,
        fromCache: false,
      });
      let newCount = 0;
      for (const alert of list) {
        const key = alert?.dedupeKey || alert?.id;
        if (key && !seenAlertKeysRef.current.has(key)) {
          seenAlertKeysRef.current.add(key);
          newCount += 1;
        }
      }
      if (newCount > 0) {
        setUnreadCount((prev) => (showAlertsRef.current ? 0 : prev + newCount));
      }
      if (list.length > 0) {
        notifier.notifyNewAlerts(list);
      }
      await cacheAlertsSnapshot(data);
    } catch {
      const cached = await loadCachedAlerts();
      if (cached?.data) {
        setAlertsState({
          loading: false,
          status: "unavailable",
          alerts: Array.isArray(cached.data.alerts) ? cached.data.alerts : [],
          lastFetchedAt: cached.fetchedAt ?? cached.data.lastFetchedAt ?? null,
          fromCache: true,
        });
      } else {
        setAlertsState({
          loading: false,
          status: "unavailable",
          alerts: [],
          lastFetchedAt: null,
          fromCache: false,
        });
      }
    }
  }, [manualLocation?.district, notifier]);

  useEffect(() => {
    loadZones();
    loadAlerts();
    const alertsTimer = setInterval(() => {
      if (isOnline) {
        loadAlerts();
      }
    }, 60_000);
    const zonesTimer = setInterval(() => {
      if (isOnline) {
        loadZones();
      }
    }, 5 * 60_000);
    return () => {
      clearInterval(alertsTimer);
      clearInterval(zonesTimer);
    };
  }, [loadZones, loadAlerts, isOnline]);

  // Fetch live Andhra Pradesh state border GeoJSON and cache locally.
  useEffect(() => {
    let active = true;
    fetchApBoundary()
      .then((res) => {
        if (!active || !res?.feature) return;
        setApBoundary(res.feature);
        cacheApBoundary(res.feature, res.fetchedAt).catch(() => {});
      })
      .catch(() => {
        loadCachedApBoundary()
          .then((cached) => {
            if (active && cached?.feature) {
              setApBoundary(cached.feature);
            }
          })
          .catch(() => {});
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!mapContainerRef.current || mapCtrlRef.current) return;
    const ctrl = createShelterMap(mapContainerRef.current);
    mapCtrlRef.current = ctrl;
    return () => {
      ctrl.destroy();
      mapCtrlRef.current = null;
    };
  }, []);

  const redZoneFeatures = useMemo(
    () => extractRedZoneFeatures(hazardState.data),
    [hazardState.data]
  );

  const filteredShelters = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return shelterBundle.shelters;
    return shelterBundle.shelters.filter((s) =>
      [s.name, s.district, s.mandal, s.village]
        .filter(Boolean)
        .some((field) => field.toLowerCase().includes(q))
    );
  }, [shelterBundle.shelters, searchQuery]);

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    const results = [];

    const districtFeatures = Array.isArray(hazardState.data?.zones?.districts?.features)
      ? hazardState.data.zones.districts.features
      : [];
    for (const feature of districtFeatures) {
      const name = feature?.properties?.district;
      if (name && name.toLowerCase().includes(q)) {
        results.push({
          key: `district:${name}`,
          type: "district",
          title: name,
          subtitle: `District · ${feature.properties.zone || "UNAVAILABLE"}`,
          feature,
        });
      }
    }

    for (const shelter of filteredShelters.slice(0, 6)) {
      results.push({
        key: `shelter:${shelter.id ?? shelter.name}`,
        type: "shelter",
        title: shelter.name || "Unnamed shelter",
        subtitle: [shelter.district, shelter.mandal].filter(Boolean).join(" / ") || "Shelter",
        shelter,
      });
    }

    return results.slice(0, 8);
  }, [searchQuery, hazardState.data, filteredShelters]);

  const effectiveNearbyLocation = useMemo(() => {
    if (nearbyPosition) return nearbyPosition;
    if (manualDistrict) {
      return getDistrictReferenceLocation(hazardState.data, manualDistrict);
    }
    return null;
  }, [nearbyPosition, manualDistrict, hazardState.data]);

  const nearbyState = useMemo(
    () =>
      computeNearbyShelters({
        userLocation: effectiveNearbyLocation,
        shelters: shelterBundle.shelters,
        hazardData: hazardState.data,
        radiusKm: NEARBY_RADIUS_KM,
        limit: 5,
      }),
    [effectiveNearbyLocation, shelterBundle.shelters, hazardState.data]
  );

  const nearestResult = useMemo(() => {
    if (!effectiveNearbyLocation) {
      return {
        shelters: [],
        excludedRedZoneCount: 0,
      };
    }
    return findNearestSafeShelters({
      userLocation: effectiveNearbyLocation,
      shelters: nearbyState.inRangeShelters,
      redZoneFeatures,
      limit: 5,
    });
  }, [effectiveNearbyLocation, nearbyState.inRangeShelters, redZoneFeatures]);

  const handleShelterMarkerClick = useCallback((shelter) => {
    const key = getShelterKey(shelter);
    setSelectedShelter(shelter);
    setExpandedShelterKey(key);
    setShowSheltersPanel(true);
    setShowPopup(false);
    setShowAlerts(false);
    setSearchOpen(false);
  }, []);

  useEffect(() => {
    const ctrl = mapCtrlRef.current;
    if (!ctrl) return;
    ctrl.setStateBoundary(apBoundary);
    ctrl.setHazardZones(hazardState.data, { boundaryFeature: apBoundary });
    ctrl.setUserRadiusCircle(effectiveNearbyLocation, {
      visible: Boolean(effectiveNearbyLocation),
      radiusKm: NEARBY_RADIUS_KM,
    });
    // Visibility rule: show shelter markers only when location is known, within 15 km,
    // and at least one RED/ORANGE hazard zone intersects the 15 km circle.
    ctrl.setShelters(nearbyState.inRangeShelters, {
      onShelterClick: handleShelterMarkerClick,
    });
  }, [
    apBoundary,
    hazardState.data,
    effectiveNearbyLocation,
    nearbyState.inRangeShelters,
    handleShelterMarkerClick,
  ]);

  useEffect(() => {
    const ctrl = mapCtrlRef.current;
    if (!ctrl) return;
    if (livePosition) {
      ctrl.setUserLocation(livePosition);
      return;
    }
    ctrl.fitToContent();
    const boundsValid =
      Boolean(apBoundary) ||
      (Array.isArray(hazardState.data?.zones?.gridCells?.features) &&
        hazardState.data.zones.gridCells.features.length > 0) ||
      (Array.isArray(hazardState.data?.zones?.districts?.features) &&
        hazardState.data.zones.districts.features.length > 0) ||
      filteredShelters.length > 0;
    if (!boundsValid) {
      ctrl.map.setView([0, 0], 2);
    }
  }, [livePosition, apBoundary, hazardState.data, filteredShelters]);

  async function handleSelectShelter(shelter, explicitKey = null) {
    if (!shelter || shelter.inRedZone) return;
    const key = explicitKey ?? getShelterKey(shelter);
    setShowAlerts(false);
    if (!mapCtrlRef.current) return;
    const origin = livePosition || effectiveNearbyLocation;
    if (!origin) {
      mapCtrlRef.current.map.setView([shelter.latitude, shelter.longitude], 14);
      return;
    }
    const route = await calculateShortestRoute({
      userLocation: origin,
      shelter,
      redZoneFeatures,
      isOnline,
      orsApiKey: import.meta.env.VITE_ORS_API_KEY || null,
    });
    setRouteInfo(route);
    setRouteShelterKey(key);
    mapCtrlRef.current.setRoute(route);
  }

  function handleSelectSearchResult(item) {
    setSearchQuery("");
    if (item.type === "district" && item.feature?.geometry) {
      mapCtrlRef.current?.focusGeometry(item.feature.geometry);
    } else if (item.type === "shelter" && item.shelter) {
      handleShelterMarkerClick(item.shelter);
      mapCtrlRef.current?.map?.setView(
        [item.shelter.latitude, item.shelter.longitude],
        14
      );
    }
  }

  function handleLocationButtonClick() {
    if (livePosition && mapCtrlRef.current) {
      mapCtrlRef.current.setUserLocation(livePosition, { pan: true });
      setShowSheltersPanel(false);
      setShowAlerts(false);
      setShowPopup((prev) => !prev);
    } else {
      onChangeLocation?.();
    }
  }

  function handleSheltersButtonClick() {
    setShowPopup(false);
    setShowAlerts(false);
    setSearchOpen(false);
    setShowSheltersPanel((prev) => !prev);
  }

  function handleBellClick() {
    notifier.requestPermission();
    const nextOpen = !showAlerts;
    setShowAlerts(nextOpen);
    setShowSheltersPanel(false);
    setShowPopup(false);
    setSearchOpen(false);
    if (nextOpen) {
      setUnreadCount(0);
      if (isOnline) {
        loadAlerts();
      }
    }
  }

  const nearestPoint = useMemo(
    () => getNearestHazardPoint(hazardState.data, livePosition, manualLocation),
    [hazardState.data, livePosition, manualLocation]
  );

  const zoneStatus =
    hazardState.data?.status === "ok" && nearestPoint?.zone
      ? nearestPoint.zone
      : "UNAVAILABLE";

  const areaLabel = nearestPoint?.district || manualLocation?.district || "Local Area";
  const zoneDescription =
    hazardState.data?.status === "ok" && nearestPoint
      ? `${nearestPoint.district || "Coastal AP"} — ${nearestPoint.zone}${nearestPoint.hazard && nearestPoint.hazard !== "none" ? ` (${nearestPoint.hazard})` : ""}`
      : "data unavailable";

  const statusMessage = useMemo(() => {
    if (hazardState.data?.status !== "ok" || !nearestPoint) {
      const last = formatTimestamp(
        hazardState.cachedAt ?? hazardState.data?.lastFetchedAt
      );
      return `Live weather & hazard telemetry unavailable (last fetched: ${last}).`;
    }
    const gust = nearestPoint.triggeringValues?.effectiveGust;
    const gustText =
      typeof gust === "number" && Number.isFinite(gust)
        ? ` (${gust} km/h)`
        : "";
    const action = nearestPoint.recommendedAction || "Monitoring live telemetry.";
    return `Current: ${nearestPoint.zone}${gustText} · ${action}`;
  }, [hazardState.data, hazardState.cachedAt, nearestPoint]);

  const telemetryUnavailable =
    !hazardState.loading &&
    (Boolean(hazardState.error) || hazardState.data?.status === "unavailable");

  const hasRenderableCenter =
    Boolean(livePosition) ||
    Boolean(apBoundary) ||
    filteredShelters.length > 0 ||
    (Array.isArray(hazardState.data?.zones?.gridCells?.features) &&
      hazardState.data.zones.gridCells.features.length > 0) ||
    (Array.isArray(hazardState.data?.zones?.districts?.features) &&
      hazardState.data.zones.districts.features.length > 0);

  return (
    <main className="map-screen map-screen--fullbleed">
      <div className="map-container map-container--fullbleed">
        <div ref={mapContainerRef} className="map-canvas" />

        <TopBar
          brand="ALERTX"
          isHome={false}
          searchOpen={searchOpen}
          searchQuery={searchQuery}
          searchResults={searchResults}
          unreadCount={unreadCount}
          alertsOpen={showAlerts}
          onHomeClick={onHomeClick}
          onSearchToggle={(open) => {
            setSearchOpen(open);
            if (open) setShowAlerts(false);
          }}
          onSearchChange={setSearchQuery}
          onSelectResult={handleSelectSearchResult}
          onBellClick={handleBellClick}
        />

        <div className="map-floating-banners">
          {toast && (
            <div className="ds-toast" role="status">
              <strong>{toast.title}</strong>
              {toast.body && <div className="ds-toast-body">{toast.body}</div>}
            </div>
          )}

          {!isOnline && (
            <div className="alert-box alert-warning" role="status">
              <strong>Offline mode:</strong> Showing cached shelters
              {sheltersCachedAt ? ` (cached ${formatTimestamp(sheltersCachedAt)})` : ""}
              {hazardState.cachedAt
                ? ` and last-known hazard data (fetched ${formatTimestamp(hazardState.cachedAt)})`
                : " (no cached hazard data available)"}
              .
            </div>
          )}

          {!livePosition && liveLocationError && (
            <div className="alert-box alert-warning" role="status">
              <strong>Reduced functionality:</strong> {liveLocationError.message}
            </div>
          )}

          {isOnline && telemetryUnavailable && (
            <div className="alert-box alert-info" role="status">
              <strong>Hazard telemetry: data unavailable.</strong> Last fetched:{" "}
              {formatTimestamp(
                hazardState.cachedAt ?? hazardState.data?.lastFetchedAt
              )}
              {hazardState.fromCache ? " (cached copy)" : ""}.
            </div>
          )}

          {routeInfo && (
            <div className="alert-box alert-info" role="status">
              <strong>{routeInfo.label}:</strong> {routeInfo.distanceKm} km
              {routeInfo.etaMinutes !== null ? ` · ETA ${routeInfo.etaMinutes} min` : ""}
              {routeInfo.warning ? ` — ${routeInfo.warning}` : ""}
            </div>
          )}
        </div>

        {!hasRenderableCenter && (
          <div className="map-empty-overlay">
            <div className="map-empty-card">
              <strong>Map coordinates unavailable</strong>
              <p style={{ margin: "8px 0 0" }}>
                Official district geometry and shelters are not populated yet,
                and GPS location is off. Tap the location button to enable live
                GPS tracking.
              </p>
            </div>
          </div>
        )}

        {showAlerts && (
          <AlertsPanel
            alerts={alertsState.alerts}
            status={alertsState.status}
            loading={alertsState.loading}
            lastFetchedAt={alertsState.lastFetchedAt}
            onClose={() => setShowAlerts(false)}
          />
        )}

        {showPopup && (
          <PopupCard
            title="You are here"
            areaLabel={areaLabel}
            latitude={livePosition?.latitude ?? null}
            longitude={livePosition?.longitude ?? null}
            zoneStatus={zoneStatus}
            zoneDescription={zoneDescription}
            statusMessage={statusMessage}
            isLiveTracking={isTrackingLive}
            shelters={nearestResult.shelters}
            emptyMessage="No matching shelter records found."
            onSelectShelter={handleSelectShelter}
            onClose={() => setShowPopup(false)}
          />
        )}

        {showSheltersPanel && (
          <NearbySheltersPanel
            nearbyState={nearbyState}
            selectedShelter={selectedShelter}
            expandedKey={expandedShelterKey}
            onToggleExpand={(nextKey, shelter) => {
              setExpandedShelterKey(nextKey);
              setSelectedShelter(shelter || null);
            }}
            onRouteClick={handleSelectShelter}
            routeInfo={routeInfo}
            routeShelterKey={routeShelterKey}
            isOnline={isOnline}
            hasOsmSource={osmSourcePresent}
            districts={availableDistricts}
            manualDistrict={manualDistrict}
            onSelectDistrict={(dist) => {
              setManualDistrict(dist);
              const refLoc = getDistrictReferenceLocation(hazardState.data, dist);
              if (refLoc && mapCtrlRef.current) {
                mapCtrlRef.current.map.setView([refLoc.latitude, refLoc.longitude], 11);
              }
            }}
            onRequestLocation={() => onChangeLocation?.()}
            onClose={() => setShowSheltersPanel(false)}
          />
        )}

        <FloatingControls
          isLocationActive={Boolean(livePosition)}
          isSheltersOpen={showSheltersPanel}
          shelterCount={nearbyState.badgeCount}
          lifted={showSheltersPanel}
          onLocationClick={handleLocationButtonClick}
          onSheltersClick={handleSheltersButtonClick}
        />

        {osmSourcePresent && (
          <div className="ds-osm-attribution" aria-label="Map and shelter data attribution">
            © OpenStreetMap contributors
          </div>
        )}
      </div>
    </main>
  );
}
