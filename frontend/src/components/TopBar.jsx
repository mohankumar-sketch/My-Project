import { Bell, AlertTriangle, Search, PhoneCall, LogOut } from "lucide-react";

const BADGE_CONFIG = {
  GREEN: { label: "SAFE", className: "ds-status-badge--safe" },
  ORANGE: { label: "ORANGE", className: "ds-status-badge--orange" },
  RED: { label: "RED", className: "ds-status-badge--red" },
  UNAVAILABLE: { label: "UNAVAILABLE", className: "ds-status-badge--unavailable" },
};

export default function TopBar({
  brand = "ALERTX",
  activeTab = "GIS Risk Map",
  locationName = "Location unset",
  weatherText = "data unavailable",
  zoneStatus = "UNAVAILABLE",
  hasAlerts = false,
  searchQuery = "",
  onSearchChange,
  onLocationClick,
  onSosClick,
  onBellClick,
  onAlertClick,
  onSignOut,
}) {
  const badge = BADGE_CONFIG[zoneStatus] || BADGE_CONFIG.UNAVAILABLE;

  return (
    <header className="ds-topbar">
      <div className="ds-topbar-row">
        <div className="ds-brand-group">
          <span className="ds-brand-pill">{brand}</span>
          <button type="button" className="ds-nav-tab" aria-current="page">
            {activeTab}
          </button>
        </div>

        <div className="ds-topbar-actions">
          <button
            type="button"
            className="ds-sos-btn"
            onClick={onSosClick}
            aria-label="Emergency SOS"
          >
            <PhoneCall size={15} strokeWidth={2} aria-hidden="true" />
            SOS
          </button>

          <button
            type="button"
            className="ds-circle-btn"
            onClick={onBellClick}
            aria-label="Notifications"
          >
            <Bell size={18} strokeWidth={1.75} aria-hidden="true" />
            {hasAlerts && <span className="ds-circle-btn-dot" />}
          </button>

          <button
            type="button"
            className="ds-circle-btn"
            onClick={onAlertClick}
            aria-label="Active hazard alerts"
          >
            <AlertTriangle size={18} strokeWidth={1.75} aria-hidden="true" />
          </button>

          {onSignOut && (
            <button
              type="button"
              className="ds-circle-btn"
              onClick={onSignOut}
              aria-label="Sign out"
            >
              <LogOut size={17} strokeWidth={1.75} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      <div className="ds-topbar-row">
        <button
          type="button"
          className="ds-location-pill"
          onClick={onLocationClick}
          aria-label="Change location"
        >
          <span className="ds-location-dot" aria-hidden="true" />
          <span className="ds-location-name">{locationName}</span>
          <span className="ds-location-weather">{weatherText}</span>
          <span className={`ds-status-badge ${badge.className}`}>
            {badge.label}
          </span>
        </button>

        <div className="ds-search-wrap">
          <Search
            size={16}
            strokeWidth={1.75}
            className="ds-search-icon"
            aria-hidden="true"
          />
          <input
            type="search"
            className="ds-search-input"
            placeholder="Search district or shelter..."
            value={searchQuery}
            onChange={(e) => onSearchChange?.(e.target.value)}
            aria-label="Search district or shelter"
          />
        </div>
      </div>
    </header>
  );
}
