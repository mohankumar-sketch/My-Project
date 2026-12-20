import { useEffect, useRef } from "react";
import { Search, Bell, X, MapPin, Shield } from "lucide-react";

export default function TopBar({
  brand = "ALERTX",
  isHome = false,
  searchOpen = false,
  searchQuery = "",
  searchResults = [],
  unreadCount = 0,
  alertsOpen = false,
  onHomeClick,
  onSearchToggle,
  onSearchChange,
  onSelectResult,
  onBellClick,
}) {
  const inputRef = useRef(null);

  useEffect(() => {
    if (searchOpen) {
      const id = window.requestAnimationFrame(() => inputRef.current?.focus());
      return () => window.cancelAnimationFrame(id);
    }
    return undefined;
  }, [searchOpen]);

  return (
    <div className="ds-dock-anchor">
      <nav
        className={`ds-pill-dock ${searchOpen ? "expanded" : ""}`}
        aria-label="Primary map dock"
      >
        {searchOpen ? (
          <div className="ds-dock-search-bar">
            <Search
              size={18}
              strokeWidth={1.75}
              className="ds-dock-search-icon"
              aria-hidden="true"
            />
            <input
              ref={inputRef}
              type="search"
              className="ds-dock-search-input"
              placeholder="Search district or shelter..."
              value={searchQuery}
              onChange={(e) => onSearchChange?.(e.target.value)}
              aria-label="Search district or shelter"
            />
            <button
              type="button"
              className="ds-dock-icon-btn"
              onClick={() => {
                onSearchChange?.("");
                onSearchToggle?.(false);
              }}
              aria-label="Close search"
            >
              <X size={18} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
        ) : (
          <>
            <button
              type="button"
              className={`ds-dock-brand-pill ${isHome ? "active" : ""}`}
              onClick={onHomeClick}
              aria-label="ALERTX home"
              aria-current={isHome ? "page" : undefined}
            >
              {brand}
            </button>

            <span className="ds-dock-divider" aria-hidden="true" />

            <button
              type="button"
              className="ds-dock-icon-btn"
              onClick={() => onSearchToggle?.(true)}
              aria-label="Search district or shelter"
              aria-expanded={searchOpen}
            >
              <Search size={19} strokeWidth={1.75} aria-hidden="true" />
            </button>

            <button
              type="button"
              className={`ds-dock-icon-btn ${alertsOpen ? "active" : ""}`}
              onClick={onBellClick}
              aria-label={
                unreadCount > 0
                  ? `IMD alerts (${unreadCount} unread)`
                  : "IMD alerts"
              }
              aria-expanded={alertsOpen}
            >
              <Bell size={19} strokeWidth={1.75} aria-hidden="true" />
              {unreadCount > 0 && (
                <span className="ds-dock-badge" aria-hidden="true">
                  {unreadCount > 99 ? "99+" : unreadCount}
                </span>
              )}
            </button>
          </>
        )}
      </nav>

      {searchOpen && searchQuery.trim() !== "" && (
        <div
          className="ds-search-dropdown"
          role="listbox"
          aria-label="Search results"
        >
          {searchResults.length === 0 ? (
            <div className="ds-search-empty">
              No matching districts or shelters found.
            </div>
          ) : (
            searchResults.map((item) => (
              <button
                key={item.key}
                type="button"
                role="option"
                aria-selected="false"
                className="ds-search-result"
                onClick={() => {
                  onSelectResult?.(item);
                  onSearchToggle?.(false);
                }}
              >
                {item.type === "district" ? (
                  <MapPin
                    size={16}
                    strokeWidth={1.75}
                    className="ds-search-result-icon"
                    aria-hidden="true"
                  />
                ) : (
                  <Shield
                    size={16}
                    strokeWidth={1.75}
                    className="ds-search-result-icon"
                    aria-hidden="true"
                  />
                )}
                <div className="ds-search-result-text">
                  <span className="ds-search-result-title">{item.title}</span>
                  <span className="ds-search-result-sub">{item.subtitle}</span>
                </div>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
