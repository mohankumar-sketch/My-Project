// Web Push registration, per-subscription ownership secret, rounded-location sync,
// and fixed test-send helpers. Public key comes from VITE_VAPID_PUBLIC_KEY.

const STORAGE_KEY = "pushSub";
const SECRET_KEY = "pushSubSecret";
const LOCATION_META_KEY = "pushLocationMeta";
const API_BASE = String(import.meta.env.VITE_API_BASE_URL || "").replace(/\/+$/, "");

export const LOCATION_UPDATE_MIN_KM = 1;
export const LOCATION_UPDATE_MAX_AGE_MS = 24 * 60 * 60 * 1000; // 24 hours

function buildApiUrl(path) {
  return API_BASE ? `${API_BASE}${path}` : path;
}

export function roundCoord2(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const rounded = Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function shouldUpdatePushLocation({
  savedMeta,
  currentLat,
  currentLng,
  nowMs = Date.now(),
} = {}) {
  if (
    typeof currentLat !== "number" ||
    !Number.isFinite(currentLat) ||
    typeof currentLng !== "number" ||
    !Number.isFinite(currentLng)
  ) {
    return false;
  }
  if (
    !savedMeta ||
    typeof savedMeta.lat !== "number" ||
    typeof savedMeta.lng !== "number" ||
    !savedMeta.updatedAt
  ) {
    return true;
  }
  const savedMs = Date.parse(savedMeta.updatedAt);
  if (Number.isNaN(savedMs) || nowMs - savedMs > LOCATION_UPDATE_MAX_AGE_MS) {
    return true;
  }
  return haversineKm(savedMeta.lat, savedMeta.lng, currentLat, currentLng) > LOCATION_UPDATE_MIN_KM;
}

export function getSavedSubscriptionSecret() {
  try {
    return localStorage.getItem(SECRET_KEY) || "";
  } catch {
    return "";
  }
}

export function getSavedLocationMeta() {
  try {
    const raw = localStorage.getItem(LOCATION_META_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function saveLocationMeta(lat, lng, updatedAt = new Date().toISOString()) {
  try {
    localStorage.setItem(
      LOCATION_META_KEY,
      JSON.stringify({ lat: roundCoord2(lat), lng: roundCoord2(lng), updatedAt })
    );
  } catch {
    // Ignore storage quota errors.
  }
}

function requestCurrentCoords(timeoutMs = 8000) {
  if (typeof navigator === "undefined" || !navigator.geolocation?.getCurrentPosition) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = roundCoord2(pos?.coords?.latitude);
        const lng = roundCoord2(pos?.coords?.longitude);
        if (lat === null || lng === null) {
          resolve(null);
          return;
        }
        resolve({ lat, lng });
      },
      () => resolve(null),
      { enableHighAccuracy: false, timeout: timeoutMs, maximumAge: 60_000 }
    );
  });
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
    navigator.serviceWorker
      .register("/sw.js", { updateViaCache: "none" })
      .then((reg) => {
        if (typeof reg?.update === "function") {
          void reg.update().catch(() => {});
        }
      })
      .catch(() => {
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

  const coords = await requestCurrentCoords();

  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(publicKey),
  });

  const cleanDistrict =
    typeof district === "string" && district.trim() !== ""
      ? district.trim()
      : null;

  const headers = { "Content-Type": "application/json" };
  const existingSecret = getSavedSubscriptionSecret();
  if (existingSecret) {
    headers["x-subscription-secret"] = existingSecret;
  }

  const res = await fetch(buildApiUrl("/api/push/subscribe"), {
    method: "POST",
    headers,
    body: JSON.stringify({
      subscription: sub,
      district: cleanDistrict,
      lat: coords?.lat ?? null,
      lng: coords?.lng ?? null,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `HTTP ${res.status} enabling notifications.`);
  }

  localStorage.setItem(STORAGE_KEY, JSON.stringify(sub));
  if (typeof data?.subscriptionSecret === "string" && data.subscriptionSecret) {
    localStorage.setItem(SECRET_KEY, data.subscriptionSecret);
  }
  if (coords) {
    saveLocationMeta(coords.lat, coords.lng);
  }

  return { subscription: sub, coords };
}

export async function syncPushLocationIfNeeded({
  lat,
  lng,
  district = null,
  nowMs = Date.now(),
  fetchImpl = (...args) => globalThis.fetch(...args),
} = {}) {
  const saved = getSavedSubscription();
  const secret = getSavedSubscriptionSecret();
  if (!saved?.endpoint || !secret) return false;

  const roundedLat = roundCoord2(lat);
  const roundedLng = roundCoord2(lng);
  if (roundedLat === null || roundedLng === null) return false;

  const savedMeta = getSavedLocationMeta();
  if (
    !shouldUpdatePushLocation({
      savedMeta,
      currentLat: roundedLat,
      currentLng: roundedLng,
      nowMs,
    })
  ) {
    return false;
  }

  const cleanDistrict =
    typeof district === "string" && district.trim() !== ""
      ? district.trim()
      : null;

  try {
    const res = await fetchImpl(buildApiUrl("/api/push/location"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-subscription-secret": secret,
      },
      body: JSON.stringify({
        endpoint: saved.endpoint,
        lat: roundedLat,
        lng: roundedLng,
        district: cleanDistrict,
      }),
    });
    if (res.ok) {
      saveLocationMeta(roundedLat, roundedLng, new Date(nowMs).toISOString());
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export async function disableNotifications() {
  const saved = getSavedSubscription();
  const secret = getSavedSubscriptionSecret();
  if (saved?.endpoint && secret) {
    try {
      await fetch(buildApiUrl("/api/push/unsubscribe"), {
        method: "DELETE",
        headers: {
          "Content-Type": "application/json",
          "x-subscription-secret": secret,
        },
        body: JSON.stringify({ endpoint: saved.endpoint }),
      });
    } catch {
      // Ignore network errors while clearing local state.
    }
  }
  localStorage.removeItem(STORAGE_KEY);
  localStorage.removeItem(SECRET_KEY);
  localStorage.removeItem(LOCATION_META_KEY);
}

export async function sendTestNotification() {
  const subscription = getSavedSubscription();
  const secret = getSavedSubscriptionSecret();
  if (!subscription?.endpoint || !secret) {
    throw new Error("Click 'Enable notifications' first.");
  }

  const res = await fetch(buildApiUrl("/api/send"), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-subscription-secret": secret,
    },
    body: JSON.stringify({ endpoint: subscription.endpoint }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `HTTP ${res.status} sending test notification.`);
  }
  return data;
}
