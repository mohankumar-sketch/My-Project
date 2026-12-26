import { describe, it } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import {
  classifyAlertTier,
  matchAlertToSubscriber,
  roundCoord2,
} from "../services/geoAlertMatcher.js";
import { createSupabasePushStore } from "../services/pushStore.js";
import { dispatchNewAlertsToWebPush } from "../services/webPushDispatcher.js";
import {
  createPushManagementRouter,
  hashSubscriptionSecret,
} from "../routes/push.js";

const NOW_MS = Date.parse("2026-12-26T12:00:00.000Z");
const FUTURE_EXPIRES = "2026-12-27T12:00:00.000Z";
const PAST_EXPIRES = "2026-12-26T10:00:00.000Z";

const TEST_DISTRICTS = [
  {
    name: "Visakhapatnam",
    geometry: {
      type: "Polygon",
      coordinates: [
        [
          [83.1, 17.6],
          [83.4, 17.6],
          [83.4, 17.9],
          [83.1, 17.9],
          [83.1, 17.6],
        ],
      ],
    },
  },
  {
    name: "Bapatla",
    geometry: {
      type: "Polygon",
      coordinates: [
        [
          [80.3, 15.7],
          [80.8, 15.7],
          [80.8, 16.1],
          [80.3, 16.1],
          [80.3, 15.7],
        ],
      ],
    },
  },
];

