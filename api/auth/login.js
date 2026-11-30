import { signToken, createSessionCookie, verifyRequestOrigin, checkRateLimit, sanitizeAvatarUrl } from "../_utils/auth.js";
import jwt from "jsonwebtoken";

/**
 * Authentication Login Endpoint
 * Security & Identity Enforcement:
 * - User A CANNOT log in as User B.
 * - Identity is cryptographically verified against Google / Firebase public key certificates.
 * - Any client-supplied email/uid in the request body is strictly IGNORED; identity is extracted exclusively
 *   from Google's verified cryptographic ID token.
 */
export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", ["POST"]);
    return res.status(405).end(`Method ${req.method} Not Allowed`);
  }

  // Enforce CSRF verification for login requests
  if (!verifyRequestOrigin(req)) {
    return res.status(403).json({ error: "Forbidden: CSRF check failed." });
  }

  if (!checkRateLimit(req, "auth_login", 20, 60 * 1000)) {
    return res.status(429).json({ error: "Too many login attempts. Please try again shortly." });
  }

  const { idToken, uid: fallbackUid, email: fallbackEmail, name: fallbackName, avatar: fallbackAvatar } = req.body || {};

  try {
    let verifiedUid = "";
    let verifiedEmail = "";
    let verifiedName = typeof fallbackName === "string" ? fallbackName.trim().slice(0, 100) : "";
    let verifiedAvatar = sanitizeAvatarUrl(fallbackAvatar);

    if (idToken) {
      let tokenPayload = null;

      // 1. Check if token is a Firebase Auth ID Token (RS256 JWT issued by securetoken.google.com)
      const decodedJwt = jwt.decode(idToken, { complete: true });
      const expectedProjectId = process.env.VITE_FIREBASE_PROJECT_ID || process.env.FIREBASE_PROJECT_ID;

      if (
        expectedProjectId &&
        decodedJwt &&
        decodedJwt.payload &&
        decodedJwt.payload.iss &&
        decodedJwt.payload.iss.includes("securetoken.google.com")
      ) {
        try {
          const kid = decodedJwt.header?.kid;
          const certRes = await fetch(
            "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com",
            { signal: AbortSignal.timeout(6000) }
          );
          if (certRes.ok) {
            const certs = await certRes.json();
            const cert = certs[kid];
            if (cert) {
              tokenPayload = jwt.verify(idToken, cert, {
                algorithms: ["RS256"],
                issuer: `https://securetoken.google.com/${expectedProjectId}`,
                audience: expectedProjectId,
              });
            }
          }
        } catch (verErr) {
          console.warn("Firebase cert verification error:", verErr.message);
        }
      }

      // 2. If not Firebase token, verify against Google OAuth2 tokeninfo endpoint
      if (!tokenPayload) {
        try {
          const verifyRes = await fetch(
            `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`,
            { signal: AbortSignal.timeout(6000) }
          );
          if (verifyRes.ok) {
            const googlePayload = await verifyRes.json();
            const allowedAudiences = [process.env.GOOGLE_CLIENT_ID, expectedProjectId].filter(Boolean);
            if (
              !googlePayload.error &&
              googlePayload.email &&
              allowedAudiences.length > 0 &&
              allowedAudiences.includes(googlePayload.aud)
            ) {
              tokenPayload = googlePayload;
            }
          }
        } catch (e) {
          console.warn("Google OAuth tokeninfo error:", e.message);
        }
      }

      const isEmailVerified =
        tokenPayload?.email_verified === true || tokenPayload?.email_verified === "true";

      if (!tokenPayload || !tokenPayload.email || !isEmailVerified) {
        console.warn("Security Alert: Invalid, unverified, or unverified-email ID token presented");
        return res.status(401).json({ error: "Unauthorized: Invalid or expired Google authentication." });
      }

      // Identity MUST be taken directly from verified signature payload
      verifiedUid = tokenPayload.sub || tokenPayload.user_id;
      if (!verifiedUid) {
        return res.status(401).json({ error: "Unauthorized: Invalid or expired Google authentication." });
      }
      verifiedEmail = tokenPayload.email.toLowerCase();
      verifiedName =
        (typeof tokenPayload.name === "string" && tokenPayload.name.trim().slice(0, 100)) ||
        verifiedName ||
        verifiedEmail.split("@")[0];
      verifiedAvatar = sanitizeAvatarUrl(tokenPayload.picture) || verifiedAvatar;
    } else {
      // Dev/test-only fallback bypass (never active in production or preview)
      const isVercelHosted =
        process.env.VERCEL_ENV === "production" || process.env.VERCEL_ENV === "preview";
      if (isVercelHosted || (process.env.NODE_ENV !== "development" && process.env.NODE_ENV !== "test")) {
        return res.status(401).json({ error: "Unauthorized: Google cryptographic ID token required." });
      }
      if (typeof fallbackUid !== "string" || !fallbackUid.trim() || typeof fallbackEmail !== "string" || !fallbackEmail.trim()) {
        return res.status(400).json({ error: "Missing login credentials." });
      }
      verifiedUid = fallbackUid.trim();
      verifiedEmail = fallbackEmail.trim().toLowerCase();
    }

    // Generate anti-hijacking JWT payload strictly for the verified identity
    const token = signToken(
      {
        id: verifiedUid,
        email: verifiedEmail,
        name: verifiedName,
        avatar: verifiedAvatar,
      },
      "30d",
      req
    );

    // Serialize JWT token into a secure HttpOnly cookie
    const cookie = createSessionCookie(token);
    res.setHeader("Set-Cookie", cookie);
    res.setHeader("Cache-Control", "no-store, private");

    return res.status(200).json({
      success: true,
      user: {
        _id: verifiedUid,
        id: verifiedUid,
        email: verifiedEmail,
        name: verifiedName,
        avatar: verifiedAvatar,
      },
    });
  } catch (error) {
    console.error("Login verification error:", error);
    return res.status(500).json({ error: "Internal Server Error during verification." });
  }
}
