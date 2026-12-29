import { Info, X } from "lucide-react";

export default function MapAttribution({
  open = false,
  mapType = "standard",
  hasOsmShelterSource = false,
  onToggle,
  onClose,
}) {
  const isSatellite = mapType === "satellite";
  const isWindy = mapType === "windy";

  return (
    <div className="ds-attrib-anchor">
      {open && (
        <div
          className="ds-attrib-popover"
          role="dialog"
          aria-label="Map and data attribution"
        >
          <div className="ds-attrib-popover-head">
            <strong>Data Attribution</strong>
            <button
              type="button"
              className="ds-attrib-close"
              onClick={onClose}
              aria-label="Close attribution"
            >
              <X size={13} strokeWidth={2} aria-hidden="true" />
            </button>
          </div>
          {isWindy ? (
            <p className="ds-attrib-text">
              Weather forecast map{" "}
              <a
                href="https://www.windy.com/"
                target="_blank"
                rel="noreferrer"
              >
                © Windy.com
              </a>{" "}
              (Map Forecast API).
            </p>
          ) : isSatellite ? (
            <p className="ds-attrib-text">
              Satellite imagery{" "}
              <a
                href="https://www.esri.com/"
                target="_blank"
                rel="noreferrer"
              >
                © Esri
              </a>{" "}
              — Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community.
            </p>
          ) : (
            <p className="ds-attrib-text">
              Map tiles{" "}
              <a
                href="https://www.openstreetmap.org/copyright"
                target="_blank"
                rel="noreferrer"
              >
                © OpenStreetMap contributors
              </a>{" "}
              (ODbL).
            </p>
          )}
          {hasOsmShelterSource && (
            <p className="ds-attrib-text">
              Shelter locations: OpenStreetMap contributors (ODbL), unverified.
            </p>
          )}
        </div>
      )}

      <button
        type="button"
        className={`ds-attrib-btn ${open ? "active" : ""}`}
        onClick={onToggle}
        aria-label={
          isWindy
            ? "Map attribution (Windy.com)"
            : isSatellite
              ? "Map attribution (Esri World Imagery)"
              : "Map attribution (OpenStreetMap)"
        }
        aria-expanded={open}
        title={
          isWindy
            ? "Weather forecast map © Windy.com"
            : isSatellite
              ? "Tiles © Esri — Maxar, Earthstar Geographics, GIS User Community"
              : "© OpenStreetMap contributors"
        }
      >
        <Info size={14} strokeWidth={2} aria-hidden="true" />
      </button>
    </div>
  );
}