function startServer(router) {
  const app = express();
  app.set("trust proxy", 1);
  app.use(express.json());
  app.use("/api/push", router);
  return new Promise((resolve) => {
    const server = app.listen(0, () => {
      const { port } = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${port}`,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

function makeInMemoryStore({ configured = true, subs = [], deliveries = [] } = {}) {
  const subscriptions = new Map(subs.map((s) => [s.endpoint, { ...s }]));
  const deliveryMap = new Map(
    deliveries.map((d) => [`${d.endpoint}::${d.alertId}`, { ...d }])
  );
  return {
    subscriptions,
    deliveryMap,
    isConfigured: () => configured,
    getSubscriptionByEndpoint: async (endpoint) => subscriptions.get(endpoint) ?? null,
    upsertSubscription: async (sub) => {
      const existing = subscriptions.get(sub.endpoint);
      subscriptions.set(sub.endpoint, {
        ...sub,
        secretHash: sub.secretHash ?? existing?.secretHash ?? null,
      });
    },
    updateSubscriptionLocation: async ({ endpoint, lat, lng, district, locationUpdatedAt }) => {
      const existing = subscriptions.get(endpoint);
      if (!existing) return;
      subscriptions.set(endpoint, {
        ...existing,
        lat: roundCoord2(lat),
        lng: roundCoord2(lng),
        district: district ?? existing.district ?? null,
        locationUpdatedAt,
      });
    },
    deleteSubscription: async (endpoint) => {
      subscriptions.delete(endpoint);
      for (const [key, val] of deliveryMap.entries()) {
        if (val.endpoint === endpoint) deliveryMap.delete(key);
      }
    },
    listSubscriptions: async () => [...subscriptions.values()],
    listDeliveriesForAlerts: async (alertIds) => {
      const out = new Map();
      const idSet = new Set(alertIds);
      for (const [key, val] of deliveryMap.entries()) {
        if (idSet.has(val.alertId)) out.set(key, val.tier);
      }
      return out;
    },
    recordUserDeliveries: async (records) => {
      for (const r of records) {
        deliveryMap.set(`${r.endpoint}::${r.alertId}`, { ...r });
      }
    },
    deleteExpiredDeliveries: async (nowIso) => {
      const cutoff = Date.parse(nowIso);
      for (const [key, val] of deliveryMap.entries()) {
        if (Date.parse(val.expiresAt) < cutoff) {
          deliveryMap.delete(key);
        }
      }
    },
  };
}

const VALID_VAPID = {
  publicKey: "PUB_KEY_TEST",
  privateKey: "PRIV_KEY_TEST",
  subject: "mailto:test@example.com",
};

describe("geoAlertMatcher", () => {
  it("rounds coordinates to 2 decimals and uses ONLY verified IMD/SACHET colour codes", () => {
    assert.equal(roundCoord2(17.6868), 17.69);
    assert.equal(roundCoord2(83.2185), 83.22);
    assert.equal(roundCoord2(-0.001), 0);
    assert.equal(roundCoord2(null), null);

    // Verified real SACHET/IMD fields with authoritative severityColor
    assert.equal(classifyAlertTier({ severityColor: "red" }), "RED");
    assert.equal(classifyAlertTier({ severityColor: "orange" }), "ORANGE");
    assert.equal(classifyAlertTier({ severityColor: "yellow" }), null);
    assert.equal(classifyAlertTier({ severityColor: "green" }), null);
    // severityColor wins over ambiguous CAP XML text ("Moderate" with orange vs yellow)
    assert.equal(classifyAlertTier({ severity: "Moderate", severityColor: "orange" }), "ORANGE");
    assert.equal(classifyAlertTier({ severity: "Moderate", severityColor: "yellow" }), null);

    // Verified fallback when severityColor is absent (SACHET JSON & raw CAP XML):
    // - WARNING / HIGH / Extreme -> RED
    // - ALERT / MEDIUM / Severe -> ORANGE (IMD Chandigarh uses Severe for orange ALERT)
    assert.equal(classifyAlertTier({ severity: "WARNING" }), "RED");
    assert.equal(classifyAlertTier({ severity: "HIGH" }), "RED");
    assert.equal(classifyAlertTier({ severity: "Extreme" }), "RED");
    assert.equal(classifyAlertTier({ severity: "ALERT" }), "ORANGE");
    assert.equal(classifyAlertTier({ severity: "MEDIUM" }), "ORANGE");
    assert.equal(classifyAlertTier({ severity: "Severe" }), "ORANGE");
    assert.equal(classifyAlertTier({ severity: "WATCH" }), null);
    assert.equal(classifyAlertTier({ severity: "LOW" }), null);
    // "Moderate" without severityColor is ambiguous (orange MEDIUM or yellow WATCH) -> null
    assert.equal(classifyAlertTier({ severity: "Moderate" }), null);
    assert.equal(classifyAlertTier({ severity: "Minor" }), null);
    assert.equal(classifyAlertTier({ currentZone: "RED" }), "RED");
    assert.equal(classifyAlertTier({ currentZone: "ORANGE" }), "ORANGE");
  });

  it("matches CAP polygon, CAP circle, and falls back to district polygons + areaDesc", () => {
    const polyAlert = {
      areas: [
        {
          areaDesc: "Coastal Sector",
          polygons: ["17.6,83.1 17.6,83.4 17.9,83.4 17.9,83.1 17.6,83.1"],
          circles: [],
        },
      ],
    };
    assert.equal(
      matchAlertToSubscriber({ alert: polyAlert, subscriber: { lat: 17.7, lng: 83.2 } }),
      true
    );
    assert.equal(
      matchAlertToSubscriber({ alert: polyAlert, subscriber: { lat: 15.8, lng: 80.5 } }),
      false
    );

    const circleAlert = {
      areas: [{ areaDesc: "Storm Circle", polygons: [], circles: ["17.7,83.2 25"] }],
    };
    assert.equal(
      matchAlertToSubscriber({ alert: circleAlert, subscriber: { lat: 17.75, lng: 83.25 } }),
      true
    );
    assert.equal(
      matchAlertToSubscriber({ alert: circleAlert, subscriber: { lat: 15.8, lng: 80.5 } }),
      false
    );

    const textAlert = {
      areas: [{ areaDesc: "Visakhapatnam district", polygons: [], circles: [] }],
    };
    assert.equal(
      matchAlertToSubscriber({
        alert: textAlert,
        subscriber: { lat: 17.72, lng: 83.21, district: null },
        censusDistricts: TEST_DISTRICTS,
      }),
      true
    );
    assert.equal(
      matchAlertToSubscriber({
        alert: textAlert,
        subscriber: { lat: 15.85, lng: 80.52, district: null },
        censusDistricts: TEST_DISTRICTS,
      }),
      false
    );
  });
});

describe("createSupabasePushStore", () => {
  it("reports unconfigured when env vars are missing", async () => {
    const store = createSupabasePushStore({ supabaseUrl: "", serviceRoleKey: "" });
    assert.equal(store.isConfigured(), false);
    await assert.rejects(() => store.listSubscriptions(), /not configured/i);
  });

  it("rounds coordinates to 2 decimals when saving subscription and location", async () => {
    const bodies = [];
    const mockFetch = async (_url, init = {}) => {
      if (init.body) bodies.push(JSON.parse(init.body));
      return { ok: true, status: 204, headers: { get: () => "" } };
    };
    const store = createSupabasePushStore({
      supabaseUrl: "https://demo.supabase.co",
      serviceRoleKey: "secret",
      fetchImpl: mockFetch,
    });
    await store.upsertSubscription({
      endpoint: "https://fcm.googleapis.com/fcm/send/1",
      keys: { p256dh: "p", auth: "a" },
      secretHash: hashSubscriptionSecret("sec"),
      lat: 17.6868123,
      lng: 83.2185456,
    });
    await store.updateSubscriptionLocation({
      endpoint: "https://fcm.googleapis.com/fcm/send/1",
      lat: 15.8412,
      lng: 80.5084,
    });
    assert.equal(bodies[0].lat, 17.69);
    assert.equal(bodies[0].lng, 83.22);
    assert.equal(bodies[1].lat, 15.84);
    assert.equal(bodies[1].lng, 80.51);
  });

  it("sends sb_secret_ keys in apikey header ONLY (no Bearer JWT), and strips trailing /rest/v1/", async () => {
    const calls = [];
    const mockFetch = async (url, init = {}) => {
      calls.push({ url, headers: init.headers });
      return {
        ok: true,
        status: 200,
        headers: { get: () => "application/json" },
        json: async () => [],
      };
    };

    const sbStore = createSupabasePushStore({
      supabaseUrl: "https://demo.supabase.co/rest/v1/",
      serviceRoleKey: "sb_secret_test_placeholder_not_real",
      fetchImpl: mockFetch,
    });
    await sbStore.listSubscriptions();
    assert.equal(
      calls[0].url,
      "https://demo.supabase.co/rest/v1/push_subscriptions?select=endpoint,p256dh,auth,district,lat,lng,location_updated_at"
    );
    assert.equal(calls[0].headers.apikey, "sb_secret_test_placeholder_not_real");
    assert.equal(calls[0].headers.Authorization, undefined);

    // Legacy JWT key still sends Authorization: Bearer
    const fakeJwt = "eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.sig";
    const legacyStore = createSupabasePushStore({
      supabaseUrl: "https://demo.supabase.co",
      serviceRoleKey: fakeJwt,
      fetchImpl: mockFetch,
    });
    await legacyStore.listSubscriptions();
    assert.equal(calls[1].headers.apikey, fakeJwt);
    assert.equal(calls[1].headers.Authorization, `Bearer ${fakeJwt}`);
  });
});

describe("dispatchNewAlertsToWebPush (per-user, Orange/Red only, escalation, expiry)", () => {
  it("filters out Yellow/Green, delivers per user, handles Orange->Red escalation, retries failures, and prunes expired", async () => {
    const store = makeInMemoryStore({
      subs: [
        {
          endpoint: "https://fcm.googleapis.com/fcm/send/user-a",
          keys: { p256dh: "k1", auth: "a1" },
          lat: 17.7,
          lng: 83.2,
        },
        {
          endpoint: "https://fcm.googleapis.com/fcm/send/user-b-moved-in",
          keys: { p256dh: "k2", auth: "a2" },
          lat: 17.71,
          lng: 83.21,
        },
        {
          endpoint: "https://fcm.googleapis.com/fcm/send/user-far",
          keys: { p256dh: "k3", auth: "a3" },
          lat: 15.85,
          lng: 80.5,
        },
        {
          endpoint: "https://fcm.googleapis.com/fcm/send/expired-410",
          keys: { p256dh: "k4", auth: "a4" },
          lat: 17.7,
          lng: 83.2,
        },
      ],
      deliveries: [
        {
          endpoint: "https://fcm.googleapis.com/fcm/send/user-a",
          alertId: "IMD:alert-1",
          tier: "ORANGE",
          expiresAt: FUTURE_EXPIRES,
        },
        {
          endpoint: "https://fcm.googleapis.com/fcm/send/user-a",
          alertId: "IMD:expired-old",
          tier: "RED",
          expiresAt: PAST_EXPIRES,
        },
      ],
    });

    const sentTo = [];
    let failUserB = true;
    const fakePush = {
      setVapidDetails: () => {},
      sendNotification: async (sub) => {
        if (sub.endpoint.includes("expired-410")) {
          const e = new Error("Gone");
          e.statusCode = 410;
          throw e;
        }
        if (sub.endpoint.includes("user-b") && failUserB) {
          const e = new Error("Transient 500");
          e.statusCode = 500;
          throw e;
        }
        sentTo.push(sub.endpoint);
      },
    };

    const orangeAlerts = [
      { source: "IMD", id: "yellow-skip", headline: "Watch", severityColor: "yellow", expires: FUTURE_EXPIRES },
      { source: "IMD", id: "moderate-skip", headline: "Moderate", severity: "Moderate", expires: FUTURE_EXPIRES },
      {
        source: "IMD",
        id: "alert-1",
        headline: "Heavy Rain",
        severity: "ALERT",
        severityColor: "orange",
        expires: FUTURE_EXPIRES,
        areas: [{ areaDesc: "Visakhapatnam", polygons: [], circles: [] }],
      },
    ];

    const run1 = await dispatchNewAlertsToWebPush({
      rawAlerts: orangeAlerts,
      store,
      pushClient: fakePush,
      vapidConfig: VALID_VAPID,
      censusDistricts: TEST_DISTRICTS,
      nowMs: NOW_MS,
    });

    assert.equal(store.deliveryMap.has("https://fcm.googleapis.com/fcm/send/user-a::IMD:expired-old"), false);
    assert.equal(run1.filteredOutNonDanger, 2);
    assert.equal(run1.eligibleAlerts, 1);
    assert.equal(run1.skippedDuplicates, 1);
    assert.equal(run1.removedExpiredCount, 1);
    assert.equal(run1.deferredForRetryCount, 1);
    assert.equal(store.subscriptions.has("https://fcm.googleapis.com/fcm/send/expired-410"), false);

    failUserB = false;
    sentTo.length = 0;
    const run2 = await dispatchNewAlertsToWebPush({
      rawAlerts: orangeAlerts,
      store,
      pushClient: fakePush,
      vapidConfig: VALID_VAPID,
      censusDistricts: TEST_DISTRICTS,
      nowMs: NOW_MS,
    });
    assert.deepEqual(sentTo, ["https://fcm.googleapis.com/fcm/send/user-b-moved-in"]);
    assert.equal(run2.sentCount, 1);

    sentTo.length = 0;
    const redAlerts = [{ ...orangeAlerts[2], severity: "WARNING", severityColor: "red" }];
    const run3 = await dispatchNewAlertsToWebPush({
      rawAlerts: redAlerts,
      store,
      pushClient: fakePush,
      vapidConfig: VALID_VAPID,
      censusDistricts: TEST_DISTRICTS,
      nowMs: NOW_MS,
    });
    assert.equal(run3.sentCount, 2);
    assert.equal(run3.escalatedCount, 2);

    const run4 = await dispatchNewAlertsToWebPush({
      rawAlerts: redAlerts,
      store,
      pushClient: fakePush,
      vapidConfig: VALID_VAPID,
      censusDistricts: TEST_DISTRICTS,
      nowMs: NOW_MS,
    });
    assert.equal(run4.sentCount, 0);
    assert.equal(run4.skippedDuplicates, 2);
  });
});

describe("/api/push management routes (ownership secret + rate limits)", () => {
  it("issues per-subscription secret, blocks cross-user overwrite/location/unsubscribe, and rate limits", async () => {
    const store = makeInMemoryStore({
      subs: [
        {
          endpoint: "https://fcm.googleapis.com/fcm/send/legacy",
          keys: { p256dh: "p", auth: "a" },
          secretHash: null,
        },
      ],
    });
    const srv = await startServer(
      createPushManagementRouter({
        store,
        enableRateLimit: true,
        rateLimitMax: 10,
      })
    );
    try {
      // Legacy row without secret_hash cannot be overwritten (409)
      const legacyOverwrite = await fetch(`${srv.baseUrl}/api/push/subscribe`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          subscription: {
            endpoint: "https://fcm.googleapis.com/fcm/send/legacy",
            keys: { p256dh: "p2", auth: "a2" },
          },
        }),
      });
      assert.equal(legacyOverwrite.status, 409);

      // New subscribe returns a 64-char secret
      const subRes = await fetch(`${srv.baseUrl}/api/push/subscribe`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          subscription: {
            endpoint: "https://fcm.googleapis.com/fcm/send/u1",
            keys: { p256dh: "p", auth: "a" },
          },
          lat: 17.6868,
          lng: 83.2185,
        }),
      });
      assert.equal(subRes.status, 200);
      const { subscriptionSecret } = await subRes.json();
      assert.equal(typeof subscriptionSecret, "string");
      assert.equal(subscriptionSecret.length, 64);

      // Overwrite without secret -> 401
      const steal = await fetch(`${srv.baseUrl}/api/push/subscribe`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          subscription: {
            endpoint: "https://fcm.googleapis.com/fcm/send/u1",
            keys: { p256dh: "evil", auth: "evil" },
          },
        }),
      });
      assert.equal(steal.status, 401);

      // Location update with wrong secret -> 401
      const badLoc = await fetch(`${srv.baseUrl}/api/push/location`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-subscription-secret": "wrong" },
        body: JSON.stringify({
          endpoint: "https://fcm.googleapis.com/fcm/send/u1",
          lat: 15.85,
          lng: 80.5,
        }),
      });
      assert.equal(badLoc.status, 401);

      // Location update with valid secret -> 200 (rounded)
      const okLoc = await fetch(`${srv.baseUrl}/api/push/location`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-subscription-secret": subscriptionSecret },
        body: JSON.stringify({
          endpoint: "https://fcm.googleapis.com/fcm/send/u1",
          lat: 15.849,
          lng: 80.501,
        }),
      });
      assert.equal(okLoc.status, 200);
      const locData = await okLoc.json();
      assert.equal(locData.lat, 15.85);
      assert.equal(locData.lng, 80.5);

      // Unsubscribe with wrong secret -> 401
      const badDel = await fetch(`${srv.baseUrl}/api/push/unsubscribe`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json", "x-subscription-secret": "wrong" },
        body: JSON.stringify({ endpoint: "https://fcm.googleapis.com/fcm/send/u1" }),
      });
      assert.equal(badDel.status, 401);

      // Unsubscribe with valid secret -> 200
      const okDel = await fetch(`${srv.baseUrl}/api/push/unsubscribe`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json", "x-subscription-secret": subscriptionSecret },
        body: JSON.stringify({ endpoint: "https://fcm.googleapis.com/fcm/send/u1" }),
      });
      assert.equal(okDel.status, 200);
      assert.equal(store.subscriptions.has("https://fcm.googleapis.com/fcm/send/u1"), false);
    } finally {
      await srv.close();
    }
  });

  it("protects POST /api/push/dispatch with CRON_SECRET and separates 502 feed errors from 500 dispatch errors", async () => {
    const feedFailSrv = await startServer(
      createPushManagementRouter({
        store: makeInMemoryStore(),
        pushClient: { setVapidDetails: () => {}, sendNotification: async () => {} },
        fetchAlerts: async () => ({ status: "unavailable", value: null }),
        getCensusEntry: () => ({ value: { districts: TEST_DISTRICTS } }),
        getVapidConfig: () => VALID_VAPID,
        getCronSecret: () => "secret-xyz",
        enableRateLimit: false,
      })
    );
    try {
      const noAuth = await fetch(`${feedFailSrv.baseUrl}/api/push/dispatch`, { method: "POST" });
      assert.equal(noAuth.status, 401);

      const badFeed = await fetch(`${feedFailSrv.baseUrl}/api/push/dispatch`, {
        method: "POST",
        headers: { Authorization: "Bearer secret-xyz" },
      });
      assert.equal(badFeed.status, 502);
    } finally {
      await feedFailSrv.close();
    }

    const dbFailStore = makeInMemoryStore();
    dbFailStore.deleteExpiredDeliveries = async () => {
      const err = new Error("Supabase DELETE failed (HTTP 404)");
      err.httpStatus = 404;
      err.code = "PGRST205";
      throw err;
    };
    const dbFailSrv = await startServer(
      createPushManagementRouter({
        store: dbFailStore,
        pushClient: { setVapidDetails: () => {}, sendNotification: async () => {} },
        fetchAlerts: async () => ({ value: { alerts: [] } }),
        getCensusEntry: () => ({ value: { districts: TEST_DISTRICTS } }),
        getVapidConfig: () => VALID_VAPID,
        getCronSecret: () => "secret-xyz",
        enableRateLimit: false,
      })
    );
    try {
      const dbErr = await fetch(`${dbFailSrv.baseUrl}/api/push/dispatch`, {
        method: "POST",
        headers: { Authorization: "Bearer secret-xyz" },
      });
      assert.equal(dbErr.status, 500);
      const body = await dbErr.json();
      assert.equal(body.ok, false);
      assert.equal(body.error, "Alert dispatch failed.");
    } finally {
      await dbFailSrv.close();
    }
  });
});
