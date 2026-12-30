import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import TopBar from "../components/TopBar.jsx";
import PopupCard from "../components/PopupCard.jsx";
import LiveTelemetryPanel from "../components/LiveTelemetryPanel.jsx";
import AlertsPanel from "../components/AlertsPanel.jsx";
import FloatingControls from "../components/FloatingControls.jsx";
import MapTypeControl from "../components/MapTypeControl.jsx";
import NearbySheltersPanel from "../components/NearbySheltersPanel.jsx";
import SelectedShelterCard from "../components/SelectedShelterCard.jsx";
import AlertxAiPanel from "../components/AlertxAiPanel.jsx";
import AccountPanel from "../components/AccountPanel.jsx";
import MapErrorBoundary, { MapErrorFallback } from "../components/MapErrorBoundary.jsx";
import WindyMapFrame from "../components/WindyMapFrame.jsx";
import {
  createShelterMap,
  normalizeMapType,
  saveMapType,
} from "../map/shelter_map.js";
import {
  ALLOWED_WINDY_OVERLAYS,
  buildReplyActionButtons,
  executeAssistantAction,
  extractSubmitPlaceQuery,
} from "../utils/assistantActionExecutor.js";
import { loadShelters } from "../utils/shelter_loader.js";
import {
  extractRedZoneFeatures,
  findNearestSafeShelters,
  calculateShortestRoute,
  haversineKm,
} from "../utils/route_calculator.js";
import {
  NEARBY_RADIUS_KM,
  MAP_SHELTER_RADIUS_KM,
  computeNearbyShelters,
  filterMapShelters,
  getHazardZoneShelters,
  getSheltersByDistance,
  hasOsmShelterSource,
  shouldRecomputeLocation,
  formatShelterLocationFields,
} from "../utils/nearby_shelters.js";
import {
  createPlaceSearchClient,
  searchLocalEntities,
} from "../services/searchService.js";
import {
  LOCATION_NAME_UNAVAILABLE,
  createReverseGeocodeClient,
} from "../services/geocodeService.js";
import { findNearestTownPopulation } from "../utils/townPopulation.js";
import { createNotificationDispatcher } from "../utils/notifications.js";
import { syncPushLocationIfNeeded } from "../utils/webPush.js";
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
import {
  requestUserLocation,
  watchUserLocation,
} from "../services/locationService.js";
import {
  fetchHazardZones,
  fetchAlerts,
  fetchApBoundary,
  fetchRegions,
  streamAssistantMessage,
} from "../services/apiClient.js";
import {
  NEW_CHAT_DRAFT_KEY,
  clearGuestSessionStorage,
  createChatId,
  deleteChat as removeChatFromList,
  loadGuestDraft,
  purgeLegacyLocalChatStorage,
  renameChat as renameChatInList,
  saveGuestDraft,
  upsertChatMessages,
} from "../utils/chatStorage.js";
import {
  createCloudChat,
  deleteCloudChat,
  deleteHomeLocation,
  fetchCloudChats,
  insertCloudMessages,
  loginWithEmailOrUsername,
  loginWithGoogle,
  registerWithEmail,
  saveHomeLocation,
  sendPasswordResetEmail,
  updateAccountPassword,
  updateCloudChat,
  updateCloudMessage,
  updateUserProfile,
  uploadGuestChatToCloud,
} from "../services/accountService.js";
import {
  AMBULANCE_NUMBER,
  EMERGENCY_NUMBER,
  buildCallEmergencyStep,
  buildShareLocationAskPermission,
  buildShareLocationDenied,
  buildShareLocationDone,
  buildShareLocationFromLandmark,
  buildShareLocationReady,
} from "../utils/quickReplyFlows.js";

const WIRE_MESSAGE_LIMIT = 20_000;
const EMERGENCY_TEXT_PATTERN =
  /(?<![a-z0-9])(emergency help|need rescue|help me|save me|sos|trapped|drowning|injured|ambulance|bleeding|cannot move|can't move|cannot breathe|can't breathe|not breathing|chest pain|unconscious|heart attack|stroke|choking|dying|collapsed|life in danger|danger to life|serious injury|heavy bleeding|head injury|electrocuted|snake bite|snakebite|poison)(?![a-z0-9])/i;
