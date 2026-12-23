import jwt from "jsonwebtoken";
import { parse, serialize } from "cookie";
import crypto from "crypto";
import { serverConfig } from "./config.js";

const isProd =
  process.env.VERCEL_ENV === "production" ||
  process.env.VERCEL_ENV === "preview" ||
  process.env.NODE_ENV === "production";
const isSecureCookie = isProd;

const JWT_SECRET = process.env.JWT_SECRET || serverConfig.jwtSecret;

if (!JWT_SECRET) {
  if (isProd) {
    throw new Error("FATAL: JWT_SECRET environment variable is missing in production/preview!");
  }
  console.warn("WARNING: JWT_SECRET is missing; using deterministic dev-only fallback secret.");
}

const SECRET_KEY = JWT_SECRET || "sikkanam-dev-only-insecure-fallback-secret";
const COOKIE_NAME = "token";

// Shared in-memory sliding-window rate limiter (per-instance)
// shortcut: in-memory Map resets per serverless cold start; upgrade to Redis/Upstash for multi-instance strict enforcement
const rateLimitBuckets = new Map();
const MAX_RATE_LIMIT_ENTRIES = 5000;

export function getClientIp(req) {
  const rawForwarded = req?.headers?.["x-forwarded-for"];
  const firstForwarded = typeof rawForwarded === "string" ? rawForwarded.split(",")[0].trim() : "";
  return firstForwarded || req?.socket?.remoteAddress || "global_client";
}

export function checkRateLimit(req, keyPrefix = "api", maxRequests = 30, windowMs = 60 * 1000) {
  const ip = getClientIp(req);
  const bucketKey = `${keyPrefix}:${ip}`;
  const now = Date.now();

  if (!rateLimitBuckets.has(bucketKey) && rateLimitBuckets.size >= MAX_RATE_LIMIT_ENTRIES) {
    const oldestKey = rateLimitBuckets.keys().next().value;
    if (oldestKey !== undefined) rateLimitBuckets.delete(oldestKey);
  }

  const entry = rateLimitBuckets.get(bucketKey) || { count: 0, resetAt: now + windowMs };
  if (now > entry.resetAt) {
    entry.count = 1;
    entry.resetAt = now + windowMs;
    rateLimitBuckets.set(bucketKey, entry);
    return true;
  }

  entry.count += 1;
  rateLimitBuckets.set(bucketKey, entry);
  return entry.count <= maxRequests;
}

/**
 * Returns the request Origin if it matches an allowed CORS origin, or "" otherwise.
 */
export function getAllowedCorsOrigin(req) {
  const origin = req?.headers?.origin || req?.headers?.Origin;
  if (!origin || typeof origin !== "string") return "";

  const extraOrigins = (process.env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);

  if (extraOrigins.includes(origin)) return origin;

  try {
    const parsed = new URL(origin);
    const hostname = parsed.hostname.toLowerCase();
    const vercelHost = (process.env.VERCEL_URL || "").toLowerCase();
    const branchHost = (process.env.VERCEL_BRANCH_URL || "").toLowerCase();

    if (parsed.protocol === "https:") {
      if (
        hostname === "sikkanam.vercel.app" ||
        (vercelHost && hostname === vercelHost) ||
        (branchHost && hostname === branchHost)
      ) {
        return origin;
      }
    }
    if (parsed.protocol === "http:") {
      if (hostname === "localhost" || hostname === "127.0.0.1") {
        return origin;
      }
    }
  } catch {
    return "";
  }

  return "";
}

/**
 * Computes a deterministic client device fingerprint based on User-Agent and client characteristics.
 * Used to cryptographically tie the session token to the issuing device, blocking session hijacking.
 */
export function getClientFingerprint(req) {
  if (!req) return "";
  const rawUa = req.headers?.["user-agent"] || "unknown_ua";
  // Strip version numbers so routine browser auto-updates do not invalidate sessions
  const ua = rawUa.replace(/\d+(\.\d+)*/g, "x");
  const rawLang = req.headers?.["accept-language"] || "";
  const primaryLang = rawLang.split(",")[0].split(";")[0].split("-")[0].trim().toLowerCase();
  return crypto.createHash("sha256").update(`${ua}|${primaryLang}`).digest("hex").slice(0, 16);
}

/**
 * Sign session token with anti-hijacking fingerprint binding.
 */
export function signToken(payload, expiresIn = "30d", req = null) {
  const fpt = req ? getClientFingerprint(req) : payload.fpt;
  return jwt.sign({ ...payload, ...(fpt ? { fpt } : {}) }, SECRET_KEY, { expiresIn });
}

/**
 * Verify session token and enforce anti-hijacking checks.
 */
