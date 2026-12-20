import { Shield, ChevronRight, X } from "lucide-react";

export default function PopupCard({
  title = "Nearest shelters",
  latitude = null,
  longitude = null,
  shelters = [],
  emptyMessage = "No eligible shelter records available.",
  onSelectShelter,
  onClose,
}) {
  const hasCoords =
    typeof latitude === "number" &&
    Number.isFinite(latitude) &&
    typeof longitude === "number" &&
    Number.isFinite(longitude);

  return (
    <section className="ds-popup-card" aria-label={title}>
      <div className="ds-popup-header">
        <div>
          <h2 className="ds-popup-title">{title}</h2>
          <p className="ds-popup-coords">
            {hasCoords
              ? `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`
              : "Coordinates unavailable"}
          </p>
        </div>
        {onClose && (
          <button
            type="button"
            className="ds-popup-close"
            onClick={onClose}
            aria-label="Close popup card"
          >
            <X size={15} strokeWidth={1.75} aria-hidden="true" />
          </button>
        )}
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
              ? `Cap: ${shelter.capacity ?? "Unknown"}`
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
                  <div className="ds-shelter-meta">{statusText}</div>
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
