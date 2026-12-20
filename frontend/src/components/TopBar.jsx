import { Search } from "lucide-react";

export default function TopBar({
  brand = "ALERTX",
  activeTab = "GIS Risk Map",
  searchQuery = "",
  onSearchChange,
}) {
  return (
    <header className="ds-topbar">
      <div className="ds-topbar-row">
        <div className="ds-brand-group">
          <span className="ds-brand-pill">{brand}</span>
          <button type="button" className="ds-nav-tab" aria-current="page">
            {activeTab}
          </button>
        </div>
      </div>

      <div className="ds-topbar-row">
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
