import { X, Home, MapPin } from "lucide-react";
import { formatShelterLocationFields } from "../utils/nearby_shelters.js";
import { SAMPLE_SHELTER_LABEL } from "../utils/shelter_loader.js";
import { computeClampedCardPosition } from "./PopupCard.jsx";

export default function SelectedShelterCard({
  shelter,
  cachedGeo = null,
  routeInfo = null,
  routeLoading = false,
  routeNotice = null,
  anchorPoint = null,
  onClose,
}) {
  if (!shelter) return null;

  const { locality, district } = formatShelterLocationFields(shelter, cachedGeo);
  const villageOrTownText = locality || "Not listed";
  const districtText = district || "Unknown";

  let distanceText = "—";
  if (
    routeInfo &&
    typeof routeInfo.distanceKm === "number" &&
    Number.isFinite(routeInfo.distanceKm)
  ) {
    const eta =
      routeInfo.etaMinutes !== null && routeInfo.etaMinutes !== undefined
        ? ` · ETA ${routeInfo.etaMinutes} min`
        : "";
    const modeNote = routeInfo.approximate ? " (straight-line)" : " by road";
    distanceText = `${routeInfo.distanceKm} km${modeNote}${eta}`;
  } else if (
    typeof shelter.distanceKm === "number" &&
    Number.isFinite(shelter.distanceKm)
  ) {
    distanceText = `${shelter.distanceKm.toFixed(1)} km (straight-line)`;
  }

  const hasStatus = Boolean(routeLoading || routeNotice || routeInfo?.warning);
  const clamped = computeClampedCardPosition(anchorPoint, {
    cardWidth: 292,
    cardHeight: hasStatus ? 168 : shelter.isSample ? 146 : 128,
    topInset: 74,
    bottomInset: 102,
    sideInset: 12,
    gap: 18,
  });

  const anchoredStyle = clamped
    ? {
        left: `${clamped.left}px`,
        top: `${clamped.top}px`,
        width: `${clamped.width}px`,
      }
    : undefined;

  return (
    <section
      className={`ds-selected-shelter-card ${
        clamped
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
              <span className="ds-sample-shelter-badge ds-sample-shelter-badge--inline">
                {shelter.sampleLabel || SAMPLE_SHELTER_LABEL}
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

      <div className="ds-selected-shelter-meta">
        <div className="ds-selected-shelter-row">
          <MapPin size={13} strokeWidth={2} aria-hidden="true" />
          <span>
            <strong>Village/Town:</strong> {villageOrTownText}
          </span>
        </div>
        <div className="ds-selected-shelter-row">
          <span className="ds-selected-shelter-spacer" aria-hidden="true" />
          <span>
            <strong>District:</strong> {districtText}
          </span>
        </div>
        <div className="ds-selected-shelter-row ds-selected-shelter-dist-row">
          <span className="ds-selected-shelter-spacer" aria-hidden="true" />
          <span>
            <strong>Distance:</strong>{" "}
            <strong className="ds-selected-shelter-dist-val">{distanceText}</strong>
          </span>
        </div>
      </div>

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
          style={{ left: `${clamped.arrowLeft}px` }}
          aria-hidden="true"
        />
      )}
    </section>
  );
}
