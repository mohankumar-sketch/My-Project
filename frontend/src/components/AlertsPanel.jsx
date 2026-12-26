import { useState } from "react";
import { X, AlertTriangle, Radio, Bell, BellOff, Send } from "lucide-react";
import {
  disableNotifications,
  enableNotifications,
  getSavedSubscription,
  sendTestNotification,
} from "../utils/webPush.js";

function formatTime(value) {
  if (!value) return "Time unavailable";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toLocaleString();
}

function getSeverityMeta(severity) {
  const s = String(severity || "").toLowerCase();
  if (s === "red" || s === "extreme" || s === "severe" || s === "high") {
    return { label: severity || "Red", className: "ds-sev-red" };
  }
  if (s === "orange" || s === "moderate" || s === "medium") {
    return { label: severity || "Orange", className: "ds-sev-orange" };
  }
  if (s === "yellow" || s === "minor" || s === "watch") {
    return { label: severity || "Yellow", className: "ds-sev-yellow" };
  }
  if (s === "green" || s === "low") {
    return { label: severity || "Green", className: "ds-sev-green" };
  }
  return { label: severity || "Unknown", className: "ds-sev-unknown" };
}

function formatAffectedDistricts(alert) {
  if (Array.isArray(alert?.areas) && alert.areas.length > 0) {
    const names = alert.areas.map((a) => a?.areaDesc).filter(Boolean);
    if (names.length > 0) return names.join(", ");
  }
  if (alert?.district) return alert.district;
  return "Andhra Pradesh";
}

export default function AlertsPanel({
  alerts = [],
  status = "unavailable",
  loading = false,
  lastFetchedAt = null,
  userDistrict = null,
  onClose,
}) {
  const [pushBusy, setPushBusy] = useState(false);
  const [pushEnabled, setPushEnabled] = useState(() => Boolean(getSavedSubscription()));
  const [pushMessage, setPushMessage] = useState(null);
  const [pushIsError, setPushIsError] = useState(false);

  async function handleEnableNotifications() {
    setPushBusy(true);
    setPushMessage(null);
    setPushIsError(false);
    try {
      const result = await enableNotifications({ district: userDistrict });
      setPushEnabled(true);
      setPushMessage(
        result?.coords
          ? "Notifications enabled for your current area (Orange & Red alerts)."
          : userDistrict
            ? `Notifications enabled for ${userDistrict} (location permission not granted).`
            : "Notifications enabled for all Andhra Pradesh Orange & Red alerts."
      );
    } catch (err) {
      setPushIsError(true);
      setPushMessage(err instanceof Error ? err.message : "Could not enable notifications.");
    } finally {
      setPushBusy(false);
    }
  }

  async function handleDisableNotifications() {
    setPushBusy(true);
    setPushMessage(null);
    setPushIsError(false);
    try {
      await disableNotifications();
      setPushEnabled(false);
      setPushMessage("Notifications turned off and saved location deleted.");
    } catch (err) {
      setPushIsError(true);
      setPushMessage(err instanceof Error ? err.message : "Could not turn off notifications.");
    } finally {
      setPushBusy(false);
    }
  }

  async function handleSendTest() {
    setPushBusy(true);
    setPushMessage(null);
    setPushIsError(false);
    try {
      await sendTestNotification();
      setPushMessage("Test notification sent.");
    } catch (err) {
      setPushIsError(true);
      setPushMessage(err instanceof Error ? err.message : "Could not send test notification.");
    } finally {
      setPushBusy(false);
    }
  }

  return (
    <aside className="ds-alerts-sheet" aria-label="IMD and hazard alerts">
      <div className="ds-alerts-head">
        <div>
          <h2 className="ds-alerts-title">IMD Alerts</h2>
          <p className="ds-alerts-meta">
            CAP: {formatTime(lastFetchedAt?.capAlerts)} · Weather:{" "}
            {formatTime(lastFetchedAt?.weather)}
          </p>
        </div>
        {onClose && (
          <button
            type="button"
            className="ds-dock-icon-btn ds-alerts-close"
            onClick={onClose}
            aria-label="Close alerts"
          >
            <X size={18} strokeWidth={1.75} aria-hidden="true" />
          </button>
        )}
      </div>

      <div className="ds-push-controls">
        {!pushEnabled ? (
          <button
            type="button"
            className="ds-push-btn ds-push-btn--primary"
            disabled={pushBusy}
            onClick={handleEnableNotifications}
          >
            <Bell size={14} strokeWidth={2} aria-hidden="true" />
            <span>Enable notifications</span>
          </button>
        ) : (
          <button
            type="button"
            className="ds-push-btn"
            disabled={pushBusy}
            onClick={handleDisableNotifications}
          >
            <BellOff size={14} strokeWidth={2} aria-hidden="true" />
            <span>Turn off notifications</span>
          </button>
        )}
        <button
          type="button"
          className="ds-push-btn"
          disabled={pushBusy}
          onClick={handleSendTest}
        >
          <Send size={14} strokeWidth={2} aria-hidden="true" />
          <span>Send test notification</span>
        </button>
      </div>
      <p className="ds-push-note">
        Alerts use your location from the last time you opened the app.
      </p>
      <p className="ds-sos-notice" role="note">
        Emergency? In-app SOS is not connected to police or 112 —{" "}
        <a href="tel:112" className="ds-sos-call-link">
          call 112
        </a>{" "}
        directly.
      </p>
      {pushMessage && (
        <p
          className={`ds-push-status ${pushIsError ? "ds-push-status--error" : ""}`}
          role="status"
        >
          {pushMessage}
        </p>
      )}

      {loading ? (
        <div className="ds-alerts-list" aria-busy="true" aria-label="Loading alerts">
          <div className="ds-skeleton-card" />
          <div className="ds-skeleton-card" />
        </div>
      ) : status === "unavailable" ? (
        <div className="ds-alerts-empty">
          <strong>Alerts data unavailable</strong>
          <span>
            Live IMD CAP and weather feeds could not be reached. No synthetic
            alerts are shown.
          </span>
        </div>
      ) : alerts.length === 0 ? (
        <div className="ds-alerts-empty">
          <strong>No active alerts</strong>
          <span>No active IMD CAP alerts or hazard escalations right now.</span>
        </div>
      ) : (
        <div className="ds-alerts-list">
          {alerts.map((alert) => {
            const sev = getSeverityMeta(alert.severity);
            return (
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
                  <span className={`ds-sev-pill ${sev.className}`}>
                    {sev.label}
                  </span>
                </div>

                <div className="ds-alert-title">{alert.title}</div>
                <div className="ds-alert-district">
                  District(s): {formatAffectedDistricts(alert)}
                </div>
                <div className="ds-alert-time">
                  Issued: {formatTime(alert.timestamp)}
                </div>

                {(alert.description || alert.recommendedAction) && (
                  <p className="ds-alert-desc">
                    {alert.description || alert.recommendedAction}
                  </p>
                )}
              </article>
            );
          })}
        </div>
      )}
    </aside>
  );
}
