import { Info, X } from "lucide-react";

export default function MapAttribution({
  open = false,
  hasOsmShelterSource = false,
  onToggle,
  onClose,
}) {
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
        aria-label="Map attribution (OpenStreetMap)"
        aria-expanded={open}
        title="© OpenStreetMap contributors"
      >
        <Info size={14} strokeWidth={2} aria-hidden="true" />
      </button>
    </div>
  );
}
