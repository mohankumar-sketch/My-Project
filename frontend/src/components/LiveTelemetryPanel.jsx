import { useEffect } from "react";
import { X } from "lucide-react";

const TIER_BADGE = {
  GREEN: { label: "GREEN", className: "ds-telemetry-tier--green" },
  ORANGE: { label: "ORANGE", className: "ds-telemetry-tier--orange" },
  RED: { label: "RED", className: "ds-telemetry-tier--red" },
  UNAVAILABLE: { label: "UNAVAILABLE", className: "ds-telemetry-tier--unavailable" },
};

function formatObsTime(ts) {
  if (!ts) return "Unavailable";
  const parsed = new Date(ts);
  if (Number.isNaN(parsed.getTime())) return String(ts);
  return parsed.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function stopBubble(e) {
  e.stopPropagation();
}

export default function LiveTelemetryPanel({
  timelineState = "Unavailable",
  liveObsTime = null,
  tier = "UNAVAILABLE",
  windSpeedKmh = null,
  pressureHpa = null,
  placementStyle = null,
  autoCloseMs = 5000,
  onClose,
}) {
  useEffect(() => {
    if (!autoCloseMs || autoCloseMs <= 0 || typeof onClose !== "function") {
      return undefined;
    }
    const timer = window.setTimeout(() => {
      onClose();
    }, autoCloseMs);
    return () => window.clearTimeout(timer);
  }, [autoCloseMs, onClose]);

  const badge = TIER_BADGE[tier] || TIER_BADGE.UNAVAILABLE;
  const windText =
    typeof windSpeedKmh === "number" && Number.isFinite(windSpeedKmh)
      ? `${windSpeedKmh.toFixed(1)} km/h`
      : "Unavailable";
  const pressureText =
    typeof pressureHpa === "number" && Number.isFinite(pressureHpa)
      ? `${pressureHpa.toFixed(1)} hPa`
      : "Unavailable";

  return (
    <section
      className="ds-telemetry-panel"
      style={placementStyle || undefined}
      role="region"
      aria-label="Live telemetry"
      onClick={stopBubble}
      onPointerDown={stopBubble}
      onTouchStart={stopBubble}
    >
      <div className="ds-telemetry-head">
        <div className="ds-telemetry-title-row">
          <span className="ds-telemetry-blue-dot" aria-hidden="true" />
          <h3 className="ds-telemetry-title">NOW (LIVE TELEMETRY)</h3>
        </div>
        <button
          type="button"
          className="ds-telemetry-close"
          onClick={(e) => {
            e.stopPropagation();
            onClose?.();
          }}
          aria-label="Close live telemetry"
        >
          <X size={14} strokeWidth={2.2} aria-hidden="true" />
        </button>
      </div>

      {/* 5 live-backed cards in 2 columns. "People in zone" is intentionally omitted
          because all 12 districts in ap_districts_census.json have population: null. */}
      <div className="ds-telemetry-grid">
        <div className="ds-telemetry-card">
          <span className="ds-telemetry-card-label">Timeline state</span>
          <strong className="ds-telemetry-card-value">{timelineState || "Unavailable"}</strong>
        </div>

        <div className="ds-telemetry-card">
          <span className="ds-telemetry-card-label">Current live obs</span>
          <strong className="ds-telemetry-card-value">{formatObsTime(liveObsTime)}</strong>
        </div>

        <div className="ds-telemetry-card">
          <span className="ds-telemetry-card-label">Timeline step tier</span>
          <span className={`ds-telemetry-tier-badge ${badge.className}`}>
            {badge.label}
          </span>
        </div>

        <div className="ds-telemetry-card">
          <span className="ds-telemetry-card-label">Wind speed</span>
          <strong className="ds-telemetry-card-value">{windText}</strong>
        </div>

        <div className="ds-telemetry-card ds-telemetry-card--span2">
          <span className="ds-telemetry-card-label">Atmospheric pressure</span>
          <strong className="ds-telemetry-card-value">{pressureText}</strong>
        </div>
      </div>
    </section>
  );
}
