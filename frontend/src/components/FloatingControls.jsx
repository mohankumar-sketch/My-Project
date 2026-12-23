import { LocateFixed, Home } from "lucide-react";
import RiskLegend from "./RiskLegend.jsx";

export default function FloatingControls({
  isLocating = false,
  isLocationActive = false,
  isSheltersOpen = false,
  shelterCount = 0,
  onLocationClick,
  onSheltersClick,
  lifted = false,
}) {
  return (
    <div
      className={`ds-bottom-left-stack ${lifted ? "ds-bottom-left-stack--lifted" : ""}`}
      role="region"
      aria-label="Location, nearby shelters, and risk legend"
    >
      <button
        type="button"
        className={`ds-float-btn ${isLocationActive ? "active" : ""}`}
        aria-label="My location"
        aria-pressed={isLocationActive}
        disabled={isLocating}
        onClick={onLocationClick}
      >
        <span className="ds-float-btn-face">
          <LocateFixed size={20} strokeWidth={1.75} aria-hidden="true" />
        </span>
      </button>

      <button
        type="button"
        className={`ds-float-btn ds-shelter-toggle-btn ${isSheltersOpen ? "active-red" : ""}`}
        aria-label="Nearby shelters"
        aria-pressed={isSheltersOpen}
        onClick={onSheltersClick}
      >
        <span className="ds-float-btn-face">
          <Home size={20} strokeWidth={1.75} aria-hidden="true" />
        </span>
        {shelterCount > 0 && (
          <span className="ds-float-count-badge" aria-label={`${shelterCount} shelters in range`}>
            {shelterCount > 99 ? "99+" : shelterCount}
          </span>
        )}
      </button>

      <RiskLegend highLabel="High" lowLabel="Low" />
    </div>
  );
}
