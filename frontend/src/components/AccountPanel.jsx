import { useEffect, useState } from "react";
import {
  X,
  Eye,
  EyeOff,
  Loader2,
  MapPin,
  Trash2,
  Pencil,
  Check,
  LogOut,
  AlertTriangle,
  CheckCircle2,
} from "lucide-react";

function GoogleGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.52 12.27c0-.85-.08-1.68-.22-2.48H12v4.69h6.46a5.52 5.52 0 0 1-2.4 3.62v3h3.88c2.27-2.09 3.58-5.17 3.58-8.83z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.07 7.94-2.9l-3.88-3c-1.08.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.95H1.27v3.1A12 12 0 0 0 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.3a7.2 7.2 0 0 1 0-4.6V6.6H1.27a12 12 0 0 0 0 10.8l4.01-3.1z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.76 0 3.34.6 4.58 1.8l3.44-3.44A11.97 11.97 0 0 0 12 0 12 12 0 0 0 1.27 6.6l4.01 3.1C6.23 6.86 8.88 4.75 12 4.75z"
      />
    </svg>
  );
}

function getInitial(profile) {
  const src = profile?.displayName || profile?.username || profile?.email || "";
  const ch = String(src).trim().charAt(0);
  return ch ? ch.toUpperCase() : "U";
}

