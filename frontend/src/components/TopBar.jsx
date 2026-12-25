import { useEffect, useRef } from "react";
import { Search, Bell, X, MapPin, Shield, Loader2 } from "lucide-react";

export default function TopBar({
  brand = "ALERTX",
  isHome = false,
  searchOpen = false,
  searchQuery = "",
  searchResults = [],
  searchLoading = false,
  searchError = null,
  searchNotice = null,
  unreadCount = 0,
  alertsOpen = false,
  onHomeClick,
  onSearchToggle,
  onSearchChange,
  onSearchSubmit,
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

  function handleFormSubmit(e) {
    e.preventDefault();
    if (searchQuery.trim() !== "") {
      onSearchSubmit?.(searchQuery);
    }
  }

  return (
    <div className="ds-dock-anchor">
      <nav
        className={`ds-pill-dock ${searchOpen ? "expanded" : ""}`}
        aria-label="Primary map dock"
      >
        {searchOpen ? (
          <form className="ds-dock-search-bar" onSubmit={handleFormSubmit} role="search">
            {searchLoading ? (
              <Loader2
                size={18}
                strokeWidth={2}
                className="ds-dock-search-icon ds-spin"
                aria-label="Searching"
              />
            ) : (
              <Search
                size={18}
                strokeWidth={1.75}
                className="ds-dock-search-icon"
                aria-hidden="true"
              />
            )}
            <input
              ref={inputRef}
              type="search"
              className="ds-dock-search-input"
              placeholder="Search district, shelter, or place..."
              value={searchQuery}
              onChange={(e) => onSearchChange?.(e.target.value)}
              aria-label="Search district, shelter, or place"
            />
            {searchQuery.trim() !== "" && (
              <button
                type="submit"
                className="ds-dock-search-go"
                aria-label="Search places"
                disabled={searchLoading}
              >
                Go
              </button>
            )}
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
          </form>
        ) : (
          <>
            <button
              type="button"
              className={`ds-dock-brand-pill ds-dock-brand-pill--logo ${isHome ? "active" : ""}`}
              onClick={onHomeClick}
              aria-label="ALERTX home"
              aria-current={isHome ? "page" : undefined}
            >
              <img
                src="/alertx-logo.png"
                alt={brand}
                className="ds-dock-brand-logo"
              />
            </button>

            <span className="ds-dock-divider" aria-hidden="true" />

            <button
              type="button"
              className="ds-dock-icon-btn"
              onClick={() => onSearchToggle?.(true)}
              aria-label="Search district, shelter, or place"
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

      {searchOpen && (searchQuery.trim() !== "" || searchLoading) && (
        <div
          className="ds-search-dropdown"
          role="listbox"
          aria-label="Search results"
        >
          {searchLoading && (
            <div className="ds-search-loading" role="status">
              <Loader2 size={14} strokeWidth={2} className="ds-spin" aria-hidden="true" />
              <span>Searching places…</span>
            </div>
          )}

          {searchError && (
            <div className="ds-search-error" role="alert">
              {searchError}
            </div>
          )}

          {searchResults.length === 0 && !searchLoading ? (
            <div className="ds-search-empty">
              No matching districts or shelters found.
              {searchNotice ? ` ${searchNotice}` : ""}
            </div>
          ) : (
            <>
              {searchResults.map((item) => (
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
                  {item.type === "shelter" ? (
                    <Shield
                      size={16}
                      strokeWidth={1.75}
                      className="ds-search-result-icon"
                      aria-hidden="true"
                    />
                  ) : (
                    <MapPin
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
              ))}
              {searchNotice && !searchLoading && (
                <div className="ds-search-hint">{searchNotice}</div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
