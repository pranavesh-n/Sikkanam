import { checkRateLimit, getSessionFromReq, sanitizeAvatarUrl } from "../_utils/auth.js";
import {
  createFirebaseCustomToken,
  isFirebaseAdminConfigured,
  resolveOrSyncFirebaseUser,
} from "../_utils/firebaseAdmin.js";

/**
 * Mints a short-lived Firebase Custom Token for the currently verified HttpOnly JWT session.
 * This activates `auth.currentUser` in production without changing the Google OAuth callback URL.
 */
export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store, private");

  if (req.method !== "GET") {
    res.setHeader("Allow", ["GET"]);
    return res.status(405).end(`Method ${req.method} Not Allowed`);
  }

  if (!checkRateLimit(req, "firebase_token", 20, 60 * 1000)) {
    return res.status(429).json({ error: "Too many requests. Please try again shortly." });
  }

  const decoded = getSessionFromReq(req);
  if (
    !decoded ||
    typeof decoded.id !== "string" ||
    !decoded.id.trim() ||
    typeof decoded.email !== "string" ||
    !decoded.email.trim()
  ) {
    return res.status(401).json({ error: "Unauthorized: Please log in." });
  }

  if (!isFirebaseAdminConfigured()) {
    return res.status(503).json({ error: "Firebase Admin is not configured." });
  }

  try {
    const firebaseUid = await resolveOrSyncFirebaseUser({
      id: decoded.id.trim(),
      email: decoded.email.trim().toLowerCase(),
      name: typeof decoded.name === "string" ? decoded.name.trim().slice(0, 100) : "",
      avatar: sanitizeAvatarUrl(decoded.avatar),
    });

    if (!firebaseUid) {
      return res.status(503).json({ error: "Firebase Admin is not configured." });
    }

    const customToken = createFirebaseCustomToken(firebaseUid);
    if (!customToken) {
      return res.status(503).json({ error: "Firebase Admin is not configured." });
    }

    return res.status(200).json({ customToken, uid: firebaseUid });
  } catch (error) {
    console.error("Firebase custom token error:", error?.message || error);
    return res.status(500).json({ error: "Failed to initialize Firebase session." });
  }
}
