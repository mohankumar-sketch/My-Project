// API client for ALERTX backend endpoints.
// Never returns fake/mock fallback responses on network failure.

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || "").replace(/\/$/, "");

function buildUrl(path) {
  return `${API_BASE_URL}${path}`;
}

async function requestJson(path, options = {}) {
  const response = await fetch(buildUrl(path), {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
  });

  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  return { ok: response.ok, status: response.status, data };
}

export async function registerUser({ name, email, password }) {
  const res = await requestJson("/api/auth/register", {
    method: "POST",
    body: JSON.stringify({ name, email, password }),
  });
  if (!res.ok) {
    const message =
      Array.isArray(res.data?.details) && res.data.details.length > 0
        ? res.data.details.join(" ")
        : res.data?.error || `Registration failed (HTTP ${res.status}).`;
    throw new Error(message);
  }
  return res.data;
}

export async function loginUser({ email, password }) {
  const res = await requestJson("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) {
    const message =
      Array.isArray(res.data?.details) && res.data.details.length > 0
        ? res.data.details.join(" ")
        : res.data?.error || `Sign in failed (HTTP ${res.status}).`;
    throw new Error(message);
  }
  return res.data;
}

export async function fetchCurrentUser(token) {
  const res = await requestJson("/api/auth/me", {
    method: "GET",
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    throw new Error(res.data?.error || "Session expired.");
  }
  return res.data;
}

export async function fetchHazardZones() {
  const res = await requestJson("/api/hazard/zones", { method: "GET" });
  if (res.data) {
    return res.data;
  }
  throw new Error(`Hazard telemetry unavailable (HTTP ${res.status}).`);
}

export async function fetchApBoundary() {
  const res = await requestJson("/api/hazard/ap-boundary", { method: "GET" });
  if (res.ok && res.data?.feature?.geometry) {
    return res.data;
  }
  throw new Error(res.data?.error || `AP boundary unavailable (HTTP ${res.status}).`);
}

export async function fetchRegions() {
  const res = await requestJson("/api/shelters/regions", { method: "GET" });
  if (!res.ok) {
    return { status: "unavailable", districts: [], mandalsByDistrict: {}, lastFetchedAt: null };
  }
  return res.data;
}

export async function fetchAlerts({ district } = {}) {
  const query = district ? `?district=${encodeURIComponent(district)}` : "";
  const res = await requestJson(`/api/alerts${query}`, { method: "GET" });
  if (res.data) {
    return res.data;
  }
  throw new Error(`Alerts unavailable (HTTP ${res.status}).`);
}

export async function sendSosAlert({ latitude, longitude, accuracy, district, note }) {
  const res = await requestJson("/api/alerts/sos", {
    method: "POST",
    body: JSON.stringify({ latitude, longitude, accuracy, district, note }),
  });
  if (!res.ok) {
    throw new Error(res.data?.error || `SOS request failed (HTTP ${res.status}).`);
  }
  return res.data;
}

export async function registerDeviceToken({
  authToken,
  fcmToken,
  district,
  latitude,
  longitude,
}) {
  const res = await requestJson("/api/alerts/devices", {
    method: "POST",
    headers: authToken ? { Authorization: `Bearer ${authToken}` } : {},
    body: JSON.stringify({ token: fcmToken, district, latitude, longitude }),
  });
  if (!res.ok) {
    throw new Error(res.data?.error || `Device registration failed (HTTP ${res.status}).`);
  }
  return res.data;
}
