// Server-side Supabase Auth helper for username login and username availability checks.
// Looks up a user's email strictly on the server via SUPABASE_SERVICE_ROLE_KEY and NEVER
// exposes the email address in HTTP responses or error messages.

const DEFAULT_TIMEOUT_MS = 10_000;
export const USERNAME_REGEX = /^[a-zA-Z0-9_]{3,24}$/;

function normalizeBaseUrl(raw) {
  return String(raw || "")
    .trim()
    .replace(/\/+$/, "")
    .replace(/\/rest\/v1$/i, "")
    .replace(/\/+$/, "");
}

function isLegacyJwtKey(key) {
  return (
    typeof key === "string" &&
    key.startsWith("eyJ") &&
    key.split(".").length === 3
  );
}

export function isValidUsername(raw) {
  if (typeof raw !== "string") return false;
  return USERNAME_REGEX.test(raw.trim());
}

export function createSupabaseAuthService({
  supabaseUrl = process.env.SUPABASE_URL,
  serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY,
  anonKey = process.env.SUPABASE_ANON_KEY,
  fetchImpl = (...args) => globalThis.fetch(...args),
  timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) {
  const baseUrl = normalizeBaseUrl(supabaseUrl);
  const serviceKey = String(serviceRoleKey || "").trim();
  const publicKey = String(anonKey || "").trim();

  function isConfigured() {
    return Boolean(baseUrl && serviceKey && baseUrl.startsWith("https://"));
  }

  function buildHeaders(key, { hasBody = false } = {}) {
    const headers = {
      apikey: key,
      Accept: "application/json",
    };
    if (isLegacyJwtKey(key)) {
      headers.Authorization = `Bearer ${key}`;
    }
    if (hasBody) {
      headers["Content-Type"] = "application/json";
    }
    return headers;
  }

  async function fetchJson(url, { method = "GET", key = serviceKey, body } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchImpl(url, {
        method,
        headers: buildHeaders(key, { hasBody: body !== undefined }),
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
      let data = null;
      try {
        data = await res.json();
      } catch {
        data = null;
      }
      return { ok: res.ok, status: res.status, data };
    } finally {
      clearTimeout(timer);
    }
  }

  async function checkUsernameAvailable(rawUsername) {
    const username = typeof rawUsername === "string" ? rawUsername.trim() : "";
    if (!USERNAME_REGEX.test(username)) {
      return {
        ok: false,
        status: 400,
        error: "Username must be 3–24 characters using letters, numbers, or underscores.",
      };
    }
    if (!isConfigured()) {
      return {
        ok: false,
        status: 503,
        error: "Account service is not configured on the server.",
      };
    }

    // Username contains only [a-zA-Z0-9_], so ilike with no wildcards matches case-insensitively.
    const q = new URLSearchParams({
      select: "id",
      username: `ilike.${username}`,
      limit: "1",
    });
    const res = await fetchJson(`${baseUrl}/rest/v1/profiles?${q.toString()}`);
    if (!res.ok || !Array.isArray(res.data)) {
      return {
        ok: false,
        status: 502,
        error: "Could not check username availability right now.",
      };
    }
    return { ok: true, available: res.data.length === 0 };
  }

  async function loginWithUsername({ username: rawUsername, password }) {
    const username = typeof rawUsername === "string" ? rawUsername.trim() : "";
    const pwd = typeof password === "string" ? password : "";
    if (!USERNAME_REGEX.test(username) || !pwd || pwd.length > 128) {
      return {
        ok: false,
        status: 400,
        error: "Enter a valid username and password.",
      };
    }
    if (!isConfigured()) {
      return {
        ok: false,
        status: 503,
        error: "Account service is not configured on the server.",
      };
    }

    const q = new URLSearchParams({
      select: "id,username,display_name,avatar_url",
      username: `ilike.${username}`,
      limit: "1",
    });
    const profileRes = await fetchJson(`${baseUrl}/rest/v1/profiles?${q.toString()}`);
    if (!profileRes.ok || !Array.isArray(profileRes.data)) {
      return {
        ok: false,
        status: 502,
        error: "Unable to sign in right now. Please try again.",
      };
    }

    const profile = profileRes.data[0];
    if (!profile?.id) {
      // Uniform message prevents username enumeration.
      return {
        ok: false,
        status: 401,
        error: "Invalid username or password.",
      };
    }

    // Look up email strictly in server memory via Supabase Auth admin endpoint.
    const adminRes = await fetchJson(
      `${baseUrl}/auth/v1/admin/users/${encodeURIComponent(profile.id)}`,
      { method: "GET", key: serviceKey }
    );
    const email = adminRes.ok ? adminRes.data?.email : null;
    if (!email || typeof email !== "string") {
      return {
        ok: false,
        status: 401,
        error: "Invalid username or password.",
      };
    }

    // Exchange email+password with Supabase Auth using anon key (or service key fallback).
    const authKey = publicKey || serviceKey;
    const tokenRes = await fetchJson(
      `${baseUrl}/auth/v1/token?grant_type=password`,
      {
        method: "POST",
        key: authKey,
        body: { email, password: pwd },
      }
    );

    if (!tokenRes.ok || !tokenRes.data?.access_token || !tokenRes.data?.refresh_token) {
      return {
        ok: false,
        status: 401,
        error: "Invalid username or password.",
      };
    }

    // Return ONLY session tokens + non-email public profile metadata.
    return {
      ok: true,
      session: {
        access_token: tokenRes.data.access_token,
        refresh_token: tokenRes.data.refresh_token,
        expires_in: tokenRes.data.expires_in ?? null,
        token_type: tokenRes.data.token_type ?? "bearer",
      },
      user: {
        id: profile.id,
        username: profile.username ?? null,
        displayName: profile.display_name ?? null,
        avatarUrl: profile.avatar_url ?? null,
      },
    };
  }

  return {
    isConfigured,
    checkUsernameAvailable,
    loginWithUsername,
  };
}
