import crypto from "crypto";
import { parse, serialize } from "cookie";
import { signToken, createSessionCookie, sanitizeAvatarUrl, checkRateLimit, getValidatedOAuthRedirectUri } from "../_utils/auth.js";
import { resolveOrSyncFirebaseUser } from "../_utils/firebaseAdmin.js";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store, private");

  if (req.method !== "GET") {
    res.setHeader("Allow", ["GET"]);
    return res.status(405).end(`Method ${req.method} Not Allowed`);
  }

  if (!checkRateLimit(req, "auth_callback", 20, 60 * 1000)) {
    return res.status(429).json({ error: "Too many authentication attempts. Please try again shortly." });
  }

  const isSecure =
    process.env.NODE_ENV === "production" ||
    process.env.VERCEL_ENV === "production" ||
    process.env.VERCEL_ENV === "preview";

  const clearOAuthCookies = [
    serialize("oauth_state", "", {
      httpOnly: true,
      secure: isSecure,
      sameSite: "lax",
      expires: new Date(0),
      path: "/",
    }),
    serialize("oauth_verifier", "", {
      httpOnly: true,
      secure: isSecure,
      sameSite: "lax",
      expires: new Date(0),
      path: "/",
    }),
  ];

  const cookies = parse(req.headers?.cookie || "");
  const expectedState = cookies.oauth_state;
  const codeVerifier = cookies.oauth_verifier;
  const { code, state, error: oauthError } = req.query || {};

  if (typeof oauthError === "string" && oauthError.trim()) {
    console.warn("OAuth provider returned error:", oauthError);
    res.setHeader("Set-Cookie", clearOAuthCookies);
    return res.redirect("/profile?auth_error=cancelled");
  }

  const stateValid =
    typeof state === "string" &&
    typeof expectedState === "string" &&
    state.length > 0 &&
    state.length === expectedState.length &&
    crypto.timingSafeEqual(Buffer.from(state), Buffer.from(expectedState));

  const verifierValid = typeof codeVerifier === "string" && codeVerifier.length >= 43 && codeVerifier.length <= 128;

  if (!stateValid || !verifierValid) {
    res.setHeader("Set-Cookie", clearOAuthCookies);
    return res.redirect("/profile?auth_error=invalid_state");
  }

  if (typeof code !== "string" || !code.trim() || code.length > 2048) {
    res.setHeader("Set-Cookie", clearOAuthCookies);
    return res.redirect("/profile?auth_error=missing_code");
  }

  if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET) {
    console.error("OAuth Callback Error: missing GOOGLE_CLIENT_ID or GOOGLE_CLIENT_SECRET.");
    res.setHeader("Set-Cookie", clearOAuthCookies);
    return res.redirect("/profile?auth_error=not_configured");
  }

  const redirectUri = getValidatedOAuthRedirectUri(req);
  if (!redirectUri) {
    res.setHeader("Set-Cookie", clearOAuthCookies);
    return res.redirect("/profile?auth_error=invalid_host");
  }

  try {
    // 1. Exchange authorization code + PKCE verifier for access token
    const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        code: code.trim(),
        code_verifier: codeVerifier,
        client_id: process.env.GOOGLE_CLIENT_ID,
        client_secret: process.env.GOOGLE_CLIENT_SECRET,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
      }).toString(),
      signal: AbortSignal.timeout(6000),
    });

    const tokenData = await tokenResponse.json();

    if (!tokenResponse.ok || tokenData.error || !tokenData.access_token) {
      console.warn("OAuth token exchange error:", tokenData.error || tokenResponse.status);
      res.setHeader("Set-Cookie", clearOAuthCookies);
      return res.redirect("/profile?auth_error=token_exchange");
    }

    const { access_token } = tokenData;

    // 2. Fetch user details from Google UserInfo API using Authorization header (never query string)
    const userResponse = await fetch(
      "https://www.googleapis.com/oauth2/v1/userinfo?alt=json",
      {
        headers: { Authorization: `Bearer ${access_token}` },
        signal: AbortSignal.timeout(6000),
      }
    );
    const userData = await userResponse.json();

    if (!userResponse.ok || userData.error || !userData.email || userData.verified_email !== true) {
      console.warn("OAuth userinfo error or unverified email:", userData.error?.message || userData.error || userResponse.status);
      res.setHeader("Set-Cookie", clearOAuthCookies);
      return res.redirect("/profile?auth_error=unverified_email");
    }

    const email = userData.email.toLowerCase();
    const name = typeof userData.name === "string" ? userData.name.trim().slice(0, 100) : email.split("@")[0];
    const picture = sanitizeAvatarUrl(userData.picture);
    const id = String(userData.id || userData.sub || email);

    // 3. Best-effort sync to Firebase Auth + Firestore users collection (never blocks OAuth login)
    try {
      await resolveOrSyncFirebaseUser({ id, email, name, avatar: picture });
    } catch (syncErr) {
      console.warn("OAuth Firebase user sync skipped:", syncErr?.message || syncErr);
    }

    // 4. Create anti-hijacking JWT bound to client device from Google's verified identity
    const token = signToken({ id, email, name, avatar: picture }, "30d", req);

    // 5. Serialize JWT token into a secure HttpOnly cookie and clear OAuth state/verifier cookies
    const cookie = createSessionCookie(token);

    res.setHeader("Set-Cookie", [...clearOAuthCookies, cookie]);

    // 6. Redirect client back to frontend /profile route
    return res.redirect("/profile?auth=success");
  } catch (error) {
    console.error("OAuth Callback Error:", error?.message || error);
    res.setHeader("Set-Cookie", clearOAuthCookies);
    return res.redirect("/profile?auth_error=server_error");
  }
}
