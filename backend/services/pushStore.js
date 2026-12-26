// Supabase Postgres REST store for Web Push subscriptions and alert deduplication.
// Uses Supabase's HTTPS PostgREST API with Node's native fetch — zero extra npm packages
// and zero connection-pool issues on Vercel serverless functions.

const DEFAULT_TIMEOUT_MS = 10_000;

function normalizeBaseUrl(raw) {
  return String(raw || "").trim().replace(/\/+$/, "");
}

function encodeInFilter(values) {
  // PostgREST expects quoted values inside in.(...) for keys containing colons/slashes/spaces.
  const escaped = values.map((v) => `"${String(v).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`);
  return `in.(${escaped.join(",")})`;
}

export function createSupabasePushStore({
  supabaseUrl = process.env.SUPABASE_URL,
  serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY,
  fetchImpl = (...args) => globalThis.fetch(...args),
  timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) {
  const baseUrl = normalizeBaseUrl(supabaseUrl);
  const apiKey = String(serviceRoleKey || "").trim();

  function isConfigured() {
    return Boolean(baseUrl && apiKey && baseUrl.startsWith("https://"));
  }

  async function request(pathAndQuery, { method = "GET", body, prefer } = {}) {
    if (!isConfigured()) {
      const err = new Error("Supabase is not configured (set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY).");
      err.code = "SUPABASE_UNCONFIGURED";
      throw err;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const headers = {
      apikey: apiKey,
      Authorization: `Bearer ${apiKey}`,
      Accept: "application/json",
    };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    if (prefer) {
      headers.Prefer = prefer;
    }

    try {
      const res = await fetchImpl(`${baseUrl}/rest/v1/${pathAndQuery}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new Error(`Supabase ${method} failed (HTTP ${res.status}): ${text.slice(0, 200)}`);
      }
      if (res.status === 204) return null;
      const contentType = String(res.headers?.get?.("content-type") || "");
      if (!contentType.includes("application/json")) return null;
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  }

  async function upsertSubscription({ endpoint, keys, district = null }) {
    const cleanDistrict =
      typeof district === "string" && district.trim() !== ""
        ? district.trim()
        : null;
    await request("push_subscriptions?on_conflict=endpoint", {
      method: "POST",
      prefer: "resolution=merge-duplicates,return=minimal",
      body: {
        endpoint,
        p256dh: keys.p256dh,
        auth: keys.auth,
        district: cleanDistrict,
        updated_at: new Date().toISOString(),
      },
    });
  }

  async function deleteSubscription(endpoint) {
    const q = new URLSearchParams({ endpoint: `eq.${endpoint}` });
    await request(`push_subscriptions?${q.toString()}`, {
      method: "DELETE",
      prefer: "return=minimal",
    });
  }

  async function listSubscriptions() {
    const rows = await request(
      "push_subscriptions?select=endpoint,p256dh,auth,district",
      { method: "GET" }
    );
    if (!Array.isArray(rows)) return [];
    return rows
      .filter((r) => r?.endpoint && r?.p256dh && r?.auth)
      .map((r) => ({
        endpoint: r.endpoint,
        keys: { p256dh: r.p256dh, auth: r.auth },
        district: r.district ?? null,
      }));
  }

  async function getDispatchedKeys(dedupeKeys = []) {
    const unique = [...new Set(dedupeKeys.filter((k) => typeof k === "string" && k.trim() !== ""))];
    if (unique.length === 0) return new Set();

    const found = new Set();
    // Chunk IN queries to stay safely under URL length limits.
    const chunkSize = 50;
    for (let i = 0; i < unique.length; i += chunkSize) {
      const chunk = unique.slice(i, i + chunkSize);
      const q = new URLSearchParams({
        select: "dedupe_key",
        dedupe_key: encodeInFilter(chunk),
      });
      const rows = await request(`dispatched_alerts?${q.toString()}`, {
        method: "GET",
      });
      if (Array.isArray(rows)) {
        for (const r of rows) {
          if (r?.dedupe_key) found.add(r.dedupe_key);
        }
      }
    }
    return found;
  }

  async function markAlertsDispatched(alerts = []) {
    const nowIso = new Date().toISOString();
    const rows = alerts
      .filter((a) => a?.dedupeKey)
      .map((a) => ({
        dedupe_key: a.dedupeKey,
        source: a.source || "IMD",
        title: String(a.title || "IMD Alert").slice(0, 200),
        sent_at: nowIso,
      }));
    if (rows.length === 0) return;

    await request("dispatched_alerts?on_conflict=dedupe_key", {
      method: "POST",
      prefer: "resolution=ignore-duplicates,return=minimal",
      body: rows,
    });
  }

  return {
    isConfigured,
    upsertSubscription,
    deleteSubscription,
    listSubscriptions,
    getDispatchedKeys,
    markAlertsDispatched,
  };
}
