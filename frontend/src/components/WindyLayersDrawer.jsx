import { useEffect, useRef } from "react";
import {
  X,
  Wind,
  Thermometer,
  CloudRain,
  Cloud,
  Waves,
  Gauge,
  Droplets,
  Droplet,
  CloudDrizzle,
  Snowflake,
  CloudLightning,
  Navigation,
  Radar,
  Satellite,
  Zap,
  Eye,
  ExternalLink,
  Check,
  Layers,
} from "lucide-react";

const ICON_BY_ID = {
  wind: Wind,
  gust: Wind,
  temp: Thermometer,
  sst: Thermometer,
  rain: CloudRain,
  rainAccu: CloudDrizzle,
  snowAccu: Snowflake,
  thunder: CloudLightning,
  clouds: Cloud,
  lclouds: Cloud,
  cbase: Cloud,
  waves: Waves,
  swell1: Waves,
  currents: Navigation,
  pressure: Gauge,
  rh: Droplets,
  dewpoint: Droplet,
  radar: Radar,
  satellite: Satellite,
  cape: Zap,
  visibility: Eye,
};

export const WINDY_LAYER_CATALOG = Object.freeze([
  {
    id: "wind",
    label: "Wind",
    gradient: "linear-gradient(135deg, #1d4ed8 0%, #0d9488 55%, #22c55e 100%)",
  },
  {
    id: "temp",
    label: "Temperature",
    gradient: "linear-gradient(135deg, #2563eb 0%, #f59e0b 55%, #dc2626 100%)",
  },
  {
    id: "rain",
    label: "Rain & thunder",
    gradient: "linear-gradient(135deg, #334155 0%, #0ea5e9 55%, #7c3aed 100%)",
  },
  {
    id: "clouds",
    label: "Clouds",
    gradient: "linear-gradient(135deg, #475569 0%, #94a3b8 55%, #f1f5f9 100%)",
  },
  {
    id: "waves",
    label: "Waves",
    gradient: "linear-gradient(135deg, #0f172a 0%, #0369a1 55%, #2dd4bf 100%)",
  },
  {
    id: "pressure",
    label: "Pressure",
    gradient: "linear-gradient(135deg, #312e81 0%, #0d9488 55%, #d97706 100%)",
  },
  {
    id: "gust",
    label: "Wind gusts",
    gradient: "linear-gradient(135deg, #0284c7 0%, #f59e0b 55%, #e11d48 100%)",
  },
  {
    id: "rh",
    label: "Humidity",
    gradient: "linear-gradient(135deg, #ca8a04 0%, #14b8a6 55%, #2563eb 100%)",
  },
  {
    id: "dewpoint",
    label: "Dew point",
    gradient: "linear-gradient(135deg, #0f766e 0%, #10b981 55%, #84cc16 100%)",
  },
  {
    id: "rainAccu",
    label: "Rain accumulation",
    gradient: "linear-gradient(135deg, #1e3a8a 0%, #3b82f6 55%, #a855f7 100%)",
  },
  {
    id: "snowAccu",
    label: "Snow",
    gradient: "linear-gradient(135deg, #334155 0%, #93c5fd 55%, #f8fafc 100%)",
  },
  {
    id: "thunder",
    label: "Thunderstorms",
    gradient: "linear-gradient(135deg, #1e1b4b 0%, #f59e0b 55%, #9333ea 100%)",
  },
  {
    id: "swell1",
    label: "Swell",
    gradient: "linear-gradient(135deg, #172554 0%, #0284c7 55%, #67e8f9 100%)",
  },
  {
    id: "currents",
    label: "Currents",
    gradient: "linear-gradient(135deg, #134e4a 0%, #0d9488 55%, #34d399 100%)",
  },
  {
    id: "radar",
    label: "Weather radar",
    gradient: "linear-gradient(135deg, #312e81 0%, #16a34a 55%, #ef4444 100%)",
  },
  {
    id: "satellite",
    label: "Satellite",
    gradient: "linear-gradient(135deg, #0f172a 0%, #475569 55%, #e2e8f0 100%)",
  },
  {
    id: "cape",
    label: "CAPE index",
    gradient: "linear-gradient(135deg, #0f766e 0%, #f97316 55%, #db2777 100%)",
  },
  {
    id: "visibility",
    label: "Visibility",
    gradient: "linear-gradient(135deg, #4b5563 0%, #64748b 55%, #7dd3fc 100%)",
  },
  {
    id: "lclouds",
    label: "Low clouds",
    gradient: "linear-gradient(135deg, #64748b 0%, #cbd5e1 55%, #f8fafc 100%)",
  },
  {
    id: "cbase",
    label: "Cloud base",
    gradient: "linear-gradient(135deg, #334155 0%, #38bdf8 55%, #e0f2fe 100%)",
  },
  {
    id: "sst",
    label: "Sea temp",
    gradient: "linear-gradient(135deg, #1e3a8a 0%, #06b6d4 55%, #fb923c 100%)",
  },
]);

