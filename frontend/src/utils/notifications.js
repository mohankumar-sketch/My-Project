// Local foreground notification helper with deduplication.
// Uses the browser/WebView Notification API when supported and permitted,
// and always invokes onInAppToast as an accessible foreground fallback.

export function createNotificationDispatcher({ onInAppToast } = {}) {
  const notifiedKeys = new Set();

  function notifyNewAlerts(alerts = []) {
    const fresh = [];
    for (const alert of alerts) {
      const key = alert?.dedupeKey || alert?.id;
      if (!key || notifiedKeys.has(key)) continue;
      notifiedKeys.add(key);
      fresh.push(alert);
    }

    if (fresh.length === 0) return [];

    for (const alert of fresh) {
      const title = alert.title || `ALERTX ${alert.source || "computed"} alert`;
      const bodyParts = [
        alert.source ? `[${alert.source}]` : null,
        alert.severity || null,
        alert.recommendedAction || alert.description || null,
      ].filter(Boolean);
      const body = bodyParts.join(" · ");

      if (typeof onInAppToast === "function") {
        onInAppToast({ key: alert.dedupeKey || alert.id, title, body, source: alert.source, severity: alert.severity });
      }

      if (
        typeof Notification !== "undefined" &&
        Notification.permission === "granted"
      ) {
        try {
          new Notification(title, {
            body,
            tag: alert.dedupeKey || alert.id,
          });
        } catch {
          // Foreground toast already delivered.
        }
      }
    }

    return fresh;
  }

  async function requestPermission() {
    if (typeof Notification === "undefined") return "unsupported";
    if (Notification.permission === "granted") return "granted";
    if (Notification.permission === "denied") return "denied";
    try {
      return await Notification.requestPermission();
    } catch {
      return "denied";
    }
  }

  return {
    notifyNewAlerts,
    requestPermission,
    getNotifiedCount: () => notifiedKeys.size,
  };
}
