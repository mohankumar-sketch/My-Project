import { LocateFixed } from "lucide-react";
import RiskLegend from "./RiskLegend.jsx";

export default function FloatingControls({
  isLocating = false,
  isLocationActive = false,
  onLocationClick,
}) {
  return (
    <div
      className="ds-bottom-left-stack"
      role="region"
      aria-label="Location and risk legend"
    >
      <button
        type="button"
        className={`ds-float-btn ${isLocationActive ? "active" : ""}`}
        aria-label="My location"
        aria-pressed={isLocationActive}
        disabled={isLocating}
        onClick={onLocationClick}
      >
        <LocateFixed size={20} strokeWidth={1.75} aria-hidden="true" />
      </button>

      <RiskLegend highLabel="High" lowLabel="Low" />
    </div>
  );
}
