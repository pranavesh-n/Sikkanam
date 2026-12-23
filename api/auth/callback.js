import crypto from "crypto";
import { parse, serialize } from "cookie";
import { supabase } from "../_utils/db.js";
import { signToken, createSessionCookie, sanitizeAvatarUrl, checkRateLimit, getValidatedOAuthRedirectUri } from "../_utils/auth.js";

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

  const clearStateCookie = serialize("oauth_state", "", {
    httpOnly: true,
    secure: isSecure,
    sameSite: "lax",
    expires: new Date(0),
    path: "/",
  });

  const cookies = parse(req.headers?.cookie || "");
  const expectedState = cookies.oauth_state;
  const { code, state, error: oauthError } = req.query || {};

  if (typeof oauthError === "string" && oauthError.trim()) {
    console.warn("OAuth provider returned error:", oauthError);
    res.setHeader("Set-Cookie", clearStateCookie);
    return res.redirect("/profile?auth_error=cancelled");
  }

  const stateValid =
    typeof state === "string" &&
    typeof expectedState === "string" &&
    state.length > 0 &&
    state.length === expectedState.length &&
    crypto.timingSafeEqual(Buffer.from(state), Buffer.from(expectedState));

  if (!stateValid) {
    res.setHeader("Set-Cookie", clearStateCookie);
    return res.redirect("/profile?auth_error=invalid_state");
  }

  if (typeof code !== "string" || !code.trim() || code.length > 2048) {
    res.setHeader("Set-Cookie", clearStateCookie);
    return res.redirect("/profile?auth_error=missing_code");
  }

  if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET || !supabase) {
    console.error("OAuth Callback Error: missing GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, or Supabase client.");
    res.setHeader("Set-Cookie", clearStateCookie);
    return res.redirect("/profile?auth_error=not_configured");
  }

  const redirectUri = getValidatedOAuthRedirectUri(req);
  if (!redirectUri) {
    res.setHeader("Set-Cookie", clearStateCookie);
    return res.redirect("/profile?auth_error=invalid_host");
  }

  try {
    // 1. Exchange authorization code for access token
    const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        code: code.trim(),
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
      res.setHeader("Set-Cookie", clearStateCookie);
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
      res.setHeader("Set-Cookie", clearStateCookie);
      return res.redirect("/profile?auth_error=unverified_email");
    }

    const email = userData.email.toLowerCase();
    const name = typeof userData.name === "string" ? userData.name.trim().slice(0, 100) : email.split("@")[0];
    const picture = sanitizeAvatarUrl(userData.picture);

    // 3. Database connection and User creation/update
    let { data: user, error: userError } = await supabase
      .from("users")
      .select("*")
      .eq("email", email)
      .maybeSingle();

    if (userError) {
      console.error("Supabase user lookup error:", userError);
      res.setHeader("Set-Cookie", clearStateCookie);
      return res.redirect("/profile?auth_error=db_error");
    }

    if (!user) {
      const { data: newUser, error: insertError } = await supabase
        .from("users")
        .insert([{ email, name, avatar: picture }])
        .select()
        .single();
      
      if (insertError) {
        console.error("Supabase user insert error:", insertError);
        res.setHeader("Set-Cookie", clearStateCookie);
        return res.redirect("/profile?auth_error=db_error");
      }
      user = newUser;
    } else {
      const { data: updatedUser, error: updateError } = await supabase
        .from("users")
        .update({ name, avatar: picture })
        .eq("email", email)
        .select()
        .single();

      if (updateError) {
        console.error("Supabase user update error:", updateError);
        res.setHeader("Set-Cookie", clearStateCookie);
        return res.redirect("/profile?auth_error=db_error");
      }
      user = updatedUser;
    }

    // 4. Create anti-hijacking JWT bound to client device (coerce id to string for /api/auth/me)
    const token = signToken(
      { id: String(user.id), email: user.email, name: user.name, avatar: user.avatar },
      "30d",
      req
    );

    // 5. Serialize JWT token into a secure HttpOnly cookie and clear OAuth state cookie
    const cookie = createSessionCookie(token);

    res.setHeader("Set-Cookie", [clearStateCookie, cookie]);

    // 6. Redirect client back to frontend /profile route
    return res.redirect("/profile?auth=success");
  } catch (error) {
    console.error("OAuth Callback Error:", error?.message || error);
    res.setHeader("Set-Cookie", clearStateCookie);
    return res.redirect("/profile?auth_error=server_error");
  }
}
