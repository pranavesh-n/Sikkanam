import { URLSearchParams } from "url";
import crypto from "crypto";
import { serialize } from "cookie";
import { checkRateLimit, getValidatedOAuthRedirectUri } from "../_utils/auth.js";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store, private");

  if (req.method !== "GET") {
    res.setHeader("Allow", ["GET"]);
    return res.status(405).end(`Method ${req.method} Not Allowed`);
  }

  if (!checkRateLimit(req, "auth_google", 20, 60 * 1000)) {
    return res.status(429).json({ error: "Too many authentication attempts. Please try again shortly." });
  }

  try {
    const redirectUri = getValidatedOAuthRedirectUri(req);
    if (!redirectUri) {
      return res.status(400).json({ error: "Invalid request host for OAuth redirect." });
    }

    if (!process.env.GOOGLE_CLIENT_ID) {
      return res.status(500).json({ error: "GOOGLE_CLIENT_ID is not configured in environment variables." });
    }

    const rootUrl = "https://accounts.google.com/o/oauth2/v2/auth";
    const state = crypto.randomBytes(16).toString("hex");
    const isSecure =
      process.env.NODE_ENV === "production" ||
      process.env.VERCEL_ENV === "production" ||
      process.env.VERCEL_ENV === "preview";

    const options = {
      redirect_uri: redirectUri,
      client_id: process.env.GOOGLE_CLIENT_ID,
      access_type: "offline",
      response_type: "code",
      prompt: "select_account",
      state,
      scope: [
        "https://www.googleapis.com/auth/userinfo.profile",
        "https://www.googleapis.com/auth/userinfo.email"
      ].join(" ")
    };

    res.setHeader(
      "Set-Cookie",
      serialize("oauth_state", state, {
        httpOnly: true,
        secure: isSecure,
        sameSite: "lax",
        maxAge: 60 * 10,
        path: "/",
      })
    );

    const qs = new URLSearchParams(options).toString();
    return res.redirect(`${rootUrl}?${qs}`);
  } catch (error) {
    console.error("OAuth Init Error:", error?.message || error);
    return res.status(500).json({ error: "Internal Server Error" });
  }
}
