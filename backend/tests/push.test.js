import { describe, it } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import {
  MAX_BODY_LENGTH,
  MAX_TITLE_LENGTH,
  createPushRouter,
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

const VALID_CONFIG = () => ({
  publicKey: "PUB_KEY_TEST",
  privateKey: "PRIV_KEY_TEST",
  subject: "mailto:test@example.com",
});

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
  it("returns 503 when VAPID keys are missing", async () => {
    const srv = await startServer(
      createPushRouter({
        pushClient: makeFakePushClient(),
        enableRateLimit: false,
        getConfig: () => ({ publicKey: "", privateKey: "", subject: "mailto:test@example.com" }),
      })
    );
    try {
      const res = await fetch(`${srv.baseUrl}/api/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          subscription: { endpoint: "https://fcm.googleapis.com/fcm/send/1" },
          title: "Test",
          body: "Hello",
        }),
      });
      assert.equal(res.status, 503);
    } finally {
      await srv.close();
    }
  });

  it("validates endpoint allowlist and title/body types and lengths", async () => {
    const fake = makeFakePushClient();
    const srv = await startServer(
      createPushRouter({
        pushClient: fake,
        enableRateLimit: false,
        getConfig: VALID_CONFIG,
      })
    );
    try {
      // Unknown push host
      const badHost = await fetch(`${srv.baseUrl}/api/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          subscription: { endpoint: "https://internal.local/secret" },
          title: "Test",
          body: "Hi",
        }),
      });
      assert.equal(badHost.status, 400);

      // Title too long
      const longTitle = await fetch(`${srv.baseUrl}/api/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          subscription: { endpoint: "https://fcm.googleapis.com/fcm/send/1" },
          title: "a".repeat(MAX_TITLE_LENGTH + 1),
          body: "Hi",
        }),
      });
      assert.equal(longTitle.status, 400);

      // Body too long
      const longBody = await fetch(`${srv.baseUrl}/api/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          subscription: { endpoint: "https://fcm.googleapis.com/fcm/send/1" },
          title: "Hi",
          body: "b".repeat(MAX_BODY_LENGTH + 1),
        }),
      });
      assert.equal(longBody.status, 400);

      // Valid request
      const ok = await fetch(`${srv.baseUrl}/api/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          subscription: { endpoint: "https://fcm.googleapis.com/fcm/send/ok-1" },
          title: "  ALERTX Test  ",
          body: "  It works!  ",
        }),
      });
      assert.equal(ok.status, 200);
      assert.deepEqual(await ok.json(), { ok: true });
      const sent = fake.calls.find((c) => c.type === "send");
      assert.deepEqual(sent.payload, { title: "ALERTX Test", body: "It works!" });
    } finally {
      await srv.close();
    }
  });

  it("enforces rate limiting and returns 429 when exceeded", async () => {
    const srv = await startServer(
      createPushRouter({
        pushClient: makeFakePushClient(),
        enableRateLimit: true,
        rateLimitMax: 2,
        rateLimitWindowMs: 60 * 1000,
        getConfig: VALID_CONFIG,
      })
    );
    try {
      const payload = JSON.stringify({
        subscription: { endpoint: "https://fcm.googleapis.com/fcm/send/rl-1" },
        title: "Test",
        body: "Ping",
      });
      const r1 = await fetch(`${srv.baseUrl}/api/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: payload,
      });
      const r2 = await fetch(`${srv.baseUrl}/api/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: payload,
      });
      const r3 = await fetch(`${srv.baseUrl}/api/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: payload,
      });
      assert.equal(r1.status, 200);
      assert.equal(r2.status, 200);
      assert.equal(r3.status, 429);
    } finally {
      await srv.close();
    }
  });
});
