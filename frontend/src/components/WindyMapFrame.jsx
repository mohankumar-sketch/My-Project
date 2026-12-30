import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, LocateFixed } from "lucide-react";

const WINDY_EMBED_BASE = "https://embed.windy.com/embed2.html";
const LOAD_REVEAL_FALLBACK_MS = 2500;

/**
 * Builds the no-key Windy embed2.html URL using the parameters from WINDY_REPORT.md.
 * Defaults pressure off to skip the extra 58 KB isolines fetch on startup; users can
 * still enable pressure lines inside Windy's built-in menu.
 */
export function buildWindyEmbedUrl({
  lat = 16.5,
  lon = 80.6,
  zoom = 7,
  overlay = "wind",
  pressure = false,
  marker = false,
} = {}) {
  const safeLat =
    typeof lat === "number" && Number.isFinite(lat) ? lat.toFixed(2) : "16.50";
  const safeLon =
    typeof lon === "number" && Number.isFinite(lon) ? lon.toFixed(2) : "80.60";
  const safeZoom =
    typeof zoom === "number" && Number.isFinite(zoom)
      ? String(Math.round(zoom))
      : "7";
  const safeOverlay =
    typeof overlay === "string" && overlay.trim() !== ""
      ? overlay.trim()
      : "wind";
  const product = safeOverlay === "radar" ? "radar" : "ecmwf";

  const params = new URLSearchParams({
    lat: safeLat,
    lon: safeLon,
    detailLat: safeLat,
    detailLon: safeLon,
    width: "100%",
    height: "100%",
    zoom: safeZoom,
    level: "surface",
    overlay: safeOverlay,
    product,
    menu: "",
    message: "true",
    marker: marker ? "true" : "",
    calendar: "now",
    pressure: pressure ? "true" : "",
    type: "map",
    location: "coordinates",
    detail: "",
    metricWind: "km/h",
    metricTemp: "°C",
    radarRange: "-1",
  });

  return `${WINDY_EMBED_BASE}?${params.toString()}`;
}

export function shouldReloadWindyView(prev, next) {
  if (!prev || !next) return true;
  const latDiff = Math.abs((prev.lat ?? 0) - (next.lat ?? 0));
  const lonDiff = Math.abs((prev.lon ?? 0) - (next.lon ?? 0));
  const zoomDiff = Math.abs(Math.round(prev.zoom ?? 7) - Math.round(next.zoom ?? 7));
  return latDiff >= 0.05 || lonDiff >= 0.05 || zoomDiff >= 1;
}

export default function WindyMapFrame({
  visible = true,
  initialView = { lat: 16.5, lon: 80.6, zoom: 7 },
  defaultOverlay = "wind",
  marker = false,
  recenterSignal = 0,
  locating = false,
  onLocateMe,
}) {
  // Keep the last loaded view so switching Standard/Satellite <-> Windy near the
  // same spot re-shows the warm iframe instantaneously without reloading.
  const [loadedView, setLoadedView] = useState(initialView);
  const [loadedMarker, setLoadedMarker] = useState(marker);
  const loadedViewRef = useRef(initialView);
  const loadedMarkerRef = useRef(marker);
  const lastRecenterRef = useRef(recenterSignal);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!visible) return;
    const forced = recenterSignal !== lastRecenterRef.current;
    const moved = shouldReloadWindyView(loadedViewRef.current, initialView);
    const markerChanged = Boolean(marker) !== Boolean(loadedMarkerRef.current);
    if (forced || moved || markerChanged) {
      lastRecenterRef.current = recenterSignal;
      loadedViewRef.current = initialView;
      loadedMarkerRef.current = Boolean(marker);
      setLoadedView(initialView);
      setLoadedMarker(Boolean(marker));
      setLoading(true);
    }
  }, [visible, initialView, marker, recenterSignal]);

  const src = useMemo(
    () =>
      buildWindyEmbedUrl({
        lat: loadedView?.lat,
        lon: loadedView?.lon,
        zoom: loadedView?.zoom,
        overlay: defaultOverlay,
        pressure: false,
        marker: loadedMarker,
      }),
    [loadedView?.lat, loadedView?.lon, loadedView?.zoom, defaultOverlay, loadedMarker]
  );

  // Never trap the user on the loading spinner if one slow subresource stalls on mobile.
  useEffect(() => {
    if (!loading || !visible) return undefined;
    const timer = window.setTimeout(() => {
      setLoading(false);
    }, LOAD_REVEAL_FALLBACK_MS);
    return () => window.clearTimeout(timer);
  }, [loading, visible, src]);

  return (
    <div
      className={`ds-windy-container ${!visible ? "ds-windy-container--inactive" : ""} ${
        visible && loading ? "ds-windy-container--loading" : ""
      }`}
      aria-label="Windy weather radar map"
      aria-hidden={!visible}
    >
      <iframe
        title="Windy Weather Radar"
        src={src}
        className={`ds-windy-iframe ${loading ? "ds-windy-iframe--hidden" : ""}`}
        allowFullScreen
        referrerPolicy="strict-origin-when-cross-origin"
        onLoad={() => setLoading(false)}
      />

      {visible && onLocateMe && (
        <button
          type="button"
          className={`ds-windy-locate-btn ${loadedMarker ? "active" : ""}`}
          onClick={onLocateMe}
          disabled={locating}
          aria-label={locating ? "Finding your location" : "Locate me on Windy map"}
          title="Locate me"
        >
          {locating ? (
            <Loader2 size={19} strokeWidth={2.2} className="ds-spin" aria-hidden="true" />
          ) : (
            <LocateFixed size={19} strokeWidth={2.1} aria-hidden="true" />
          )}
        </button>
      )}

      {visible && loading && (
        <div className="ds-windy-loading" role="status" aria-live="polite">
          <Loader2
            size={16}
            strokeWidth={2.2}
            className="ds-spin"
            aria-hidden="true"
          />
          <span>Loading Windy forecast…</span>
        </div>
      )}
    </div>
  );
}
