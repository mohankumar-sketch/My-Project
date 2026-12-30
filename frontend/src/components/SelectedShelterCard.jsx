import { X, Home } from "lucide-react";
import { computeClampedCardPosition, isAnchorPointVisible } from "./PopupCard.jsx";
import ShelterDetailsBlock from "./ShelterDetailsBlock.jsx";

export default function SelectedShelterCard({
  shelter,
  cachedGeo = null,
  routeInfo = null,
  routeLoading = false,
  routeNotice = null,
  userLocation = null,
  anchorPoint = null,
  onLocate,
  onRoute,
  onClose,
}) {
  if (!shelter) return null;

  // Match "You are here": hide only when the shelter pointer leaves the visible map,
  // and restore automatically when the pointer returns into view.
  if (anchorPoint && !isAnchorPointVisible(anchorPoint)) {
    return null;
  }

  const hasStatus = Boolean(routeLoading || routeNotice || routeInfo?.warning);
  const clamped = computeClampedCardPosition(anchorPoint, {
    cardWidth: 296,
    cardHeight: hasStatus ? 236 : 212,
    topInset: 74,
    bottomInset: 56,
    sideInset: 12,
    gap: 24,
    avoidControls: true,
    preferPlacement: "above",
  });

  const anchoredStyle = clamped
    ? {
      left: `${clamped.left}px`,
      top: `${clamped.top}px`,
      width: `${clamped.width}px`,
    }
    : undefined;

  const isHorizontalPlacement =
    clamped && (clamped.placement === "left" || clamped.placement === "right");
  const arrowStyle = clamped
    ? isHorizontalPlacement
      ? { top: `${clamped.arrowTop}px` }
      : { left: `${clamped.arrowLeft}px` }
    : undefined;

  return (
    <section
      className={`ds-selected-shelter-card ${clamped
        ? `ds-selected-shelter-card--anchored ds-selected-shelter-card--${clamped.placement}`
        : "ds-selected-shelter-card--floating"
        }`}
      style={anchoredStyle}
      role="region"
      aria-label="Selected shelter details"
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
    >
      <div className="ds-selected-shelter-head">
        <div className="ds-selected-shelter-title-row">
          <Home size={15} strokeWidth={2} className="ds-selected-shelter-icon" aria-hidden="true" />
          <div className="ds-selected-shelter-name-wrap">
            <h2 className="ds-selected-shelter-name">
              {shelter.name || "Unnamed shelter"}
            </h2>
            {shelter.isSample && (
              <span className="ds-shelter-sample-badge">
                {shelter.sampleLabel || "Sample - not a real shelter"}
              </span>
            )}
          </div>
        </div>

        <button
          type="button"
          className="ds-selected-shelter-close"
          onClick={(e) => {
            e.stopPropagation();
            onClose?.();
          }}
          aria-label="Close selected shelter and route"
        >
          <X size={15} strokeWidth={2.2} aria-hidden="true" />
        </button>
      </div>

      <ShelterDetailsBlock
        shelter={shelter}
        cachedGeo={cachedGeo}
        routeInfo={routeInfo}
        userLocation={userLocation}
        compact
        onLocate={onLocate}
        onRoute={onRoute}
      />

      {routeLoading && (
        <p className="ds-selected-shelter-status">Calculating road route…</p>
      )}
      {!routeLoading && routeNotice && (
        <p className="ds-selected-shelter-status ds-selected-shelter-status--warn">
          {routeNotice}
        </p>
      )}
      {!routeLoading && routeInfo?.warning && (
        <p className="ds-selected-shelter-status ds-selected-shelter-status--warn">
          {routeInfo.warning}
        </p>
      )}

      {clamped && (
        <span
          className="ds-selected-shelter-arrow"
          style={arrowStyle}
          aria-hidden="true"
        />
      )}
    </section>
  );
}
