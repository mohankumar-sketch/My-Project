// Cross-platform location service using Capacitor Geolocation on Android/native
// and navigator.geolocation on the web. Supports one-shot requests and continuous
// real-time GPS tracking with graceful denial, timeout, and error handling.

import { Capacitor } from "@capacitor/core";
import { Geolocation } from "@capacitor/geolocation";

const DEFAULT_OPTIONS = {
  enableHighAccuracy: true,
  timeout: 10_000,
  maximumAge: 60_000,
};

const DEFAULT_WATCH_OPTIONS = {
  enableHighAccuracy: true,
  timeout: 15_000,
  maximumAge: 2_000,
};

function classifyError(error) {
  const code = error?.code;
  const msg = String(error?.message || "").toLowerCase();

  if (code === 1 || msg.includes("denied") || msg.includes("permission")) {
    return {
      errorCode: "PERMISSION_DENIED",
      message:
        "Location permission was denied. Enable GPS to view real-time position and shelter distances.",
    };
  }
  if (code === 3 || msg.includes("timeout")) {
    return {
      errorCode: "TIMEOUT",
      message:
        "Location request timed out. Move to an area with better GPS signal and retry.",
    };
  }
  if (code === 2 || msg.includes("unavailable") || msg.includes("location disabled")) {
    return {
      errorCode: "POSITION_UNAVAILABLE",
      message:
        "Your device could not determine a location. Ensure GPS/location services are turned on.",
    };
  }
  return {
    errorCode: "UNKNOWN",
    message: error?.message || "Unable to retrieve your location.",
  };
}

function normalizePosition(pos) {
  return {
    latitude: pos.coords.latitude,
    longitude: pos.coords.longitude,
    accuracy: pos.coords.accuracy ?? null,
    heading: pos.coords.heading ?? null,
    speed: pos.coords.speed ?? null,
    timestamp: pos.timestamp ?? Date.now(),
  };
}

export function formatCardinalCoords(latitude, longitude, decimals = 5) {
  if (
    typeof latitude !== "number" ||
    !Number.isFinite(latitude) ||
    typeof longitude !== "number" ||
    !Number.isFinite(longitude)
  ) {
    return "Coordinates unavailable";
  }
  const latDir = latitude >= 0 ? "N" : "S";
  const lonDir = longitude >= 0 ? "E" : "W";
  return `${Math.abs(latitude).toFixed(decimals)}°${latDir}, ${Math.abs(longitude).toFixed(decimals)}°${lonDir}`;
}

export async function requestUserLocation(options = {}) {
  const opts = { ...DEFAULT_OPTIONS, ...options };

  try {
    if (Capacitor.isNativePlatform()) {
      const perm = await Geolocation.requestPermissions();
      const granted =
        perm?.location === "granted" || perm?.coarseLocation === "granted";
      if (!granted) {
        return {
          ok: false,
          ...classifyError({ code: 1, message: "Permission denied" }),
        };
      }

      const pos = await Geolocation.getCurrentPosition(opts);
      return {
        ok: true,
        position: normalizePosition(pos),
      };
    }

    if (typeof navigator === "undefined" || !navigator.geolocation) {
      return {
        ok: false,
        errorCode: "UNSUPPORTED",
        message: "Geolocation is not supported on this device or browser.",
      };
    }

    const pos = await new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(resolve, reject, opts);
    });

    return {
      ok: true,
      position: normalizePosition(pos),
    };
  } catch (err) {
    return {
      ok: false,
      ...classifyError(err),
    };
  }
}

export function watchUserLocation({ onUpdate, onError, options = {} } = {}) {
  const opts = { ...DEFAULT_WATCH_OPTIONS, ...options };
  let stopped = false;

  if (Capacitor.isNativePlatform()) {
    let watchId = null;

    Geolocation.watchPosition(opts, (pos, err) => {
      if (stopped) return;
      if (err) {
        onError?.(classifyError(err));
        return;
      }
      if (pos?.coords) {
        onUpdate?.(normalizePosition(pos));
      }
    })
      .then((id) => {
        if (stopped) {
          Geolocation.clearWatch({ id }).catch(() => {});
        } else {
          watchId = id;
        }
      })
      .catch((err) => {
        if (!stopped) onError?.(classifyError(err));
      });

    return () => {
      stopped = true;
      if (watchId !== null) {
        Geolocation.clearWatch({ id: watchId }).catch(() => {});
        watchId = null;
      }
    };
  }

  if (typeof navigator === "undefined" || !navigator.geolocation) {
    onError?.({
      errorCode: "UNSUPPORTED",
      message: "Geolocation is not supported on this device or browser.",
    });
    return () => {};
  }

  const watchId = navigator.geolocation.watchPosition(
    (pos) => {
      if (stopped) return;
      onUpdate?.(normalizePosition(pos));
    },
    (err) => {
      if (stopped) return;
      onError?.(classifyError(err));
    },
    opts
  );

  return () => {
    stopped = true;
    navigator.geolocation.clearWatch(watchId);
  };
}
