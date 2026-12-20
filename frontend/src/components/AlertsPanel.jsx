import { X, AlertTriangle, Radio } from "lucide-react";

function formatTime(value) {
  if (!value) return "Timestamp unavailable";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toLocaleString();
}

function severityClass(severity) {
  const s = String(severity || "").toLowerCase();
  if (s === "high" || s === "severe" || s === "extreme") {
    return "ds-status-badge--red";
  }
  if (s === "medium" || s === "moderate") {
    return "ds-status-badge--orange";
  }
  if (s === "low" || s === "minor") {
    return "ds-status-badge--safe";
  }
  return "ds-status-badge--unavailable";
}

export default function AlertsPanel({
  alerts = [],
  status = "unavailable",
  lastFetchedAt = null,
  onClose,
}) {
  return (
    <aside className="ds-alerts-panel" aria-label="Active alerts">
      <div className="ds-popup-header">
        <div>
          <h2 className="ds-popup-title">Alerts</h2>
          <p className="ds-popup-coords">
            Weather: {formatTime(lastFetchedAt?.weather)} · CAP:{" "}
            {formatTime(lastFetchedAt?.capAlerts)}
          </p>
        </div>
        {onClose && (
          <button
            type="button"
            className="ds-popup-close"
            onClick={onClose}
            aria-label="Close alerts panel"
          >
            <X size={15} strokeWidth={1.75} aria-hidden="true" />
          </button>
        )}
      </div>

      {status === "unavailable" ? (
        <div className="alert-box alert-info" style={{ marginBottom: 0 }}>
          <strong>data unavailable:</strong> Live weather and IMD CAP alert
          feeds are currently unavailable. No synthetic alerts are displayed.
        </div>
      ) : alerts.length === 0 ? (
        <p className="hint-text" style={{ margin: 0 }}>
          No active AP-relevant IMD CAP alerts or zone changes reported.
        </p>
      ) : (
        <div className="ds-alerts-list">
          {alerts.map((alert) => (
            <article key={alert.dedupeKey || alert.id} className="ds-alert-item">
              <div className="ds-alert-item-top">
                <span className="ds-source-pill">
                  {alert.source === "IMD" ? (
                    <Radio size={12} strokeWidth={2} aria-hidden="true" />
                  ) : (
                    <AlertTriangle size={12} strokeWidth={2} aria-hidden="true" />
                  )}
                  {alert.source || "computed"}
                </span>
                <span className={`ds-status-badge ${severityClass(alert.severity)}`}>
                  {alert.severity || "Unknown"}
                </span>
              </div>

              <div className="ds-alert-title">{alert.title}</div>
              <div className="ds-alert-time">{formatTime(alert.timestamp)}</div>

              {alert.recommendedAction && (
                <div className="ds-alert-action">
                  <strong>Action:</strong> {alert.recommendedAction}
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </aside>
  );
}
