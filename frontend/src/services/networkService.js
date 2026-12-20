// Cross-platform network connectivity monitor using @capacitor/network on Android
// and navigator.onLine / window online-offline events on web.

import { Capacitor } from "@capacitor/core";
import { Network } from "@capacitor/network";

export async function getNetworkConnected() {
  try {
    if (Capacitor.isNativePlatform()) {
      const status = await Network.getStatus();
      return Boolean(status?.connected);
    }
  } catch {
    // Fall back to browser navigator state.
  }
  return typeof navigator === "undefined" ? true : navigator.onLine !== false;
}

export function subscribeNetworkStatus(onChange) {
  if (typeof onChange !== "function") return () => {};

  if (Capacitor.isNativePlatform()) {
    let listenerHandle = null;
    Network.addListener("networkStatusChange", (status) => {
      onChange(Boolean(status?.connected));
    })
      .then((handle) => {
        listenerHandle = handle;
      })
      .catch(() => {});

    return () => {
      if (listenerHandle && typeof listenerHandle.remove === "function") {
        listenerHandle.remove();
      }
    };
  }

  const handleOnline = () => onChange(true);
  const handleOffline = () => onChange(false);
  if (typeof window !== "undefined") {
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
  }
  return () => {
    if (typeof window !== "undefined") {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    }
  };
}
