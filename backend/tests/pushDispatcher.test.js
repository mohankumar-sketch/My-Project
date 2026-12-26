import { describe, it } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createSupabasePushStore } from "../services/pushStore.js";
import { dispatchNewAlertsToWebPush } from "../services/webPushDispatcher.js";
import { createPushManagementRouter } from "../routes/push.js";

function startServer(router) {
  const app = express();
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

function makeInMemoryStore({ configured = true, subs = [], sent = [] } = {}) {
  const subscriptions = new Map(subs.map((s) => [s.endpoint, s]));
  const dispatched = new Set(sent);
  return {
    subscriptions,
    dispatched,
    isConfigured: () => configured,
    upsertSubscription: async (sub) => {
      subscriptions.set(sub.endpoint, sub);
    },
    deleteSubscription: async (endpoint) => {
      subscriptions.delete(endpoint);
    },
    listSubscriptions: async () => [...subscriptions.values()],
    getDispatchedKeys: async (keys) => new Set(keys.filter((k) => dispatched.has(k))),
    markAlertsDispatched: async (alerts) => {
      for (const a of alerts) dispatched.add(a.dedupeKey);
    },
  };
}

const VALID_VAPID = {
  publicKey: "PUB_KEY_TEST",
  privateKey: "PRIV_KEY_TEST",
  subject: "mailto:test@example.com",
};

describe("createSupabasePushStore", () => {
  it("reports unconfigured when URL or service role key is missing", async () => {
    const store = createSupabasePushStore({ supabaseUrl: "", serviceRoleKey: "" });
    assert.equal(store.isConfigured(), false);
    await assert.rejects(
      () => store.listSubscriptions(),
      /not configured/i
    );
  });

  it("calls PostgREST endpoints properly for upsert, list, dedupe, and delete", async () => {
    const requests = [];
    const mockFetch = async (url, init = {}) => {
      requests.push({ url, method: init.method, body: init.body ? JSON.parse(init.body) : null });
      if (url.includes("push_subscriptions?select=")) {
        return {
          ok: true,
          status: 200,
          headers: { get: () => "application/json" },
          json: async () => [
            {
              endpoint: "https://fcm.googleapis.com/fcm/send/a",
              p256dh: "p256",
              auth: "auth1",
              district: "Visakhapatnam",
            },
          ],
        };
      }
      if (url.includes("dispatched_alerts?select=")) {
        return {
          ok: true,
          status: 200,
          headers: { get: () => "application/json" },
          json: async () => [{ dedupe_key: "IMD:old-1" }],
        };
      }
      return { ok: true, status: 204, headers: { get: () => "" } };
    };

    const store = createSupabasePushStore({
      supabaseUrl: "https://demo.supabase.co",
      serviceRoleKey: "service-role-secret",
      fetchImpl: mockFetch,
    });
    assert.equal(store.isConfigured(), true);

    await store.upsertSubscription({
      endpoint: "https://fcm.googleapis.com/fcm/send/a",
      keys: { p256dh: "p256", auth: "auth1" },
      district: "Visakhapatnam",
    });
    const subs = await store.listSubscriptions();
    assert.equal(subs.length, 1);
    assert.equal(subs[0].district, "Visakhapatnam");

    const seen = await store.getDispatchedKeys(["IMD:old-1", "IMD:new-2"]);
    assert.equal(seen.has("IMD:old-1"), true);
    assert.equal(seen.has("IMD:new-2"), false);

    await store.markAlertsDispatched([{ dedupeKey: "IMD:new-2", source: "IMD", title: "Cyclone" }]);
    await store.deleteSubscription("https://fcm.googleapis.com/fcm/send/a");

    assert.equal(requests.length, 5);
    assert.equal(requests[0].method, "POST");
    assert.equal(requests[4].method, "DELETE");
  });
});

describe("dispatchNewAlertsToWebPush", () => {
  it("skips duplicates, matches districts, and removes 404/410 expired subscriptions", async () => {
    const store = makeInMemoryStore({
      subs: [
        {
          endpoint: "https://fcm.googleapis.com/fcm/send/vizag-ok",
          keys: { p256dh: "k1", auth: "a1" },
          district: "Visakhapatnam",
        },
        {
          endpoint: "https://fcm.googleapis.com/fcm/send/nellore-skip",
          keys: { p256dh: "k2", auth: "a2" },
          district: "Nellore",
        },
        {
          endpoint: "https://fcm.googleapis.com/fcm/send/expired-410",
          keys: { p256dh: "k3", auth: "a3" },
          district: null, // receives all AP
        },
        {
          endpoint: "https://fcm.googleapis.com/fcm/send/expired-404",
          keys: { p256dh: "k4", auth: "a4" },
          district: null,
        },
        {
          endpoint: "https://fcm.googleapis.com/fcm/send/temp-500",
          keys: { p256dh: "k5", auth: "a5" },
          district: null,
        },
      ],
      sent: ["IMD:cap-old"],
    });

    const delivered = [];
    let shouldFailTemp = true;
    const fakePush = {
      setVapidDetails: () => {},
      sendNotification: async (sub, payload) => {
        if (sub.endpoint.includes("expired-410")) {
          const e = new Error("Gone");
          e.statusCode = 410;
          throw e;
        }
        if (sub.endpoint.includes("expired-404")) {
          const e = new Error("Not found");
          e.statusCode = 404;
          throw e;
        }
        if (sub.endpoint.includes("temp-500") && shouldFailTemp) {
          const e = new Error("Temporary failure");
          e.statusCode = 500;
          throw e;
        }
        delivered.push({ endpoint: sub.endpoint, payload: JSON.parse(payload) });
      },
    };

    const rawAlerts = [
      { source: "IMD", id: "cap-old", headline: "Old alert", severity: "Orange" },
      {
        source: "IMD",
        id: "cap-new",
        headline: "Heavy rain warning",
        severity: "Red",
        areas: [{ areaDesc: "Visakhapatnam district" }],
      },
    ];

    const summary = await dispatchNewAlertsToWebPush({
      rawAlerts,
      store,
      pushClient: fakePush,
      vapidConfig: VALID_VAPID,
    });

    assert.equal(summary.fetchedAlerts, 2);
    assert.equal(summary.newAlerts, 1);
    assert.equal(summary.skippedDuplicates, 1);
    assert.equal(summary.sentCount, 1);
    assert.equal(summary.removedExpiredCount, 2);
    assert.equal(summary.failedCount, 1);
    assert.equal(summary.deferredForRetryCount, 1);
    assert.equal(delivered[0].endpoint, "https://fcm.googleapis.com/fcm/send/vizag-ok");
    assert.equal(store.subscriptions.has("https://fcm.googleapis.com/fcm/send/expired-410"), false);
    assert.equal(store.subscriptions.has("https://fcm.googleapis.com/fcm/send/expired-404"), false);
    assert.equal(store.subscriptions.has("https://fcm.googleapis.com/fcm/send/temp-500"), true);
    // Transient failure must NOT mark the alert as dispatched so it retries.
    assert.equal(store.dispatched.has("IMD:cap-new"), false);

    // Retry succeeds -> now marked as dispatched.
    shouldFailTemp = false;
    const retryRun = await dispatchNewAlertsToWebPush({
      rawAlerts,
      store,
      pushClient: fakePush,
      vapidConfig: VALID_VAPID,
    });
    assert.equal(retryRun.newAlerts, 1);
    assert.equal(retryRun.deferredForRetryCount, 0);
    assert.equal(store.dispatched.has("IMD:cap-new"), true);

    // Third run with same alerts sends zero duplicates.
    const thirdRun = await dispatchNewAlertsToWebPush({
      rawAlerts,
      store,
      pushClient: fakePush,
      vapidConfig: VALID_VAPID,
    });
    assert.equal(thirdRun.newAlerts, 0);
    assert.equal(thirdRun.skippedDuplicates, 2);
    assert.equal(thirdRun.sentCount, 0);
  });
});

describe("/api/push management routes", () => {
  it("supports subscribe/unsubscribe with validation and 503 when unconfigured", async () => {
    const unconfSrv = await startServer(
      createPushManagementRouter({
        store: makeInMemoryStore({ configured: false }),
        enableRateLimit: false,
      })
    );
    try {
      const r = await fetch(`${unconfSrv.baseUrl}/api/push/subscribe`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          subscription: {
            endpoint: "https://fcm.googleapis.com/fcm/send/1",
            keys: { p256dh: "p", auth: "a" },
          },
        }),
      });
      assert.equal(r.status, 503);
    } finally {
      await unconfSrv.close();
    }

    const store = makeInMemoryStore();
    const srv = await startServer(
      createPushManagementRouter({ store, enableRateLimit: false })
    );
    try {
      // Missing keys -> 400
      const bad = await fetch(`${srv.baseUrl}/api/push/subscribe`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          subscription: { endpoint: "https://fcm.googleapis.com/fcm/send/1" },
        }),
      });
      assert.equal(bad.status, 400);

      // Valid subscribe -> 200
      const ok = await fetch(`${srv.baseUrl}/api/push/subscribe`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          subscription: {
            endpoint: "https://fcm.googleapis.com/fcm/send/user-1",
            keys: { p256dh: "p256dh-val", auth: "auth-val" },
          },
          district: "Bapatla",
        }),
      });
      assert.equal(ok.status, 200);
      assert.equal(store.subscriptions.size, 1);

      // Unsubscribe -> 200
      const del = await fetch(`${srv.baseUrl}/api/push/unsubscribe`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ endpoint: "https://fcm.googleapis.com/fcm/send/user-1" }),
      });
      assert.equal(del.status, 200);
      assert.equal(store.subscriptions.size, 0);
    } finally {
      await srv.close();
    }
  });

  it("protects POST /api/push/dispatch with CRON_SECRET and dispatches fresh IMD alerts", async () => {
    const store = makeInMemoryStore({
      subs: [
        {
          endpoint: "https://updates.push.services.mozilla.com/wpush/v2/sub1",
          keys: { p256dh: "p1", auth: "a1" },
          district: null,
        },
      ],
    });
    const fakePush = {
      setVapidDetails: () => {},
      sendNotification: async () => {},
    };
    const srv = await startServer(
      createPushManagementRouter({
        store,
        pushClient: fakePush,
        fetchAlerts: async () => ({
          value: {
            alerts: [
              { source: "IMD", id: "cap-99", headline: "Cyclone Watch", severity: "Orange" },
            ],
          },
        }),
        getCensusEntry: () => ({ value: { districts: [{ name: "Bapatla" }] } }),
        getVapidConfig: () => VALID_VAPID,
        getCronSecret: () => "super-secret-token",
        enableRateLimit: false,
      })
    );
    try {
      const noAuth = await fetch(`${srv.baseUrl}/api/push/dispatch`, { method: "POST" });
      assert.equal(noAuth.status, 401);

      const wrongAuth = await fetch(`${srv.baseUrl}/api/push/dispatch`, {
        method: "POST",
        headers: { Authorization: "Bearer wrong-token" },
      });
      assert.equal(wrongAuth.status, 401);

      const okBearer = await fetch(`${srv.baseUrl}/api/push/dispatch`, {
        method: "POST",
        headers: { Authorization: "Bearer super-secret-token" },
      });
      assert.equal(okBearer.status, 200);
      const data = await okBearer.json();
      assert.equal(data.ok, true);
      assert.equal(data.newAlerts, 1);
      assert.equal(data.sentCount, 1);

      const okHeader = await fetch(`${srv.baseUrl}/api/push/dispatch`, {
        method: "POST",
        headers: { "x-cron-secret": "super-secret-token" },
      });
      assert.equal(okHeader.status, 200);
      const data2 = await okHeader.json();
      assert.equal(data2.skippedDuplicates, 1);
      assert.equal(data2.sentCount, 0);
    } finally {
      await srv.close();
    }
  });

  it("returns 502 when IMD fetch fails or returns malformed data, and rate limits subscribe/unsubscribe", async () => {
    const failedSrv = await startServer(
      createPushManagementRouter({
        store: makeInMemoryStore(),
        pushClient: { setVapidDetails: () => {}, sendNotification: async () => {} },
        fetchAlerts: async () => ({ status: "unavailable", value: null }),
        getVapidConfig: () => VALID_VAPID,
        getCronSecret: () => "secret-1",
        enableRateLimit: false,
      })
    );
    try {
      const badFeed = await fetch(`${failedSrv.baseUrl}/api/push/dispatch`, {
        method: "POST",
        headers: { Authorization: "Bearer secret-1" },
      });
      assert.equal(badFeed.status, 502);
    } finally {
      await failedSrv.close();
    }

    const app = express();
    app.set("trust proxy", 1);
    app.use(express.json());
    app.use(
      "/api/push",
      createPushManagementRouter({
        store: makeInMemoryStore(),
        enableRateLimit: true,
        rateLimitMax: 2,
      })
    );
    const server = await new Promise((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });
    try {
      const base = `http://127.0.0.1:${server.address().port}`;
      const subBody = JSON.stringify({
        subscription: {
          endpoint: "https://fcm.googleapis.com/fcm/send/u1",
          keys: { p256dh: "p", auth: "a" },
        },
      });
      const r1 = await fetch(`${base}/api/push/subscribe`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Forwarded-For": "1.2.3.4" },
        body: subBody,
      });
      const r2 = await fetch(`${base}/api/push/unsubscribe`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json", "X-Forwarded-For": "1.2.3.4" },
        body: JSON.stringify({ endpoint: "https://fcm.googleapis.com/fcm/send/u1" }),
      });
      const r3 = await fetch(`${base}/api/push/subscribe`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Forwarded-For": "1.2.3.4" },
        body: subBody,
      });
      // Different client IP behind Vercel edge proxy gets its own bucket.
      const otherIp = await fetch(`${base}/api/push/subscribe`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Forwarded-For": "5.6.7.8" },
        body: subBody,
      });
      assert.equal(r1.status, 200);
      assert.equal(r2.status, 200);
      assert.equal(r3.status, 429);
      assert.equal(otherIp.status, 200);
    } finally {
      await new Promise((r) => server.close(r));
    }
  });
});
