import { useMemo, useState } from "react";
import {
  X,
  Search,
  ChevronRight,
  MapPin,
  ShieldCheck,
  ShieldQuestion,
} from "lucide-react";
import { formatShelterAddress } from "../utils/nearby_shelters.js";
import ShelterDetailsBlock from "./ShelterDetailsBlock.jsx";

function getShelterKey(shelter, idx = 0) {
  return (
    shelter?.id ??
    `${shelter?.name ?? "shelter"}-${shelter?.latitude ?? idx}-${shelter?.longitude ?? idx}`
  );
}

export default function NearbySheltersPanel({
  nearbyState,
  allSheltersByDistance = [],
  allShelters = [],
  shelterGeoMap = {},
  highlightedKey = null,
  hasOsmSource = false,
  districts = [],
  manualDistrict = "",
  locationUnavailableReason = null,
  userLocation = null,
  onLocateShelter,
  onRouteShelter,
  onSelectShelter,
  onSelectDistrict,
  onRequestLocation,
  onClose,
}) {
  const [filterQuery, setFilterQuery] = useState("");
  const [expandedKey, setExpandedKey] = useState(null);

  const state = nearbyState?.state ?? "location_required";
  const hasLocation = state !== "location_required";
  const excludedRedZoneCount = nearbyState?.excludedRedZoneCount ?? 0;

  // Base list: real (unverified) shelters first, then samples; nearest first when location is available.
  const baseShelters = useMemo(() => {
    const source =
      allSheltersByDistance.length > 0
        ? allSheltersByDistance
        : Array.isArray(nearbyState?.nearestShelters) && nearbyState.nearestShelters.length > 0
          ? nearbyState.nearestShelters
          : Array.isArray(allShelters)
            ? allShelters
            : [];
    return [...source].sort((a, b) => {
      const sA = a?.isSample ? 1 : 0;
      const sB = b?.isSample ? 1 : 0;
      return sA - sB;
    });
  }, [allSheltersByDistance, nearbyState?.nearestShelters, allShelters]);

  const hasSampleShelters = useMemo(
    () => baseShelters.some((s) => Boolean(s?.isSample)),
    [baseShelters]
  );

  const filteredShelters = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    if (!q) return baseShelters;
    return baseShelters.filter((s) =>
      [s?.name, s?.district, s?.mandal, s?.village]
        .filter((part) => typeof part === "string" && part.trim() !== "")
        .some((part) => part.toLowerCase().includes(q))
    );
  }, [baseShelters, filterQuery]);

  const hasQuery = filterQuery.trim() !== "";

  function toggleExpand(key) {
    setExpandedKey((prev) => (prev === key ? null : key));
  }

  return (
    <section
      className="ds-shelters-window"
      role="dialog"
      aria-label="All shelters"
    >
      <div className="ds-shelters-window-head">
        <div className="ds-shelters-title-wrap">
          <h2 className="ds-shelters-title">Shelters</h2>
          <p className="ds-shelters-subtitle">
            {hasLocation
              ? state === "all_green"
                ? "No active hazard zones within 15 km · Sorted nearest first"
                : `${filteredShelters.length} shelter${filteredShelters.length === 1 ? "" : "s"} · Nearest first`
              : "Location access needed for distances"}
          </p>
          <p className="ds-shelters-demo-note" role="note">
            Demo data{hasSampleShelters ? " · Real shelters shown first, then samples" : ""}
          </p>
        </div>
        <button
          type="button"
          className="ds-shelters-close"
          onClick={onClose}
          aria-label="Close shelters view"
        >
          <X size={18} strokeWidth={2} aria-hidden="true" />
        </button>
      </div>

      <div className="ds-shelters-search-wrap">
        <Search
          size={16}
          strokeWidth={2}
          className="ds-shelters-search-icon"
          aria-hidden="true"
        />
        <input
          type="search"
          className="ds-shelters-search-input"
          placeholder="Search shelters by name or area..."
          value={filterQuery}
          onChange={(e) => setFilterQuery(e.target.value)}
          aria-label="Search shelters by name or area"
        />
        {hasQuery && (
          <button
            type="button"
            className="ds-shelters-search-clear"
            onClick={() => setFilterQuery("")}
            aria-label="Clear shelter search"
          >
            <X size={14} strokeWidth={2} aria-hidden="true" />
          </button>
        )}
      </div>

      <div className="ds-shelters-body">
        {!hasLocation && (
          <div className="ds-shelters-state-card ds-shelters-state-card--compact">
            <p className="ds-shelters-state-text">
              {locationUnavailableReason
                ? `Location access is unavailable (${locationUnavailableReason}).`
                : "Location access is unavailable. Allow location to sort by distance, or pick a district manually."}
            </p>
            <div className="ds-shelters-inline-actions">
              <button
                type="button"
                className="ds-shelters-action-btn"
                onClick={onRequestLocation}
              >
                <MapPin size={14} strokeWidth={2} aria-hidden="true" />
                <span>Allow location</span>
              </button>
              {districts.length > 0 && (
                <select
                  id="manual-district-select"
                  className="ds-shelters-select"
                  aria-label="Select district manually"
                  value={manualDistrict}
                  onChange={(e) => onSelectDistrict?.(e.target.value)}
                >
                  <option value="">District…</option>
                  {districts.map((dist) => (
                    <option key={dist} value={dist}>
                      {dist}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>
        )}

        {excludedRedZoneCount > 0 && (
          <p className="ds-shelters-red-note" role="status">
            {excludedRedZoneCount} shelter{excludedRedZoneCount === 1 ? "" : "s"}{" "}
            inside red zone, not recommended — excluded from list and routing.
          </p>
        )}

        {baseShelters.length === 0 ? (
          <div className="ds-shelters-state-card">
            <p className="ds-shelters-state-text">No shelter data available yet</p>
          </div>
        ) : filteredShelters.length === 0 ? (
          <div className="ds-shelters-state-card">
            <p className="ds-shelters-state-text">No shelters found</p>
          </div>
        ) : (
          <div className="ds-shelters-list">
            {filteredShelters.map((shelter, idx) => {
              const key = getShelterKey(shelter, idx);
              const isHighlighted = highlightedKey === key;
              const isExpanded = expandedKey === key;
              const isVerified = shelter?.verificationStatus === "verified";
              const cachedGeo = shelterGeoMap[key] ?? null;
              const address = formatShelterAddress(shelter, cachedGeo);
              const distanceText =
                typeof shelter?.distanceKm === "number" &&
                  Number.isFinite(shelter.distanceKm)
                  ? `${shelter.distanceKm.toFixed(1)} km`
                  : "—";

              return (
                <div
                  key={key}
                  className={`ds-shelter-window-card ${isHighlighted ? "highlighted" : ""} ${
                    isExpanded ? "expanded" : ""
                  }`}
                >
                  <button
                    type="button"
                    className="ds-shelter-window-row ds-shelter-window-row--toggle"
                    aria-expanded={isExpanded}
                    onClick={() => toggleExpand(key)}
                  >
                    <div className="ds-shelter-item-main">
                      <div className="ds-shelter-item-top">
                        <span className="ds-shelter-item-name">
                          {shelter.name || "Unnamed shelter"}
                        </span>
                        <span
                          className={`ds-shelter-verify-badge ${
                            isVerified
                              ? "ds-shelter-verify-badge--verified"
                              : "ds-shelter-verify-badge--unverified"
                          }`}
                        >
                          {isVerified ? (
                            <ShieldCheck size={11} strokeWidth={2} aria-hidden="true" />
                          ) : (
                            <ShieldQuestion size={11} strokeWidth={2} aria-hidden="true" />
                          )}
                          <span>{isVerified ? "Verified" : "Unverified"}</span>
                        </span>
                        {shelter?.isSample && (
                          <span className="ds-shelter-sample-badge">
                            {shelter.sampleLabel || "Sample - not a real shelter"}
                          </span>
                        )}
                      </div>
                      <span className="ds-shelter-address">{address}</span>
                    </div>

                    <span className="ds-shelter-item-dist">
                      {distanceText}
                      <ChevronRight
                        size={15}
                        strokeWidth={2.2}
                        className={`ds-shelter-chevron ${isExpanded ? "rotated" : ""}`}
                        aria-hidden="true"
                      />
                    </span>
                  </button>

                  <div
                    className={`ds-shelter-expand ${isExpanded ? "open" : ""}`}
                    aria-hidden={!isExpanded}
                  >
                    <div className="ds-shelter-expand-inner">
                      <ShelterDetailsBlock
                        shelter={shelter}
                        cachedGeo={cachedGeo}
                        userLocation={userLocation}
                        onLocate={(s) => (onLocateShelter ?? onSelectShelter)?.(s, key)}
                        onRoute={(s) => (onRouteShelter ?? onSelectShelter)?.(s, key)}
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {hasOsmSource && (
          <p className="ds-shelters-osm-credit">© OpenStreetMap contributors</p>
        )}
      </div>
    </section>
  );
}
