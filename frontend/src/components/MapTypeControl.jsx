import { useEffect, useRef, useState } from "react";
import { Layers, Check } from "lucide-react";
import { MAP_TYPES } from "../map/shelter_map.js";

const MAP_TYPE_OPTIONS = [
  MAP_TYPES.standard,
  MAP_TYPES.satellite,
  MAP_TYPES.windy,
];

export default function MapTypeControl({
  mapType = "standard",
  onMapTypeChange,
}) {
  const [layersOpen, setLayersOpen] = useState(false);
  const wrapRef = useRef(null);

  useEffect(() => {
    if (!layersOpen) return undefined;
    function handleOutside(event) {
      if (wrapRef.current && !wrapRef.current.contains(event.target)) {
        setLayersOpen(false);
      }
    }
    function handleKey(event) {
      if (event.key === "Escape") {
        setLayersOpen(false);
      }
    }
    document.addEventListener("pointerdown", handleOutside);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("pointerdown", handleOutside);
      document.removeEventListener("keydown", handleKey);
    };
  }, [layersOpen]);

  return (
    <div className="ds-top-right-layers" ref={wrapRef}>
      <button
        type="button"
        className={`ds-float-btn ds-float-btn--round ${
          layersOpen || mapType !== "standard" ? "active-ai" : ""
        }`}
        aria-label="Map type"
        aria-haspopup="menu"
        aria-expanded={layersOpen}
        onClick={() => setLayersOpen((prev) => !prev)}
      >
        <span className="ds-float-btn-face ds-float-btn-face--pill ds-float-btn-face--round">
          <Layers size={19} strokeWidth={1.85} aria-hidden="true" />
        </span>
      </button>

      {layersOpen && (
        <div
          className="ds-layers-menu ds-layers-menu--top-right"
          role="menu"
          aria-label="Map types"
        >
          {MAP_TYPE_OPTIONS.map((opt) => {
            const active = mapType === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                className={`ds-layers-menu-item ${active ? "active" : ""}`}
                onClick={() => {
                  onMapTypeChange?.(opt.id);
                  setLayersOpen(false);
                }}
              >
                <span>{opt.label}</span>
                {active && <Check size={14} strokeWidth={2.5} aria-hidden="true" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
