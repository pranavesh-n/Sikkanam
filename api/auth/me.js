import { getSessionFromReq, signToken, createSessionCookie, checkRateLimit, sanitizeAvatarUrl } from "../_utils/auth.js";

const SLIDING_RENEWAL_THRESHOLD_SECONDS = 60 * 60 * 24 * 29; // Renew if < 29 days left

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store, private");

  if (req.method !== "GET") {
    res.setHeader("Allow", ["GET"]);
    return res.status(405).end(`Method ${req.method} Not Allowed`);
  }

  if (!checkRateLimit(req, "auth_me", 60, 60 * 1000)) {
    return res.status(429).json({ error: "Too many requests. Please try again shortly." });
  }

  try {
    const decoded = getSessionFromReq(req);

    if (!decoded || typeof decoded.id !== "string" || !decoded.id) {
      return res.status(200).json({ loggedIn: false });
    }

    const safeAvatar = sanitizeAvatarUrl(decoded.avatar);
    const safeEmail = typeof decoded.email === "string" ? decoded.email : "";
    const safeName = decoded.name || (safeEmail ? safeEmail.split("@")[0] : "User");

    // Sliding session renewal so active users stay signed in beyond 30 days
    const nowSeconds = Math.floor(Date.now() / 1000);
    if (decoded.exp && decoded.exp - nowSeconds < SLIDING_RENEWAL_THRESHOLD_SECONDS) {
      const refreshedToken = signToken(
        {
          id: decoded.id,
          email: safeEmail,
          name: safeName,
          avatar: safeAvatar,
        },
        "30d",
        req
      );
      res.setHeader("Set-Cookie", createSessionCookie(refreshedToken));
    }

    return res.status(200).json({
      loggedIn: true,
      user: {
        _id: decoded.id,
        id: decoded.id,
        email: safeEmail,
        name: safeName,
        avatar: safeAvatar,
      },
    });
  } catch (error) {
    console.error("Auth /me error:", error?.message || error);
    return res.status(500).json({ error: "Internal Server Error" });
  }
}
