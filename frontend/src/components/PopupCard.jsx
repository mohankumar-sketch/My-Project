import { Home, ChevronRight, X, MapPin, AlertTriangle } from "lucide-react";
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
  emptyMessage = "Enable location to see distances to nearby shelters.",
  onSelectShelter,
  onClose,
}) {
  const badge = BADGE_MAP[zoneStatus] || BADGE_MAP.UNAVAILABLE;
  const coordsText = formatCardinalCoords(latitude, longitude, 5);
  const topTwo = Array.isArray(shelters) ? shelters.slice(0, 2) : [];

  return (
    <section
      className="ds-popup-card ds-popup-card--pill"
      aria-label={title}
    >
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
            <span
              className="ds-live-indicator"
              title="Live GPS active"
              aria-label="Live GPS active"
            />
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
              <X size={16} strokeWidth={2} aria-hidden="true" />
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
            size={15}
            strokeWidth={2}
            className="ds-popup-callout-icon"
            aria-hidden="true"
          />
          <span>{statusMessage}</span>
        </div>
      </div>

      <div className="ds-popup-bottom-shelters">
        <div className="ds-popup-shelters-head">
          <span className="ds-popup-section-label">NEAREST SHELTERS</span>
        </div>

        {topTwo.length === 0 ? (
          <p className="ds-popup-empty-shelter">{emptyMessage}</p>
        ) : (
          <div className="ds-shelter-list ds-shelter-list--compact">
            {topTwo.map((shelter, idx) => {
              const key = shelter.id ?? `${shelter.name ?? "shelter"}-${idx}`;
              const distanceText =
                typeof shelter.distanceKm === "number" &&
                Number.isFinite(shelter.distanceKm)
                  ? `${shelter.distanceKm.toFixed(1)} km`
                  : "—";

              return (
                <button
                  key={key}
                  type="button"
                  className="ds-shelter-row ds-shelter-row--pill"
                  onClick={() => onSelectShelter?.(shelter, key)}
                >
                  <Home
                    size={15}
                    strokeWidth={1.85}
                    className="ds-shelter-icon"
                    aria-hidden="true"
                  />
                  <span className="ds-shelter-name">
                    {shelter.name || "Unnamed shelter"}
                  </span>
                  <span className="ds-shelter-distance">
                    {distanceText}
                    <ChevronRight size={14} strokeWidth={2.2} aria-hidden="true" />
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
