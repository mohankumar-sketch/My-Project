import { useEffect } from "react";
import { X } from "lucide-react";
import { computeRiskFactor } from "../config/riskThresholds.js";

const TIER_BADGE = {
  GREEN: { label: "GREEN", className: "ds-telemetry-tier--green" },
  ORANGE: { label: "ORANGE", className: "ds-telemetry-tier--orange" },
  RED: { label: "RED", className: "ds-telemetry-tier--red" },
  UNAVAILABLE: { label: "UNAVAILABLE", className: "ds-telemetry-tier--unavailable" },
};

const RISK_BADGE_CLASS = {
  LOW: "ds-telemetry-tier--green",
  MID: "ds-telemetry-tier--amber",
  HIGH: "ds-telemetry-tier--red",
  Unavailable: "ds-telemetry-tier--unavailable",
};

function formatIntervalLabel(intervalSec) {
  if (typeof intervalSec !== "number" || !Number.isFinite(intervalSec) || intervalSec <= 0) {
    return null;
  }
  if (intervalSec % 3600 === 0) {
    const hrs = intervalSec / 3600;
    return `${hrs} hr`;
  }
  if (intervalSec % 60 === 0) {
    const mins = intervalSec / 60;
    return `${mins} min`;
  }
  return `${intervalSec} s`;
}

export function formatElevationMeters(elevationM) {
  if (typeof elevationM !== "number" || !Number.isFinite(elevationM)) {
    return "Unavailable";
  }
  const value = Number.isInteger(elevationM)
    ? elevationM
    : Number(elevationM.toFixed(1));
  const normalized = Object.is(value, -0) ? 0 : value;
  return `${normalized} m`;
}

function stopBubble(e) {
  e.stopPropagation();
}

export default function LiveTelemetryPanel({
  tier = "UNAVAILABLE",
  windSpeedKmh = null,
  pressureHpa = null,
  districtPopulation = null,
  townPopulation = null,
  precipMm = null,
  precipIntervalSec = null,
  elevationM = null,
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
  const hasTownPop =
    townPopulation &&
    typeof townPopulation.population === "number" &&
    Number.isFinite(townPopulation.population);
  const popCardLabel = hasTownPop
    ? "Town population (2011)"
    : "District population (2011)";
  const populationText = hasTownPop
    ? townPopulation.population.toLocaleString("en-IN")
    : typeof districtPopulation === "number" && Number.isFinite(districtPopulation)
      ? districtPopulation.toLocaleString("en-IN")
      : "Unavailable";
  const townNameText = hasTownPop && townPopulation.name ? townPopulation.name : null;

  const riskFactor = computeRiskFactor({ zone: tier });
  const riskClass = RISK_BADGE_CLASS[riskFactor] || RISK_BADGE_CLASS.Unavailable;

  const intervalLabel = formatIntervalLabel(precipIntervalSec);
  const precipText =
    typeof precipMm === "number" && Number.isFinite(precipMm)
      ? `${precipMm.toFixed(1)} mm${intervalLabel ? ` (${intervalLabel})` : ""}`
      : "Unavailable";

  const elevationText = formatElevationMeters(elevationM);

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

      {/* Exact 2-column order:
          Row 1: Timeline step tier, Wind speed
          Row 2: Atmospheric pressure, Town/District population (2011)
          Row 3: Risk factor, Precipitation
          Row 4: Elevation (compact full-width row) */}
      <div className="ds-telemetry-grid">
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

        <div className="ds-telemetry-card">
          <span className="ds-telemetry-card-label">Atmospheric pressure</span>
          <strong className="ds-telemetry-card-value">{pressureText}</strong>
        </div>

        <div className="ds-telemetry-card">
          <span className="ds-telemetry-card-label">{popCardLabel}</span>
          <strong className="ds-telemetry-card-value">{populationText}</strong>
          {townNameText && (
            <span className="ds-telemetry-card-sub" title={townNameText}>
              {townNameText}
            </span>
          )}
        </div>

        <div className="ds-telemetry-card">
          <span className="ds-telemetry-card-label">Risk factor</span>
          <span className={`ds-telemetry-tier-badge ${riskClass}`}>
            {riskFactor}
          </span>
        </div>

        <div className="ds-telemetry-card">
          <span className="ds-telemetry-card-label">Precipitation</span>
          <strong className="ds-telemetry-card-value">{precipText}</strong>
        </div>

        <div className="ds-telemetry-card ds-telemetry-card--span2 ds-telemetry-card--inline">
          <span className="ds-telemetry-card-label">Elevation</span>
          <strong className="ds-telemetry-card-value">{elevationText}</strong>
        </div>
      </div>
    </section>
  );
}
