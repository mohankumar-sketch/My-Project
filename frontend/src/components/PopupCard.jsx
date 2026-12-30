import { Home, ChevronRight, X, MapPin, Activity } from "lucide-react";
import { formatCardinalCoords } from "../services/locationService.js";
import { formatElevationMeters } from "./LiveTelemetryPanel.jsx";

const BADGE_MAP = {
  GREEN: { label: "SAFE", className: "ds-status-badge--safe" },
  ORANGE: { label: "ORANGE", className: "ds-status-badge--orange" },
  RED: { label: "RED", className: "ds-status-badge--red" },
  UNAVAILABLE: { label: "UNAVAILABLE", className: "ds-status-badge--unavailable" },
  UNCONFIRMED: { label: "Unconfirmed", className: "ds-status-badge--unavailable" },
};

function stopBubble(e) {
  e.stopPropagation();
}

function overlapArea(a, b) {
  const x = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
  const y = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  return x * y;
}

export function isAnchorPointVisible(anchorPoint) {
  if (
    !anchorPoint ||
    typeof anchorPoint.x !== "number" ||
    typeof anchorPoint.y !== "number" ||
    typeof anchorPoint.width !== "number" ||
    typeof anchorPoint.height !== "number"
  ) {
    return false;
  }
  return (
    anchorPoint.x >= 0 &&
    anchorPoint.x <= anchorPoint.width &&
    anchorPoint.y >= 0 &&
    anchorPoint.y <= anchorPoint.height
  );
}

