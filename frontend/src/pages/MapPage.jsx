import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import TopBar from "../components/TopBar.jsx";
import PopupCard from "../components/PopupCard.jsx";
import AlertsPanel from "../components/AlertsPanel.jsx";
import FloatingControls from "../components/FloatingControls.jsx";
import RiskLegend from "../components/RiskLegend.jsx";
import { createShelterMap } from "../map/shelter_map.js";
import { loadShelters } from "../utils/shelter_loader.js";
import {
  extractRedZoneFeatures,
  findNearestSafeShelters,
  calculateShortestRoute,
  haversineKm,
} from "../utils/route_calculator.js";
import { createNotificationDispatcher } from "../utils/notifications.js";
import {
  cacheSheltersSnapshot,
  loadCachedShelters,
  cacheHazardSnapshot,
  loadCachedHazard,
  cacheAlertsSnapshot,
  loadCachedAlerts,
} from "../utils/offlineCache.js";
import {
  getNetworkConnected,
  subscribeNetworkStatus,
} from "../services/networkService.js";
import {
  fetchHazardZones,
  fetchAlerts,
  sendSosAlert,
} from "../services/apiClient.js";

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

function formatWeatherSummary(point) {
  if (!point || !point.triggeringValues) return "data unavailable";
  const { effectiveGust, effectivePrecip } = point.triggeringValues;
  const parts = [];
  if (typeof effectiveGust === "number" && Number.isFinite(effectiveGust)) {
    parts.push(`${Math.round(effectiveGust)} km/h`);
  }
  if (typeof effectivePrecip === "number" && Number.isFinite(effectivePrecip)) {
    parts.push(`${effectivePrecip} mm`);
  }
  return parts.length > 0 ? parts.join(" · ") : "data unavailable";
}

