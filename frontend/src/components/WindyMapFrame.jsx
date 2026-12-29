import { useCallback, useEffect, useRef, useState } from "react";
import { Layers, Loader2 } from "lucide-react";
import WindyLayersDrawer from "./WindyLayersDrawer.jsx";

export function filterSupportedWindyOverlays(allowed = []) {
  if (!Array.isArray(allowed)) return [];
  const seen = new Set();
  const out = [];
  for (const name of allowed) {
    if (typeof name === "string" && name.trim() !== "" && !seen.has(name)) {
      seen.add(name);
      out.push(name);
    }
  }
  return out;
}

export function getWindyErrorMessage(reason) {
  switch (reason) {
    case "missing_key":
      return "Windy map key is not configured. Switched back to Standard.";
    case "unauthorized_key":
      return "Windy key was rejected or domain is not allowed. Switched back to Standard.";
    case "timeout":
      return "Windy map timed out. Switched back to Standard.";
    case "script_load_failed":
    case "init_missing":
    case "runtime_error":
    default:
      return "Windy map could not be loaded. Switched back to Standard.";
  }
}

const WINDY_INIT_TIMEOUT_MS = 15_000;

export default function WindyMapFrame({
  apiKey = "",
  initialView = { lat: 16.5, lon: 80.6, zoom: 7 },
  userPosition = null,
  shelters = [],
  layersOpen = false,
  onLayersOpenChange,
  onReady,
  onViewChange,
  onError,
}) {
  const iframeRef = useRef(null);
  const readyRef = useRef(false);
  const erroredRef = useRef(false);
  const initialSentRef = useRef(false);
  const startTimeRef = useRef(
    typeof performance !== "undefined" ? performance.now() : Date.now()
  );
  const viewRef = useRef(initialView);
  const userRef = useRef(userPosition);
  const sheltersRef = useRef(shelters);
  const onReadyRef = useRef(onReady);
  const onErrorRef = useRef(onError);
  const onViewChangeRef = useRef(onViewChange);
  const onLayersOpenChangeRef = useRef(onLayersOpenChange);

  const [loading, setLoading] = useState(true);
  const [allowedOverlays, setAllowedOverlays] = useState([]);
  const [activeOverlay, setActiveOverlay] = useState("wind");

  useEffect(() => {
    userRef.current = userPosition;
  }, [userPosition]);

  useEffect(() => {
    sheltersRef.current = shelters;
  }, [shelters]);

  useEffect(() => {
    onReadyRef.current = onReady;
  }, [onReady]);

  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  useEffect(() => {
    onViewChangeRef.current = onViewChange;
  }, [onViewChange]);

  useEffect(() => {
    onLayersOpenChangeRef.current = onLayersOpenChange;
  }, [onLayersOpenChange]);

  const reportError = useCallback((reason, detail = "") => {
    if (erroredRef.current) return;
    erroredRef.current = true;
    setLoading(false);
    onLayersOpenChangeRef.current?.(false);
    onErrorRef.current?.(getWindyErrorMessage(reason), reason, detail);
  }, []);

  useEffect(() => {
    const cleanKey = String(apiKey || "").trim();
    if (!cleanKey) {
      reportError("missing_key");
      return undefined;
    }

    startTimeRef.current =
      typeof performance !== "undefined" ? performance.now() : Date.now();
    const origin =
      typeof window !== "undefined" ? window.location.origin : "";
    const timer = window.setTimeout(() => {
      if (!readyRef.current && !erroredRef.current) {
        reportError("timeout");
      }
    }, WINDY_INIT_TIMEOUT_MS);

    function handleMessage(event) {
      if (origin && event.origin !== origin) return;
      const win = iframeRef.current?.contentWindow;
      if (win && event.source !== win) return;
      const data = event.data;
      if (!data || typeof data !== "object") return;

      if (data.type === "windy:frameReady" && !initialSentRef.current) {
        initialSentRef.current = true;
        win?.postMessage(
          {
            type: "windy:init",
            key: cleanKey,
            lat: viewRef.current?.lat,
            lon: viewRef.current?.lon,
            zoom: viewRef.current?.zoom,
            overlay: "wind",
            userPosition: userRef.current,
            shelters: sheltersRef.current,
          },
          origin || "*"
        );
      } else if (data.type === "windy:ready") {
        readyRef.current = true;
        window.clearTimeout(timer);
        setLoading(false);

        const now =
          typeof performance !== "undefined" ? performance.now() : Date.now();
        const loadMs = Math.max(0, Math.round(now - startTimeRef.current));
        console.info(`[Windy] ready in ${loadMs} ms`);
        onReadyRef.current?.({ loadMs });

        const filtered = filterSupportedWindyOverlays(data.allowedOverlays);
        setAllowedOverlays(filtered);
        if (typeof data.overlay === "string") {
          setActiveOverlay(data.overlay);
        }
        if (
          typeof data.lat === "number" &&
          typeof data.lon === "number" &&
          typeof data.zoom === "number"
        ) {
          onViewChangeRef.current?.({
            lat: data.lat,
            lon: data.lon,
            zoom: data.zoom,
          });
        }

        // Redraw map tiles once the iframe becomes visible.
        window.requestAnimationFrame(() => {
          win?.postMessage({ type: "windy:invalidate" }, origin || "*");
          window.setTimeout(() => {
            win?.postMessage({ type: "windy:invalidate" }, origin || "*");
          }, 250);
        });
      } else if (data.type === "windy:move") {
        if (
          typeof data.lat === "number" &&
          typeof data.lon === "number" &&
          typeof data.zoom === "number"
        ) {
          onViewChangeRef.current?.({
            lat: data.lat,
            lon: data.lon,
            zoom: data.zoom,
          });
        }
      } else if (data.type === "windy:overlay") {
        if (typeof data.overlay === "string") {
          setActiveOverlay(data.overlay);
        }
      } else if (data.type === "windy:error") {
        window.clearTimeout(timer);
        reportError(data.reason || "runtime_error", data.detail || "");
      }
    }

    window.addEventListener("message", handleMessage);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("message", handleMessage);
    };
  }, [apiKey, reportError]);

  // Keep user location & shelters synced without reloading the iframe.
  useEffect(() => {
    if (!readyRef.current) return;
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    const origin =
      typeof window !== "undefined" ? window.location.origin : "*";
    win.postMessage(
      {
        type: "windy:updateMarkers",
        userPosition,
        shelters,
      },
      origin
    );
  }, [userPosition, shelters]);

  function handleSelectOverlay(overlayId) {
    if (!allowedOverlays.includes(overlayId)) return;
    setActiveOverlay(overlayId);
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    const origin =
      typeof window !== "undefined" ? window.location.origin : "*";
    win.postMessage(
      { type: "windy:setOverlay", overlay: overlayId },
      origin
    );
  }

  return (
    <div
      className={`ds-windy-container ${loading ? "ds-windy-container--loading" : ""} ${layersOpen ? "ds-windy-container--drawer-open" : ""}`}
      aria-label="Windy weather forecast map"
    >
      {/* Keep full size while opacity: 0 so Leaflet 1.4.0 measures real dimensions,
          leaving Standard map visible underneath until Windy finishes loading. */}
      <iframe
        ref={iframeRef}
        src="/windy-map.html"
        title="Windy Map Forecast"
        className={`ds-windy-iframe ${loading ? "ds-windy-iframe--hidden" : ""}`}
        sandbox="allow-scripts allow-same-origin allow-popups"
        referrerPolicy="strict-origin-when-cross-origin"
      />

      {loading && (
        <div className="ds-windy-loading" role="status" aria-live="polite">
          <Loader2 size={16} strokeWidth={2.2} className="ds-spin" aria-hidden="true" />
          <span>Loading Windy forecast…</span>
        </div>
      )}

      {!loading && (
        <button
          type="button"
          className={`ds-windy-layers-btn ${layersOpen ? "active" : ""}`}
          aria-label="Weather layers"
          aria-haspopup="dialog"
          aria-expanded={layersOpen}
          onClick={() => onLayersOpenChange?.(!layersOpen)}
        >
          <Layers size={18} strokeWidth={2} aria-hidden="true" />
          <span>Weather layers</span>
        </button>
      )}

      <WindyLayersDrawer
        open={layersOpen}
        loading={loading}
        allowedOverlays={allowedOverlays}
        activeOverlay={activeOverlay}
        onSelectOverlay={handleSelectOverlay}
        onClose={() => onLayersOpenChange?.(false)}
      />
    </div>
  );
}