function humanizeLayerId(id) {
  return String(id || "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .replace(/^\w/, (ch) => ch.toUpperCase());
}

/**
 * Splits Windy overlays into:
 * - available: every overlay reported by windyAPI.store.getAllowed("overlay"),
 *   using catalog metadata when known and a clean fallback tile for any extras.
 * - unavailable: catalog layers NOT reported as available for this API key.
 */
export function partitionWindyLayers(allowedOverlays = []) {
  const allowedList = Array.isArray(allowedOverlays)
    ? allowedOverlays.filter((v) => typeof v === "string" && v.trim() !== "")
    : [];
  const allowedSet = new Set(allowedList);
  const catalogById = new Map(WINDY_LAYER_CATALOG.map((item) => [item.id, item]));

  const available = [];
  const unavailable = [];

  for (const item of WINDY_LAYER_CATALOG) {
    if (allowedSet.has(item.id)) {
      available.push(item);
    } else {
      unavailable.push(item);
    }
  }

  // Include any extra overlay reported by Windy that is not in the static catalog
  for (const rawId of allowedList) {
    if (!catalogById.has(rawId)) {
      available.push({
        id: rawId,
        label: humanizeLayerId(rawId),
        gradient: "linear-gradient(135deg, #1e293b 0%, #2563eb 55%, #38bdf8 100%)",
      });
    }
  }

  return { available, unavailable };
}

export default function WindyLayersDrawer({
  open = false,
  loading = false,
  allowedOverlays = [],
  activeOverlay = "wind",
  onSelectOverlay,
  onClose,
}) {
  const closeBtnRef = useRef(null);
  const { available, unavailable } = partitionWindyLayers(allowedOverlays);

  useEffect(() => {
    if (!open) return undefined;
    const raf = window.requestAnimationFrame(() => {
      closeBtnRef.current?.focus();
    });
    function handleKeyDown(event) {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose?.();
      }
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      window.cancelAnimationFrame(raf);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="ds-windy-drawer-backdrop"
      role="presentation"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) {
          onClose?.();
        }
      }}
    >
      <aside
        className="ds-windy-drawer"
        role="dialog"
        aria-modal="true"
        aria-label="Weather layers"
      >
        <div className="ds-windy-drawer-head">
          <div className="ds-windy-drawer-title-wrap">
            <Layers size={18} strokeWidth={2} aria-hidden="true" />
            <h2 className="ds-windy-drawer-title">Weather layers</h2>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            className="ds-windy-drawer-close"
            onClick={() => onClose?.()}
            aria-label="Close weather layers"
          >
            <X size={18} strokeWidth={2.2} aria-hidden="true" />
          </button>
        </div>

        <div className="ds-windy-drawer-body">
          {loading ? (
            <p className="ds-windy-drawer-note" role="status">
              Loading available layers from Windy…
            </p>
          ) : available.length === 0 ? (
            <p className="ds-windy-drawer-note">
              No weather layers were reported as available for this key.
            </p>
          ) : (
            <div
              className="ds-windy-layer-grid"
              role="radiogroup"
              aria-label="Available weather layers"
            >
              {available.map((layer) => {
                const Icon = ICON_BY_ID[layer.id] || Layers;
                const active = activeOverlay === layer.id;
                return (
                  <button
                    key={layer.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={`ds-windy-layer-tile ${active ? "active" : ""}`}
                    onClick={() => {
                      onSelectOverlay?.(layer.id);
                      onClose?.();
                    }}
                  >
                    <span
                      className="ds-windy-layer-thumb"
                      style={{ background: layer.gradient }}
                      aria-hidden="true"
                    >
                      <Icon size={20} strokeWidth={2} color="#ffffff" />
                      {active && (
                        <span className="ds-windy-layer-check">
                          <Check size={12} strokeWidth={3} />
                        </span>
                      )}
                    </span>
                    <span className="ds-windy-layer-label">{layer.label}</span>
                  </button>
                );
              })}
            </div>
          )}

          {!loading && unavailable.length > 0 && (
            <div className="ds-windy-unavail-section">
              <h3 className="ds-windy-unavail-title">
                Not available on this key
              </h3>
              <ul className="ds-windy-unavail-list">
                {unavailable.map((layer) => (
                  <li key={layer.id} className="ds-windy-unavail-item">
                    {layer.label}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        <div className="ds-windy-drawer-footer">
          <a
            href="https://www.windy.com/"
            target="_blank"
            rel="noopener noreferrer"
            className="ds-windy-more-link"
          >
            <span>More on Windy.com</span>
            <ExternalLink size={15} strokeWidth={2} aria-hidden="true" />
          </a>
        </div>
      </aside>
    </div>
  );
}
