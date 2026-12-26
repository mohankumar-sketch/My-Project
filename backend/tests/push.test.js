import { describe, it } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import {
  FIXED_TEST_NOTIFICATION,
  createPushRouter,
  hashSubscriptionSecret,
  isAllowedPushEndpoint,
} from "../routes/push.js";

function startServer(router) {
  const app = express();
  app.use(express.json());
  app.use("/api/send", router);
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

function makeFakePushClient() {
  const calls = [];
  return {
    calls,
    setVapidDetails: (...args) => calls.push({ type: "vapid", args }),
    sendNotification: async (sub, payload) => {
      calls.push({ type: "send", sub, payload: JSON.parse(payload) });
    },
  };
}

function makeFakeStore(entries = []) {
  const map = new Map(entries.map((e) => [e.endpoint, e]));
  return {
    isConfigured: () => true,
    getSubscriptionByEndpoint: async (endpoint) => map.get(endpoint) ?? null,
  };
}

const VALID_CONFIG = () => ({
  publicKey: "PUB_KEY_TEST",
  privateKey: "PRIV_KEY_TEST",
  subject: "mailto:test@example.com",
});

const OWNER_SECRET = "a".repeat(64);
const OWNER_SUB = {
  endpoint: "https://fcm.googleapis.com/fcm/send/ok-1",
  keys: { p256dh: "p256", auth: "auth1" },
  secretHash: hashSubscriptionSecret(OWNER_SECRET),
};

describe("isAllowedPushEndpoint", () => {
  it("accepts HTTPS endpoints from known browser push services", () => {
    assert.equal(isAllowedPushEndpoint("https://fcm.googleapis.com/fcm/send/abc"), true);
    assert.equal(
      isAllowedPushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/xyz"),
      true
    );
    assert.equal(isAllowedPushEndpoint("https://web.push.apple.com/QAbc123"), true);
    assert.equal(
      isAllowedPushEndpoint("https://wns2-bl2p.notify.windows.com/w/?token=123"),
      true
    );
  });

  it("rejects HTTP, unknown hosts, spoofed suffixes, and userinfo URLs", () => {
    assert.equal(isAllowedPushEndpoint("http://fcm.googleapis.com/fcm/send/abc"), false);
    assert.equal(isAllowedPushEndpoint("https://evil.example.com/push"), false);
    assert.equal(isAllowedPushEndpoint("https://evil-fcm.googleapis.com/fcm/send/abc"), false);
    assert.equal(isAllowedPushEndpoint("https://user:pass@fcm.googleapis.com/abc"), false);
    assert.equal(isAllowedPushEndpoint("not-a-url"), false);
    assert.equal(isAllowedPushEndpoint(""), false);
  });
});

describe("POST /api/send", () => {
  it("returns 503 when VAPID keys or subject are missing", async () => {
    const srv = await startServer(
      createPushRouter({
        store: makeFakeStore([OWNER_SUB]),
        pushClient: makeFakePushClient(),
        enableRateLimit: false,
        getConfig: () => ({ publicKey: "", privateKey: "", subject: "" }),
      })
    );
    try {
      const res = await fetch(`${srv.baseUrl}/api/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-subscription-secret": OWNER_SECRET },
        body: JSON.stringify({ endpoint: OWNER_SUB.endpoint }),
      });
      assert.equal(res.status, 503);
    } finally {
      await srv.close();
    }
  });

  it("requires valid ownership secret and sends ONLY the fixed server-side message", async () => {
    const fake = makeFakePushClient();
    const srv = await startServer(
      createPushRouter({
        store: makeFakeStore([OWNER_SUB]),
        pushClient: fake,
        enableRateLimit: false,
        getConfig: VALID_CONFIG,
      })
    );
    try {
      // Unknown push host -> 400
      const badHost = await fetch(`${srv.baseUrl}/api/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-subscription-secret": OWNER_SECRET },
        body: JSON.stringify({ endpoint: "https://internal.local/secret" }),
      });
      assert.equal(badHost.status, 400);

      // Missing secret -> 401
      const noSecret = await fetch(`${srv.baseUrl}/api/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ endpoint: OWNER_SUB.endpoint }),
      });
      assert.equal(noSecret.status, 401);

      // Wrong secret -> 401
      const badSecret = await fetch(`${srv.baseUrl}/api/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-subscription-secret": "wrong" },
        body: JSON.stringify({ endpoint: OWNER_SUB.endpoint }),
      });
      assert.equal(badSecret.status, 401);

      // Unknown subscription -> 404
      const missingSub = await fetch(`${srv.baseUrl}/api/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-subscription-secret": OWNER_SECRET },
        body: JSON.stringify({ endpoint: "https://fcm.googleapis.com/fcm/send/not-found" }),
      });
      assert.equal(missingSub.status, 404);

      // Valid owner tries to inject custom title/body -> server ignores them and sends fixed message!
      const ok = await fetch(`${srv.baseUrl}/api/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-subscription-secret": OWNER_SECRET },
        body: JSON.stringify({
          endpoint: OWNER_SUB.endpoint,
          title: "FAKE RED ALERT EVACUATE",
          body: "phishing link",
        }),
      });
      assert.equal(ok.status, 200);
      assert.deepEqual(await ok.json(), { ok: true });
      const sent = fake.calls.find((c) => c.type === "send");
      assert.equal(sent.payload.title, FIXED_TEST_NOTIFICATION.title);
      assert.equal(sent.payload.body, FIXED_TEST_NOTIFICATION.body);
    } finally {
      await srv.close();
    }
  });

  it("enforces rate limiting and returns 429 when exceeded", async () => {
    const srv = await startServer(
      createPushRouter({
        store: makeFakeStore([OWNER_SUB]),
        pushClient: makeFakePushClient(),
        enableRateLimit: true,
        rateLimitMax: 2,
        rateLimitWindowMs: 60 * 1000,
        getConfig: VALID_CONFIG,
      })
    );
    try {
      const send = () =>
        fetch(`${srv.baseUrl}/api/send`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-subscription-secret": OWNER_SECRET },
          body: JSON.stringify({ endpoint: OWNER_SUB.endpoint }),
        });
      assert.equal((await send()).status, 200);
      assert.equal((await send()).status, 200);
      assert.equal((await send()).status, 429);
    } finally {
      await srv.close();
    }
  });
});