const MEDICAL_TEXT_PATTERN =
  /(?<![a-z0-9])(injured|ambulance|bleeding|cannot breathe|can't breathe|not breathing|chest pain|unconscious|heart attack|stroke|choking|serious injury|heavy bleeding|head injury|snake bite|snakebite|poison)(?![a-z0-9])/i;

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

function classifySearchedHazard({ windGustKmh, pressureHpa, precipMm }) {
  const hasGust = typeof windGustKmh === "number" && Number.isFinite(windGustKmh);
  const hasPressure = typeof pressureHpa === "number" && Number.isFinite(pressureHpa);
  const hasPrecip = typeof precipMm === "number" && Number.isFinite(precipMm);
  if (!hasGust && !hasPressure && !hasPrecip) return "UNAVAILABLE";
  if (
    (hasGust && windGustKmh >= 95) ||
    (hasPressure && pressureHpa <= 980) ||
    (hasPrecip && precipMm >= 25)
  ) {
    return "RED";
  }
  if (
    (hasGust && windGustKmh >= 65) ||
    (hasPressure && pressureHpa <= 995) ||
    (hasPrecip && precipMm >= 12)
  ) {
    return "ORANGE";
  }
  return "GREEN";
}

function getGeometryCenter(geometry) {
  if (!geometry?.coordinates) return null;
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;
  const walk = (coords) => {
    if (!Array.isArray(coords)) return;
    if (
      coords.length >= 2 &&
      typeof coords[0] === "number" &&
      typeof coords[1] === "number"
    ) {
      const [lon, lat] = coords;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
      if (lon < minLon) minLon = lon;
      if (lon > maxLon) maxLon = lon;
      return;
    }
    for (const c of coords) walk(c);
  };
  walk(geometry.coordinates);
  if (!Number.isFinite(minLat) || !Number.isFinite(minLon)) return null;
  return { latitude: (minLat + maxLat) / 2, longitude: (minLon + maxLon) / 2 };
}

function getToastTone(toastItem) {
  if (!toastItem) return "normal";
  const sev = String(toastItem.severity ?? "").toLowerCase();
  const title = String(toastItem.title ?? "").toLowerCase();
  const body = String(toastItem.body ?? "").toLowerCase();
  const combined = `${sev} ${title} ${body}`;
  if (
    /extreme|severe|\bred\b|critical|cyclone|danger|imd|cap|flood warning|evacuat/.test(
      combined
    )
  ) {
    return "danger";
  }
  if (/orange|high|moderate|warning|unavailable|offline/.test(combined)) {
    return "warning";
  }
  return "normal";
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
  authConfigured = false,
  authUser = null,
  authProfile = null,
  recoveryMode = false,
  authError = null,
  onAuthProfileChange,
  onClearRecoveryMode,
  onClearAuthError,
  onSignOut,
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
  const [dismissedTelemetryKey, setDismissedTelemetryKey] = useState(null);
  const [dismissedLocationNotice, setDismissedLocationNotice] = useState(false);
  const [dismissedNoSheltersNotice, setDismissedNoSheltersNotice] = useState(false);

  const [searchQuery, setSearchQuery] = useState("");
  const [placeResults, setPlaceResults] = useState([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState(null);
  // Show the compact "You are here" card (Image 1) directly on entering the map page.
  // Nearby shelters panel (Image 2) opens when tapping the shelter (home) button or a marker.
  const [showPopup, setShowPopup] = useState(true);
  const [showTelemetry, setShowTelemetry] = useState(false);
  const [userPoint, setUserPoint] = useState(null);
  const [resolvedLocationName, setResolvedLocationName] = useState(
    LOCATION_NAME_UNAVAILABLE
  );
  const [showSheltersPanel, setShowSheltersPanel] = useState(false);
  const [showAssistant, setShowAssistant] = useState(false);
  const [showAccount, setShowAccount] = useState(false);
  const [accountMode, setAccountMode] = useState("login");
  const [aiMessages, setAiMessages] = useState([]);
  const [aiLiveSteps, setAiLiveSteps] = useState([]);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState(null);
  const [aiExcludedIds, setAiExcludedIds] = useState([]);
  const [aiSavedChats, setAiSavedChats] = useState([]);
  const [aiActiveChatId, setAiActiveChatId] = useState(NEW_CHAT_DRAFT_KEY);
  const [aiDraftsByChat, setAiDraftsByChat] = useState({});
  const [aiStorageError, setAiStorageError] = useState(null);
  const [guestSavePrompt, setGuestSavePrompt] = useState(false);
  const aiSavedChatsRef = useRef([]);
  const aiActiveChatIdRef = useRef(NEW_CHAT_DRAFT_KEY);
  const aiDraftsRef = useRef({});
  const aiFlowStateRef = useRef(null);
  const aiMessagesRef = useRef([]);
  const aiExcludedIdsRef = useRef([]);
  const prevAuthUserIdRef = useRef(null);
  const guestSnapshotRef = useRef(null);
  const [selectedShelter, setSelectedShelter] = useState(null);
  const [selectedShelterPoint, setSelectedShelterPoint] = useState(null);
  const [showSelectedShelterCard, setShowSelectedShelterCard] = useState(false);
  const [searchedPlace, setSearchedPlace] = useState(null);
  const [searchedPoint, setSearchedPoint] = useState(null);
  const [showSearchedPopup, setShowSearchedPopup] = useState(false);
  const [searchedWeather, setSearchedWeather] = useState({
    loading: false,
    zoneStatus: "UNAVAILABLE",
    windSpeedKmh: null,
    windGustKmh: null,
    pressureHpa: null,
    precipMm: null,
    elevationM: null,
  });
  const [highlightedShelterKey, setHighlightedShelterKey] = useState(null);
  const [shelterGeoMap, setShelterGeoMap] = useState({});
  const [routeInfo, setRouteInfo] = useState(null);
  const [routeBarVisible, setRouteBarVisible] = useState(false);
  const [routeLoading, setRouteLoading] = useState(false);
  const [routeNotice, setRouteNotice] = useState(null);
  const [apBoundary, setApBoundary] = useState(null);
  const [mapRuntimeError, setMapRuntimeError] = useState(false);
  // Always open in Standard on startup; never auto-restore Windy.
  const [mapType, setMapType] = useState("standard");
  const mapTypeRef = useRef(mapType);
  const [windyInitialView, setWindyInitialView] = useState({
    lat: 16.5,
    lon: 80.6,
    zoom: 7,
  });
  const [windyEverOpened, setWindyEverOpened] = useState(false);
  const [windyMarker, setWindyMarker] = useState(false);
  const [windyOverlay, setWindyOverlay] = useState("wind");
  const [windyRecenterSignal, setWindyRecenterSignal] = useState(0);
  const [windyLocating, setWindyLocating] = useState(false);
  const windyLastViewRef = useRef(null);

  useEffect(() => {
    mapTypeRef.current = mapType;
  }, [mapType]);

  const handleMapTypeChange = useCallback(
    (nextType) => {
      const prevType = mapTypeRef.current;
      const clean = normalizeMapType(nextType);

      if (clean === "windy") {
        // Snapshot the app's current centre & zoom each time Windy opens.
        // Never persist Windy as startup map type.
        const currentView =
          mapCtrlRef.current?.getView?.() ||
          (livePosition
            ? { lat: livePosition.latitude, lon: livePosition.longitude, zoom: 11 }
            : { lat: 16.5, lon: 80.6, zoom: 7 });
        windyLastViewRef.current = currentView;
        setWindyInitialView(currentView);
        setWindyMarker(Boolean(livePosition));
        setWindyEverOpened(true);
        setMapType("windy");
        return;
      }

      // Leaving Windy: restore exact centre & zoom onto the main Leaflet map.
      const savedView = prevType === "windy" ? windyLastViewRef.current : null;
      setMapType(clean);
      saveMapType(clean);
      mapCtrlRef.current?.setMapType(clean);
      if (savedView) {
        mapCtrlRef.current?.setViewSafe?.(savedView);
      }
    },
    [livePosition]
  );

  const handleWindyLocateMe = useCallback(async () => {
    setWindyLocating(true);
    try {
      const result = await requestUserLocation();
      if (result?.position) {
        const nextView = {
          lat: result.position.latitude,
          lon: result.position.longitude,
          zoom: 11,
        };
        windyLastViewRef.current = nextView;
        setWindyInitialView(nextView);
        setWindyMarker(true);
        setWindyRecenterSignal((n) => n + 1);
        setLivePosition(result.position);
        mapCtrlRef.current?.setUserLocation?.(result.position, { pan: true });
      } else if (livePosition) {
        const fallbackView = {
          lat: livePosition.latitude,
          lon: livePosition.longitude,
          zoom: 11,
        };
        windyLastViewRef.current = fallbackView;
        setWindyInitialView(fallbackView);
        setWindyMarker(true);
        setWindyRecenterSignal((n) => n + 1);
      } else {
        setToast({
          title: "Location unavailable",
          body: result?.message || "Enable GPS permission to center Windy on your location.",
          severity: "warning",
        });
        if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
        toastTimerRef.current = setTimeout(() => setToast(null), 5000);
      }
    } finally {
      setWindyLocating(false);
    }
  }, [livePosition]);

  const searchClient = useMemo(
    () =>
      createPlaceSearchClient({
        geocoderUrl: import.meta.env.VITE_GEOCODER_URL || undefined,
      }),
    []
  );

  const reverseGeocodeClient = useMemo(
    () =>
      createReverseGeocodeClient({
        url: import.meta.env.VITE_REVERSE_GEOCODER_URL || undefined,
      }),
    []
  );

  useEffect(() => {
    return () => {
      searchClient.cancelPending();
      aiAbortRef.current?.abort();
    };
  }, [searchClient]);

  // Reverse geocode the user's current position with caching; show "Location name unavailable" on failure.
  useEffect(() => {
    if (!nearbyPosition) {
      setResolvedLocationName(LOCATION_NAME_UNAVAILABLE);
      return undefined;
    }

    const cached = reverseGeocodeClient.getCachedName(
      nearbyPosition.latitude,
      nearbyPosition.longitude
    );
    if (cached) {
      setResolvedLocationName(cached);
      return undefined;
    }

    if (!isOnline) {
      setResolvedLocationName(LOCATION_NAME_UNAVAILABLE);
      return undefined;
    }

    const controller = new AbortController();
    reverseGeocodeClient
      .reverseGeocode(nearbyPosition.latitude, nearbyPosition.longitude, {
        signal: controller.signal,
      })
      .then((res) => {
        if (controller.signal.aborted || res?.aborted) return;
        setResolvedLocationName(res?.name || LOCATION_NAME_UNAVAILABLE);
      });

    return () => {
      controller.abort();
    };
  }, [nearbyPosition, isOnline, reverseGeocodeClient]);

  useEffect(() => {
    showAlertsRef.current = showAlerts;
  }, [showAlerts]);

  const shelterBundle = useMemo(() => loadShelters(), []);
  const osmSourcePresent = useMemo(
    () => hasOsmShelterSource(shelterBundle.shelters),
    [shelterBundle.shelters]
  );

  // Immediately hydrate shelter location names from persistent reverse-geocode cache (0 ms, offline safe).
  useEffect(() => {
    const initial = {};
    for (const s of shelterBundle.shelters) {
      const key = getShelterKey(s);
      const cached = reverseGeocodeClient.getCachedDetails(s.latitude, s.longitude);
      if (cached) initial[key] = cached;
    }
    if (Object.keys(initial).length > 0) {
      setShelterGeoMap((prev) => ({ ...initial, ...prev }));
    }
  }, [shelterBundle.shelters, reverseGeocodeClient]);

  // Reverse geocode the selected shelter once if village/town is missing and not yet cached.
  useEffect(() => {
    if (!selectedShelter || !isOnline) return undefined;
    const key = getShelterKey(selectedShelter);
    const hasExistingLocality =
      (typeof selectedShelter.village === "string" && selectedShelter.village.trim() !== "") ||
      (typeof selectedShelter.mandal === "string" && selectedShelter.mandal.trim() !== "");
    if (hasExistingLocality) return undefined;
    if (shelterGeoMap[key]) return undefined;

    const cached = reverseGeocodeClient.getCachedDetails(
      selectedShelter.latitude,
      selectedShelter.longitude
    );
    if (cached) {
      setShelterGeoMap((prev) => ({ ...prev, [key]: cached }));
      return undefined;
    }

    const controller = new AbortController();
    reverseGeocodeClient
      .reverseGeocode(selectedShelter.latitude, selectedShelter.longitude, {
        signal: controller.signal,
      })
      .then((res) => {
        if (controller.signal.aborted || res?.aborted || !res?.locality) return;
        setShelterGeoMap((prev) => ({
          ...prev,
          [key]: { name: res.name, locality: res.locality, district: res.district },
        }));
      });
    return () => controller.abort();
  }, [selectedShelter, isOnline, reverseGeocodeClient, shelterGeoMap]);

  // Gently populate missing shelter village/town names while the Shelters list is open (1 req/1.1s).
  useEffect(() => {
    if (!showSheltersPanel || !isOnline) return undefined;
    const missing = shelterBundle.shelters.filter((s) => {
      const fields = formatShelterLocationFields(s, shelterGeoMap[getShelterKey(s)]);
      return !fields.locality && !reverseGeocodeClient.getCachedDetails(s.latitude, s.longitude);
    });
    if (missing.length === 0) return undefined;

    let cancelled = false;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      const next = missing[0];
      const key = getShelterKey(next);
      const res = await reverseGeocodeClient.reverseGeocode(
        next.latitude,
        next.longitude,
        { signal: controller.signal }
      );
      if (cancelled || res?.aborted) return;
      if (res?.name) {
        setShelterGeoMap((prev) => ({
          ...prev,
          [key]: {
            name: res.name,
            locality: res.locality,
            district: res.district,
          },
        }));
      }
    }, 1100);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [showSheltersPanel, isOnline, shelterBundle.shelters, shelterGeoMap, reverseGeocodeClient]);

  // Fetch live weather & hazard tier for a searched place (falls back to "Unconfirmed" if missing).
  useEffect(() => {
    if (!searchedPlace) {
      setSearchedWeather({
        loading: false,
        zoneStatus: "UNAVAILABLE",
        windSpeedKmh: null,
        windGustKmh: null,
        pressureHpa: null,
        precipMm: null,
        elevationM: null,
      });
      return undefined;
    }

    const baseZone = searchedPlace.knownZone || "UNAVAILABLE";
    let initial = {
      loading: isOnline,
      zoneStatus: baseZone,
      windSpeedKmh: null,
      windGustKmh: null,
      pressureHpa: null,
      precipMm: null,
      elevationM: null,
    };

    const points = Array.isArray(hazardState.data?.points)
      ? hazardState.data.points
      : [];
    let closest = null;
    let closestDist = Infinity;
    for (const pt of points) {
      if (typeof pt?.latitude !== "number" || typeof pt?.longitude !== "number") {
        continue;
      }
      const d = haversineKm(
        searchedPlace.latitude,
        searchedPlace.longitude,
        pt.latitude,
        pt.longitude
      );
      if (d < closestDist) {
        closestDist = d;
        closest = pt;
      }
    }
    if (closest && closestDist <= 30 && hazardState.data?.status === "ok") {
      initial = {
        loading: isOnline,
        zoneStatus: closest.zone || baseZone,
        windSpeedKmh: closest.triggeringValues?.windSpeed10m ?? null,
        windGustKmh: closest.triggeringValues?.effectiveGust ?? null,
        pressureHpa: closest.triggeringValues?.effectivePressure ?? null,
        precipMm: closest.triggeringValues?.effectivePrecip ?? null,
        elevationM: closest.triggeringValues?.elevationM ?? null,
      };
    }

    setSearchedWeather(initial);
    if (!isOnline) return undefined;

    const controller = new AbortController();
    const url = new URL("https://api.open-meteo.com/v1/forecast");
    url.searchParams.set("latitude", String(searchedPlace.latitude));
    url.searchParams.set("longitude", String(searchedPlace.longitude));
    url.searchParams.set(
      "current",
      "wind_speed_10m,wind_gusts_10m,precipitation,pressure_msl"
    );
    url.searchParams.set("timezone", "UTC");

    fetch(url.toString(), { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((payload) => {
        if (controller.signal.aborted) return;
        const cur = payload?.current ?? null;
        const elevationM =
          typeof payload?.elevation === "number" && Number.isFinite(payload.elevation)
            ? payload.elevation
            : null;
        if (!cur) {
          setSearchedWeather((prev) => ({
            ...prev,
            loading: false,
            elevationM: elevationM ?? prev.elevationM,
          }));
          return;
        }
        const windSpeedKmh =
          typeof cur.wind_speed_10m === "number" ? cur.wind_speed_10m : null;
        const windGustKmh =
          typeof cur.wind_gusts_10m === "number" ? cur.wind_gusts_10m : null;
        const pressureHpa =
          typeof cur.pressure_msl === "number" ? cur.pressure_msl : null;
        const precipMm =
          typeof cur.precipitation === "number" ? cur.precipitation : null;
        const derivedZone = classifySearchedHazard({
          windGustKmh,
          pressureHpa,
          precipMm,
        });
        setSearchedWeather({
          loading: false,
          zoneStatus: derivedZone !== "UNAVAILABLE" ? derivedZone : initial.zoneStatus,
          windSpeedKmh,
          windGustKmh,
          pressureHpa,
          precipMm,
          elevationM: elevationM ?? initial.elevationM,
        });
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setSearchedWeather((prev) => ({ ...prev, loading: false }));
        }
      });

    return () => controller.abort();
  }, [searchedPlace, isOnline, hazardState.data]);

  // Load real district list from AP census for manual fallback when GPS is unavailable.
  useEffect(() => {
    let active = true;
    fetchRegions()
      .then((res) => {
        if (active && Array.isArray(res?.districts)) {
          setAvailableDistricts(res.districts);
        }
      })
      .catch(() => { });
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
      if (showAccount) {
        setShowAccount(false);
        return true;
      }
      if (showAssistant) {
        setShowAssistant(false);
        return true;
      }
      if (showTelemetry) {
        setShowTelemetry(false);
        return true;
      }
      if (showSearchedPopup) {
        setShowSearchedPopup(false);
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
    searchOpen,
    searchClient,
    showAlerts,
    showSheltersPanel,
    showAccount,
    showAssistant,
    showTelemetry,
    showSearchedPopup,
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

  // Cache-first load for Andhra Pradesh state border so repeat opens render instantly
  // without waiting on Nominatim / a 712 KB download.
  useEffect(() => {
    let active = true;
    loadCachedApBoundary()
      .then((cached) => {
        if (active && cached?.feature) {
          setApBoundary((prev) => prev || cached.feature);
        }
      })
      .catch(() => { });

    fetchApBoundary()
      .then((res) => {
        if (!active || !res?.feature) return;
        setApBoundary(res.feature);
        cacheApBoundary(res.feature, res.fetchedAt).catch(() => { });
      })
      .catch(() => { });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!mapContainerRef.current || mapCtrlRef.current) return;
    const ctrl = createShelterMap(mapContainerRef.current, {
      initialMapType: mapTypeRef.current,
      onMapTypeFallback: (message) => {
        setMapType("standard");
        saveMapType("standard");
        setToast({
          title: "Satellite unavailable",
          body: message || "Switched back to Standard map.",
          severity: "warning",
        });
        if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
        toastTimerRef.current = setTimeout(() => setToast(null), 6000);
      },
    });
    mapCtrlRef.current = ctrl;
    const offPoint = ctrl.onUserPointChange((pt) => {
      setUserPoint(pt);
    });
    const offSearchedPoint = ctrl.onSearchedPointChange((pt) => {
      setSearchedPoint(pt);
    });
    const offClick = ctrl.onMapClick(() => {
      setShowPopup(false);
      setShowTelemetry(false);
      setShowSearchedPopup(false);
    });
    const offUserMarker = ctrl.onUserMarkerClick(() => {
      setShowSheltersPanel(false);
      setShowAssistant(false);
      setShowAccount(false);
      setShowAlerts(false);
      setShowSearchedPopup(false);
      setShowPopup(true);
    });
    const offSearchedMarker = ctrl.onSearchedMarkerClick(() => {
      setShowSheltersPanel(false);
      setShowAssistant(false);
      setShowAccount(false);
      setShowAlerts(false);
      setShowPopup(false);
      setShowTelemetry(false);
      setShowSearchedPopup(true);
    });
    return () => {
      offPoint();
      offSearchedPoint();
      offClick();
      offUserMarker();
      offSearchedMarker();
      ctrl.destroy();
      mapCtrlRef.current = null;
    };
  }, []);

  // Track the selected shelter marker's screen position as the map pans/zooms/resizes.
  useEffect(() => {
    const ctrl = mapCtrlRef.current;
    if (!ctrl || !selectedShelter || !showSelectedShelterCard) {
      setSelectedShelterPoint(null);
      return undefined;
    }
    const updatePoint = () => {
      setSelectedShelterPoint(
        ctrl.getLatLngContainerPoint(
          selectedShelter.latitude,
          selectedShelter.longitude
        )
      );
    };
    updatePoint();
    return ctrl.onMapViewChange(updatePoint);
  }, [selectedShelter, showSelectedShelterCard]);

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

  // Filter ONLY map icons: show shelters in ORANGE/RED/UNKNOWN areas OR within 20 km straight-line,
  // plus always include the currently selected shelter. List, search, and AlertX AI still use all 23.
  const mapShelterFilter = useMemo(
    () =>
      filterMapShelters({
        shelters: shelterBundle.shelters,
        userLocation: effectiveNearbyLocation,
        hazardData: hazardState.data,
        radiusKm: MAP_SHELTER_RADIUS_KM,
        selectedKey: highlightedShelterKey,
        getKey: getShelterKey,
      }),
    [
      shelterBundle.shelters,
      effectiveNearbyLocation,
      hazardState.data,
      highlightedShelterKey,
    ]
  );

  const visibleMapShelters = mapShelterFilter.shelters;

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

  const searchedNearestShelters = useMemo(() => {
    if (!searchedPlace) return [];
    return getSheltersByDistance({
      userLocation: searchedPlace,
      shelters: shelterBundle.shelters,
      hazardData: hazardState.data,
      limit: 1,
    });
  }, [searchedPlace, shelterBundle.shelters, hazardState.data]);

  // Clicking a shelter pin on the map behaves like the Locate button:
  // opens the shelter's anchored details card instead of the All Shelters window.
  const handleShelterMarkerClick = useCallback((shelter) => {
    const key = getShelterKey(shelter);
    setSelectedShelter(shelter);
    setHighlightedShelterKey(key);
    setShowSheltersPanel(false);
    setShowPopup(false);
    setShowTelemetry(false);
    setShowSearchedPopup(false);
    setShowAssistant(false);
    setShowAlerts(false);
    setSearchOpen(false);
    setShowSelectedShelterCard(true);
    setShowAccount(false);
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
        setRouteBarVisible(true);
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

  const handleLocateShelter = useCallback((shelter, explicitKey = null) => {
    if (!shelter) return;
    const key = explicitKey ?? getShelterKey(shelter);
    setSelectedShelter(shelter);
    setHighlightedShelterKey(key);
    setShowSheltersPanel(false);
    setShowPopup(false);
    setShowTelemetry(false);
    setShowSearchedPopup(false);
    setShowSelectedShelterCard(true);
    setShowAccount(false);
    mapCtrlRef.current?.focusShelter(shelter);
  }, []);

  const handleSelectShelterFromWindow = useCallback(
    (shelter, explicitKey = null) => {
      if (!shelter) return;
      const key = explicitKey ?? getShelterKey(shelter);
      setSelectedShelter(shelter);
      setHighlightedShelterKey(key);
      // Close all windows so only the route line and top route notification (with close X) appear.
      setShowSelectedShelterCard(false);
      setShowSheltersPanel(false);
      setShowPopup(false);
      setShowTelemetry(false);
      setShowSearchedPopup(false);
      setShowAssistant(false);
      setShowAlerts(false);
      setSearchOpen(false);
      void handleSelectShelter(shelter);
    },
    [handleSelectShelter]
  );

  const handleCloseRoute = useCallback(() => {
    routeRequestIdRef.current += 1;
    setRouteLoading(false);
    setRouteNotice(null);
    setRouteInfo(null);
    setRouteBarVisible(false);
    setShowSelectedShelterCard(false);
    mapCtrlRef.current?.setRoute(null);
  }, []);

  // Tapping the nearest shelter in "You are here" or "Located here" moves to the shelter
  // and opens its information window WITHOUT drawing a route.
  const handleSelectNearestFromMainPanel = useCallback((shelter, explicitKey = null) => {
    if (!shelter) return;
    const key = explicitKey ?? getShelterKey(shelter);
    setSelectedShelter(shelter);
    setHighlightedShelterKey(key);
    setShowPopup(false);
    setShowTelemetry(false);
    setShowSearchedPopup(false);
    setShowSelectedShelterCard(true);
    setShowAccount(false);
    mapCtrlRef.current?.focusShelter(shelter);
  }, []);

  // Keep state border, hazard clipping, and shelter markers in separate effects so
  // GPS ticks or shelter taps never re-run heavy Turf.js clipping or redraw the 712 KB border.
  useEffect(() => {
    const ctrl = mapCtrlRef.current;
    if (!ctrl) return;
    ctrl.setStateBoundary(apBoundary);
  }, [apBoundary]);

  useEffect(() => {
    const ctrl = mapCtrlRef.current;
    if (!ctrl) return;
    ctrl.setHazardZones(hazardState.data, { boundaryFeature: apBoundary });
  }, [hazardState.data, apBoundary]);

  useEffect(() => {
    const ctrl = mapCtrlRef.current;
    if (!ctrl) return;
    ctrl.setUserRadiusCircle(effectiveNearbyLocation, {
      visible: Boolean(effectiveNearbyLocation),
      radiusKm: MAP_SHELTER_RADIUS_KM,
    });
    ctrl.setShelters(visibleMapShelters, {
      onShelterClick: handleShelterMarkerClick,
      highlightedKey: highlightedShelterKey,
    });
  }, [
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
    try {
      ctrl.fitToContent();
    } catch (err) {
      console.error("[MapPage] fitToContent error:", err);
      setMapRuntimeError(true);
    }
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
    setSearchOpen(false);
    if (item.type === "district" && item.feature?.geometry) {
      mapCtrlRef.current?.focusGeometry(item.feature.geometry);
      const center = getGeometryCenter(item.feature.geometry);
      if (center) {
        const place = {
          name: item.title || "Searched district",
          latitude: center.latitude,
          longitude: center.longitude,
          knownZone: item.feature?.properties?.zone || "UNAVAILABLE",
        };
        setSearchedPlace(place);
        mapCtrlRef.current?.setSearchedLocation(place, { pan: false });
        setShowPopup(false);
        setShowTelemetry(false);
        setShowSheltersPanel(false);
        setShowAssistant(false);
        setShowAlerts(false);
        setShowSearchedPopup(true);
      }
    } else if (item.type === "shelter" && item.shelter) {
      setShowSearchedPopup(false);
      handleShelterMarkerClick(item.shelter);
    } else if (
      item.type === "place" &&
      typeof item.latitude === "number" &&
      typeof item.longitude === "number"
    ) {
      const place = {
        name: item.title || "Searched location",
        latitude: item.latitude,
        longitude: item.longitude,
        knownZone: "UNAVAILABLE",
      };
      setSearchedPlace(place);
      mapCtrlRef.current?.setSearchedLocation(place, { pan: true, zoom: 13 });
      setShowPopup(false);
      setShowTelemetry(false);
      setShowSheltersPanel(false);
      setShowAssistant(false);
      setShowAccount(false);
      setShowAlerts(false);
      setShowSearchedPopup(true);
    }
  }

  function handleLocationButtonClick() {
    // Requirement 6: Tapping "My location" clears all route lines and the route bar.
    handleCloseRoute();
    setShowSearchedPopup(false);
    if (livePosition && mapCtrlRef.current) {
      mapCtrlRef.current.setUserLocation(livePosition, { pan: true });
      setShowSheltersPanel(false);
      setShowAssistant(false);
      setShowAccount(false);
      setShowAlerts(false);
      setShowTelemetry(false);
      setShowPopup(true);
    } else {
      onChangeLocation?.();
    }
  }

  const aiLastShelterIdRef = useRef(null);
  const aiLastPlaceRef = useRef(null);
  const aiPendingPlaceQueryRef = useRef(null);
  const [aiMenuSignal, setAiMenuSignal] = useState(0);
  const [aiHistorySignal, setAiHistorySignal] = useState(0);

  useEffect(() => {
    aiMessagesRef.current = aiMessages;
  }, [aiMessages]);

  useEffect(() => {
    aiExcludedIdsRef.current = aiExcludedIds;
  }, [aiExcludedIds]);

  // Open the "Set new password" screen automatically on Supabase password recovery redirect.
  useEffect(() => {
    if (recoveryMode) {
      setShowPopup(false);
      setShowTelemetry(false);
      setShowSheltersPanel(false);
      setShowAssistant(false);
      setShowAlerts(false);
      setSearchOpen(false);
      setAccountMode("reset");
      setShowAccount(true);
    }
  }, [recoveryMode]);

  // Open the Login screen with a clear message if returning from a failed Google sign-in.
  useEffect(() => {
    if (authError) {
      setShowPopup(false);
      setShowTelemetry(false);
      setShowSheltersPanel(false);
      setShowAssistant(false);
      setShowAlerts(false);
      setSearchOpen(false);
      setAccountMode("login");
      setShowAccount(true);
    }
  }, [authError]);

  // Guest init: purge legacy localStorage chats and load ONLY same-visit draft from sessionStorage.
  useEffect(() => {
    purgeLegacyLocalChatStorage();
    const guestDraft = loadGuestDraft();
    if (guestDraft) {
      const next = { [NEW_CHAT_DRAFT_KEY]: guestDraft };
      aiDraftsRef.current = next;
      setAiDraftsByChat(next);
    }
  }, []);

  // React to optional login / logout transitions without ever auto-uploading guest chats.
  useEffect(() => {
    const prevId = prevAuthUserIdRef.current;
    const nextId = authUser?.id || null;
    if (prevId === nextId) return;
    prevAuthUserIdRef.current = nextId;

    if (nextId) {
      // Transition: guest -> logged-in user
      if (!prevId && aiMessagesRef.current.length > 0) {
        guestSnapshotRef.current = {
          messages: [...aiMessagesRef.current],
          excludedShelterIds: [...aiExcludedIdsRef.current],
          lastShelterId: aiLastShelterIdRef.current,
          flowState: aiFlowStateRef.current,
        };
        setGuestSavePrompt(true);
      } else {
        guestSnapshotRef.current = null;
        setGuestSavePrompt(false);
      }
      if (accountMode === "login" || accountMode === "register" || accountMode === "forgot") {
        setShowAccount(false);
      }

      fetchCloudChats(nextId)
        .then((chats) => {
          if (prevAuthUserIdRef.current !== nextId) return;
          aiSavedChatsRef.current = chats;
          setAiSavedChats(chats);
          setAiStorageError(null);
        })
        .catch((err) => {
          if (prevAuthUserIdRef.current !== nextId) return;
          setAiStorageError(err instanceof Error ? err.message : "Could not load chat history.");
        });
    } else {
      // Transition: logged-in -> guest (wipe all user data from screen & device)
      aiAbortRef.current?.abort();
      aiRequestIdRef.current += 1;
      aiSavedChatsRef.current = [];
      setAiSavedChats([]);
      aiActiveChatIdRef.current = NEW_CHAT_DRAFT_KEY;
      setAiActiveChatId(NEW_CHAT_DRAFT_KEY);
      aiDraftsRef.current = {};
      setAiDraftsByChat({});
      setAiMessages([]);
      setAiExcludedIds([]);
      aiLastShelterIdRef.current = null;
      aiFlowStateRef.current = null;
      setAiLiveSteps([]);
      setAiLoading(false);
      setAiError(null);
      setAiStorageError(null);
      setGuestSavePrompt(false);
      guestSnapshotRef.current = null;
      clearGuestSessionStorage();
      purgeLegacyLocalChatStorage();
    }
  }, [authUser?.id, accountMode]);

  const handleAiDraftChange = useCallback(
    (nextText) => {
      const key = aiActiveChatIdRef.current || NEW_CHAT_DRAFT_KEY;
      const next = { ...aiDraftsRef.current };
      if (typeof nextText === "string" && nextText.length > 0) {
        next[key] = nextText;
      } else {
        delete next[key];
      }
      aiDraftsRef.current = next;
      setAiDraftsByChat(next);

      if (!authUser?.id) {
        const res = saveGuestDraft(nextText);
        if (!res.ok) {
          setAiStorageError(res.error);
        }
      }
    },
    [authUser?.id]
  );

  const handleAiSelectChat = useCallback((chatId) => {
    const target = aiSavedChatsRef.current.find((c) => c.id === chatId);
    if (!target) return;
    aiAbortRef.current?.abort();
    aiRequestIdRef.current += 1;
    aiActiveChatIdRef.current = target.id;
    setAiActiveChatId(target.id);
    setAiMessages(target.messages || []);
    setAiExcludedIds(target.excludedShelterIds || []);
    aiLastShelterIdRef.current = target.lastShelterId || null;
    aiLastPlaceRef.current = target.flowState?.lastPlace || null;
    aiPendingPlaceQueryRef.current = null;
    aiFlowStateRef.current = target.flowState || null;
    setAiLiveSteps([]);
    setAiLoading(false);
    setAiError(null);
    setGuestSavePrompt(false);
  }, []);

  const handleAiNewChat = useCallback(() => {
    aiAbortRef.current?.abort();
    aiRequestIdRef.current += 1;
    aiActiveChatIdRef.current = NEW_CHAT_DRAFT_KEY;
    setAiActiveChatId(NEW_CHAT_DRAFT_KEY);
    setAiMessages([]);
    setAiExcludedIds([]);
    aiLastShelterIdRef.current = null;
    aiLastPlaceRef.current = null;
    aiPendingPlaceQueryRef.current = null;
    aiFlowStateRef.current = null;
    setAiLiveSteps([]);
    setAiLoading(false);
    setAiError(null);
    setGuestSavePrompt(false);
  }, []);

  const handleAiRenameChat = useCallback(
    async (chatId, newTitle) => {
      const clean = String(newTitle || "").replace(/\s+/g, " ").trim();
      if (!clean) return;
      const next = renameChatInList(aiSavedChatsRef.current, chatId, clean);
      aiSavedChatsRef.current = next;
      setAiSavedChats(next);
      if (!authUser?.id) return;
      try {
        await updateCloudChat(authUser.id, chatId, {
          title: clean,
          titleEdited: true,
        });
      } catch (err) {
        setAiStorageError(err instanceof Error ? err.message : "Could not rename chat.");
      }
    },
    [authUser?.id]
  );

  const handleAiDeleteChat = useCallback(
    async (chatId) => {
      const next = removeChatFromList(aiSavedChatsRef.current, chatId);
      aiSavedChatsRef.current = next;
      setAiSavedChats(next);
      const nextDrafts = { ...aiDraftsRef.current };
      delete nextDrafts[chatId];
      aiDraftsRef.current = nextDrafts;
      setAiDraftsByChat(nextDrafts);

      if (aiActiveChatIdRef.current === chatId) {
        if (next.length > 0) {
          handleAiSelectChat(next[0].id);
        } else {
          handleAiNewChat();
        }
      }

      if (!authUser?.id) return;
      try {
        await deleteCloudChat(authUser.id, chatId);
      } catch (err) {
        setAiStorageError(err instanceof Error ? err.message : "Could not delete chat.");
      }
    },
    [authUser?.id, handleAiSelectChat, handleAiNewChat]
  );

  const handleSaveGuestChat = useCallback(async () => {
    const snap = guestSnapshotRef.current;
    if (!authUser?.id || !snap || !snap.messages?.length) {
      setGuestSavePrompt(false);
      return;
    }
    try {
      const saved = await uploadGuestChatToCloud(authUser.id, snap);
      const next = [saved, ...aiSavedChatsRef.current];
      aiSavedChatsRef.current = next;
      setAiSavedChats(next);
      aiActiveChatIdRef.current = saved.id;
      setAiActiveChatId(saved.id);
      setAiMessages(saved.messages);
      guestSnapshotRef.current = null;
      setGuestSavePrompt(false);
      clearGuestSessionStorage();
      setAiStorageError(null);
    } catch (err) {
      setAiStorageError(
        err instanceof Error ? err.message : "Could not save your guest chat to your account."
      );
    }
  }, [authUser?.id]);

  const handleDiscardGuestChat = useCallback(() => {
    guestSnapshotRef.current = null;
    setGuestSavePrompt(false);
    clearGuestSessionStorage();
    handleAiNewChat();
  }, [handleAiNewChat]);

  const ensureActiveChatId = useCallback(() => {
    const current = aiActiveChatIdRef.current;
    if (current && current !== NEW_CHAT_DRAFT_KEY) {
      return current;
    }
    const newId = createChatId();
    const existingDraft = aiDraftsRef.current[NEW_CHAT_DRAFT_KEY];
    if (typeof existingDraft === "string" && existingDraft.length > 0) {
      const nextDrafts = { ...aiDraftsRef.current, [newId]: existingDraft };
      delete nextDrafts[NEW_CHAT_DRAFT_KEY];
      aiDraftsRef.current = nextDrafts;
      setAiDraftsByChat(nextDrafts);
    }
    aiActiveChatIdRef.current = newId;
    setAiActiveChatId(newId);
    return newId;
  }, []);

  const cloudChatMapRef = useRef(new Map());
  const cloudMsgMapRef = useRef(new Map());

  const appendAndSaveAiTurn = useCallback(
    ({
      chatId,
      messagesToAppend = [],
      replaceMessageId = null,
      replacementMessage = null,
      excludedShelterIds,
      lastShelterId,
      flowState,
    }) => {
      // Guest mode: keep active chat ONLY in memory (zero DB or localStorage writes).
      if (!authUser?.id) {
        setAiMessages((prev) => {
          let next = [...prev];
          if (replaceMessageId && replacementMessage) {
            const idx = next.findIndex((m) => m.id === replaceMessageId);
            if (idx >= 0) next[idx] = replacementMessage;
            else next.push(replacementMessage);
          }
          if (messagesToAppend.length > 0) {
            next = [...next, ...messagesToAppend];
          }
          return next;
        });
        if (flowState !== undefined) {
          aiFlowStateRef.current = flowState;
        }
        return;
      }

      // Logged-in mode: update UI optimistically and auto-save to Supabase (RLS scoped).
      const nextChats = upsertChatMessages(aiSavedChatsRef.current, {
        chatId,
        messagesToAppend,
        replaceMessageId,
        replacementMessage,
        excludedShelterIds,
        lastShelterId,
        flowState,
      });
      aiSavedChatsRef.current = nextChats;
      setAiSavedChats(nextChats);
      const updated = nextChats.find((c) => c.id === chatId);
      if (updated && aiActiveChatIdRef.current === chatId) {
        setAiMessages(updated.messages);
      }
      if (flowState !== undefined) {
        aiFlowStateRef.current = flowState;
      }

      const userId = authUser.id;
      void (async () => {
        try {
          const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
            chatId
          );
          let cloudChatId = isUuid ? chatId : cloudChatMapRef.current.get(chatId) || null;
          if (!cloudChatId) {
            const created = await createCloudChat(userId, {
              title: updated?.title || "New chat",
              titleEdited: Boolean(updated?.titleEdited),
              excludedShelterIds: updated?.excludedShelterIds || [],
              lastShelterId: updated?.lastShelterId || null,
              flowState: updated?.flowState || null,
            });
            cloudChatId = created.id;
            cloudChatMapRef.current.set(chatId, cloudChatId);
            // Swap local temp chat ID to canonical cloud UUID.
            const swapped = aiSavedChatsRef.current.map((c) =>
              c.id === chatId ? { ...c, id: cloudChatId } : c
            );
            aiSavedChatsRef.current = swapped;
            setAiSavedChats(swapped);
            if (aiActiveChatIdRef.current === chatId) {
              aiActiveChatIdRef.current = cloudChatId;
              setAiActiveChatId(cloudChatId);
            }
          } else {
            await updateCloudChat(userId, cloudChatId, {
              title: updated?.title,
              titleEdited: updated?.titleEdited,
              excludedShelterIds: updated?.excludedShelterIds,
              lastShelterId: updated?.lastShelterId,
              flowState: updated?.flowState,
            });
          }

          if (replaceMessageId && replacementMessage) {
            const mappedMsgId =
              cloudMsgMapRef.current.get(replaceMessageId) ||
              (/^[0-9a-f-]{36}$/i.test(replaceMessageId) ? replaceMessageId : null);
            if (mappedMsgId) {
              await updateCloudMessage(userId, mappedMsgId, replacementMessage);
            }
          }

          if (messagesToAppend.length > 0) {
            const inserted = await insertCloudMessages(userId, cloudChatId, messagesToAppend);
            inserted.forEach((row, idx) => {
              const localId = messagesToAppend[idx]?.id;
              if (localId) cloudMsgMapRef.current.set(localId, row.id);
            });
          }
          setAiStorageError(null);
        } catch (err) {
          setAiStorageError(
            err instanceof Error ? err.message : "Could not sync chat to your account."
          );
        }
      })();
    },
    [authUser?.id]
  );

  function handleAssistantButtonClick() {
    setShowPopup(false);
    setShowTelemetry(false);
    setShowSheltersPanel(false);
    setShowAccount(false);
    setShowAlerts(false);
    setSearchOpen(false);
    setShowAssistant((prev) => !prev);
  }

  function handleOpenLoginPanel() {
    setShowPopup(false);
    setShowTelemetry(false);
    setShowSheltersPanel(false);
    setShowAssistant(false);
    setShowAlerts(false);
    setSearchOpen(false);
    setAccountMode(authUser ? "profile" : "login");
    setShowAccount(true);
  }

  function handleOpenProfilePanel() {
    setShowPopup(false);
    setShowTelemetry(false);
    setShowSheltersPanel(false);
    setShowAssistant(false);
    setShowAlerts(false);
    setSearchOpen(false);
    setAccountMode("profile");
    setShowAccount(true);
  }

  async function handleLogoutAction() {
    await onSignOut?.();
    setShowAccount(false);
    setAccountMode("login");
  }

  function handleSheltersButtonClick() {
    setShowPopup(false);
    setShowTelemetry(false);
    setShowAssistant(false);
    setShowAccount(false);
    setShowAlerts(false);
    setSearchOpen(false);
    setShowSheltersPanel((prev) => !prev);
  }

  const handleSendAssistantMessage = useCallback(
    async (text, { command = null, explicitPlace = null } = {}) => {
      const chatId = ensureActiveChatId();
      const rawText = String(text ?? "");
      const normalized = rawText
        .slice(0, WIRE_MESSAGE_LIMIT)
        .replace(/[\u2018\u2019]/g, "'")
        .replace(/[^a-zA-Z0-9'\s.]/g, " ");
      const isEmergency = command === "emergency" || EMERGENCY_TEXT_PATTERN.test(normalized);
      const needsAmbulance = MEDICAL_TEXT_PATTERN.test(normalized);
      const isRouteThere = /\broute\s+there\b/i.test(rawText);
      let userPosition = explicitPlace
        ? { latitude: explicitPlace.latitude, longitude: explicitPlace.longitude }
        : livePosition || effectiveNearbyLocation || null;
      let geocodedPlace = explicitPlace || null;

      // If the user is answering the "Share my location" landmark prompt (and not in an emergency),
      // capture their landmark directly in the step-by-step flow.
      if (
        !command &&
        !isEmergency &&
        aiFlowStateRef.current?.flow === "share_location" &&
        aiFlowStateRef.current?.step === "ask_landmark" &&
        rawText.trim() !== ""
      ) {
        const userMsg = { id: `u-${Date.now()}`, role: "user", text: rawText };
        const step = buildShareLocationFromLandmark(rawText, {
          canNativeShare: typeof navigator !== "undefined" && typeof navigator.share === "function",
        });
        const assistantMsg = {
          id: `a-${Date.now() + 1}`,
          role: "assistant",
          text: step.message.text,
          actions: step.message.actions,
          quickReplies: step.message.quickReplies,
          progressSteps: [],
        };
        appendAndSaveAiTurn({
          chatId,
          messagesToAppend: [userMsg, assistantMsg],
          flowState: step.flowState,
        });
        return;
      }

      aiAbortRef.current?.abort();
      const controller = new AbortController();
      aiAbortRef.current = controller;
      const requestId = aiRequestIdRef.current + 1;
      aiRequestIdRef.current = requestId;

      const emergencyMsgId = isEmergency ? `em-${Date.now()}` : null;
      const emergencyActions = isEmergency
        ? [
            {
              type: "confirm_dial",
              number: EMERGENCY_NUMBER,
              label: "Call 112",
              confirmText:
                "Open your phone dialer for 112? This app does not place calls automatically.",
              confirmLabel: "Open dialer (112)",
              requiresConfirmation: true,
            },
            ...(needsAmbulance
              ? [
                  {
                    type: "confirm_dial",
                    number: AMBULANCE_NUMBER,
                    label: "Call 108",
                    confirmText:
                      "Open your phone dialer for 108 (ambulance)? This app does not place calls automatically.",
                    confirmLabel: "Open dialer (108)",
                    requiresConfirmation: true,
                  },
                ]
              : []),
            {
              type: "confirm_share",
              label: "Share location",
              confirmText:
                "Ask for your location to prepare a message? Nothing is sent until you choose an app.",
              confirmLabel: "Continue",
              requiresConfirmation: true,
            },
          ]
        : [];

      const userMsg = { id: `u-${Date.now()}`, role: "user", text: rawText };
      const initialMessages = [userMsg];
      if (isEmergency) {
        initialMessages.push({
          id: emergencyMsgId,
          role: "assistant",
          text: `${needsAmbulance ? "Call 112 now. For an ambulance, call 108." : "Call 112 now."}\n• Tap below to open your phone dialer. This app does not place calls automatically.\n• Move to higher ground or a safe spot if you can.\n• Share your town or GPS when online to look for nearby real OpenStreetMap shelters.`,
          warnings: [
            needsAmbulance
              ? "Medical emergency detected: call 112 now, and 108 for an ambulance."
              : "Emergency detected: call 112 immediately for rescue assistance.",
          ],
          actions: emergencyActions,
          progressSteps: [],
        });
      }

      appendAndSaveAiTurn({
        chatId,
        messagesToAppend: initialMessages,
      });
      setAiLiveSteps([]);
      setAiError(null);

      // Requirement: "Emergency help" shows "Call 112 now" + dialer button immediately, even offline.
      if (isEmergency && (!isOnline || !userPosition)) {
        setAiLoading(false);
        return;
      }

      setAiLoading(true);

      // Submit-only Nominatim lookup for towns and addresses (never on keystroke).
      if (!explicitPlace && !command && !isEmergency && !isRouteThere && isOnline) {
        const placeQuery = extractSubmitPlaceQuery(rawText, {
          knownDistrictNames: availableDistricts,
        });
        if (placeQuery) {
          try {
            const lookup = await searchClient.searchPlaces(placeQuery, {
              countryCodes: "in",
              limit: 4,
            });
            if (aiRequestIdRef.current !== requestId) return;
            if (Array.isArray(lookup?.results) && lookup.results.length > 1) {
              aiPendingPlaceQueryRef.current = rawText;
              const choiceReplies = lookup.results.slice(0, 4).map((item, idx) => ({
                id: `pick_place_${idx}`,
                label: item.subtitle ? `${item.title} (${item.subtitle.split(",")[0]})` : item.title,
                tone: "location",
                place: {
                  name: item.subtitle ? `${item.title}, ${item.subtitle}` : item.title,
                  latitude: item.latitude,
                  longitude: item.longitude,
                },
              }));
              appendAndSaveAiTurn({
                chatId,
                messagesToAppend: [
                  {
                    id: `a-${Date.now()}`,
                    role: "assistant",
                    text: `Multiple places matched "${placeQuery}". Which one do you mean?`,
                    quickReplies: choiceReplies,
                    progressSteps: [],
                  },
                ],
              });
              setAiLoading(false);
              return;
            }
            if (Array.isArray(lookup?.results) && lookup.results.length === 1) {
              const single = lookup.results[0];
              geocodedPlace = {
                name: single.subtitle ? `${single.title}, ${single.subtitle}` : single.title,
                latitude: single.latitude,
                longitude: single.longitude,
              };
              userPosition = { latitude: single.latitude, longitude: single.longitude };
              aiLastPlaceRef.current = geocodedPlace;
            }
          } catch {
            // Fall through cleanly to backend parser without blocking chat.
          }
        }
      } else if (geocodedPlace) {
        aiLastPlaceRef.current = geocodedPlace;
      }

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
          message: rawText.slice(0, WIRE_MESSAGE_LIMIT),
          command,
          position: userPosition,
          excludedShelterIds: aiExcludedIds,
          lastShelterId: aiLastShelterIdRef.current,
          lastPlace: aiLastPlaceRef.current,
          signal: controller.signal,
          onStep: upsertStep,
        });
        if (aiRequestIdRef.current !== requestId) return;

        // Remember geocoded place or district place for follow-ups like "route there".
        if (geocodedPlace) {
          aiLastPlaceRef.current = geocodedPlace;
        }
        const enrichedRes = geocodedPlace ? { ...res, geocodedPlace } : res;

        const { buttons: replyActions, sampleNotice } = buildReplyActionButtons(enrichedRes, {
          userPosition: livePosition || userPosition,
          lastPlace: aiLastPlaceRef.current,
          isAuthenticated: Boolean(authUser),
          needsAmbulance,
        });

        const assistantMsg = {
          id: emergencyMsgId || `a-${Date.now()}`,
          role: "assistant",
          text: res.reply || (isEmergency ? "Call 112 now." : "No response received."),
          progressSteps: Array.isArray(res.progressSteps) ? res.progressSteps : [],
          warnings: Array.isArray(res.warnings) ? res.warnings : [],
          actions: replyActions,
          sampleNotice,
        };

        let nextExcluded = aiExcludedIds;
        let nextLastShelterId = aiLastShelterIdRef.current;

        if (res.chosenShelter?.id) {
          nextLastShelterId = res.chosenShelter.id;
          nextExcluded = aiExcludedIds.includes(res.chosenShelter.id)
            ? aiExcludedIds
            : [...aiExcludedIds, res.chosenShelter.id];
        }

        appendAndSaveAiTurn({
          chatId,
          replaceMessageId: emergencyMsgId || null,
          replacementMessage: emergencyMsgId ? assistantMsg : null,
          messagesToAppend: emergencyMsgId ? [] : [assistantMsg],
          excludedShelterIds: nextExcluded,
          lastShelterId: nextLastShelterId,
          flowState: {
            ...(aiFlowStateRef.current || {}),
            lastPlace: aiLastPlaceRef.current,
          },
        });

        if (res.showMenu) {
          setAiMenuSignal((prev) => prev + 1);
        }

        // Phase 3: Automatically apply explicit map-type switch actions (Windy uses URL params only).
        if (res.intent === "switch_map_type" && Array.isArray(res.proposedActions)) {
          const switchAct = res.proposedActions.find((a) => a.id === "switch_map_type");
          if (switchAct) {
            executeAssistantAction(switchAct, {
              onSwitchMapType: (params) => {
                if (params.mapType === "windy") {
                  const nextView =
                    typeof params.lat === "number" && typeof params.lon === "number"
                      ? { lat: params.lat, lon: params.lon, zoom: params.zoom || 8 }
                      : mapCtrlRef.current?.getView?.() || windyInitialView;
                  windyLastViewRef.current = nextView;
                  setWindyInitialView(nextView);
                  setWindyOverlay(
                    params.overlay && ALLOWED_WINDY_OVERLAYS.includes(params.overlay)
                      ? params.overlay
                      : "wind"
                  );
                  if (typeof params.marker === "boolean") {
                    setWindyMarker(params.marker);
                  }
                  setWindyRecenterSignal((n) => n + 1);
                  setWindyEverOpened(true);
                  setMapType("windy");
                  setShowAssistant(false);
                } else {
                  handleMapTypeChange(params.mapType);
                }
              },
            });
          }
        }

        // Phase 4: Replace route & highlight chosen shelter on the map.
        if (res.route && Array.isArray(res.route.geometry) && res.route.geometry.length >= 2) {
          routeRequestIdRef.current += 1;
          setRouteLoading(false);
          setRouteNotice(null);
          setRouteInfo(res.route);
          setRouteBarVisible(true);
          mapCtrlRef.current?.setRoute(res.route);
        } else if (
          res.intent === "find_shelter" ||
          res.intent === "another_shelter" ||
          res.intent === "show_route"
        ) {
          setRouteInfo(null);
          setRouteBarVisible(false);
          mapCtrlRef.current?.setRoute(null);
        }

        if (res.chosenShelter) {
          const key = getShelterKey(res.chosenShelter);
          setSelectedShelter(res.chosenShelter);
          setHighlightedShelterKey(key);
          if (res.chosenShelter.id) {
            aiLastShelterIdRef.current = res.chosenShelter.id;
          }
          if (!res.route) {
            mapCtrlRef.current?.focusShelter(res.chosenShelter);
          }
          if (res.chosenShelter.id) {
            setAiExcludedIds(nextExcluded);
          }
        }
      } catch (err) {
        if (err?.name === "AbortError" || aiRequestIdRef.current !== requestId) {
          return;
        }
        // Keep the instant "Call 112 now" + dialer button visible on network errors during emergencies.
        if (isEmergency) {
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
    [
      livePosition,
      effectiveNearbyLocation,
      aiExcludedIds,
      isOnline,
      ensureActiveChatId,
      appendAndSaveAiTurn,
      availableDistricts,
      searchClient,
      authUser,
      handleMapTypeChange,
      windyInitialView,
    ]
  );

  const handleAiQuickReply = useCallback(
    async (reply) => {
      if (!reply?.id) return;
      const chatId = ensureActiveChatId();
      const now = Date.now();
      const userMsg = { id: `u-${now}`, role: "user", text: reply.label };
      const canNativeShare =
        typeof navigator !== "undefined" && typeof navigator.share === "function";

      if (reply.place && typeof reply.place.latitude === "number" && typeof reply.place.longitude === "number") {
        aiLastPlaceRef.current = reply.place;
        const pending = aiPendingPlaceQueryRef.current || reply.label;
        aiPendingPlaceQueryRef.current = null;
        mapCtrlRef.current?.map?.setView?.([reply.place.latitude, reply.place.longitude], 12);
        void handleSendAssistantMessage(pending, { explicitPlace: reply.place });
        return;
      }

      if (reply.id === "find_shelter") {
        void handleSendAssistantMessage("Find nearest shelter", {
          command: "find_shelter",
        });
        return;
      }

      if (
        reply.id === "call_emergency" ||
        reply.id === "safe_yes" ||
        reply.id === "safe_no" ||
        reply.id === "em_done"
      ) {
        const stepId =
          reply.id === "call_emergency" ? "show_dialer" : reply.id;
        const step = buildCallEmergencyStep(stepId);
        appendAndSaveAiTurn({
          chatId,
          messagesToAppend: [
            userMsg,
            {
              id: `a-${now + 1}`,
              role: "assistant",
              text: step.message.text,
              actions: step.message.actions,
              quickReplies: step.message.quickReplies,
              progressSteps: [],
            },
          ],
          flowState: step.flowState,
        });
        return;
      }

      if (reply.id === "share_location" || reply.id === "loc_retry") {
        const step = buildShareLocationAskPermission();
        appendAndSaveAiTurn({
          chatId,
          messagesToAppend: [
            userMsg,
            {
              id: `a-${now + 1}`,
              role: "assistant",
              text: step.message.text,
              actions: step.message.actions,
              quickReplies: step.message.quickReplies,
              progressSteps: [],
            },
          ],
          flowState: step.flowState,
        });
        return;
      }

      if (reply.id === "loc_deny") {
        const step = buildShareLocationDenied("Okay, I will not use GPS.");
        appendAndSaveAiTurn({
          chatId,
          messagesToAppend: [
            userMsg,
            {
              id: `a-${now + 1}`,
              role: "assistant",
              text: step.message.text,
              actions: step.message.actions,
              quickReplies: step.message.quickReplies,
              progressSteps: [],
            },
          ],
          flowState: step.flowState,
        });
        return;
      }

      if (reply.id === "loc_allow") {
        appendAndSaveAiTurn({
          chatId,
          messagesToAppend: [userMsg],
          flowState: { flow: "share_location", step: "fetching" },
        });
        setAiLoading(true);
        const result = await requestUserLocation();
        setAiLoading(false);
        if (result.ok && result.position) {
          setLivePosition(result.position);
          const step = buildShareLocationReady(result.position, {
            canNativeShare,
          });
          appendAndSaveAiTurn({
            chatId,
            messagesToAppend: [
              {
                id: `a-${Date.now()}`,
                role: "assistant",
                text: step.message.text,
                actions: step.message.actions,
                quickReplies: step.message.quickReplies,
                progressSteps: [],
              },
            ],
            flowState: step.flowState,
          });
        } else {
          const reason =
            result.errorCode === "PERMISSION_DENIED"
              ? "Location permission was denied."
              : result.message || "Could not get your location.";
          const step = buildShareLocationDenied(reason);
          appendAndSaveAiTurn({
            chatId,
            messagesToAppend: [
              {
                id: `a-${Date.now()}`,
                role: "assistant",
                text: step.message.text,
                actions: step.message.actions,
                quickReplies: step.message.quickReplies,
                progressSteps: [],
              },
            ],
            flowState: step.flowState,
          });
        }
        return;
      }

      if (reply.id === "loc_done") {
        const step = buildShareLocationDone();
        appendAndSaveAiTurn({
          chatId,
          messagesToAppend: [
            userMsg,
            {
              id: `a-${now + 1}`,
              role: "assistant",
              text: step.message.text,
              actions: step.message.actions,
              quickReplies: step.message.quickReplies,
              progressSteps: [],
            },
          ],
          flowState: step.flowState,
        });
      }
    },
    [ensureActiveChatId, appendAndSaveAiTurn, handleSendAssistantMessage]
  );

  const handleAiActionClick = useCallback(
    (actionItem) => {
      if (!actionItem) return;

      if (actionItem.type === "confirm_share") {
        void handleAiQuickReply({ id: "share_location", label: "Share my location" });
        return;
      }

      if (actionItem.type === "locate" && actionItem.target) {
        setShowAssistant(false);
        if (actionItem.target.shelter) {
          handleLocateShelter(actionItem.target.shelter, getShelterKey(actionItem.target.shelter));
        } else if (
          typeof actionItem.target.latitude === "number" &&
          typeof actionItem.target.longitude === "number"
        ) {
          setSearchedPlace({
            name: actionItem.target.name || "Located place",
            latitude: actionItem.target.latitude,
            longitude: actionItem.target.longitude,
          });
          setShowSearchedPopup(true);
          mapCtrlRef.current?.map?.setView?.(
            [actionItem.target.latitude, actionItem.target.longitude],
            12
          );
        } else if (actionItem.target.district) {
          const refLoc = getDistrictReferenceLocation(hazardState.data, actionItem.target.district);
          if (refLoc) {
            mapCtrlRef.current?.map?.setView?.([refLoc.latitude, refLoc.longitude], 10);
          }
        }
        return;
      }

      if (actionItem.type === "route" && actionItem.shelter) {
        setShowAssistant(false);
        handleSelectShelterFromWindow(actionItem.shelter, getShelterKey(actionItem.shelter));
        return;
      }

      if (actionItem.type === "telemetry") {
        setShowAssistant(false);
        if (actionItem.target?.district) {
          const refLoc = getDistrictReferenceLocation(hazardState.data, actionItem.target.district);
          if (refLoc) {
            mapCtrlRef.current?.map?.setView?.([refLoc.latitude, refLoc.longitude], 10);
          }
        } else if (
          typeof actionItem.target?.latitude === "number" &&
          typeof actionItem.target?.longitude === "number"
        ) {
          setSearchedPlace({
            name: actionItem.target.name || "Selected place",
            latitude: actionItem.target.latitude,
            longitude: actionItem.target.longitude,
          });
          setShowSearchedPopup(true);
          mapCtrlRef.current?.map?.setView?.(
            [actionItem.target.latitude, actionItem.target.longitude],
            11
          );
          return;
        }
        setShowPopup(true);
        setShowTelemetry(true);
        return;
      }

      if (actionItem.type === "action" && actionItem.action) {
        executeAssistantAction(actionItem.action, {
          onShowAlerts: () => {
            setShowAssistant(false);
            setShowAlerts(true);
          },
          onOpenShelters: () => {
            setShowAssistant(false);
            setShowSheltersPanel(true);
          },
          onOpenHistory: () => {
            if (authUser) {
              setAiHistorySignal((n) => n + 1);
            }
          },
          onSwitchMapType: (params) => {
            if (params.mapType === "windy") {
              const nextView =
                typeof params.lat === "number" && typeof params.lon === "number"
                  ? { lat: params.lat, lon: params.lon, zoom: params.zoom || 8 }
                  : mapCtrlRef.current?.getView?.() || windyInitialView;
              windyLastViewRef.current = nextView;
              setWindyInitialView(nextView);
              setWindyOverlay(
                params.overlay && ALLOWED_WINDY_OVERLAYS.includes(params.overlay)
                  ? params.overlay
                  : "wind"
              );
              if (typeof params.marker === "boolean") {
                setWindyMarker(params.marker);
              }
              setWindyRecenterSignal((n) => n + 1);
              setWindyEverOpened(true);
              setMapType("windy");
              setShowAssistant(false);
            } else {
              handleMapTypeChange(params.mapType);
              setShowAssistant(false);
            }
          },
        });
      }
    },
    [
      handleAiQuickReply,
      handleLocateShelter,
      handleSelectShelterFromWindow,
      hazardState.data,
      authUser,
      handleMapTypeChange,
      windyInitialView,
    ]
  );

  function handleBellClick() {
    notifier.requestPermission();
    const nextOpen = !showAlerts;
    setShowAlerts(nextOpen);
    setShowSheltersPanel(false);
    setShowAssistant(false);
    setShowAccount(false);
    setShowPopup(false);
    setShowTelemetry(false);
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

  // Sync rounded push location on app open only when moved > 1 km or > 24 h since last save.
  useEffect(() => {
    if (!livePosition || !isOnline) return;
    void syncPushLocationIfNeeded({
      lat: livePosition.latitude,
      lng: livePosition.longitude,
      district: nearestPoint?.district || null,
    });
  }, [livePosition, isOnline, nearestPoint?.district]);

  const zoneStatus =
    hazardState.data?.status === "ok" && nearestPoint?.zone
      ? nearestPoint.zone
      : "UNAVAILABLE";

  const telemetryWindSpeedKmh =
    nearestPoint?.triggeringValues?.windSpeed10m ?? null;

  const telemetryPressureHpa =
    nearestPoint?.triggeringValues?.effectivePressure ?? null;

  const telemetryPrecipMm =
    nearestPoint?.triggeringValues?.effectivePrecip ?? null;

  const telemetryPrecipIntervalSec =
    nearestPoint?.triggeringValues?.precipIntervalSec ?? null;

  const telemetryElevationM =
    nearestPoint?.triggeringValues?.elevationM ?? null;

  const telemetryTownPopulation = useMemo(
    () => findNearestTownPopulation(livePosition || effectiveNearbyLocation),
    [livePosition, effectiveNearbyLocation]
  );

  const telemetryPeopleInZone = useMemo(() => {
    const target = String(nearestPoint?.district || manualLocation?.district || "")
      .trim()
      .toLowerCase();
    if (!target) return null;
    const matched = districtFeatures.find(
      (f) => String(f?.properties?.district || "").trim().toLowerCase() === target
    );
    const pop = matched?.properties?.population;
    return typeof pop === "number" && Number.isFinite(pop) ? pop : null;
  }, [nearestPoint?.district, manualLocation?.district, districtFeatures]);

  const areaLabel = livePosition
    ? resolvedLocationName
    : LOCATION_NAME_UNAVAILABLE;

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

  const isWindy = mapType === "windy";

  return (
    <main className={`map-screen map-screen--fullbleed ${isWindy ? "map-mode--windy" : ""}`}>
      <div className="map-container map-container--fullbleed">
        <MapErrorBoundary onRetry={() => setMapRuntimeError(false)}>
          <div ref={mapContainerRef} className="map-canvas" />
          {mapRuntimeError && (
            <MapErrorFallback
              onRetry={() => {
                setMapRuntimeError(false);
                try {
                  mapCtrlRef.current?.fitToContent();
                } catch (err) {
                  console.error("[MapPage] fitToContent retry error:", err);
                  setMapRuntimeError(true);
                }
              }}
            />
          )}
        </MapErrorBoundary>

        {windyEverOpened && (
          <WindyMapFrame
            visible={isWindy}
            initialView={windyInitialView}
            defaultOverlay={windyOverlay}
            marker={windyMarker}
            recenterSignal={windyRecenterSignal}
            locating={windyLocating}
            onLocateMe={handleWindyLocateMe}
          />
        )}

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
          user={authProfile || (authUser ? { id: authUser.id, email: authUser.email } : null)}
          accountOpen={showAccount}
          onHomeClick={onHomeClick}
          onSearchToggle={(open) => {
            setSearchOpen(open);
            if (!open) {
              searchClient.cancelPending();
              setSearchError(null);
            } else {
              setShowAlerts(false);
              setShowPopup(false);
              setShowTelemetry(false);
              setShowAssistant(false);
              setShowSheltersPanel(false);
              setShowAccount(false);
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
          onLoginClick={handleOpenLoginPanel}
          onProfileClick={handleOpenProfilePanel}
          onLogoutClick={handleLogoutAction}
        />

        <div className="map-floating-banners">
          {toast && (
            <div
              className={`ds-toast ds-banner-dismissible ds-popup-tone--${getToastTone(toast)}`}
              role="status"
            >
              <div className="ds-banner-content">
                <strong>{toast.title}</strong>
                {toast.body && <div className="ds-toast-body">{toast.body}</div>}
              </div>
              <button
                type="button"
                className="ds-banner-close"
                onClick={() => setToast(null)}
                aria-label="Close notification"
              >
                <X size={14} strokeWidth={2.2} aria-hidden="true" />
              </button>
            </div>
          )}

          {!isWindy && !isOnline && (
            <div
              className="alert-box ds-banner-dismissible ds-popup-tone--warning"
              role="status"
            >
              <div className="ds-banner-content">
                <strong>Offline mode:</strong> Showing cached shelters
                {sheltersCachedAt ? ` (cached ${formatTimestamp(sheltersCachedAt)})` : ""}
                {hazardState.cachedAt
                  ? ` and last-known hazard data (fetched ${formatTimestamp(hazardState.cachedAt)})`
                  : " (no cached hazard data available)"}
                .
              </div>
            </div>
          )}

          {!isWindy && !livePosition && !manualDistrict && !dismissedLocationNotice && (
            <div
              className="alert-box ds-banner-dismissible ds-popup-tone--warning"
              role="status"
            >
              <div className="ds-banner-content">
                <strong>Enable location</strong> to show shelters within 20 km. Showing only orange, red, or unknown hazard areas.
                {liveLocationError?.message ? ` (${liveLocationError.message})` : ""}
              </div>
              <button
                type="button"
                className="ds-banner-close"
                onClick={() => setDismissedLocationNotice(true)}
                aria-label="Close location notice"
              >
                <X size={14} strokeWidth={2.2} aria-hidden="true" />
              </button>
            </div>
          )}

          {!isWindy &&
            effectiveNearbyLocation &&
            visibleMapShelters.length === 0 &&
            !dismissedNoSheltersNotice && (
              <div
                className="alert-box ds-banner-dismissible ds-popup-tone--normal"
                role="status"
              >
                <div className="ds-banner-content">
                  No shelters within 20 km. Open the Shelters list to see all.
                </div>
                <button
                  type="button"
                  className="ds-banner-close"
                  onClick={() => setDismissedNoSheltersNotice(true)}
                  aria-label="Close empty shelters notice"
                >
                  <X size={14} strokeWidth={2.2} aria-hidden="true" />
                </button>
              </div>
            )}

          {!isWindy &&
            isOnline &&
            telemetryUnavailable &&
            dismissedTelemetryKey !==
              String(hazardState.cachedAt ?? hazardState.data?.lastFetchedAt ?? "none") && (
              <div
                className="alert-box ds-banner-dismissible ds-popup-tone--warning"
                role="status"
              >
                <div className="ds-banner-content">
                  <strong>Hazard telemetry: data unavailable.</strong> Last fetched:{" "}
                  {formatTimestamp(
                    hazardState.cachedAt ?? hazardState.data?.lastFetchedAt
                  )}
                  {hazardState.fromCache ? " (cached copy)" : ""}.
                </div>
                <button
                  type="button"
                  className="ds-banner-close"
                  onClick={() =>
                    setDismissedTelemetryKey(
                      String(
                        hazardState.cachedAt ?? hazardState.data?.lastFetchedAt ?? "none"
                      )
                    )
                  }
                  aria-label="Close telemetry warning"
                >
                  <X size={14} strokeWidth={2.2} aria-hidden="true" />
                </button>
              </div>
            )}

          {!isWindy && !showSelectedShelterCard && routeLoading && (
            <div
              className="alert-box ds-banner-dismissible ds-popup-tone--normal"
              role="status"
            >
              <div className="ds-banner-content">
                <strong>Calculating road route…</strong>
              </div>
            </div>
          )}

          {!isWindy && !showSelectedShelterCard && !routeLoading && routeNotice && (
            <div
              className="alert-box ds-banner-dismissible ds-popup-tone--warning"
              role="status"
            >
              <div className="ds-banner-content">{routeNotice}</div>
              <button
                type="button"
                className="ds-banner-close"
                onClick={() => setRouteNotice(null)}
                aria-label="Close route warning"
              >
                <X size={14} strokeWidth={2.2} aria-hidden="true" />
              </button>
            </div>
          )}

          {!isWindy && !showSelectedShelterCard && !routeLoading && routeInfo && routeBarVisible && (
            <div
              className="alert-box ds-route-bar ds-popup-tone--normal"
              role="status"
            >
              <div className="ds-route-bar-text">
                <strong>{routeInfo.label}:</strong> {routeInfo.distanceKm} km
                {routeInfo.etaMinutes !== null ? ` · ETA ${routeInfo.etaMinutes} min` : ""}
                {(selectedShelter?.isSample || routeInfo?.isSample)
                  ? ` · ${selectedShelter?.sampleLabel || routeInfo?.sampleLabel || "Sample - not a real shelter"}`
                  : ""}
                {routeInfo.warning &&
                !(
                  (selectedShelter?.isSample || routeInfo?.isSample) &&
                  routeInfo.warning ===
                    (selectedShelter?.sampleLabel || routeInfo?.sampleLabel || "Sample - not a real shelter")
                )
                  ? ` — ${routeInfo.warning}`
                  : ""}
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

          <MapTypeControl
            mapType={mapType}
            onMapTypeChange={handleMapTypeChange}
          />
        </div>

        {!isWindy && !hasRenderableCenter && (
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
            userDistrict={nearestPoint?.district || manualLocation?.district || null}
            onClose={() => setShowAlerts(false)}
          />
        )}

        {!isWindy && showSelectedShelterCard && selectedShelter && !showSheltersPanel && !showPopup && (
          <SelectedShelterCard
            shelter={selectedShelter}
            cachedGeo={shelterGeoMap[getShelterKey(selectedShelter)] ?? null}
            routeInfo={routeInfo}
            routeLoading={routeLoading}
            routeNotice={routeNotice}
            userLocation={livePosition || effectiveNearbyLocation}
            anchorPoint={selectedShelterPoint}
            onLocate={(s) => handleLocateShelter(s, getShelterKey(s))}
            onRoute={(s) => handleSelectShelterFromWindow(s, getShelterKey(s))}
            onClose={handleCloseRoute}
          />
        )}

        {!isWindy && showPopup && showTelemetry && (
          <LiveTelemetryPanel
            tier={zoneStatus}
            windSpeedKmh={telemetryWindSpeedKmh}
            pressureHpa={telemetryPressureHpa}
            districtPopulation={telemetryPeopleInZone}
            townPopulation={telemetryTownPopulation}
            precipMm={telemetryPrecipMm}
            precipIntervalSec={telemetryPrecipIntervalSec}
            elevationM={telemetryElevationM}
            autoCloseMs={5000}
            onClose={() => setShowTelemetry(false)}
          />
        )}

        {!isWindy && showSearchedPopup && searchedPlace && (
          <PopupCard
            title="Located here"
            mode="located"
            areaLabel={searchedPlace.name}
            latitude={searchedPlace.latitude}
            longitude={searchedPlace.longitude}
            zoneStatus={searchedWeather.zoneStatus}
            weatherSummary={searchedWeather}
            anchorPoint={searchedPoint}
            shelters={searchedNearestShelters}
            emptyMessage="No shelter data available."
            onSelectShelter={handleSelectNearestFromMainPanel}
            onClose={() => {
              setShowSearchedPopup(false);
            }}
          />
        )}

        {!isWindy && showPopup && (
          <PopupCard
            title="You are here"
            areaLabel={areaLabel}
            latitude={livePosition?.latitude ?? null}
            longitude={livePosition?.longitude ?? null}
            zoneStatus={zoneStatus}
            isLiveTracking={isTrackingLive}
            isTelemetryOpen={showTelemetry}
            anchorPoint={userPoint}
            reserveTelemetryTop={showTelemetry}
            shelters={
              nearestResult.shelters.length > 0
                ? nearestResult.shelters.slice(0, 1)
                : allSheltersByDistance.slice(0, 1)
            }
            emptyMessage="Allow location to see distance to the nearest shelter."
            onToggleTelemetry={() => setShowTelemetry((prev) => !prev)}
            onSelectShelter={handleSelectNearestFromMainPanel}
            onClose={() => {
              setShowTelemetry(false);
              setShowPopup(false);
            }}
          />
        )}

        {!isWindy && showSheltersPanel && (
          <NearbySheltersPanel
            nearbyState={nearbyState}
            allSheltersByDistance={allSheltersByDistance}
            allShelters={shelterBundle.shelters}
            shelterGeoMap={shelterGeoMap}
            highlightedKey={highlightedShelterKey}
            locationUnavailableReason={liveLocationError?.message ?? null}
            hasOsmSource={osmSourcePresent}
            districts={availableDistricts}
            manualDistrict={manualDistrict}
            userLocation={livePosition || effectiveNearbyLocation}
            onLocateShelter={handleLocateShelter}
            onRouteShelter={handleSelectShelterFromWindow}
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
            }}
          />
        )}

        {!isWindy && showAssistant && (
          <AlertxAiPanel
            messages={aiMessages}
            liveSteps={aiLiveSteps}
            loading={aiLoading}
            error={aiError}
            storageError={aiStorageError}
            onDismissStorageError={() => setAiStorageError(null)}
            menuOpenSignal={aiMenuSignal}
            historyOpenSignal={aiHistorySignal}
            draft={aiDraftsByChat[aiActiveChatId || NEW_CHAT_DRAFT_KEY] || ""}
            onDraftChange={handleAiDraftChange}
            isAuthenticated={Boolean(authUser)}
            guestSavePrompt={guestSavePrompt}
            onSaveGuestChat={handleSaveGuestChat}
            onDiscardGuestChat={handleDiscardGuestChat}
            savedChats={aiSavedChats}
            draftsByChat={aiDraftsByChat}
            activeChatId={aiActiveChatId}
            onSelectChat={handleAiSelectChat}
            onNewChat={handleAiNewChat}
            onRenameChat={handleAiRenameChat}
            onDeleteChat={handleAiDeleteChat}
            onQuickReply={handleAiQuickReply}
            onActionClick={handleAiActionClick}
            onSendMessage={handleSendAssistantMessage}
            onOpenShelterList={() => {
              setShowAssistant(false);
              setShowSheltersPanel(true);
            }}
            onClose={() => {
              setShowAssistant(false);
            }}
          />
        )}

        {showAccount && (
          <AccountPanel
            mode={accountMode}
            configured={authConfigured}
            profile={authProfile}
            currentPosition={livePosition || effectiveNearbyLocation}
            initialError={authError}
            onClearInitialError={onClearAuthError}
            onModeChange={(nextMode) => setAccountMode(nextMode)}
            onLogin={async ({ identifier, password }) => {
              await loginWithEmailOrUsername({ identifier, password });
              setShowAccount(false);
            }}
            onGoogleLogin={async () => {
              await loginWithGoogle();
            }}
            onRegister={async (payload) => {
              const res = await registerWithEmail(payload);
              if (!res.needsEmailVerification) {
                setShowAccount(false);
              }
              return res;
            }}
            onForgotPassword={async (email) => {
              await sendPasswordResetEmail(email);
            }}
            onResetPassword={async (newPwd, confirmPwd) => {
              await updateAccountPassword(newPwd, confirmPwd);
              onClearRecoveryMode?.();
              setAccountMode(authUser ? "profile" : "login");
            }}
            onUpdateProfile={async ({ username, displayName }) => {
              if (!authUser) throw new Error("You are not logged in.");
              const updated = await updateUserProfile(authUser, {
                username,
                displayName,
              });
              onAuthProfileChange?.(updated);
              return updated;
            }}
            onSaveHome={async ({ latitude, longitude, label }) => {
              if (!authUser) throw new Error("You are not logged in.");
              const updated = await saveHomeLocation(authUser, {
                latitude,
                longitude,
                label,
              });
              onAuthProfileChange?.(updated);
              return updated;
            }}
            onDeleteHome={async () => {
              if (!authUser) throw new Error("You are not logged in.");
              const updated = await deleteHomeLocation(authUser);
              onAuthProfileChange?.(updated);
              return updated;
            }}
            onLogout={handleLogoutAction}
            onClose={() => {
              if (accountMode === "reset") onClearRecoveryMode?.();
              onClearAuthError?.();
              setShowAccount(false);
            }}
          />
        )}

        {!isWindy && (
          <FloatingControls
            isLocationActive={Boolean(livePosition)}
            isAssistantOpen={showAssistant}
            isSheltersOpen={showSheltersPanel}
            shelterCount={nearbyState.badgeCount || hazardZoneShelters.length}
            onLocationClick={handleLocationButtonClick}
            onAssistantClick={handleAssistantButtonClick}
            onSheltersClick={handleSheltersButtonClick}
          />
        )}
      </div>
    </main>
  );
}
