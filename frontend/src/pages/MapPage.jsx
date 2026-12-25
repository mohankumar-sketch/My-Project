import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import TopBar from "../components/TopBar.jsx";
import PopupCard from "../components/PopupCard.jsx";
import AlertsPanel from "../components/AlertsPanel.jsx";
import FloatingControls from "../components/FloatingControls.jsx";
import NearbySheltersPanel from "../components/NearbySheltersPanel.jsx";
import AlertxAiPanel from "../components/AlertxAiPanel.jsx";
import MapAttribution from "../components/MapAttribution.jsx";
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
  getHazardZoneShelters,
  getSheltersByDistance,
  hasOsmShelterSource,
  shouldRecomputeLocation,
} from "../utils/nearby_shelters.js";
import {
  createPlaceSearchClient,
  searchLocalEntities,
} from "../services/searchService.js";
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
  streamAssistantMessage,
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
  const routeRequestIdRef = useRef(0);
  const aiRequestIdRef = useRef(0);
  const aiAbortRef = useRef(null);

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
  const [placeResults, setPlaceResults] = useState([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState(null);
  // Show the compact "You are here" card (Image 1) directly on entering the map page.
  // Nearby shelters panel (Image 2) opens when tapping the shelter (home) button or a marker.
  const [showPopup, setShowPopup] = useState(true);
  const [showSheltersPanel, setShowSheltersPanel] = useState(false);
  const [showAssistant, setShowAssistant] = useState(false);
  const [aiMessages, setAiMessages] = useState([]);
  const [aiLiveSteps, setAiLiveSteps] = useState([]);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState(null);
  const [aiExcludedIds, setAiExcludedIds] = useState([]);
  const [selectedShelter, setSelectedShelter] = useState(null);
  const [highlightedShelterKey, setHighlightedShelterKey] = useState(null);
  const [attributionOpen, setAttributionOpen] = useState(false);
  const [routeInfo, setRouteInfo] = useState(null);
  const [routeLoading, setRouteLoading] = useState(false);
  const [routeNotice, setRouteNotice] = useState(null);
  const [apBoundary, setApBoundary] = useState(null);

  const searchClient = useMemo(
    () =>
      createPlaceSearchClient({
        geocoderUrl: import.meta.env.VITE_GEOCODER_URL || undefined,
      }),
    []
  );

  useEffect(() => {
    return () => {
      searchClient.cancelPending();
      aiAbortRef.current?.abort();
    };
  }, [searchClient]);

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
      if (attributionOpen) {
        setAttributionOpen(false);
        return true;
      }
      if (searchOpen) {
        searchClient.cancelPending();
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
      if (showAssistant) {
        setShowAssistant(false);
        return true;
      }
      if (showPopup) {
        setShowPopup(false);
        return true;
      }
      return false;
    });
    return () => registerBackHandler(null);
  }, [
    registerBackHandler,
    attributionOpen,
    searchOpen,
    searchClient,
    showAlerts,
    showSheltersPanel,
    showAssistant,
    showPopup,
  ]);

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

  const districtFeatures = useMemo(
    () =>
      Array.isArray(hazardState.data?.zones?.districts?.features)
        ? hazardState.data.zones.districts.features
        : [],
    [hazardState.data]
  );

  const localSearchResults = useMemo(
    () =>
      searchLocalEntities({
        query: searchQuery,
        districts: districtFeatures,
        shelters: shelterBundle.shelters,
        maxResults: 6,
      }),
    [searchQuery, districtFeatures, shelterBundle.shelters]
  );

  const searchResults = useMemo(() => {
    const merged = [...localSearchResults];
    const seen = new Set(merged.map((item) => item.key));
    for (const place of placeResults) {
      if (!seen.has(place.key)) {
        seen.add(place.key);
        merged.push(place);
      }
    }
    return merged.slice(0, 10);
  }, [localSearchResults, placeResults]);

  const handlePlaceSearchSubmit = useCallback(
    async (rawQuery) => {
      const trimmed = String(rawQuery || "").trim();
      if (!trimmed) {
        searchClient.cancelPending();
        setPlaceResults([]);
        setSearchLoading(false);
        setSearchError(null);
        return;
      }
      if (!isOnline) {
        setSearchError("Offline: showing local district and shelter matches only.");
        return;
      }
      setSearchLoading(true);
      setSearchError(null);
      const outcome = await searchClient.searchPlaces(trimmed);
      if (outcome.aborted) return;
      setSearchLoading(false);
      setPlaceResults(outcome.results);
      if (outcome.error) {
        setSearchError(outcome.error);
      }
    },
    [searchClient, isOnline]
  );

  // Debounced autocomplete ONLY if an autocomplete-capable provider is configured.
  // Public OSM Nominatim forbids autocomplete, so we run explicit Enter/Go submits instead.
  useEffect(() => {
    if (!searchOpen) {
      searchClient.cancelPending();
      return undefined;
    }
    if (!searchQuery.trim()) {
      searchClient.cancelPending();
      setPlaceResults([]);
      setSearchError(null);
      setSearchLoading(false);
      return undefined;
    }
    if (!searchClient.autocompleteAllowed) {
      return undefined;
    }
    const timer = window.setTimeout(() => {
      handlePlaceSearchSubmit(searchQuery);
    }, 300);
    return () => {
      window.clearTimeout(timer);
      searchClient.cancelPending();
    };
  }, [searchOpen, searchQuery, searchClient, handlePlaceSearchSubmit]);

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

  const hazardZoneShelters = useMemo(
    () =>
      getHazardZoneShelters({
        shelters: shelterBundle.shelters,
        hazardData: hazardState.data,
        userLocation: effectiveNearbyLocation,
        bufferKm: NEARBY_RADIUS_KM,
      }),
    [shelterBundle.shelters, hazardState.data, effectiveNearbyLocation]
  );

  const allSheltersByDistance = useMemo(
    () =>
      getSheltersByDistance({
        userLocation: effectiveNearbyLocation,
        shelters: shelterBundle.shelters,
        hazardData: hazardState.data,
        limit: shelterBundle.shelters.length,
      }),
    [effectiveNearbyLocation, shelterBundle.shelters, hazardState.data]
  );

  // Main map markers: automatically display shelters for any RED/ORANGE hazard zones on the map,
  // plus user's in-range shelters, plus any shelter explicitly highlighted from the list.
  const visibleMapShelters = useMemo(() => {
    const map = new Map();
    for (const s of hazardZoneShelters) {
      map.set(getShelterKey(s), s);
    }
    for (const s of nearbyState.inRangeShelters) {
      map.set(getShelterKey(s), s);
    }
    if (selectedShelter && highlightedShelterKey) {
      const selKey = getShelterKey(selectedShelter);
      if (selKey === highlightedShelterKey && !map.has(selKey)) {
        map.set(selKey, selectedShelter);
      }
    }
    return [...map.values()];
  }, [
    hazardZoneShelters,
    nearbyState.inRangeShelters,
    selectedShelter,
    highlightedShelterKey,
  ]);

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
    setHighlightedShelterKey(key);
    setShowSheltersPanel(true);
    setShowPopup(false);
    setShowAlerts(false);
    setSearchOpen(false);
    mapCtrlRef.current?.focusShelter(shelter);
  }, []);

  const handleSelectShelter = useCallback(
    async (shelter) => {
      if (!shelter) return;
      if (shelter.inRedZone) {
        setRouteLoading(false);
        setRouteNotice("Selected shelter is inside a RED zone — routing disabled.");
        return;
      }
      setShowAlerts(false);
      if (!mapCtrlRef.current) return;
      const origin = livePosition || effectiveNearbyLocation;
      if (!origin) {
        setRouteLoading(false);
        setRouteNotice("Location unavailable — allow GPS or pick a district to draw a road route.");
        mapCtrlRef.current.focusShelter(shelter);
        return;
      }

      const requestId = routeRequestIdRef.current + 1;
      routeRequestIdRef.current = requestId;
      setRouteLoading(true);
      setRouteNotice(null);

      try {
        const route = await calculateShortestRoute({
          userLocation: origin,
          shelter,
          redZoneFeatures,
          isOnline,
          orsApiKey: import.meta.env.VITE_ORS_API_KEY || null,
        });
        if (routeRequestIdRef.current !== requestId) return;
        setRouteInfo(route);
        setRouteLoading(false);
        mapCtrlRef.current?.setRoute(route);
      } catch (err) {
        if (routeRequestIdRef.current !== requestId) return;
        setRouteLoading(false);
        setRouteNotice(err instanceof Error ? err.message : "Unable to calculate route.");
      }
    },
    [livePosition, effectiveNearbyLocation, redZoneFeatures, isOnline]
  );

  const handleSelectShelterFromWindow = useCallback(
    (shelter, explicitKey = null) => {
      if (!shelter) return;
      const key = explicitKey ?? getShelterKey(shelter);
      setSelectedShelter(shelter);
      setHighlightedShelterKey(key);
      // Close the full floating window, highlight the shelter, and calculate the OSRM road route.
      setShowSheltersPanel(false);
      setShowPopup(true);
      void handleSelectShelter(shelter);
    },
    [handleSelectShelter]
  );

  const handleCloseRoute = useCallback(() => {
    routeRequestIdRef.current += 1;
    setRouteLoading(false);
    setRouteNotice(null);
    setRouteInfo(null);
    mapCtrlRef.current?.setRoute(null);
  }, []);

  const handleSelectNearestFromMainPanel = useCallback(
    (shelter, explicitKey = null) => {
      if (!shelter) return;
      const key = explicitKey ?? getShelterKey(shelter);
      setSelectedShelter(shelter);
      setHighlightedShelterKey(key);
      void handleSelectShelter(shelter);
    },
    [handleSelectShelter]
  );

  useEffect(() => {
    const ctrl = mapCtrlRef.current;
    if (!ctrl) return;
    ctrl.setStateBoundary(apBoundary);
    ctrl.setHazardZones(hazardState.data, { boundaryFeature: apBoundary });
    ctrl.setUserRadiusCircle(effectiveNearbyLocation, {
      visible: Boolean(effectiveNearbyLocation),
      radiusKm: NEARBY_RADIUS_KM,
    });
    ctrl.setShelters(visibleMapShelters, {
      onShelterClick: handleShelterMarkerClick,
      highlightedKey: highlightedShelterKey,
    });
  }, [
    apBoundary,
    hazardState.data,
    effectiveNearbyLocation,
    visibleMapShelters,
    highlightedShelterKey,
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
      shelterBundle.shelters.length > 0;
    if (!boundsValid) {
      ctrl.map.setView([0, 0], 2);
    }
  }, [livePosition, apBoundary, hazardState.data, shelterBundle.shelters]);

  function handleSelectSearchResult(item) {
    searchClient.cancelPending();
    setSearchQuery("");
    setPlaceResults([]);
    setSearchError(null);
    if (item.type === "district" && item.feature?.geometry) {
      mapCtrlRef.current?.focusGeometry(item.feature.geometry);
    } else if (item.type === "shelter" && item.shelter) {
      handleShelterMarkerClick(item.shelter);
    } else if (
      item.type === "place" &&
      typeof item.latitude === "number" &&
      typeof item.longitude === "number"
    ) {
      mapCtrlRef.current?.map?.setView([item.latitude, item.longitude], 12);
    }
  }

  function handleLocationButtonClick() {
    if (livePosition && mapCtrlRef.current) {
      mapCtrlRef.current.setUserLocation(livePosition, { pan: true });
      setShowSheltersPanel(false);
      setShowAssistant(false);
      setShowAlerts(false);
      setShowPopup((prev) => !prev);
    } else {
      onChangeLocation?.();
    }
  }

  function handleAssistantButtonClick() {
    setShowPopup(false);
    setShowSheltersPanel(false);
    setShowAlerts(false);
    setSearchOpen(false);
    setShowAssistant((prev) => !prev);
  }

  function handleSheltersButtonClick() {
    setShowPopup(false);
    setShowAssistant(false);
    setShowAlerts(false);
    setSearchOpen(false);
    setShowSheltersPanel((prev) => !prev);
  }

  const handleSendAssistantMessage = useCallback(
    async (text) => {
      aiAbortRef.current?.abort();
      const controller = new AbortController();
      aiAbortRef.current = controller;
      const requestId = aiRequestIdRef.current + 1;
      aiRequestIdRef.current = requestId;

      const userMsg = { id: `u-${Date.now()}`, role: "user", text };
      setAiMessages((prev) => [...prev, userMsg]);
      setAiLiveSteps([]);
      setAiLoading(true);
      setAiError(null);

      const upsertStep = (step) => {
        if (aiRequestIdRef.current !== requestId) return;
        setAiLiveSteps((prev) => {
          const idx = prev.findIndex((s) => s.id === step.id);
          if (idx >= 0) {
            const next = [...prev];
            next[idx] = step;
            return next;
          }
          return [...prev, step];
        });
      };

      try {
        const res = await streamAssistantMessage({
          message: text,
          position: livePosition || effectiveNearbyLocation || null,
          excludedShelterIds: aiExcludedIds,
          signal: controller.signal,
          onStep: upsertStep,
        });
        // Ignore late replies from older requests.
        if (aiRequestIdRef.current !== requestId) return;

        const assistantMsg = {
          id: `a-${Date.now()}`,
          role: "assistant",
          text: res.reply || "No response received.",
          progressSteps: Array.isArray(res.progressSteps) ? res.progressSteps : [],
          warnings: Array.isArray(res.warnings) ? res.warnings : [],
        };
        setAiMessages((prev) => [...prev, assistantMsg]);

        // Phase 4: Replace route & highlight chosen shelter on the map.
        if (res.route && Array.isArray(res.route.geometry) && res.route.geometry.length >= 2) {
          routeRequestIdRef.current += 1;
          setRouteLoading(false);
          setRouteNotice(null);
          setRouteInfo(res.route);
          mapCtrlRef.current?.setRoute(res.route);
        } else if (res.intent === "find_shelter" || res.intent === "another_shelter") {
          setRouteInfo(null);
          mapCtrlRef.current?.setRoute(null);
        }

        if (res.chosenShelter) {
          const key = getShelterKey(res.chosenShelter);
          setSelectedShelter(res.chosenShelter);
          setHighlightedShelterKey(key);
          if (!res.route) {
            mapCtrlRef.current?.focusShelter(res.chosenShelter);
          }
          if (res.chosenShelter.id) {
            setAiExcludedIds((prev) =>
              prev.includes(res.chosenShelter.id)
                ? prev
                : [...prev, res.chosenShelter.id]
            );
          }
        }
      } catch (err) {
        if (err?.name === "AbortError" || aiRequestIdRef.current !== requestId) {
          return;
        }
        setAiError(
          err instanceof Error
            ? err.message
            : "AlertX AI could not be reached. Please try the shelter list."
        );
      } finally {
        if (aiRequestIdRef.current === requestId) {
          setAiLiveSteps([]);
          setAiLoading(false);
        }
      }
    },
    [livePosition, effectiveNearbyLocation, aiExcludedIds]
  );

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
    shelterBundle.shelters.length > 0 ||
    (Array.isArray(hazardState.data?.zones?.gridCells?.features) &&
      hazardState.data.zones.gridCells.features.length > 0) ||
    (Array.isArray(hazardState.data?.zones?.districts?.features) &&
      hazardState.data.zones.districts.features.length > 0);

  const searchNotice = !searchClient.autocompleteAllowed
    ? "Press Enter or Go to search places."
    : null;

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
          searchLoading={searchLoading}
          searchError={searchError}
          searchNotice={searchNotice}
          unreadCount={unreadCount}
          alertsOpen={showAlerts}
          onHomeClick={onHomeClick}
          onSearchToggle={(open) => {
            setSearchOpen(open);
            if (!open) {
              searchClient.cancelPending();
              setSearchError(null);
            } else {
              setShowAlerts(false);
            }
          }}
          onSearchChange={(val) => {
            setSearchQuery(val);
            setSearchError(null);
            if (!val.trim()) {
              searchClient.cancelPending();
              setPlaceResults([]);
            }
          }}
          onSearchSubmit={handlePlaceSearchSubmit}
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

          {routeLoading && (
            <div className="alert-box alert-info" role="status">
              <strong>Calculating road route…</strong>
            </div>
          )}

          {!routeLoading && routeNotice && (
            <div className="alert-box alert-warning" role="status">
              {routeNotice}
            </div>
          )}

          {!routeLoading && routeInfo && (
            <div className="alert-box alert-info ds-route-bar" role="status">
              <div className="ds-route-bar-text">
                <strong>{routeInfo.label}:</strong> {routeInfo.distanceKm} km
                {routeInfo.etaMinutes !== null ? ` · ETA ${routeInfo.etaMinutes} min` : ""}
                {routeInfo.warning ? ` — ${routeInfo.warning}` : ""}
              </div>
              <button
                type="button"
                className="ds-route-bar-close"
                onClick={handleCloseRoute}
                aria-label="Close route"
              >
                <X size={16} strokeWidth={2.2} aria-hidden="true" />
              </button>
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
            shelters={
              nearestResult.shelters.length > 0
                ? nearestResult.shelters.slice(0, 2)
                : allSheltersByDistance.slice(0, 2)
            }
            emptyMessage="Allow location to see distances to the 2 nearest shelters."
            onSelectShelter={handleSelectNearestFromMainPanel}
            onClose={() => setShowPopup(false)}
          />
        )}

        {showSheltersPanel && (
          <NearbySheltersPanel
            nearbyState={nearbyState}
            allSheltersByDistance={allSheltersByDistance}
            allShelters={shelterBundle.shelters}
            highlightedKey={highlightedShelterKey}
            locationUnavailableReason={liveLocationError?.message ?? null}
            hasOsmSource={osmSourcePresent}
            districts={availableDistricts}
            manualDistrict={manualDistrict}
            onSelectShelter={handleSelectShelterFromWindow}
            onSelectDistrict={(dist) => {
              setManualDistrict(dist);
              const refLoc = getDistrictReferenceLocation(hazardState.data, dist);
              if (refLoc && mapCtrlRef.current) {
                mapCtrlRef.current.map.setView([refLoc.latitude, refLoc.longitude], 11);
              }
            }}
            onRequestLocation={() => onChangeLocation?.()}
            onClose={() => {
              setShowSheltersPanel(false);
              setShowPopup(true);
            }}
          />
        )}

        {showAssistant && (
          <AlertxAiPanel
            messages={aiMessages}
            liveSteps={aiLiveSteps}
            loading={aiLoading}
            error={aiError}
            onSendMessage={handleSendAssistantMessage}
            onOpenShelterList={() => {
              setShowAssistant(false);
              setShowSheltersPanel(true);
            }}
            onClose={() => setShowAssistant(false)}
          />
        )}

        <FloatingControls
          isLocationActive={Boolean(livePosition)}
          isAssistantOpen={showAssistant}
          isSheltersOpen={showSheltersPanel}
          shelterCount={nearbyState.badgeCount || hazardZoneShelters.length}
          onLocationClick={handleLocationButtonClick}
          onAssistantClick={handleAssistantButtonClick}
          onSheltersClick={handleSheltersButtonClick}
        />

        <MapAttribution
          open={attributionOpen}
          hasOsmShelterSource={osmSourcePresent}
          onToggle={() => setAttributionOpen((prev) => !prev)}
          onClose={() => setAttributionOpen(false)}
        />
      </div>
    </main>
  );
}
