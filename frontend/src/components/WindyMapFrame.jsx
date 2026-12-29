import { useMemo, useState } from "react";
import { Loader2 } from "lucide-react";

const WINDY_EMBED_BASE = "https://embed.windy.com/embed2.html";

/**
 * Builds the no-key Windy embed2.html URL using the parameters from WINDY_REPORT.md.
 * Uses Windy's own built-in layer menu, logo, close button, timeline, and legend.
 */
export function buildWindyEmbedUrl({
  lat = 16.5,
  lon = 80.6,
  zoom = 7,
  overlay = "radar",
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
      : "radar";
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
    marker: "",
    calendar: "now",
    pressure: "true",
    type: "map",
    location: "coordinates",
    detail: "",
    metricWind: "km/h",
    metricTemp: "°C",
    radarRange: "-1",
  });

  return `${WINDY_EMBED_BASE}?${params.toString()}`;
}

export default function WindyMapFrame({
  initialView = { lat: 16.5, lon: 80.6, zoom: 7 },
  defaultOverlay = "radar",
}) {
  const [loading, setLoading] = useState(true);

  const src = useMemo(
    () =>
      buildWindyEmbedUrl({
        lat: initialView?.lat,
        lon: initialView?.lon,
        zoom: initialView?.zoom,
        overlay: defaultOverlay,
      }),
    [initialView?.lat, initialView?.lon, initialView?.zoom, defaultOverlay]
  );

  return (
    <div
      className={`ds-windy-container ${loading ? "ds-windy-container--loading" : ""}`}
      aria-label="Windy weather radar map"
    >
      <iframe
        title="Windy Weather Radar"
        src={src}
        className={`ds-windy-iframe ${loading ? "ds-windy-iframe--hidden" : ""}`}
        allowFullScreen
        referrerPolicy="strict-origin-when-cross-origin"
        onLoad={() => setLoading(false)}
      />

      {loading && (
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
