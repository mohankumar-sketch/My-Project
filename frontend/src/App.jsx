import { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { App as CapApp } from "@capacitor/app";
import WelcomePage from "./pages/WelcomePage.jsx";
import { requestUserLocation } from "./services/locationService.js";
import {
  getSupabaseClient,
  isSupabaseConfigured,
} from "./services/supabaseClient.js";
import {
  fetchUserProfile,
  signOutAccount,
} from "./services/accountService.js";
import {
  clearGuestSessionStorage,
  purgeLegacyLocalChatStorage,
} from "./utils/chatStorage.js";

const loadMapPage = () => import("./pages/MapPage.jsx");
const MapPage = lazy(loadMapPage);

function hasAuthRedirectParams() {
  if (typeof window === "undefined") {
    return { oauth: false, recovery: false, errorMessage: null };
  }
  const search = window.location.search || "";
  const hash = window.location.hash || "";
  const searchParams = new URLSearchParams(search);
  const hashParams = new URLSearchParams(hash.replace(/^#/, ""));
  const rawError =
    searchParams.get("error_description") ||
    hashParams.get("error_description") ||
    searchParams.get("error") ||
    hashParams.get("error") ||
    null;
  const errorMessage = rawError
    ? `Google sign-in failed: ${rawError.replace(/\+/g, " ")}`
    : null;
  const recovery = /type=recovery/i.test(hash) || /type=recovery/i.test(search);
  const oauth =
    Boolean(errorMessage) ||
    recovery ||
    /[?&]code=/.test(search) ||
    /access_token=/i.test(hash);
  return { oauth, recovery, errorMessage };
}

export default function App() {
  const [screen, setScreen] = useState(() =>
    hasAuthRedirectParams().oauth ? "map" : "welcome"
  ); // "welcome" | "map"
  const [position, setPosition] = useState(null);
  const [locationNotice, setLocationNotice] = useState(null);
  const [locating, setLocating] = useState(false);

  const authConfigured = isSupabaseConfigured();
  const [authUser, setAuthUser] = useState(null);
  const [authProfile, setAuthProfile] = useState(null);
  const [recoveryMode, setRecoveryMode] = useState(
    () => hasAuthRedirectParams().recovery
  );
  const [authRedirectError, setAuthRedirectError] = useState(
    () => hasAuthRedirectParams().errorMessage
  );

  const backInterceptorRef = useRef(null);
  const screenRef = useRef(screen);

  useEffect(() => {
    purgeLegacyLocalChatStorage();
    // Clean OAuth error params from the URL bar once captured so refresh doesn't replay them.
    if (authRedirectError && typeof window !== "undefined" && window.history?.replaceState) {
      window.history.replaceState({}, "", window.location.pathname);
    }
  }, [authRedirectError]);

  useEffect(() => {
    screenRef.current = screen;
  }, [screen]);

  // Listen to optional Supabase auth session changes (OAuth return, login, logout, recovery).
  useEffect(() => {
    const client = getSupabaseClient();
    if (!client) return undefined;

    let active = true;

    async function hydrateUser(user) {
      if (!active) return;
      if (!user) {
        setAuthUser(null);
        setAuthProfile(null);
        return;
      }
      setAuthUser(user);
      try {
        const profile = await fetchUserProfile(user);
        if (active) setAuthProfile(profile);
      } catch {
        if (active) {
          const meta = user.user_metadata || {};
          setAuthProfile({
            id: user.id,
            email: user.email || null,
            username: meta.username || null,
            displayName: meta.display_name || meta.full_name || meta.name || null,
            avatarUrl: meta.avatar_url || meta.picture || null,
            homeLat: null,
            homeLng: null,
            homeLabel: null,
            homeUpdatedAt: null,
          });
        }
      }
    }

    client.auth
      .getSession()
      .then(({ data }) => {
        if (active) void hydrateUser(data?.session?.user ?? null);
      })
      .catch(() => {});

    const { data: sub } = client.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      if (event === "PASSWORD_RECOVERY") {
        setRecoveryMode(true);
        setScreen("map");
      }
      if (event === "SIGNED_OUT") {
        setAuthUser(null);
        setAuthProfile(null);
        setRecoveryMode(false);
        return;
      }
      void hydrateUser(session?.user ?? null);
    });

    return () => {
      active = false;
      sub?.subscription?.unsubscribe?.();
    };
  }, []);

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

  const handleSignOut = useCallback(async () => {
    await signOutAccount();
    clearGuestSessionStorage();
    purgeLegacyLocalChatStorage();
    setAuthUser(null);
    setAuthProfile(null);
    setRecoveryMode(false);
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
            authConfigured={authConfigured}
            authUser={authUser}
            authProfile={authProfile}
            recoveryMode={recoveryMode}
            authError={authRedirectError}
            onAuthProfileChange={setAuthProfile}
            onClearRecoveryMode={() => setRecoveryMode(false)}
            onClearAuthError={() => setAuthRedirectError(null)}
            onSignOut={handleSignOut}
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
