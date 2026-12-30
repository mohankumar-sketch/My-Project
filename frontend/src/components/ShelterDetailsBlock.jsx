import { MapPin, Route, Navigation } from "lucide-react";
import { formatShelterLocationFields } from "../utils/nearby_shelters.js";

function isFiniteCoord(v) {
  return typeof v === "number" && Number.isFinite(v);
}

export function buildGoogleMapsDirectionsUrl({ origin = null, destination = null } = {}) {
  if (!destination || !isFiniteCoord(destination.latitude) || !isFiniteCoord(destination.longitude)) {
    return null;
  }
  const url = new URL("https://www.google.com/maps/dir/");
  url.searchParams.set("api", "1");
  if (origin && isFiniteCoord(origin.latitude) && isFiniteCoord(origin.longitude)) {
    url.searchParams.set("origin", `${origin.latitude},${origin.longitude}`);
  }
  url.searchParams.set("destination", `${destination.latitude},${destination.longitude}`);
  url.searchParams.set("travelmode", "driving");
  return url.toString();
}

export function buildShelterDetailRows(shelter, cachedGeo = null, routeInfo = null) {
  const { locality, district } = formatShelterLocationFields(shelter, cachedGeo);
  const locationParts = [];
  if (locality) locationParts.push(locality);
  if (district && (!locality || locality.toLowerCase() !== district.toLowerCase())) {
    locationParts.push(district);
  }
  const locationText = locationParts.length > 0 ? locationParts.join(", ") : "Unconfirmed";

  let distanceText = "Unconfirmed";
  if (
    routeInfo &&
    typeof routeInfo.distanceKm === "number" &&
    Number.isFinite(routeInfo.distanceKm)
  ) {
    const eta =
      routeInfo.etaMinutes !== null && routeInfo.etaMinutes !== undefined
        ? ` · ETA ${routeInfo.etaMinutes} min`
        : "";
    distanceText = `${routeInfo.distanceKm} km${routeInfo.approximate ? " (straight-line)" : " by road"}${eta}`;
  } else if (
    typeof shelter?.distanceKm === "number" &&
    Number.isFinite(shelter.distanceKm)
  ) {
    distanceText = `${shelter.distanceKm.toFixed(1)} km (straight-line)`;
  }

  const bedsVal = Number.isInteger(shelter?.beds) && shelter.beds >= 0
    ? shelter.beds
    : Number.isInteger(shelter?.availableBeds) && shelter.availableBeds >= 0
      ? shelter.availableBeds
      : null;
  const capacityVal =
    Number.isInteger(shelter?.capacity) && shelter.capacity > 0
      ? shelter.capacity
      : null;
  const facilitiesText =
    Array.isArray(shelter?.facilities) && shelter.facilities.length > 0
      ? shelter.facilities.join(", ")
      : "Unconfirmed";
  const statusText = shelter?.inRedZone
    ? "Inside red zone, not recommended"
    : shelter?.hazardStatusUnknown
      ? "Status unknown"
      : shelter?.safetyConfirmed
        ? "Verified open"
        : "Unconfirmed";
  return [
    { key: "location", label: "Location", value: locationText },
    { key: "distance", label: "Distance", value: distanceText, highlight: true },
    { key: "beds", label: "Beds", value: bedsVal !== null ? String(bedsVal) : "Unconfirmed" },
    {
      key: "capacity",
      label: "Capacity",
      value: capacityVal !== null ? String(capacityVal) : "Unconfirmed",
    },
    { key: "facilities", label: "Facilities", value: facilitiesText },
    { key: "status", label: "Status", value: statusText },
  ];
}

export default function ShelterDetailsBlock({
  shelter,
  cachedGeo = null,
  routeInfo = null,
  userLocation = null,
  compact = false,
  onLocate,
  onRoute,
}) {
  if (!shelter) return null;

  const rows = buildShelterDetailRows(shelter, cachedGeo, routeInfo);
  const directionsUrl = buildGoogleMapsDirectionsUrl({
    origin: userLocation,
    destination: shelter,
  });

  const stop = (e) => e.stopPropagation();

  return (
    <div
      className={`ds-shelter-details ${compact ? "ds-shelter-details--compact" : ""}`}
      onClick={stop}
      onPointerDown={stop}
      onTouchStart={stop}
    >
      {shelter.isSample && (
        <div className="ds-shelter-sample-banner" role="note">
          {shelter.sampleLabel || "Sample - not a real shelter"}
        </div>
      )}
      <div className="ds-shelter-details-grid">
        {rows.map((row) => (
          <div
            key={row.key}
            className={`ds-shelter-detail-row ${
              row.key === "facilities" ? "ds-shelter-detail-row--full" : ""
            }`}
          >
            <span className="ds-shelter-detail-label">{row.label}</span>
            <span
              className={`ds-shelter-detail-value ${
                row.highlight ? "ds-shelter-detail-value--green" : ""
              }`}
            >
              {row.value}
            </span>
          </div>
        ))}
      </div>

      <div className="ds-shelter-actions-row">
        <button
          type="button"
          className="ds-shelter-action-chip"
          onClick={(e) => {
            e.stopPropagation();
            onLocate?.(shelter);
          }}
        >
          <MapPin size={13} strokeWidth={2.1} aria-hidden="true" />
          <span>Locate</span>
        </button>

        <button
          type="button"
          className="ds-shelter-action-chip ds-shelter-action-chip--primary"
          disabled={Boolean(shelter.inRedZone)}
          onClick={(e) => {
            e.stopPropagation();
            onRoute?.(shelter);
          }}
        >
          <Route size={13} strokeWidth={2.1} aria-hidden="true" />
          <span>Route</span>
        </button>

        {directionsUrl ? (
          <a
            href={directionsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="ds-shelter-action-chip ds-shelter-action-chip--directions"
            onClick={(e) => e.stopPropagation()}
          >
            <Navigation size={13} strokeWidth={2.1} aria-hidden="true" />
            <span>Directions</span>
          </a>
        ) : (
          <button
            type="button"
            className="ds-shelter-action-chip"
            disabled
          >
            <Navigation size={13} strokeWidth={2.1} aria-hidden="true" />
            <span>Directions</span>
          </button>
        )}
      </div>
    </div>
  );
}
