import { useEffect, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { App as CapApp } from "@capacitor/app";
import LocationPermissionPage from "./pages/LocationPermissionPage.jsx";
import MapPage from "./pages/MapPage.jsx";

export default function App() {
  const [screen, setScreen] = useState("location"); // "location" | "map"
  const [position, setPosition] = useState(null);
  const [manualLocation, setManualLocation] = useState(null);
  const backInterceptorRef = useRef(null);
  const screenRef = useRef(screen);

  useEffect(() => {
    screenRef.current = screen;
  }, [screen]);

  // Android hardware back button handling
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return undefined;
    let handle = null;

    CapApp.addListener("backButton", () => {
      if (
        typeof backInterceptorRef.current === "function" &&
        backInterceptorRef.current()
      ) {
        return;
      }
      if (screenRef.current === "map") {
        setScreen("location");
        return;
      }
      CapApp.exitApp();
    })
      .then((listener) => {
        handle = listener;
      })
      .catch(() => {});

    return () => {
      if (handle && typeof handle.remove === "function") {
        handle.remove();
      }
    };
  }, []);

  function handleLocationGranted(coords) {
    setPosition(coords);
    setManualLocation(null);
    setScreen("map");
  }

  function handleManualSelected(region) {
    setPosition(null);
    setManualLocation(region);
    setScreen("map");
  }

  return (
    <div className="app-shell">
      {screen === "location" ? (
        <LocationPermissionPage
          onLocationGranted={handleLocationGranted}
          onManualSelected={handleManualSelected}
        />
      ) : (
        <MapPage
          position={position}
          manualLocation={manualLocation}
          onChangeLocation={() => setScreen("location")}
          registerBackHandler={(fn) => {
            backInterceptorRef.current = fn;
          }}
        />
      )}
    </div>
  );
}
