import { useRef, useState } from "react";
import {
  X,
  ChevronRight,
  ChevronDown,
  MapPin,
  Navigation,
  AlertTriangle,
  ShieldCheck,
  ShieldQuestion,
} from "lucide-react";

function getShelterKey(shelter, idx = 0) {
  return shelter?.id ?? `${shelter?.name ?? "shelter"}-${shelter?.latitude ?? idx}-${shelter?.longitude ?? idx}`;
}

function formatLocationParts(shelter) {
  const parts = [shelter?.district, shelter?.mandal, shelter?.village].filter(
    (part) => typeof part === "string" && part.trim() !== ""
  );
  return parts.length > 0 ? parts.join(" / ") : "Unknown";
}

function formatCapacity(capacity) {
  return Number.isInteger(capacity) && capacity > 0 ? String(capacity) : "Unknown";
}

function formatFacilities(facilities) {
  return Array.isArray(facilities) && facilities.length > 0
    ? facilities.join(", ")
    : "Not listed";
}

export default function NearbySheltersPanel({
  nearbyState,
  selectedShelter = null,
  expandedKey = null,
  onToggleExpand,
  onRouteClick,
  routeInfo = null,
  routeShelterKey = null,
  isOnline = true,
  hasOsmSource = false,
  districts = [],
  manualDistrict = "",
  onSelectDistrict,
  onRequestLocation,
  onClose,
}) {
  const dragStartYRef = useRef(null);
  const [dragOffsetPx, setDragOffsetPx] = useState(0);

  const state = nearbyState?.state ?? "location_required";
  const nearestShelters = Array.isArray(nearbyState?.nearestShelters)
    ? nearbyState.nearestShelters
    : [];
  const excludedRedZoneCount = nearbyState?.excludedRedZoneCount ?? 0;

  function handlePointerDown(e) {
    dragStartYRef.current = e.clientY ?? e.touches?.[0]?.clientY ?? null;
  }

  function handlePointerMove(e) {
    if (dragStartYRef.current === null) return;
    const currentY = e.clientY ?? e.touches?.[0]?.clientY ?? null;
    if (currentY === null) return;
    const delta = Math.max(0, currentY - dragStartYRef.current);
    setDragOffsetPx(delta);
  }

  function handlePointerEnd() {
    if (dragOffsetPx > 60) {
      setDragOffsetPx(0);
      dragStartYRef.current = null;
      onClose?.();
      return;
    }
    setDragOffsetPx(0);
    dragStartYRef.current = null;
  }

  function renderDistanceMeta(shelter, key) {
    const isRoutedHere =
      routeShelterKey === key &&
      routeInfo &&
      routeInfo.mode === "road" &&
      !routeInfo.approximate;

    if (isRoutedHere) {
      return {
        distanceText: `${routeInfo.distanceKm} km`,
        label: "road distance",
      };
    }

    const fallbackKm =
      typeof shelter?.distanceKm === "number" && Number.isFinite(shelter.distanceKm)
        ? `${shelter.distanceKm.toFixed(1)} km`
        : "—";
    return {
      distanceText: fallbackKm,
      label: isOnline ? "straight-line distance" : "straight-line distance (offline)",
    };
  }

  function renderDetailCard(shelter, key, { forceRedBanner = false } = {}) {
    const isRed = Boolean(shelter?.inRedZone || forceRedBanner);
    const isVerified = shelter?.verificationStatus === "verified";
    const statusText = isRed
      ? "Inside red zone, not recommended"
      : shelter?.safetyConfirmed
        ? "Verified open"
        : "Operational status unconfirmed";

    return (
      <div className="ds-shelter-details">
        {isRed && (
          <div className="ds-shelter-red-warning" role="alert">
            <AlertTriangle size={14} strokeWidth={2} aria-hidden="true" />
            <span>Inside red zone, not recommended</span>
          </div>
        )}
        <div className="ds-shelter-detail-grid">
          <div className="ds-shelter-detail-row">
            <span className="ds-shelter-detail-label">Area</span>
            <span className="ds-shelter-detail-val">{formatLocationParts(shelter)}</span>
          </div>
          <div className="ds-shelter-detail-row">
            <span className="ds-shelter-detail-label">Capacity</span>
            <span className="ds-shelter-detail-val">{formatCapacity(shelter?.capacity)}</span>
          </div>
          <div className="ds-shelter-detail-row">
            <span className="ds-shelter-detail-label">Facilities</span>
            <span className="ds-shelter-detail-val">{formatFacilities(shelter?.facilities)}</span>
          </div>
          <div className="ds-shelter-detail-row">
            <span className="ds-shelter-detail-label">Source</span>
            <span className="ds-shelter-detail-val">{shelter?.dataSource || "Unknown"}</span>
          </div>
          <div className="ds-shelter-detail-row">
            <span className="ds-shelter-detail-label">Status</span>
            <span className="ds-shelter-detail-val">
              {statusText}
              {!isVerified && !isRed ? " (unverified)" : ""}
            </span>
          </div>
        </div>
        {!isRed && (
          <button
            type="button"
            className="ds-shelter-route-btn"
            onClick={(e) => {
              e.stopPropagation();
              onRouteClick?.(shelter, key);
            }}
          >
            <Navigation size={14} strokeWidth={2} aria-hidden="true" />
            <span>Route</span>
          </button>
        )}
      </div>
    );
  }

  const selectedKey = selectedShelter ? getShelterKey(selectedShelter) : null;
  const selectedIsRedOutsideList = Boolean(
    selectedShelter &&
      selectedShelter.inRedZone &&
      !nearestShelters.some((s, i) => getShelterKey(s, i) === selectedKey)
  );

  return (
    <section
      className="ds-shelters-sheet"
      aria-label="Nearby shelters"
      style={
        dragOffsetPx > 0
          ? { transform: `translateY(${dragOffsetPx}px)`, transition: "none" }
          : undefined
      }
    >
      <div
        className="ds-shelters-drag-zone"
        onTouchStart={handlePointerDown}
        onTouchMove={handlePointerMove}
        onTouchEnd={handlePointerEnd}
        onTouchCancel={handlePointerEnd}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
      >
        <div className="ds-shelters-handle" aria-hidden="true" />
        <div className="ds-shelters-head">
          <div className="ds-shelters-title-wrap">
            <h2 className="ds-shelters-title">Nearby shelters</h2>
            <p className="ds-shelters-subtitle">
              {state === "ready"
                ? `${nearbyState.badgeCount} within 15 km · Nearest ${nearestShelters.length} shown`
                : "15 km hazard-zone radius"}
            </p>
          </div>
          <button
            type="button"
            className="ds-shelters-close"
            onClick={onClose}
            aria-label="Close nearby shelters panel"
          >
            <X size={18} strokeWidth={2} aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="ds-shelters-body">
        {state === "location_required" && (
          <div className="ds-shelters-state-card">
            <p className="ds-shelters-state-text">
              Allow location access to check shelters within 15 km, or select a
              district manually.
            </p>
            <button
              type="button"
              className="ds-shelters-action-btn"
              onClick={onRequestLocation}
            >
              <MapPin size={15} strokeWidth={2} aria-hidden="true" />
              <span>Allow location</span>
            </button>
            {districts.length > 0 && (
              <div className="ds-shelters-district-pick">
                <label htmlFor="manual-district-select" className="ds-shelter-detail-label">
                  Or pick a district
                </label>
                <select
                  id="manual-district-select"
                  className="ds-shelters-select"
                  value={manualDistrict}
                  onChange={(e) => onSelectDistrict?.(e.target.value)}
                >
                  <option value="">Select district…</option>
                  {districts.map((dist) => (
                    <option key={dist} value={dist}>
                      {dist}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        )}

        {state === "no_data" && (
          <div className="ds-shelters-state-card">
            <p className="ds-shelters-state-text">No shelter data available yet</p>
          </div>
        )}

        {state === "all_green" && (
          <div className="ds-shelters-state-card">
            <p className="ds-shelters-state-text">
              No active hazard zones within 15 km
            </p>
          </div>
        )}

        {state === "none_in_range" && (
          <div className="ds-shelters-state-card">
            <p className="ds-shelters-state-text">No shelters within 15 km</p>
          </div>
        )}

        {state === "ready" && (
          <>
            {selectedIsRedOutsideList && (
              <div className="ds-shelter-accordion ds-shelter-accordion--red">
                <div className="ds-shelter-item-row">
                  <div className="ds-shelter-item-main">
                    <span className="ds-shelter-item-name">
                      {selectedShelter.name || "Unnamed shelter"}
                    </span>
                    <span className="ds-shelter-verify-badge ds-shelter-verify-badge--unverified">
                      Inside red zone, not recommended
                    </span>
                  </div>
                </div>
                {renderDetailCard(selectedShelter, selectedKey, {
                  forceRedBanner: true,
                })}
              </div>
            )}

            {excludedRedZoneCount > 0 && (
              <p className="ds-shelters-red-note" role="status">
                {excludedRedZoneCount} shelter{excludedRedZoneCount === 1 ? "" : "s"}{" "}
                inside red zone, not recommended — excluded from list and routing.
              </p>
            )}

            {nearestShelters.length === 0 ? (
              <div className="ds-shelters-state-card">
                <p className="ds-shelters-state-text">
                  All shelters within 15 km are inside a red zone or unavailable.
                </p>
              </div>
            ) : (
              <div className="ds-shelters-list">
                {nearestShelters.map((shelter, idx) => {
                  const key = getShelterKey(shelter, idx);
                  const isExpanded = expandedKey === key;
                  const isVerified = shelter?.verificationStatus === "verified";
                  const { distanceText, label } = renderDistanceMeta(shelter, key);

                  return (
                    <div
                      key={key}
                      className={`ds-shelter-accordion ${isExpanded ? "expanded" : ""}`}
                    >
                      <button
                        type="button"
                        className="ds-shelter-item-row"
                        aria-expanded={isExpanded}
                        onClick={() => onToggleExpand?.(isExpanded ? null : key, shelter)}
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
                          </div>
                          <span className="ds-shelter-dist-label">{label}</span>
                        </div>

                        <span className="ds-shelter-item-dist">
                          {distanceText}
                          {isExpanded ? (
                            <ChevronDown size={15} strokeWidth={2.2} aria-hidden="true" />
                          ) : (
                            <ChevronRight size={15} strokeWidth={2.2} aria-hidden="true" />
                          )}
                        </span>
                      </button>

                      {isExpanded && renderDetailCard(shelter, key)}
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}

        {hasOsmSource && (
          <p className="ds-shelters-osm-credit">© OpenStreetMap contributors</p>
        )}
      </div>
    </section>
  );
}
