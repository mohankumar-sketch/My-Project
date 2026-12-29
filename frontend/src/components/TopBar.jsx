import { useEffect, useRef, useState } from "react";
import {
  Search,
  Bell,
  X,
  MapPin,
  Shield,
  Loader2,
  LogIn,
  User,
  LogOut,
} from "lucide-react";

function getUserInitial(user) {
  const source =
    user?.displayName || user?.username || user?.email || "";
  const ch = String(source).trim().charAt(0);
  return ch ? ch.toUpperCase() : "U";
}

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
  compact = false,
  forceCollapse = false,
  user = null,
  accountOpen = false,
  onHomeClick,
  onSearchToggle,
  onSearchChange,
  onSearchSubmit,
  onSelectResult,
  onBellClick,
  onLoginClick,
  onProfileClick,
  onLogoutClick,
}) {
  const inputRef = useRef(null);
  const dockRef = useRef(null);
  const accountWrapRef = useRef(null);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [compactExpanded, setCompactExpanded] = useState(false);

  const isShrunk = compact && !compactExpanded && !searchOpen && !accountMenuOpen && !alertsOpen;

  useEffect(() => {
    if (!compact || forceCollapse) {
      setCompactExpanded(false);
    }
  }, [compact, forceCollapse]);

  useEffect(() => {
    if (!compact || !compactExpanded || searchOpen) return undefined;
    function handleOutside(event) {
      if (dockRef.current && !dockRef.current.contains(event.target)) {
        setCompactExpanded(false);
      }
    }
    document.addEventListener("pointerdown", handleOutside);
    return () => document.removeEventListener("pointerdown", handleOutside);
  }, [compact, compactExpanded, searchOpen]);

  useEffect(() => {
    setAvatarFailed(false);
  }, [user?.avatarUrl]);

  useEffect(() => {
    if (!user) {
      setAccountMenuOpen(false);
    }
  }, [user]);

  useEffect(() => {
    if (searchOpen) {
      setAccountMenuOpen(false);
      const id = window.requestAnimationFrame(() => inputRef.current?.focus());
      return () => window.cancelAnimationFrame(id);
    }
    return undefined;
  }, [searchOpen]);

  useEffect(() => {
    if (!accountMenuOpen) return undefined;
    function handleOutside(event) {
      if (accountWrapRef.current && !accountWrapRef.current.contains(event.target)) {
        setAccountMenuOpen(false);
      }
    }
    function handleKey(event) {
      if (event.key === "Escape") {
        setAccountMenuOpen(false);
      }
    }
    document.addEventListener("pointerdown", handleOutside);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("pointerdown", handleOutside);
      document.removeEventListener("keydown", handleKey);
    };
  }, [accountMenuOpen]);

  function handleFormSubmit(e) {
    e.preventDefault();
    if (searchQuery.trim() !== "") {
      onSearchSubmit?.(searchQuery);
    }
  }

  function handleAccountButtonClick() {
    if (user) {
      setAccountMenuOpen((prev) => !prev);
      return;
    }
    onLoginClick?.();
  }

  const showPhoto = Boolean(user?.avatarUrl) && !avatarFailed;
  const userLabel =
    user?.displayName || user?.username || user?.email || "Account";

  return (
    <div className="ds-dock-anchor" ref={dockRef}>
      <nav
        className={`ds-pill-dock ${searchOpen ? "expanded" : ""} ${
          isShrunk ? "ds-pill-dock--compact" : ""
        }`}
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
              onClick={() => {
                if (isShrunk) {
                  setCompactExpanded(true);
                  return;
                }
                onHomeClick?.();
              }}
              aria-label={isShrunk ? "Expand ALERTX menu" : "ALERTX home"}
              aria-expanded={compact ? !isShrunk : undefined}
              aria-current={isHome && !isShrunk ? "page" : undefined}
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
              className="ds-dock-icon-btn ds-dock-collapsible"
              onClick={() => onSearchToggle?.(true)}
              aria-label="Search district, shelter, or place"
              aria-expanded={searchOpen}
              aria-hidden={isShrunk}
              tabIndex={isShrunk ? -1 : 0}
            >
              <Search size={19} strokeWidth={1.75} aria-hidden="true" />
            </button>

            <button
              type="button"
              className={`ds-dock-icon-btn ds-dock-collapsible ${alertsOpen ? "active" : ""}`}
              onClick={() => {
                setAccountMenuOpen(false);
                onBellClick?.();
              }}
              aria-label={
                unreadCount > 0
                  ? `IMD alerts (${unreadCount} unread)`
                  : "IMD alerts"
              }
              aria-expanded={alertsOpen}
              aria-hidden={isShrunk}
              tabIndex={isShrunk ? -1 : 0}
            >
              <Bell size={19} strokeWidth={1.75} aria-hidden="true" />
              {unreadCount > 0 && (
                <span className="ds-dock-badge" aria-hidden="true">
                  {unreadCount > 99 ? "99+" : unreadCount}
                </span>
              )}
            </button>

            <div className="ds-dock-account-wrap ds-dock-collapsible" ref={accountWrapRef}>
              <button
                type="button"
                className={`ds-dock-icon-btn ds-dock-account-btn ${
                  accountOpen || accountMenuOpen ? "active" : ""
                }`}
                onClick={handleAccountButtonClick}
                aria-label={user ? `Account menu for ${userLabel}` : "Login"}
                aria-haspopup={user ? "menu" : "dialog"}
                aria-expanded={user ? accountMenuOpen : accountOpen}
                aria-hidden={isShrunk}
                tabIndex={isShrunk ? -1 : 0}
              >
                {user ? (
                  showPhoto ? (
                    <img
                      src={user.avatarUrl}
                      alt={userLabel}
                      className="ds-dock-avatar-img"
                      referrerPolicy="no-referrer"
                      onError={() => setAvatarFailed(true)}
                    />
                  ) : (
                    <span className="ds-dock-avatar-initial" aria-hidden="true">
                      {getUserInitial(user)}
                    </span>
                  )
                ) : (
                  <LogIn size={19} strokeWidth={1.75} aria-hidden="true" />
                )}
              </button>

              {user && accountMenuOpen && (
                <div
                  className="ds-dock-account-menu"
                  role="menu"
                  aria-label="Account options"
                >
                  <div className="ds-dock-account-menu-head">
                    <span className="ds-dock-account-menu-name">{userLabel}</span>
                    {user.username && (
                      <span className="ds-dock-account-menu-sub">@{user.username}</span>
                    )}
                  </div>
                  <button
                    type="button"
                    role="menuitem"
                    className="ds-dock-account-menu-item"
                    onClick={() => {
                      setAccountMenuOpen(false);
                      onProfileClick?.();
                    }}
                  >
                    <User size={15} strokeWidth={2} aria-hidden="true" />
                    <span>Profile</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="ds-dock-account-menu-item ds-dock-account-menu-item--danger"
                    onClick={() => {
                      setAccountMenuOpen(false);
                      onLogoutClick?.();
                    }}
                  >
                    <LogOut size={15} strokeWidth={2} aria-hidden="true" />
                    <span>Logout</span>
                  </button>
                </div>
              )}
            </div>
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
