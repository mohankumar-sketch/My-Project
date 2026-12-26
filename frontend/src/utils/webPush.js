// Web Push registration and subscription helpers for PWA + PWABuilder APK.
// Public key comes from VITE_VAPID_PUBLIC_KEY (never put the private key here).

const STORAGE_KEY = "pushSub";
const API_BASE = String(import.meta.env.VITE_API_BASE_URL || "").replace(/\/+$/, "");

function buildApiUrl(path) {
  return API_BASE ? `${API_BASE}${path}` : path;
}

function buildSendUrl() {
  return buildApiUrl("/api/send");
}

export function getVapidPublicKey() {
  return String(import.meta.env.VITE_VAPID_PUBLIC_KEY || "").trim();
}

export function isWebPushSupported() {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

export function registerServiceWorker() {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) {
    return;
  }
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {
      // Service worker registration fails cleanly on unsupported origins.
    });
  });
}

export function urlBase64ToUint8Array(base64) {
  const pad = "=".repeat((4 - (base64.length % 4)) % 4);
  const b64 = (base64 + pad).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(b64);
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

export function getSavedSubscription() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export async function enableNotifications({ district = null } = {}) {
  if (!isWebPushSupported()) {
    throw new Error("Push notifications are not supported in this browser.");
  }

  const publicKey = getVapidPublicKey();
  if (!publicKey || publicKey === "YOUR_VAPID_PUBLIC_KEY") {
    throw new Error("Set VITE_VAPID_PUBLIC_KEY in Vercel/frontend .env first.");
  }

  const perm = await Notification.requestPermission();
  if (perm !== "granted") {
    throw new Error("Notification permission denied.");
  }

  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(publicKey),
  });
  localStorage.setItem(STORAGE_KEY, JSON.stringify(sub));

  const cleanDistrict =
    typeof district === "string" && district.trim() !== ""
      ? district.trim()
      : null;

  // Best-effort sync to persistent Supabase storage so background IMD alerts arrive when closed.
  try {
    await fetch(buildApiUrl("/api/push/subscribe"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ subscription: sub, district: cleanDistrict }),
    });
  } catch {
    // Local test notification still works even if backend storage isn't configured yet.
  }

  return sub;
}

export async function disableNotifications() {
  const saved = getSavedSubscription();
  if (saved?.endpoint) {
    try {
      await fetch(buildApiUrl("/api/push/unsubscribe"), {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ endpoint: saved.endpoint }),
      });
    } catch {
      // Ignore network errors while clearing local state.
    }
  }
  localStorage.removeItem(STORAGE_KEY);
}

export async function sendTestNotification({
  title = "ALERTX Test",
  body = "It works! Push notifications are enabled.",
} = {}) {
  const subscription = getSavedSubscription();
  if (!subscription) {
    throw new Error("Click 'Enable notifications' first.");
  }

  const res = await fetch(buildSendUrl(), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ subscription, title, body }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `HTTP ${res.status} sending test notification.`);
  }
  return data;
}