export function computeClampedCardPosition(
  anchorPoint,
  {
    cardWidth = 300,
    cardHeight = 205,
    topInset = 76,
    bottomInset = 56,
    sideInset = 12,
    gap = 14,
    avoidControls = true,
    preferPlacement = "above",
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
  const pointerVisible = isAnchorPointVisible(anchorPoint);

  // Exact obstacle regions matching app.css (top pill bar, bottom-left stack, legend, attribution).
  const obstacles = [
    { left: 0, top: 0, right: vw, bottom: topInset },
  ];
  if (avoidControls) {
    // Bottom-left vertical buttons (My location, Chat, Shelters)
    obstacles.push({ left: 0, top: Math.max(0, vh - 210), right: 66, bottom: vh });
    // Bottom horizontal risk legend pill
    obstacles.push({ left: 0, top: Math.max(0, vh - 56), right: 168, bottom: vh });
    // Bottom-right attribution info button
    obstacles.push({
      left: Math.max(0, vw - 56),
      top: Math.max(0, vh - 56),
      right: vw,
      bottom: vh,
    });
  } else {
    obstacles.push({ left: 0, top: Math.max(0, vh - bottomInset), right: vw, bottom: vh });
  }

  const effectiveWidth = Math.round(
    Math.min(cardWidth, Math.max(200, vw - sideInset * 2 - (avoidControls ? 54 : 0)))
  );
  const fullWidth = Math.round(Math.min(cardWidth, Math.max(220, vw - sideInset * 2)));
  const maxTopGlobal = Math.max(topInset, vh - bottomInset - cardHeight);

  const clampRect = (rawLeft, rawTop, width, placement) => {
    const maxLeft = Math.max(sideInset, vw - width - sideInset);
    let left = Math.round(Math.min(Math.max(rawLeft, sideInset), maxLeft));
    let top = Math.round(Math.min(Math.max(rawTop, topInset), maxTopGlobal));

    // If card sits low enough to touch the bottom-left button column, shift right past it
    // (narrowing to available width when needed) so "below" stays cleanly clear of buttons.
    if (avoidControls && top + cardHeight > vh - 210 && left < 66) {
      const availWidth = vw - 66 - sideInset;
      if (availWidth >= 200) {
        width = Math.min(width, availWidth);
        left = 66;
      }
    }
    // If card sits low enough to touch the bottom legend, nudge above the legend if room exists.
    if (avoidControls && top + cardHeight > vh - 56 && left < 168) {
      const nudgedTop = Math.round(vh - 56 - cardHeight);
      if (nudgedTop >= topInset) {
        top = nudgedTop;
      }
    }

    const rect = { left, top, right: left + width, bottom: top + cardHeight };
    let score = 0;
    for (const obs of obstacles) {
      score += overlapArea(rect, obs);
    }
    // Strongly penalize covering the exact GPS/searched pointer itself so the card
    // genuinely flips around the pointer instead of clamping on top of it.
    const pointerBox = {
      left: anchorPoint.x - 10,
      top: anchorPoint.y - 10,
      right: anchorPoint.x + 10,
      bottom: anchorPoint.y + 10,
    };
    score += overlapArea(rect, pointerBox) * 100;

    return {
      left,
      top,
      width,
      placement,
      score,
      pointerVisible,
      arrowLeft: Math.round(Math.min(Math.max(anchorPoint.x - left, 20), width - 20)),
      arrowTop: Math.round(Math.min(Math.max(anchorPoint.y - top, 20), cardHeight - 20)),
    };
  };

  const aboveCandidate = clampRect(
    anchorPoint.x - fullWidth / 2,
    anchorPoint.y - gap - cardHeight,
    fullWidth,
    "above"
  );
  const belowCandidate = clampRect(
    anchorPoint.x - fullWidth / 2,
    anchorPoint.y + gap,
    fullWidth,
    "below"
  );
  const rightCandidate = clampRect(
    anchorPoint.x + gap,
    anchorPoint.y - cardHeight / 2,
    effectiveWidth,
    "right"
  );
  const leftCandidate = clampRect(
    anchorPoint.x - gap - effectiveWidth,
    anchorPoint.y - cardHeight / 2,
    effectiveWidth,
    "left"
  );

  const candidates =
    preferPlacement === "below"
      ? [belowCandidate, rightCandidate, leftCandidate, aboveCandidate]
      : [aboveCandidate, belowCandidate, rightCandidate, leftCandidate];

  // Prefer zero-overlap in order: above, below, right, left; otherwise pick minimum overlap.
  let best = candidates[0];
  for (let i = 1; i < candidates.length; i += 1) {
    if (candidates[i].score < best.score) {
      best = candidates[i];
    }
  }

  return best;
}

function formatWeatherVal(val, unit) {
  return typeof val === "number" && Number.isFinite(val)
    ? `${val.toFixed(1)} ${unit}`
    : "Unconfirmed";
}

export default function PopupCard({
  title = "You are here",
  mode = "gps",
  areaLabel = "Location name unavailable",
  latitude = null,
  longitude = null,
  zoneStatus = "UNAVAILABLE",
  isLiveTracking = false,
  isTelemetryOpen = false,
  weatherSummary = null,
  anchorPoint = null,
  reserveTelemetryTop = false,
  shelters = [],
  emptyMessage = "Allow location to see distance to the nearest shelter.",
  onToggleTelemetry,
  onSelectShelter,
  onClose,
}) {
  // Hide only when the anchored pointer leaves the visible map; parent keeps show state true so it restores.
  if (anchorPoint && !isAnchorPointVisible(anchorPoint)) {
    return null;
  }

  const isLocated = mode === "located";
  const badgeKey =
    isLocated && zoneStatus === "UNAVAILABLE" ? "UNCONFIRMED" : zoneStatus;
  const badge = BADGE_MAP[badgeKey] || BADGE_MAP.UNAVAILABLE;
  const coordsText = formatCardinalCoords(latitude, longitude, 5);
  const nearestOne = Array.isArray(shelters) ? shelters.slice(0, 1) : [];

  const cardHeight = isLocated ? 248 : 196;
  const clamped = computeClampedCardPosition(anchorPoint, {
    cardWidth: 304,
    cardHeight,
    topInset: reserveTelemetryTop ? 270 : 76,
    bottomInset: 56,
    sideInset: 12,
    gap: 18,
    avoidControls: true,
    preferPlacement: "below",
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

  const isHorizontalPlacement =
    clamped && (clamped.placement === "left" || clamped.placement === "right");
  const arrowStyle = clamped
    ? isHorizontalPlacement
      ? { top: `${clamped.arrowTop}px` }
      : { left: `${clamped.arrowLeft}px` }
    : undefined;

  const hazardLabel =
    zoneStatus === "RED"
      ? "RED (Critical)"
      : zoneStatus === "ORANGE"
        ? "ORANGE (High)"
        : zoneStatus === "GREEN"
          ? "GREEN (Low)"
          : "Unconfirmed";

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
            className={`ds-popup-pin ${isLocated ? "ds-popup-pin--located" : ""}`}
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

        {isLocated ? (
          <div className="ds-located-weather-grid" aria-label="Hazard and weather summary">
            <div className="ds-located-weather-cell">
              <span className="ds-located-weather-label">Hazard</span>
              <strong className="ds-located-weather-value">
                {weatherSummary?.loading ? "Checking…" : hazardLabel}
              </strong>
            </div>
            <div className="ds-located-weather-cell">
              <span className="ds-located-weather-label">Wind</span>
              <strong className="ds-located-weather-value">
                {weatherSummary?.loading
                  ? "…"
                  : formatWeatherVal(weatherSummary?.windSpeedKmh, "km/h")}
              </strong>
            </div>
            <div className="ds-located-weather-cell">
              <span className="ds-located-weather-label">Pressure</span>
              <strong className="ds-located-weather-value">
                {weatherSummary?.loading
                  ? "…"
                  : formatWeatherVal(weatherSummary?.pressureHpa, "hPa")}
              </strong>
            </div>
            <div className="ds-located-weather-cell">
              <span className="ds-located-weather-label">Precip</span>
              <strong className="ds-located-weather-value">
                {weatherSummary?.loading
                  ? "…"
                  : formatWeatherVal(weatherSummary?.precipMm, "mm")}
              </strong>
            </div>
            <div className="ds-located-weather-cell ds-located-weather-cell--span2 ds-located-weather-cell--inline">
              <span className="ds-located-weather-label">Elevation</span>
              <strong className="ds-located-weather-value">
                {weatherSummary?.loading
                  ? "…"
                  : typeof weatherSummary?.elevationM === "number" &&
                      Number.isFinite(weatherSummary.elevationM)
                    ? formatElevationMeters(weatherSummary.elevationM)
                    : "Unconfirmed"}
              </strong>
            </div>
          </div>
        ) : (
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
        )}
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
                      <span className="ds-shelter-sample-inline">
                        {shelter.sampleLabel || "Sample - not a real shelter"}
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
          style={arrowStyle}
          aria-hidden="true"
        />
      )}
    </section>
  );
}
