import { Suspense, lazy, useEffect, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { App as CapApp } from "@capacitor/app";
import WelcomePage from "./pages/WelcomePage.jsx";
import { requestUserLocation } from "./services/locationService.js";

const loadMapPage = () => import("./pages/MapPage.jsx");
const MapPage = lazy(loadMapPage);

export default function App() {
  const [screen, setScreen] = useState("welcome"); // "welcome" | "map"
  const [position, setPosition] = useState(null);
  const [locationNotice, setLocationNotice] = useState(null);
  const [locating, setLocating] = useState(false);
  const backInterceptorRef = useRef(null);
  const screenRef = useRef(screen);

  useEffect(() => {
    screenRef.current = screen;
  }, [screen]);

  // Preload the MapPage chunk while the user is on Welcome so tapping Get started is instant.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadMapPage().catch(() => {});
    }, 300);
    return () => window.clearTimeout(timer);
  }, []);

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
        setScreen("welcome");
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

  async function requestAndUpdateLocation() {
    setLocating(true);
    const result = await requestUserLocation();
    setLocating(false);

    if (result.ok && result.position) {
      setPosition(result.position);
      setLocationNotice(null);
    } else {
      setPosition(null);
      setLocationNotice({
        code: result.errorCode,
        message: result.message,
      });
    }
    setScreen("map");
  }

  return (
    <div className="app-shell">
      {screen === "welcome" ? (
        <WelcomePage
          onGetStarted={requestAndUpdateLocation}
          loading={locating}
        />
      ) : (
        <Suspense
          fallback={
            <main className="ds-map-loading" aria-busy="true">
              Loading map…
            </main>
          }
        >
          <MapPage
            position={position}
            manualLocation={null}
            locationNotice={locationNotice}
            onHomeClick={() => setScreen("welcome")}
            onChangeLocation={requestAndUpdateLocation}
            registerBackHandler={(fn) => {
              backInterceptorRef.current = fn;
            }}
          />
        </Suspense>
      )}
    </div>
  );
}
