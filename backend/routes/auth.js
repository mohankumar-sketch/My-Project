// JWT authentication routes: register, login, and current user inspection.
// Uses bcrypt hashing, express-rate-limit, and strict input validation.
// Zero seeded/mock accounts and zero hardcoded JWT secrets.

import crypto from "node:crypto";
import { Router } from "express";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import { rateLimit } from "express-rate-limit";
import {
  defaultGetJwtSecret,
  requireAuth,
} from "../middleware/authMiddleware.js";
import { createSupabaseAuthService } from "../services/supabaseAuthService.js";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DEFAULT_BCRYPT_ROUNDS = 12;

export function createInMemoryUserStore() {
  const byEmail = new Map();
  return {
    async findByEmail(email) {
      return byEmail.get(email) ?? null;
    },
    async create(user) {
      if (byEmail.has(user.email)) {
        const err = new Error("User already exists");
        err.code = "DUPLICATE_EMAIL";
        throw err;
      }
      byEmail.set(user.email, user);
      return user;
    },
  };
}

function validateRegisterInput(body) {
  const errors = [];
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const email =
    typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body?.password === "string" ? body.password : "";

  if (name.length < 2 || name.length > 80) {
    errors.push("Name must be between 2 and 80 characters.");
  }
  if (!email || email.length > 254 || !EMAIL_REGEX.test(email)) {
    errors.push("A valid email address is required.");
  }
  if (password.length < 8 || password.length > 128) {
    errors.push("Password must be between 8 and 128 characters.");
  }

  return { valid: errors.length === 0, errors, value: { name, email, password } };
}

function validateLoginInput(body) {
  const errors = [];
  const email =
    typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body?.password === "string" ? body.password : "";

  if (!email || email.length > 254 || !EMAIL_REGEX.test(email)) {
    errors.push("A valid email address is required.");
  }
  if (!password || password.length > 128) {
    errors.push("Password is required.");
  }

  return { valid: errors.length === 0, errors, value: { email, password } };
}

function publicUser(user) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    createdAt: user.createdAt,
  };
}

export function createAuthRouter({
  userStore = createInMemoryUserStore(),
  getJwtSecret = defaultGetJwtSecret,
  jwtExpiresIn = process.env.JWT_EXPIRES_IN || "24h",
  bcryptRounds = DEFAULT_BCRYPT_ROUNDS,
  supabaseAuth = createSupabaseAuthService(),
  rateLimitOptions = {},
} = {}) {
  const router = Router();

  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 20,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many authentication attempts. Please try again later." },
    ...rateLimitOptions,
  });

  function ensureSecret(res) {
    const secret = getJwtSecret();
    if (!secret) {
      res.status(503).json({
        error: "Authentication service is not configured (missing JWT_SECRET).",
      });
      return null;
    }
    return secret;
  }

  function signToken(user, secret) {
    return jwt.sign(
      {
        sub: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
      },
      secret,
      { algorithm: "HS256", expiresIn: jwtExpiresIn }
    );
  }

  router.post("/register", authLimiter, async (req, res) => {
    const secret = ensureSecret(res);
    if (!secret) return;

    const validation = validateRegisterInput(req.body);
    if (!validation.valid) {
      return res.status(400).json({
        error: "Validation failed.",
        details: validation.errors,
      });
    }

    const { name, email, password } = validation.value;
    const existing = await userStore.findByEmail(email);
    if (existing) {
      return res.status(409).json({ error: "An account with this email already exists." });
    }

    try {
      const passwordHash = await bcrypt.hash(password, bcryptRounds);
      const user = {
        id: crypto.randomUUID(),
        name,
        email,
        role: "citizen",
        passwordHash,
        createdAt: new Date().toISOString(),
      };
      await userStore.create(user);
      const token = signToken(user, secret);
      return res.status(201).json({ token, user: publicUser(user) });
    } catch (err) {
      if (err?.code === "DUPLICATE_EMAIL") {
        return res.status(409).json({ error: "An account with this email already exists." });
      }
      return res.status(500).json({ error: "Unable to complete registration." });
    }
  });

  router.post("/login", authLimiter, async (req, res) => {
    const secret = ensureSecret(res);
    if (!secret) return;

    const validation = validateLoginInput(req.body);
    if (!validation.valid) {
      return res.status(400).json({
        error: "Validation failed.",
        details: validation.errors,
      });
    }

    const { email, password } = validation.value;
    const user = await userStore.findByEmail(email);
    if (!user) {
      return res.status(401).json({ error: "Invalid email or password." });
    }

    const match = await bcrypt.compare(password, user.passwordHash);
    if (!match) {
      return res.status(401).json({ error: "Invalid email or password." });
    }

    const token = signToken(user, secret);
    return res.json({ token, user: publicUser(user) });
  });

  router.get("/me", requireAuth({ getJwtSecret }), (req, res) => {
    return res.json({ user: req.user });
  });

  // Server-side username availability check (returns boolean only, zero emails/PII).
  router.get("/username-available", authLimiter, async (req, res) => {
    try {
      const result = await supabaseAuth.checkUsernameAvailable(req.query?.username);
      if (!result.ok) {
        return res.status(result.status || 400).json({ error: result.error });
      }
      return res.json({ available: Boolean(result.available) });
    } catch {
      return res.status(502).json({
        error: "Could not check username availability right now.",
      });
    }
  });

  // Server-side username + password login via Supabase Auth without exposing emails.
  router.post("/login-username", authLimiter, async (req, res) => {
    try {
      const result = await supabaseAuth.loginWithUsername({
        username: req.body?.username,
        password: req.body?.password,
      });
      if (!result.ok) {
        return res.status(result.status || 401).json({ error: result.error });
      }
      return res.json({
        session: result.session,
        user: result.user,
      });
    } catch {
      return res.status(502).json({
        error: "Unable to sign in right now. Please try again.",
      });
    }
  });

  return router;
}

export default createAuthRouter;
