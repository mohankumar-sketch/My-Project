import { describe, it } from "node:test";
import assert from "node:assert/strict";
import express from "express";

import { createAuthRouter, createInMemoryUserStore } from "../routes/auth.js";

const TEST_SECRET = "unit-test-only-jwt-secret-key-do-not-use-in-prod";

function buildTestServer({
  getJwtSecret = () => TEST_SECRET,
  supabaseAuth,
  rateLimitOptions = {},
} = {}) {
  const app = express();
  app.use(express.json());
  app.use(
    "/api/auth",
    createAuthRouter({
      userStore: createInMemoryUserStore(),
      getJwtSecret,
      supabaseAuth,
      bcryptRounds: 4,
      rateLimitOptions,
    })
  );
  return app.listen(0);
}

describe("JWT auth routes", () => {
  it("returns 503 when JWT_SECRET is not configured", async () => {
    const server = buildTestServer({ getJwtSecret: () => null });
    try {
      const addr = server.address();
      const res = await fetch(`http://127.0.0.1:${addr.port}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "a@example.com", password: "password123" }),
      });
      assert.equal(res.status, 503);
      const body = await res.json();
      assert.match(body.error, /JWT_SECRET/);
    } finally {
      server.close();
    }
  });

  it("validates registration inputs and rejects short passwords / bad emails", async () => {
    const server = buildTestServer();
    try {
      const addr = server.address();
      const res = await fetch(`http://127.0.0.1:${addr.port}/api/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "A", email: "not-an-email", password: "short" }),
      });
      assert.equal(res.status, 400);
      const body = await res.json();
      assert.equal(body.details.length, 3);
    } finally {
      server.close();
    }
  });

  it("registers with bcrypt hash, prevents duplicates, logs in, and protects /me", async () => {
    const server = buildTestServer();
    try {
      const addr = server.address();
      const base = `http://127.0.0.1:${addr.port}/api/auth`;

      const regRes = await fetch(`${base}/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Coastal Responder",
          email: "responder@example.com",
          password: "StrongPassword123!",
        }),
      });
      assert.equal(regRes.status, 201);
      const regBody = await regRes.json();
      assert.ok(regBody.token);
      assert.equal(regBody.user.email, "responder@example.com");
      assert.equal(regBody.user.passwordHash, undefined);

      // Duplicate email rejected
      const dupRes = await fetch(`${base}/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Duplicate",
          email: "responder@example.com",
          password: "StrongPassword123!",
        }),
      });
      assert.equal(dupRes.status, 409);

      // Wrong password rejected with generic 401
      const badLogin = await fetch(`${base}/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "responder@example.com",
          password: "WrongPassword!",
        }),
      });
      assert.equal(badLogin.status, 401);

      // Valid login succeeds
      const okLogin = await fetch(`${base}/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "responder@example.com",
          password: "StrongPassword123!",
        }),
      });
      assert.equal(okLogin.status, 200);
      const loginBody = await okLogin.json();
      assert.ok(loginBody.token);

      // Protected /me rejects missing token and accepts valid Bearer token
      const unauth = await fetch(`${base}/me`);
      assert.equal(unauth.status, 401);

      const meRes = await fetch(`${base}/me`, {
        headers: { Authorization: `Bearer ${loginBody.token}` },
      });
      assert.equal(meRes.status, 200);
      const meBody = await meRes.json();
      assert.equal(meBody.user.email, "responder@example.com");
    } finally {
      server.close();
    }
  });

  it("enforces rate limiting on auth endpoints", async () => {
    const server = buildTestServer({
      rateLimitOptions: { windowMs: 60_000, max: 2 },
    });
    try {
      const addr = server.address();
      const url = `http://127.0.0.1:${addr.port}/api/auth/login`;
      const reqOpts = {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "x@example.com", password: "password123" }),
      };

      const r1 = await fetch(url, reqOpts);
      const r2 = await fetch(url, reqOpts);
      const r3 = await fetch(url, reqOpts);
      assert.equal(r1.status, 401);
      assert.equal(r2.status, 401);
      assert.equal(r3.status, 429);
    } finally {
      server.close();
    }
  });

  it("supports server-side username login without exposing emails and username availability check", async () => {
    const mockSupabaseAuth = {
      isConfigured: () => true,
      async checkUsernameAvailable(username) {
        return { ok: true, available: username.toLowerCase() !== "taken_user" };
      },
      async loginWithUsername({ username, password }) {
        if (username === "hemanth_ap" && password === "StrongPass123!") {
          return {
            ok: true,
            session: {
              access_token: "acc-tok",
              refresh_token: "ref-tok",
              expires_in: 3600,
              token_type: "bearer",
            },
            user: {
              id: "uuid-1",
              username: "hemanth_ap",
              displayName: "Hemanth",
              avatarUrl: null,
            },
          };
        }
        return { ok: false, status: 401, error: "Invalid username or password." };
      },
    };

    const server = buildTestServer({
      supabaseAuth: mockSupabaseAuth,
      rateLimitOptions: { windowMs: 60_000, max: 50 },
    });
    try {
      const addr = server.address();
      const base = `http://127.0.0.1:${addr.port}/api/auth`;

      const availTaken = await fetch(`${base}/username-available?username=taken_user`);
      assert.equal(availTaken.status, 200);
      assert.deepEqual(await availTaken.json(), { available: false });

      const availFree = await fetch(`${base}/username-available?username=fresh_user`);
      assert.equal(availFree.status, 200);
      assert.deepEqual(await availFree.json(), { available: true });

      const ok = await fetch(`${base}/login-username`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "hemanth_ap", password: "StrongPass123!" }),
      });
      assert.equal(ok.status, 200);
      const okBody = await ok.json();
      assert.equal(okBody.session.access_token, "acc-tok");
      assert.equal(okBody.user.username, "hemanth_ap");
      assert.equal("email" in okBody.user, false);

      const bad = await fetch(`${base}/login-username`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "hemanth_ap", password: "WrongPassword" }),
      });
      assert.equal(bad.status, 401);
      const badBody = await bad.json();
      assert.equal(badBody.error, "Invalid username or password.");
      assert.equal("email" in badBody, false);
    } finally {
      server.close();
    }
  });
});
