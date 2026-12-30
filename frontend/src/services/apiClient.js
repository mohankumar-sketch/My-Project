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

export async function sendAssistantMessage({
  message,
  position = null,
  excludedShelterIds = [],
  signal,
} = {}) {
  const res = await requestJson("/api/assistant/chat", {
    method: "POST",
    signal,
    body: JSON.stringify({
      message: typeof message === "string" ? message : "",
      position,
      excludedShelterIds: Array.isArray(excludedShelterIds) ? excludedShelterIds : [],
    }),
  });
  if (!res.ok || !res.data) {
    throw new Error(
      res.data?.error || `AlertX AI is unavailable right now (HTTP ${res.status}).`
    );
  }
  return res.data;
}

export async function streamAssistantMessage({
  message,
  command = null,
  position = null,
  excludedShelterIds = [],
  lastShelterId = null,
  lastPlace = null,
  onStep,
  signal,
  fetchImpl = (...args) => globalThis.fetch(...args),
} = {}) {
  const response = await fetchImpl(buildUrl("/api/assistant/chat"), {
    method: "POST",
    signal,
    headers: {
      "Content-Type": "application/json",
      Accept: "application/x-ndjson, application/json",
    },
    body: JSON.stringify({
      message: typeof message === "string" ? message : "",
      command: typeof command === "string" && command.trim() ? command.trim() : null,
      position,
      excludedShelterIds: Array.isArray(excludedShelterIds) ? excludedShelterIds : [],
      lastShelterId: typeof lastShelterId === "string" && lastShelterId.trim() ? lastShelterId.trim() : null,
      lastPlace:
        lastPlace &&
        typeof lastPlace.latitude === "number" &&
        typeof lastPlace.longitude === "number"
          ? {
              name: typeof lastPlace.name === "string" ? lastPlace.name : null,
              latitude: lastPlace.latitude,
              longitude: lastPlace.longitude,
            }
          : null,
      stream: true,
    }),
  });

  if (!response.ok) {
    let errBody = null;
    try {
      errBody = await response.json();
    } catch {
      errBody = null;
    }
    throw new Error(
      errBody?.error || `AlertX AI is unavailable right now (HTTP ${response.status}).`
    );
  }

  const contentType = String(response.headers?.get?.("content-type") || "").toLowerCase();
  if (!contentType.includes("application/x-ndjson") || !response.body?.getReader) {
    const data = await response.json();
    if (Array.isArray(data?.progressSteps) && typeof onStep === "function") {
      for (const step of data.progressSteps) {
        onStep(step);
      }
    }
    return data;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let finalResult = null;
  let streamError = null;

  const processLine = (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return;
    }
    if (parsed.type === "progress" && parsed.step && typeof onStep === "function") {
      onStep(parsed.step);
    } else if (parsed.type === "result" && parsed.data) {
      finalResult = parsed.data;
    } else if (parsed.type === "error") {
      streamError = new Error(parsed.error || "AlertX AI encountered an error.");
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      processLine(line);
    }
  }
  buffer += decoder.decode();
  if (buffer.trim()) {
    processLine(buffer);
  }

  if (streamError) throw streamError;
  if (!finalResult) {
    throw new Error("AlertX AI closed the stream without returning a reply.");
  }
  return finalResult;
}