function formatCoord(lat, lng) {
  if (
    typeof lat !== "number" ||
    !Number.isFinite(lat) ||
    typeof lng !== "number" ||
    !Number.isFinite(lng)
  ) {
    return "";
  }
  return `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
}

export default function AccountPanel({
  mode = "login", // "login" | "register" | "forgot" | "reset" | "profile"
  configured = false,
  profile = null,
  currentPosition = null,
  initialError = null,
  onClearInitialError,
  onModeChange,
  onLogin,
  onGoogleLogin,
  onRegister,
  onForgotPassword,
  onResetPassword,
  onUpdateProfile,
  onSaveHome,
  onDeleteHome,
  onLogout,
  onClose,
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(initialError);
  const [notice, setNotice] = useState(null);

  // Login fields
  const [identifier, setIdentifier] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [showLoginPassword, setShowLoginPassword] = useState(false);

  // Register fields
  const [regUsername, setRegUsername] = useState("");
  const [regEmail, setRegEmail] = useState("");
  const [regPassword, setRegPassword] = useState("");
  const [regConfirm, setRegConfirm] = useState("");
  const [showRegPassword, setShowRegPassword] = useState(false);

  // Forgot password field
  const [forgotEmail, setForgotEmail] = useState("");

  // Reset password fields
  const [newPassword, setNewPassword] = useState("");
  const [newConfirm, setNewConfirm] = useState("");
  const [showNewPassword, setShowNewPassword] = useState(false);

  // Profile fields
  const [editUsername, setEditUsername] = useState(profile?.username || "");
  const [editDisplayName, setEditDisplayName] = useState(profile?.displayName || "");
  const [homeEditing, setHomeEditing] = useState(false);
  const [homeLabelInput, setHomeLabelInput] = useState(profile?.homeLabel || "");
  const [homeLatInput, setHomeLatInput] = useState(
    profile?.homeLat !== null && profile?.homeLat !== undefined ? String(profile.homeLat) : ""
  );
  const [homeLngInput, setHomeLngInput] = useState(
    profile?.homeLng !== null && profile?.homeLng !== undefined ? String(profile.homeLng) : ""
  );
  const [pendingHomeConsent, setPendingHomeConsent] = useState(null);
  const [confirmDeleteHome, setConfirmDeleteHome] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);

  useEffect(() => {
    if (initialError) {
      setError(initialError);
    }
  }, [initialError]);

  useEffect(() => {
    setError(initialError || null);
    setNotice(null);
    setPendingHomeConsent(null);
    setConfirmDeleteHome(false);
  }, [mode, initialError]);

  useEffect(() => {
    setEditUsername(profile?.username || "");
    setEditDisplayName(profile?.displayName || "");
    setHomeLabelInput(profile?.homeLabel || "");
    setHomeLatInput(
      profile?.homeLat !== null && profile?.homeLat !== undefined ? String(profile.homeLat) : ""
    );
    setHomeLngInput(
      profile?.homeLng !== null && profile?.homeLng !== undefined ? String(profile.homeLng) : ""
    );
    setAvatarFailed(false);
  }, [profile]);

  const panelTitle =
    mode === "register"
      ? "Register"
      : mode === "forgot"
        ? "Forgot password"
        : mode === "reset"
          ? "Set new password"
          : mode === "profile"
            ? "Profile"
            : "Login";

  const panelSubtitle =
    mode === "profile"
      ? "Manage your account and optional home location"
      : mode === "reset"
        ? "Choose a new password for your account"
        : "Maps, shelters, alerts and AI chat work without login";

  async function runAction(fn, { onSuccessMessage = null, errorPrefix = null } = {}) {
    setError(null);
    onClearInitialError?.();
    setNotice(null);
    setBusy(true);
    try {
      const res = await fn();
      if (onSuccessMessage) {
        setNotice(typeof onSuccessMessage === "function" ? onSuccessMessage(res) : onSuccessMessage);
      }
      return res;
    } catch (err) {
      const rawMsg =
        err instanceof Error ? err.message : "Something went wrong. Please try again.";
      setError(errorPrefix ? `${errorPrefix}: ${rawMsg}` : rawMsg);
      return undefined;
    } finally {
      setBusy(false);
    }
  }

  async function handleLoginSubmit(e) {
    e.preventDefault();
    await runAction(() => onLogin?.({ identifier, password: loginPassword }));
  }

  async function handleGoogleClick() {
    await runAction(() => onGoogleLogin?.(), {
      errorPrefix: "Google sign-in failed",
    });
  }

  async function handleRegisterSubmit(e) {
    e.preventDefault();
    const res = await runAction(() =>
      onRegister?.({
        username: regUsername,
        email: regEmail,
        password: regPassword,
        confirmPassword: regConfirm,
      })
    );
    if (res?.needsEmailVerification) {
      setNotice("Account created. Check your email to confirm your address, then sign in.");
      setRegPassword("");
      setRegConfirm("");
    }
  }

  async function handleForgotSubmit(e) {
    e.preventDefault();
    await runAction(() => onForgotPassword?.(forgotEmail), {
      onSuccessMessage:
        "If an account exists for that email, a password reset link has been sent.",
    });
  }

  async function handleResetSubmit(e) {
    e.preventDefault();
    await runAction(() => onResetPassword?.(newPassword, newConfirm), {
      onSuccessMessage: "Your password has been updated.",
    });
    setNewPassword("");
    setNewConfirm("");
  }

  async function handleProfileSubmit(e) {
    e.preventDefault();
    await runAction(
      () =>
        onUpdateProfile?.({
          username: editUsername,
          displayName: editDisplayName,
        }),
      { onSuccessMessage: "Profile saved." }
    );
  }

  function requestSetCurrentAsHome() {
    setError(null);
    if (
      !currentPosition ||
      typeof currentPosition.latitude !== "number" ||
      typeof currentPosition.longitude !== "number"
    ) {
      setError("Current GPS location is unavailable. Allow location or enter coordinates manually.");
      return;
    }
    setPendingHomeConsent({
      latitude: currentPosition.latitude,
      longitude: currentPosition.longitude,
      label: homeLabelInput.trim() || "Home",
    });
  }

  function requestSaveManualHome(e) {
    e.preventDefault();
    setError(null);
    const lat = Number(homeLatInput);
    const lng = Number(homeLngInput);
    if (
      !Number.isFinite(lat) ||
      lat < -90 ||
      lat > 90 ||
      !Number.isFinite(lng) ||
      lng < -180 ||
      lng > 180
    ) {
      setError("Enter valid latitude (-90 to 90) and longitude (-180 to 180).");
      return;
    }
    setPendingHomeConsent({
      latitude: lat,
      longitude: lng,
      label: homeLabelInput.trim() || "Home",
    });
  }

  async function confirmSaveHome() {
    if (!pendingHomeConsent) return;
    const toSave = pendingHomeConsent;
    setPendingHomeConsent(null);
    const saved = await runAction(() => onSaveHome?.(toSave), {
      onSuccessMessage: "Home location saved to your account.",
    });
    if (saved) {
      setHomeEditing(false);
    }
  }

  async function handleConfirmDeleteHome() {
    setConfirmDeleteHome(false);
    await runAction(() => onDeleteHome?.(), {
      onSuccessMessage: "Home location removed from your account.",
    });
    setHomeEditing(false);
  }

  const hasSavedHome =
    typeof profile?.homeLat === "number" && typeof profile?.homeLng === "number";

  return (
    <section
      className="ds-shelters-window ds-account-panel"
      role="dialog"
      aria-label={panelTitle}
    >
      <div className="ds-shelters-window-head">
        <div className="ds-shelters-title-wrap">
          <h2 className="ds-shelters-title">{panelTitle}</h2>
          <p className="ds-shelters-subtitle">{panelSubtitle}</p>
        </div>
        <button
          type="button"
          className="ds-shelters-close"
          onClick={onClose}
          aria-label={`Close ${panelTitle}`}
        >
          <X size={18} strokeWidth={2} aria-hidden="true" />
        </button>
      </div>

      <div className="ds-account-body">
        {!configured && mode !== "profile" && (
          <div className="ds-account-notice ds-account-notice--warn" role="status">
            <AlertTriangle size={15} strokeWidth={2} aria-hidden="true" />
            <span>
              Accounts are not connected yet. You can continue using maps, shelters,
              alerts, and AI chat without signing in.
            </span>
          </div>
        )}

        {error && (
          <div className="ds-account-notice ds-account-notice--error" role="alert">
            <AlertTriangle size={15} strokeWidth={2} aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {notice && (
          <div className="ds-account-notice ds-account-notice--success" role="status">
            <CheckCircle2 size={15} strokeWidth={2} aria-hidden="true" />
            <span>{notice}</span>
          </div>
        )}

        {mode === "login" && (
          <form className="ds-account-form" onSubmit={handleLoginSubmit}>
            <label className="ds-account-field">
              <span className="ds-account-label">Email or username</span>
              <input
                type="text"
                className="ds-account-input"
                autoComplete="username"
                placeholder="you@example.com or username"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                required
                disabled={busy}
              />
            </label>

            <label className="ds-account-field">
              <span className="ds-account-label">Password</span>
              <div className="ds-account-password-wrap">
                <input
                  type={showLoginPassword ? "text" : "password"}
                  className="ds-account-input ds-account-input--password"
                  autoComplete="current-password"
                  placeholder="Enter password"
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  required
                  disabled={busy}
                />
                <button
                  type="button"
                  className="ds-account-eye-btn"
                  onClick={() => setShowLoginPassword((prev) => !prev)}
                  aria-label={showLoginPassword ? "Hide password" : "Show password"}
                >
                  {showLoginPassword ? (
                    <EyeOff size={16} strokeWidth={2} aria-hidden="true" />
                  ) : (
                    <Eye size={16} strokeWidth={2} aria-hidden="true" />
                  )}
                </button>
              </div>
            </label>

            <div className="ds-account-inline-links">
              <button
                type="button"
                className="ds-account-text-btn"
                onClick={() => onModeChange?.("forgot")}
                disabled={busy}
              >
                Forgot password?
              </button>
            </div>

            <button
              type="submit"
              className="ds-account-submit-btn"
              disabled={busy || !configured}
            >
              {busy ? (
                <>
                  <Loader2 size={16} className="ds-spin" aria-hidden="true" />
                  <span>Logging in…</span>
                </>
              ) : (
                <span>Login</span>
              )}
            </button>

            <div className="ds-account-or" aria-hidden="true">
              <span>or</span>
            </div>

            <button
              type="button"
              className="ds-account-google-btn"
              onClick={handleGoogleClick}
              disabled={busy || !configured}
            >
              <GoogleGlyph />
              <span>Continue with Google</span>
            </button>

            <p className="ds-account-switch">
              New to ALERTX?{" "}
              <button
                type="button"
                className="ds-account-text-btn ds-account-text-btn--strong"
                onClick={() => onModeChange?.("register")}
                disabled={busy}
              >
                Register now
              </button>
            </p>
          </form>
        )}

        {mode === "register" && (
          <form className="ds-account-form" onSubmit={handleRegisterSubmit}>
            <label className="ds-account-field">
              <span className="ds-account-label">Username</span>
              <input
                type="text"
                className="ds-account-input"
                autoComplete="username"
                placeholder="3–24 letters, numbers, or _"
                value={regUsername}
                onChange={(e) => setRegUsername(e.target.value)}
                required
                disabled={busy}
              />
            </label>

            <label className="ds-account-field">
              <span className="ds-account-label">Email</span>
              <input
                type="email"
                className="ds-account-input"
                autoComplete="email"
                placeholder="you@example.com"
                value={regEmail}
                onChange={(e) => setRegEmail(e.target.value)}
                required
                disabled={busy}
              />
            </label>

            <label className="ds-account-field">
              <span className="ds-account-label">Password</span>
              <div className="ds-account-password-wrap">
                <input
                  type={showRegPassword ? "text" : "password"}
                  className="ds-account-input ds-account-input--password"
                  autoComplete="new-password"
                  placeholder="At least 8 characters"
                  value={regPassword}
                  onChange={(e) => setRegPassword(e.target.value)}
                  required
                  disabled={busy}
                />
                <button
                  type="button"
                  className="ds-account-eye-btn"
                  onClick={() => setShowRegPassword((prev) => !prev)}
                  aria-label={showRegPassword ? "Hide password" : "Show password"}
                >
                  {showRegPassword ? (
                    <EyeOff size={16} strokeWidth={2} aria-hidden="true" />
                  ) : (
                    <Eye size={16} strokeWidth={2} aria-hidden="true" />
                  )}
                </button>
              </div>
            </label>

            <label className="ds-account-field">
              <span className="ds-account-label">Confirm password</span>
              <input
                type={showRegPassword ? "text" : "password"}
                className="ds-account-input"
                autoComplete="new-password"
                placeholder="Re-enter password"
                value={regConfirm}
                onChange={(e) => setRegConfirm(e.target.value)}
                required
                disabled={busy}
              />
            </label>

            <button
              type="submit"
              className="ds-account-submit-btn"
              disabled={busy || !configured}
            >
              {busy ? (
                <>
                  <Loader2 size={16} className="ds-spin" aria-hidden="true" />
                  <span>Creating account…</span>
                </>
              ) : (
                <span>Create account</span>
              )}
            </button>

            <p className="ds-account-switch">
              Already have an account?{" "}
              <button
                type="button"
                className="ds-account-text-btn ds-account-text-btn--strong"
                onClick={() => onModeChange?.("login")}
                disabled={busy}
              >
                Back to Login
              </button>
            </p>
          </form>
        )}

        {mode === "forgot" && (
          <form className="ds-account-form" onSubmit={handleForgotSubmit}>
            <p className="ds-account-helper">
              Enter your email address and we will send you a link to set a new password.
            </p>
            <label className="ds-account-field">
              <span className="ds-account-label">Email</span>
              <input
                type="email"
                className="ds-account-input"
                autoComplete="email"
                placeholder="you@example.com"
                value={forgotEmail}
                onChange={(e) => setForgotEmail(e.target.value)}
                required
                disabled={busy}
              />
            </label>

            <button
              type="submit"
              className="ds-account-submit-btn"
              disabled={busy || !configured}
            >
              {busy ? (
                <>
                  <Loader2 size={16} className="ds-spin" aria-hidden="true" />
                  <span>Sending link…</span>
                </>
              ) : (
                <span>Send reset link</span>
              )}
            </button>

            <p className="ds-account-switch">
              <button
                type="button"
                className="ds-account-text-btn ds-account-text-btn--strong"
                onClick={() => onModeChange?.("login")}
                disabled={busy}
              >
                Back to Login
              </button>
            </p>
          </form>
        )}

        {mode === "reset" && (
          <form className="ds-account-form" onSubmit={handleResetSubmit}>
            <label className="ds-account-field">
              <span className="ds-account-label">New password</span>
              <div className="ds-account-password-wrap">
                <input
                  type={showNewPassword ? "text" : "password"}
                  className="ds-account-input ds-account-input--password"
                  autoComplete="new-password"
                  placeholder="At least 8 characters"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  required
                  disabled={busy}
                />
                <button
                  type="button"
                  className="ds-account-eye-btn"
                  onClick={() => setShowNewPassword((prev) => !prev)}
                  aria-label={showNewPassword ? "Hide password" : "Show password"}
                >
                  {showNewPassword ? (
                    <EyeOff size={16} strokeWidth={2} aria-hidden="true" />
                  ) : (
                    <Eye size={16} strokeWidth={2} aria-hidden="true" />
                  )}
                </button>
              </div>
            </label>

            <label className="ds-account-field">
              <span className="ds-account-label">Confirm new password</span>
              <input
                type={showNewPassword ? "text" : "password"}
                className="ds-account-input"
                autoComplete="new-password"
                placeholder="Re-enter new password"
                value={newConfirm}
                onChange={(e) => setNewConfirm(e.target.value)}
                required
                disabled={busy}
              />
            </label>

            <button
              type="submit"
              className="ds-account-submit-btn"
              disabled={busy || !configured}
            >
              {busy ? (
                <>
                  <Loader2 size={16} className="ds-spin" aria-hidden="true" />
                  <span>Updating password…</span>
                </>
              ) : (
                <span>Save new password</span>
              )}
            </button>
          </form>
        )}

        {mode === "profile" && profile && (
          <div className="ds-account-profile">
            <div className="ds-account-profile-head">
              {profile.avatarUrl && !avatarFailed ? (
                <img
                  src={profile.avatarUrl}
                  alt={profile.displayName || profile.username || "User"}
                  className="ds-account-avatar-lg"
                  referrerPolicy="no-referrer"
                  onError={() => setAvatarFailed(true)}
                />
              ) : (
                <span className="ds-account-avatar-lg ds-account-avatar-lg--initial">
                  {getInitial(profile)}
                </span>
              )}
              <div className="ds-account-profile-id">
                <strong>{profile.displayName || profile.username || "Member"}</strong>
                {profile.email && <span>{profile.email}</span>}
              </div>
            </div>

            <form className="ds-account-form" onSubmit={handleProfileSubmit}>
              <label className="ds-account-field">
                <span className="ds-account-label">Display name</span>
                <input
                  type="text"
                  className="ds-account-input"
                  value={editDisplayName}
                  onChange={(e) => setEditDisplayName(e.target.value)}
                  disabled={busy}
                />
              </label>
              <label className="ds-account-field">
                <span className="ds-account-label">Username</span>
                <input
                  type="text"
                  className="ds-account-input"
                  placeholder="3–24 letters, numbers, or _"
                  value={editUsername}
                  onChange={(e) => setEditUsername(e.target.value)}
                  disabled={busy}
                />
              </label>
              <button
                type="submit"
                className="ds-account-submit-btn"
                disabled={busy}
              >
                {busy ? (
                  <>
                    <Loader2 size={16} className="ds-spin" aria-hidden="true" />
                    <span>Saving…</span>
                  </>
                ) : (
                  <>
                    <Check size={15} strokeWidth={2.2} aria-hidden="true" />
                    <span>Save profile</span>
                  </>
                )}
              </button>
            </form>

            <div className="ds-account-section">
              <div className="ds-account-section-head">
                <MapPin size={15} strokeWidth={2} aria-hidden="true" />
                <h3>Home location</h3>
              </div>

              {hasSavedHome && !homeEditing ? (
                <div className="ds-account-home-card">
                  <div className="ds-account-home-info">
                    <strong>{profile.homeLabel || "Home"}</strong>
                    <span>{formatCoord(profile.homeLat, profile.homeLng)}</span>
                  </div>
                  <div className="ds-account-home-actions">
                    <button
                      type="button"
                      className="ds-account-chip-btn"
                      onClick={() => setHomeEditing(true)}
                      disabled={busy}
                    >
                      <Pencil size={13} strokeWidth={2} aria-hidden="true" />
                      <span>Edit</span>
                    </button>
                    <button
                      type="button"
                      className="ds-account-chip-btn ds-account-chip-btn--danger"
                      onClick={() => setConfirmDeleteHome(true)}
                      disabled={busy}
                    >
                      <Trash2 size={13} strokeWidth={2} aria-hidden="true" />
                      <span>Delete</span>
                    </button>
                  </div>
                </div>
              ) : (
                <form className="ds-account-home-form" onSubmit={requestSaveManualHome}>
                  <p className="ds-account-helper">
                    Your location is saved only if you tap &ldquo;Set as home&rdquo; and agree.
                  </p>
                  <button
                    type="button"
                    className="ds-account-home-gps-btn"
                    onClick={requestSetCurrentAsHome}
                    disabled={busy}
                  >
                    <MapPin size={15} strokeWidth={2} aria-hidden="true" />
                    <span>Set as home (use current GPS)</span>
                  </button>

                  <label className="ds-account-field">
                    <span className="ds-account-label">Label (optional)</span>
                    <input
                      type="text"
                      className="ds-account-input"
                      placeholder="Home"
                      value={homeLabelInput}
                      onChange={(e) => setHomeLabelInput(e.target.value)}
                      disabled={busy}
                    />
                  </label>
                  <div className="ds-account-coord-row">
                    <label className="ds-account-field">
                      <span className="ds-account-label">Latitude</span>
                      <input
                        type="number"
                        step="any"
                        className="ds-account-input"
                        placeholder="17.6868"
                        value={homeLatInput}
                        onChange={(e) => setHomeLatInput(e.target.value)}
                        disabled={busy}
                      />
                    </label>
                    <label className="ds-account-field">
                      <span className="ds-account-label">Longitude</span>
                      <input
                        type="number"
                        step="any"
                        className="ds-account-input"
                        placeholder="83.2185"
                        value={homeLngInput}
                        onChange={(e) => setHomeLngInput(e.target.value)}
                        disabled={busy}
                      />
                    </label>
                  </div>
                  <div className="ds-account-home-actions">
                    <button
                      type="submit"
                      className="ds-account-chip-btn ds-account-chip-btn--primary"
                      disabled={busy}
                    >
                      Set as home
                    </button>
                    {homeEditing && (
                      <button
                        type="button"
                        className="ds-account-chip-btn"
                        onClick={() => setHomeEditing(false)}
                        disabled={busy}
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                </form>
              )}

              {pendingHomeConsent && (
                <div className="ds-account-consent-box" role="alertdialog" aria-label="Confirm home location">
                  <p>
                    Save <strong>{formatCoord(pendingHomeConsent.latitude, pendingHomeConsent.longitude)}</strong>{" "}
                    as &ldquo;{pendingHomeConsent.label}&rdquo; in your account?
                  </p>
                  <div className="ds-account-home-actions">
                    <button
                      type="button"
                      className="ds-account-chip-btn"
                      onClick={() => setPendingHomeConsent(null)}
                      disabled={busy}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="ds-account-chip-btn ds-account-chip-btn--primary"
                      onClick={confirmSaveHome}
                      disabled={busy}
                    >
                      I agree, save home
                    </button>
                  </div>
                </div>
              )}

              {confirmDeleteHome && (
                <div className="ds-account-consent-box ds-account-consent-box--danger" role="alertdialog" aria-label="Confirm delete home location">
                  <p>Delete your saved home location?</p>
                  <div className="ds-account-home-actions">
                    <button
                      type="button"
                      className="ds-account-chip-btn"
                      onClick={() => setConfirmDeleteHome(false)}
                      disabled={busy}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="ds-account-chip-btn ds-account-chip-btn--danger-solid"
                      onClick={handleConfirmDeleteHome}
                      disabled={busy}
                    >
                      Delete
                    </button>
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              className="ds-account-logout-btn"
              onClick={() => runAction(() => onLogout?.())}
              disabled={busy}
            >
              <LogOut size={15} strokeWidth={2} aria-hidden="true" />
              <span>Logout</span>
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
