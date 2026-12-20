// Cross-platform location service using Capacitor Geolocation on Android/native
// and navigator.geolocation on the web. Handles denial, timeout, and errors gracefully.

import { Capacitor } from "@capacitor/core";
import { Geolocation } from "@capacitor/geolocation";

const DEFAULT_OPTIONS = {
  enableHighAccuracy: true,
  timeout: 10_000,
  maximumAge: 60_000,
};

function classifyError(error) {
  const code = error?.code;
  const msg = String(error?.message || "").toLowerCase();

  if (code === 1 || msg.includes("denied") || msg.includes("permission")) {
    return {
      errorCode: "PERMISSION_DENIED",
      message:
        "Location permission was denied. You can select your district and mandal manually to continue with reduced functionality.",
    };
  }
  if (code === 3 || msg.includes("timeout")) {
    return {
      errorCode: "TIMEOUT",
      message:
        "Location request timed out. Move to an area with better GPS signal and retry, or select your district manually.",
    };
  }
  if (code === 2 || msg.includes("unavailable") || msg.includes("location disabled")) {
    return {
      errorCode: "POSITION_UNAVAILABLE",
      message:
        "Your device could not determine a location. Ensure GPS/location services are turned on, then retry or select your district manually.",
    };
  }
  return {
    errorCode: "UNKNOWN",
    message:
      error?.message ||
      "Unable to retrieve your location. You can retry or select your district manually.",
  };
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
        position: {
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracy: pos.coords.accuracy ?? null,
          timestamp: pos.timestamp ?? Date.now(),
        },
      };
    }

    if (typeof navigator === "undefined" || !navigator.geolocation) {
      return {
        ok: false,
        errorCode: "UNSUPPORTED",
        message:
          "Geolocation is not supported on this device or browser. Select your district and mandal manually.",
      };
    }

    const pos = await new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(resolve, reject, opts);
    });

    return {
      ok: true,
      position: {
        latitude: pos.coords.latitude,
        longitude: pos.coords.longitude,
        accuracy: pos.coords.accuracy ?? null,
        timestamp: pos.timestamp ?? Date.now(),
      },
    };
  } catch (err) {
    return {
      ok: false,
      ...classifyError(err),
    };
  }
}
