import { Home, ChevronRight, X, MapPin, Activity } from "lucide-react";
import { formatCardinalCoords } from "../services/locationService.js";
import { SAMPLE_SHELTER_LABEL } from "../utils/shelter_loader.js";

const BADGE_MAP = {
  GREEN: { label: "SAFE", className: "ds-status-badge--safe" },
  ORANGE: { label: "ORANGE", className: "ds-status-badge--orange" },
  RED: { label: "RED", className: "ds-status-badge--red" },
  UNAVAILABLE: { label: "UNAVAILABLE", className: "ds-status-badge--unavailable" },
};

function stopBubble(e) {
  e.stopPropagation();
}

export function computeClampedCardPosition(
  anchorPoint,
  {
    cardWidth = 300,
    cardHeight = 205,
    topInset = 76,
    bottomInset = 104,
    sideInset = 12,
    gap = 14,
  } = {}
) {
  if (
    !anchorPoint ||
    typeof anchorPoint.x !== "number" ||
    typeof anchorPoint.y !== "number" ||
    typeof anchorPoint.width !== "number" ||
    typeof anchorPoint.height !== "number"
  ) {
    return null;
  }

  const vw = anchorPoint.width;
  const vh = anchorPoint.height;
  const effectiveWidth = Math.min(cardWidth, Math.max(220, vw - sideInset * 2));
  const rawLeft = anchorPoint.x - effectiveWidth / 2;
  const maxLeft = Math.max(sideInset, vw - effectiveWidth - sideInset);
  const left = Math.round(Math.min(Math.max(rawLeft, sideInset), maxLeft));

  const spaceAbove = anchorPoint.y - gap - topInset;
  const spaceBelow = vh - bottomInset - (anchorPoint.y + gap);
  const placeBelow = spaceAbove < cardHeight && spaceBelow >= spaceAbove;

  let top;
  if (placeBelow) {
    top = anchorPoint.y + gap;
  } else {
    top = anchorPoint.y - gap - cardHeight;
  }

  const maxTop = Math.max(topInset, vh - bottomInset - cardHeight);
  const clampedTop = Math.round(Math.min(Math.max(top, topInset), maxTop));

  return {
    left,
    top: clampedTop,
    width: Math.round(effectiveWidth),
    placement: placeBelow ? "below" : "above",
    arrowLeft: Math.round(
      Math.min(Math.max(anchorPoint.x - left, 22), effectiveWidth - 22)
    ),
  };
}

export default function PopupCard({
  title = "You are here",
  areaLabel = "Location name unavailable",
  latitude = null,
  longitude = null,
  zoneStatus = "UNAVAILABLE",
  isLiveTracking = false,
  isTelemetryOpen = false,
  anchorPoint = null,
  reserveTelemetryTop = false,
  shelters = [],
  emptyMessage = "Allow location to see distance to the nearest shelter.",
  onToggleTelemetry,
  onSelectShelter,
  onClose,
}) {
  const badge = BADGE_MAP[zoneStatus] || BADGE_MAP.UNAVAILABLE;
  const coordsText = formatCardinalCoords(latitude, longitude, 5);
  const nearestOne = Array.isArray(shelters) ? shelters.slice(0, 1) : [];

  const clamped = computeClampedCardPosition(anchorPoint, {
    cardWidth: 304,
    cardHeight: 196,
    topInset: reserveTelemetryTop ? 270 : 76,
    bottomInset: 102,
    sideInset: 12,
    gap: 14,
  });

  const anchoredStyle = clamped
    ? {
        left: `${clamped.left}px`,
        top: `${clamped.top}px`,
        width: `${clamped.width}px`,
        right: "auto",
        bottom: "auto",
      }
    : undefined;

  return (
    <section
      className={`ds-popup-card ds-popup-card--pill ${
        clamped ? `ds-popup-card--anchored ds-popup-card--${clamped.placement}` : ""
      }`}
      style={anchoredStyle}
      aria-label={title}
      onClick={stopBubble}
      onPointerDown={stopBubble}
      onTouchStart={stopBubble}
    >
      <div className="ds-popup-header ds-popup-header--divided">
        <div className="ds-popup-title-row">
          <MapPin
            size={16}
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
              onClick={(e) => {
                e.stopPropagation();
                onClose();
              }}
              aria-label="Close popup card"
            >
              <X size={15} strokeWidth={2} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      <div className="ds-popup-body">
        <div className="ds-popup-area">{areaLabel}</div>
        <p className="ds-popup-coords">{coordsText}</p>

        <button
          type="button"
          className={`ds-popup-telemetry-btn ${isTelemetryOpen ? "active" : ""}`}
          aria-expanded={isTelemetryOpen}
          onClick={(e) => {
            e.stopPropagation();
            onToggleTelemetry?.();
          }}
        >
          <Activity size={14} strokeWidth={2.2} aria-hidden="true" />
          <span>Live telemetry</span>
        </button>
      </div>

      <div className="ds-popup-bottom-shelters">
        <div className="ds-popup-shelters-head">
          <span className="ds-popup-section-label">NEAREST SHELTER</span>
        </div>

        {nearestOne.length === 0 ? (
          <p className="ds-popup-empty-shelter">{emptyMessage}</p>
        ) : (
          <div className="ds-shelter-list ds-shelter-list--compact">
            {nearestOne.map((shelter, idx) => {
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
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectShelter?.(shelter, key);
                  }}
                >
                  <Home
                    size={14}
                    strokeWidth={1.85}
                    className="ds-shelter-icon"
                    aria-hidden="true"
                  />
                  <span className="ds-shelter-copy">
                    <span className="ds-shelter-name">
                      {shelter.name || "Unnamed shelter"}
                    </span>
                    {shelter.isSample && (
                      <span className="ds-sample-shelter-badge ds-sample-shelter-badge--inline">
                        {shelter.sampleLabel || SAMPLE_SHELTER_LABEL}
                      </span>
                    )}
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

      {clamped && (
        <span
          className="ds-popup-anchor-arrow"
          style={{ left: `${clamped.arrowLeft}px` }}
          aria-hidden="true"
        />
      )}
    </section>
  );
}