export function verifyToken(token, req = null) {
  try {
    const decoded = jwt.verify(token, SECRET_KEY, { algorithms: ["HS256"] });
    
    // Anti-Session Hijacking: If token was bound to a client fingerprint, verify that current request matches
    if (req && decoded.fpt) {
      const currentFpt = getClientFingerprint(req);
      if (currentFpt && decoded.fpt !== currentFpt) {
        console.warn("Security Alert: Session hijacking attempt detected. Client fingerprint mismatch.");
        return null;
      }
    }
    
    return decoded;
  } catch (error) {
    return null;
  }
}

/**
 * Origin and Referer verification for CSRF mitigation
 */
export function verifyRequestOrigin(req) {
  if (["GET", "HEAD", "OPTIONS"].includes(req?.method)) {
    return true;
  }

  const headers = req?.headers || {};
  const host = (headers.host || headers.Host || "").toLowerCase();
  const origin = headers.origin || headers.Origin;
  const referer = headers.referer || headers.Referer || headers.referrer;

  if (!host) {
    return false;
  }

  if (origin) {
    try {
      const originUrl = new URL(origin);
      if (originUrl.host.toLowerCase() === host) {
        return true;
      }
    } catch (e) {
      console.warn("Invalid Origin header URL:", origin);
    }
  }

  if (referer) {
    try {
      const refererUrl = new URL(referer);
      if (refererUrl.host.toLowerCase() === host) {
        return true;
      }
    } catch (e) {
      console.warn("Invalid Referer header URL:", referer);
    }
  }

  console.warn(`CSRF alert: host (${host}) matches neither Origin (${origin}) nor Referer (${referer}). Request blocked.`);
  return false;
}

/**
 * Validates that an avatar URL is strictly https:// (or empty string), blocking javascript:/data: schemes.
 */
export function sanitizeAvatarUrl(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) return "";
  try {
    const parsed = new URL(rawUrl.trim());
    return parsed.protocol === "https:" ? parsed.toString().slice(0, 500) : "";
  } catch {
    return "";
  }
}

/**
 * Extract and verify session from request cookies with hijacking protection
 */
export function getSessionFromReq(req) {
  if (!verifyRequestOrigin(req)) {
    return null;
  }

  const cookies = parse(req.headers?.cookie || "");
  const token = cookies[COOKIE_NAME];
  if (!token) return null;
  return verifyToken(token, req);
}

export function createSessionCookie(token, maxAgeSeconds = 60 * 60 * 24 * 30) {
  return serialize(COOKIE_NAME, token, {
    httpOnly: true,
    secure: isSecureCookie,
    sameSite: "lax",
    maxAge: maxAgeSeconds,
    path: "/",
  });
}

export function createClearSessionCookie() {
  return serialize(COOKIE_NAME, "", {
    httpOnly: true,
    secure: isSecureCookie,
    sameSite: "lax",
    expires: new Date(0),
    path: "/",
  });
}

/**
 * Resolves and validates the Google OAuth callback URI against allowed hosts
 * to prevent Host Header Injection when GOOGLE_OAUTH_REDIRECT_URI is unset.
 */
export function getValidatedOAuthRedirectUri(req) {
  if (process.env.GOOGLE_OAUTH_REDIRECT_URI) {
    try {
      const configured = new URL(process.env.GOOGLE_OAUTH_REDIRECT_URI);
      const isLocal = configured.hostname === "localhost" || configured.hostname === "127.0.0.1";
      if (!isLocal && configured.protocol === "http:") {
        configured.protocol = "https:";
      }
      return configured.toString();
    } catch {
      return null;
    }
  }

  const rawHost = String(req?.headers?.host || "").trim().toLowerCase();
  if (!rawHost || /[\s/\\@]/.test(rawHost)) {
    return null;
  }

  const hostname = rawHost.replace(/:\d+$/, "");
  const extraHosts = (process.env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((o) => {
      try {
        return new URL(o.trim()).hostname.toLowerCase();
      } catch {
        return "";
      }
    })
    .filter(Boolean);

  const allowedHosts = new Set([
    "sikkanam.vercel.app",
    ...(process.env.VERCEL_URL ? [process.env.VERCEL_URL.toLowerCase()] : []),
    ...(process.env.VERCEL_BRANCH_URL ? [process.env.VERCEL_BRANCH_URL.toLowerCase()] : []),
    ...extraHosts,
    "localhost",
    "127.0.0.1",
  ]);

  if (!allowedHosts.has(hostname)) {
    return null;
  }

  const rawProto = String(req?.headers?.["x-forwarded-proto"] || "http")
    .split(",")[0]
    .trim()
    .toLowerCase();
  const isLocal = hostname === "localhost" || hostname === "127.0.0.1";
  const protocol = isProd && !isLocal ? "https" : rawProto === "https" ? "https" : "http";

  return `${protocol}://${rawHost}/api/auth/callback`;
}
