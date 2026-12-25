import { LocateFixed, MessageCircle, Home } from "lucide-react";
import RiskLegend from "./RiskLegend.jsx";

export default function FloatingControls({
  isLocating = false,
  isLocationActive = false,
  isAssistantOpen = false,
  isSheltersOpen = false,
  shelterCount = 0,
  onLocationClick,
  onAssistantClick,
  onSheltersClick,
}) {
  return (
    <div
      className="ds-bottom-left-stack"
      role="region"
      aria-label="Location, AlertX AI, nearby shelters, and risk legend"
    >
      <button
        type="button"
        className={`ds-float-btn ${isLocationActive ? "active" : ""}`}
        aria-label="My location"
        aria-pressed={isLocationActive}
        disabled={isLocating}
        onClick={onLocationClick}
      >
        <span className="ds-float-btn-face ds-float-btn-face--pill">
          <LocateFixed size={20} strokeWidth={1.85} aria-hidden="true" />
        </span>
      </button>

      <button
        type="button"
        className={`ds-float-btn ds-float-btn--round ${isAssistantOpen ? "active-ai" : ""}`}
        aria-label="AlertX AI"
        aria-pressed={isAssistantOpen}
        onClick={onAssistantClick}
      >
        <span className="ds-float-btn-face ds-float-btn-face--pill ds-float-btn-face--round">
          <MessageCircle size={20} strokeWidth={1.85} aria-hidden="true" />
        </span>
      </button>

      <button
        type="button"
        className={`ds-float-btn ds-shelter-toggle-btn ds-float-btn--round ${isSheltersOpen ? "active-red" : ""}`}
        aria-label="Nearby shelters"
        aria-pressed={isSheltersOpen}
        onClick={onSheltersClick}
      >
        <span className="ds-float-btn-face ds-float-btn-face--pill ds-float-btn-face--round">
          <Home size={20} strokeWidth={1.85} aria-hidden="true" />
        </span>
        {shelterCount > 0 && (
          <span
            className="ds-float-count-badge"
            aria-label={`${shelterCount} shelters in range`}
          >
            {shelterCount > 99 ? "99+" : shelterCount}
          </span>
        )}
      </button>

      <RiskLegend highLabel="High" lowLabel="Low" />
    </div>
  );
}
