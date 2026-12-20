import { Shield, ChevronRight, X, MapPin, AlertTriangle } from "lucide-react";
import { formatCardinalCoords } from "../services/locationService.js";

const BADGE_MAP = {
  GREEN: { label: "SAFE", className: "ds-status-badge--safe" },
  ORANGE: { label: "ORANGE", className: "ds-status-badge--orange" },
  RED: { label: "RED", className: "ds-status-badge--red" },
  UNAVAILABLE: { label: "UNAVAILABLE", className: "ds-status-badge--unavailable" },
};

export default function PopupCard({
  title = "You are here",
  areaLabel = "Local Area",
  latitude = null,
  longitude = null,
  zoneStatus = "UNAVAILABLE",
  zoneDescription = "data unavailable",
  statusMessage = "Live hazard telemetry unavailable.",
  isLiveTracking = false,
  shelters = [],
  emptyMessage = "No official shelter records loaded yet.",
  onSelectShelter,
  onClose,
}) {
  const badge = BADGE_MAP[zoneStatus] || BADGE_MAP.UNAVAILABLE;
  const coordsText = formatCardinalCoords(latitude, longitude, 5);

  return (
    <section className="ds-popup-card" aria-label={title}>
      <div className="ds-popup-header ds-popup-header--divided">
        <div className="ds-popup-title-row">
          <MapPin
            size={18}
            strokeWidth={2}
            className="ds-popup-pin"
            aria-hidden="true"
          />
          <h2 className="ds-popup-title">{title}</h2>
          {isLiveTracking && (
            <span className="ds-live-indicator" title="Live GPS active" aria-label="Live GPS active" />
          )}
        </div>

        <div className="ds-popup-header-right">
          <span className={`ds-status-badge ${badge.className}`}>
            {badge.label}
          </span>
          {onClose && (
            <button
              type="button"
              className="ds-popup-close"
              onClick={onClose}
              aria-label="Close popup card"
            >
              <X size={16} strokeWidth={1.75} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      <div className="ds-popup-body">
        <div className="ds-popup-area">{areaLabel}</div>
        <p className="ds-popup-coords">{coordsText}</p>
        <p className="ds-popup-zone-line">
          <span className="ds-popup-zone-label">Zone:</span>{" "}
          <strong>{zoneDescription}</strong>
        </p>

        <div className="ds-popup-callout">
          <AlertTriangle
            size={16}
            strokeWidth={2}
            className="ds-popup-callout-icon"
            aria-hidden="true"
          />
          <span>{statusMessage}</span>
        </div>
      </div>

      <div className="ds-popup-shelters-head">
        <span className="ds-popup-section-label">NEAREST SHELTERS</span>
        <span className="ds-popup-nav-hint">Click to navigate</span>
      </div>

      {shelters.length === 0 ? (
        <p className="hint-text" style={{ margin: 0 }}>
          {emptyMessage}
        </p>
      ) : (
        <div className="ds-shelter-list">
          {shelters.map((shelter, idx) => {
            const key = shelter.id ?? `${shelter.name ?? "shelter"}-${idx}`;
            const distanceText =
              typeof shelter.distanceKm === "number" && Number.isFinite(shelter.distanceKm)
                ? `${shelter.distanceKm.toFixed(1)} km`
                : "—";
            const statusText = shelter.safetyConfirmed
              ? null
              : `status unconfirmed · Cap: ${shelter.capacity ?? "Unknown"}`;

            return (
              <button
                key={key}
                type="button"
                className="ds-shelter-row"
                onClick={() => onSelectShelter?.(shelter)}
              >
                <Shield
                  size={18}
                  strokeWidth={1.75}
                  className="ds-shelter-icon"
                  aria-hidden="true"
                />
                <div className="ds-shelter-info">
                  <div className="ds-shelter-name">
                    {shelter.name || "Unnamed shelter"}
                  </div>
                  {statusText && (
                    <div className="ds-shelter-meta">{statusText}</div>
                  )}
                </div>
                <span className="ds-shelter-distance">
                  {distanceText}
                  <ChevronRight size={15} strokeWidth={2} aria-hidden="true" />
                </span>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