export default function MapPage({
  position,
  manualLocation,
  locationNotice = null,
  onChangeLocation,
  registerBackHandler,
}) {
  const mapContainerRef = useRef(null);
  const mapCtrlRef = useRef(null);
  const toastTimerRef = useRef(null);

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
    status: "unavailable",
    alerts: [],
    lastFetchedAt: null,
    fromCache: false,
  });
  const [showAlerts, setShowAlerts] = useState(false);
  const [toast, setToast] = useState(null);
  const [sosFeedback, setSosFeedback] = useState(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [activeTool, setActiveTool] = useState(null);
  const [showPopup, setShowPopup] = useState(true);
  const [routeInfo, setRouteInfo] = useState(null);

  const shelterBundle = useMemo(() => loadShelters(), []);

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

  // Monitor network state (Capacitor Network on Android, navigator.onLine on web).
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

  // Let Android hardware back button close open overlays before leaving the map screen.
  useEffect(() => {
    if (typeof registerBackHandler !== "function") return undefined;
    registerBackHandler(() => {
      if (showAlerts) {
        setShowAlerts(false);
        return true;
      }
      if (showPopup) {
        setShowPopup(false);
        return true;
      }
      return false;
    });
    return () => registerBackHandler(null);
  }, [registerBackHandler, showAlerts, showPopup]);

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
    try {
      const data = await fetchAlerts({
        district: manualLocation?.district || undefined,
      });
      const list = Array.isArray(data?.alerts) ? data.alerts : [];
      setAlertsState({
        status: data?.status || "unavailable",
        alerts: list,
        lastFetchedAt: data?.lastFetchedAt || null,
        fromCache: false,
      });
      if (list.length > 0) {
        notifier.notifyNewAlerts(list);
      }
      await cacheAlertsSnapshot(data);
    } catch {
      const cached = await loadCachedAlerts();
      if (cached?.data) {
        setAlertsState({
          status: "unavailable",
          alerts: Array.isArray(cached.data.alerts) ? cached.data.alerts : [],
          lastFetchedAt: cached.fetchedAt ?? cached.data.lastFetchedAt ?? null,
          fromCache: true,
        });
      } else {
        setAlertsState({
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
    const timer = setInterval(() => {
      if (isOnline) {
        loadAlerts();
      }
    }, 60_000);
    return () => clearInterval(timer);
  }, [loadZones, loadAlerts, isOnline]);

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

  const nearestResult = useMemo(() => {
    if (!position) {
      return {
        shelters: filteredShelters.slice(0, 5),
        excludedRedZoneCount: 0,
      };
    }
    return findNearestSafeShelters({
      userLocation: position,
      shelters: filteredShelters,
      redZoneFeatures,
      limit: 5,
    });
  }, [position, filteredShelters, redZoneFeatures]);

  useEffect(() => {
    const ctrl = mapCtrlRef.current;
    if (!ctrl) return;
    ctrl.setHazardZones(hazardState.data);
    ctrl.setShelters(filteredShelters);
    if (position) {
      ctrl.setUserLocation(position);
    } else {
      ctrl.fitToContent();
      const boundsValid =
        (Array.isArray(hazardState.data?.zones?.gridCells?.features) &&
          hazardState.data.zones.gridCells.features.length > 0) ||
        (Array.isArray(hazardState.data?.zones?.districts?.features) &&
          hazardState.data.zones.districts.features.length > 0) ||
        filteredShelters.length > 0;
      if (!boundsValid) {
        ctrl.map.setView([0, 0], 2);
      }
    }
  }, [hazardState.data, filteredShelters, position]);

  async function handleSelectShelter(shelter) {
    setShowPopup(true);
    setShowAlerts(false);
    if (!position || !mapCtrlRef.current) return;
    const route = await calculateShortestRoute({
      userLocation: position,
      shelter,
      redZoneFeatures,
      isOnline,
      orsApiKey: import.meta.env.VITE_ORS_API_KEY || null,
    });
    setRouteInfo(route);
    mapCtrlRef.current.setRoute(route);
  }

  async function handleSosClick() {
    setActiveTool("broadcast");
    setShowAlerts(false);

    if (!position) {
      setSosFeedback({
        type: "error",
        text: "SOS requires real GPS coordinates. Enable location access first.",
      });
      return;
    }

    if (!isOnline) {
      setSosFeedback({
        type: "error",
        text: "Device is offline; SOS coordinates could not be sent. Showing approximate route to nearest shelter.",
      });
    } else {
      setSosFeedback({ type: "info", text: "Sending SOS coordinates..." });
      try {
        const res = await sendSosAlert({
          latitude: position.latitude,
          longitude: position.longitude,
          accuracy: position.accuracy ?? null,
          district: manualLocation?.district ?? null,
        });
        setSosFeedback({
          type: "info",
          text: `SOS received at ${formatTimestamp(res.receivedAt)} (${position.latitude.toFixed(4)}, ${position.longitude.toFixed(4)}).`,
        });
      } catch (err) {
        setSosFeedback({
          type: "error",
          text: err instanceof Error ? err.message : "Unable to send SOS.",
        });
      }
    }

    const { shelters: safeCandidates } = findNearestSafeShelters({
      userLocation: position,
      shelters: shelterBundle.shelters,
      redZoneFeatures,
      limit: 1,
    });
    if (safeCandidates.length > 0 && mapCtrlRef.current) {
      const route = await calculateShortestRoute({
        userLocation: position,
        shelter: safeCandidates[0],
        redZoneFeatures,
        isOnline,
        orsApiKey: import.meta.env.VITE_ORS_API_KEY || null,
      });
      setRouteInfo(route);
      mapCtrlRef.current.setRoute(route);
    }
    setShowPopup(true);
  }

  function handleBellClick() {
    notifier.requestPermission();
    setShowAlerts((v) => !v);
    if (isOnline) {
      loadAlerts();
    }
  }

  function handleToolToggle(key) {
    const next = activeTool === key ? null : key;
    setActiveTool(next);
    if (key === "location") {
      if (position && mapCtrlRef.current) {
        mapCtrlRef.current.setUserLocation(position);
      } else {
        onChangeLocation();
      }
    }
  }

  const nearestPoint = useMemo(
    () => getNearestHazardPoint(hazardState.data, position, manualLocation),
    [hazardState.data, position, manualLocation]
  );

  const locationName = position
    ? `${position.latitude.toFixed(2)}, ${position.longitude.toFixed(2)}`
    : manualLocation
      ? manualLocation.district
      : "Location unset";

  const zoneStatus =
    hazardState.data?.status === "ok" && nearestPoint?.zone
      ? nearestPoint.zone
      : "UNAVAILABLE";

  const weatherText =
    hazardState.data?.status === "ok"
      ? formatWeatherSummary(nearestPoint)
      : "data unavailable";

  const telemetryUnavailable =
    !hazardState.loading &&
    (Boolean(hazardState.error) || hazardState.data?.status === "unavailable");

  const hasRenderableCenter =
    Boolean(position) ||
    filteredShelters.length > 0 ||
    (Array.isArray(hazardState.data?.zones?.gridCells?.features) &&
      hazardState.data.zones.gridCells.features.length > 0) ||
    (Array.isArray(hazardState.data?.zones?.districts?.features) &&
      hazardState.data.zones.districts.features.length > 0);

  return (
    <main className="map-screen">
      <TopBar
        locationName={locationName}
        weatherText={weatherText}
        zoneStatus={zoneStatus}
        hasAlerts={
          alertsState.alerts.length > 0 ||
          zoneStatus === "RED" ||
          zoneStatus === "ORANGE"
        }
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        onLocationClick={onChangeLocation}
        onSosClick={handleSosClick}
        onBellClick={handleBellClick}
        onAlertClick={() => {
          setShowAlerts(false);
          setShowPopup((v) => !v);
        }}
      />

      <div className="map-banners">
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

        {sosFeedback && (
          <div
            className={`alert-box ${sosFeedback.type === "error" ? "alert-error" : "alert-warning"}`}
            role="alert"
          >
            {sosFeedback.text}
          </div>
        )}

        {!position && locationNotice && (
          <div className="alert-box alert-warning" role="status">
            <strong>Reduced functionality:</strong> {locationNotice.message}
          </div>
        )}

        {!position && manualLocation && (
          <div className="alert-box alert-warning" role="status">
            <strong>Reduced functionality:</strong> Showing manual region (
            {manualLocation.district}
            {manualLocation.mandal ? ` / ${manualLocation.mandal}` : ""}). Exact
            GPS distance and street-level routing are unavailable.
          </div>
        )}

        {isOnline && telemetryUnavailable && (
          <div className="alert-box alert-info" role="status">
            <strong>Hazard telemetry: data unavailable.</strong> Last fetched:{" "}
            {formatTimestamp(
              hazardState.cachedAt ?? hazardState.data?.lastFetchedAt
            )}
            {hazardState.fromCache ? " (cached copy)" : ""}.
            {hazardState.error ? ` (${hazardState.error})` : ""}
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

      <div className="map-container">
        <div ref={mapContainerRef} style={{ width: "100%", height: "100%" }} />

        {toast && (
          <div className="ds-toast" role="status">
            <strong>{toast.title}</strong>
            {toast.body && <div style={{ marginTop: 2 }}>{toast.body}</div>}
          </div>
        )}

        {!hasRenderableCenter && (
          <div className="map-empty-overlay">
            <div className="map-empty-card">
              <strong>Map coordinates unavailable</strong>
              <p style={{ margin: "8px 0 0" }}>
                Official district geometry and shelters are not populated yet,
                and GPS location is off. Enable location access to center the
                map on your position.
              </p>
            </div>
          </div>
        )}

        {showAlerts && (
          <AlertsPanel
            alerts={alertsState.alerts}
            status={alertsState.status}
            lastFetchedAt={alertsState.lastFetchedAt}
            onClose={() => setShowAlerts(false)}
          />
        )}

        {showPopup && (
          <PopupCard
            title={
              manualLocation
                ? `${manualLocation.district} shelters`
                : "Nearest shelters"
            }
            latitude={position?.latitude ?? null}
            longitude={position?.longitude ?? null}
            shelters={nearestResult.shelters}
            emptyMessage="No official shelter records loaded yet (ap_shelters.json is empty)."
            onSelectShelter={handleSelectShelter}
            onClose={() => setShowPopup(false)}
          />
        )}

        <FloatingControls activeKey={activeTool} onToggle={handleToolToggle} />
        <RiskLegend />
      </div>
    </main>
  );
}
