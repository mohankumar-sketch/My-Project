// JWT authentication middleware.
// Reads JWT secret strictly from environment/injection — never uses a hardcoded fallback.

import jwt from "jsonwebtoken";

export function defaultGetJwtSecret() {
  const secret = process.env.JWT_SECRET?.trim();
  return secret ? secret : null;
}

export function requireAuth({ getJwtSecret = defaultGetJwtSecret } = {}) {
  return (req, res, next) => {
    const secret = getJwtSecret();
    if (!secret) {
      return res.status(503).json({
        error: "Authentication service is not configured (missing JWT_SECRET).",
      });
    }

    const header = req.headers.authorization;
    if (typeof header !== "string" || !header.startsWith("Bearer ")) {
      return res.status(401).json({ error: "Authorization token required." });
    }

    const token = header.slice("Bearer ".length).trim();
    if (!token) {
      return res.status(401).json({ error: "Authorization token required." });
    }

    try {
      const payload = jwt.verify(token, secret, { algorithms: ["HS256"] });
      req.user = {
        id: payload.sub,
        email: payload.email,
        name: payload.name,
        role: payload.role,
      };
      return next();
    } catch {
      return res.status(401).json({ error: "Invalid or expired token." });
    }
  };
}
