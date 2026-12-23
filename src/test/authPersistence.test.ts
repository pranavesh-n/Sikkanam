import { describe, it, expect, vi, afterEach } from "vitest";
import * as auth from "../../api/_utils/auth.js";
import meHandler from "../../api/auth/me.js";
import loginHandler from "../../api/auth/login.js";
import callbackHandler from "../../api/auth/callback.js";
import googleHandler from "../../api/auth/google.js";
import firebaseTokenHandler from "../../api/auth/firebase-token.js";

function createMockRes() {
  return {
    statusCode: 200,
    headers: {} as Record<string, unknown>,
    body: undefined as unknown,
    redirectUrl: undefined as string | undefined,
    setHeader(key: string, value: unknown) {
      this.headers[key] = value;
      return this;
    },
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(data: unknown) {
      this.body = data;
      return this;
    },
    redirect(codeOrUrl: number | string, maybeUrl?: string) {
      if (typeof codeOrUrl === "number") {
        this.statusCode = codeOrUrl;
        this.redirectUrl = maybeUrl;
      } else {
        this.statusCode = 307;
        this.redirectUrl = codeOrUrl;
      }
      return this;
    },
    end() {
      return this;
    },
  };
}

describe("Auth Session Persistence", () => {
  it("keeps session valid across browser minor/major version updates while blocking different devices", () => {
    const loginReq = {
      headers: {
        "user-agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.85 Safari/537.36",
        "accept-language": "en-US,en;q=0.9",
      },
    };
    const token = auth.signToken({ id: "u1", email: "user@example.com" }, "30d", loginReq);

    const updatedBrowserReq = {
      headers: {
        "user-agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.6834.110 Safari/537.36",
        "accept-language": "en-GB",
      },
    };
    const decoded = auth.verifyToken(token, updatedBrowserReq);
    expect(decoded).toBeTruthy();
    expect(decoded.id).toBe("u1");

    const hijackerReq = {
      headers: {
        "user-agent": "curl/8.4.0",
        "accept-language": "en-US",
      },
    };
    expect(auth.verifyToken(token, hijackerReq)).toBeNull();
  });

  it("renews session cookie in /api/auth/me when token has < 29 days left", async () => {
    const headers = {
      host: "sikkanam.vercel.app",
      "user-agent": "Mozilla/5.0 Chrome/131.0.0.0",
      "accept-language": "en-US",
    };
    const olderToken = auth.signToken({ id: "u1", email: "user@example.com" }, "10d", { headers });
    const req = {
      method: "GET",
      headers: {
        ...headers,
        cookie: `token=${olderToken}`,
      },
    };
    const res = createMockRes();

    await meHandler(req, res);
    expect(res.statusCode).toBe(200);
    expect((res.body as { loggedIn: boolean }).loggedIn).toBe(true);
    expect(typeof res.headers["Set-Cookie"]).toBe("string");
    expect(String(res.headers["Set-Cookie"])).toContain("token=");
  });

  it("rejects unverified email or mismatched audience in /api/auth/login and ignores body spoofing", async () => {
    const prevProj = process.env.VITE_FIREBASE_PROJECT_ID;
    process.env.VITE_FIREBASE_PROJECT_ID = "sikkanam-prod";

    try {
      vi.spyOn(globalThis, "fetch").mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          sub: "attacker-uid",
          email: "victim@example.com",
          email_verified: false,
          aud: "sikkanam-prod",
        }),
      } as Response);

      const resUnverified = createMockRes();
      await loginHandler(
        {
          method: "POST",
          headers: { host: "sikkanam.vercel.app", origin: "https://sikkanam.vercel.app" },
          body: { idToken: "fake.jwt.token", uid: "victim-uid", email: "victim@example.com" },
        },
        resUnverified
      );
      expect(resUnverified.statusCode).toBe(401);

      vi.spyOn(globalThis, "fetch").mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          sub: "attacker-uid",
          email: "attacker@example.com",
          email_verified: true,
          aud: "some-other-app-client-id",
        }),
      } as Response);

      const resWrongAud = createMockRes();
      await loginHandler(
        {
          method: "POST",
          headers: { host: "sikkanam.vercel.app", origin: "https://sikkanam.vercel.app" },
          body: { idToken: "fake.jwt.token", uid: "victim-uid", email: "victim@example.com" },
        },
        resWrongAud
      );
      expect(resWrongAud.statusCode).toBe(401);
    } finally {
      vi.restoreAllMocks();
      if (prevProj === undefined) delete process.env.VITE_FIREBASE_PROJECT_ID;
      else process.env.VITE_FIREBASE_PROJECT_ID = prevProj;
    }
  });

  it("upgrades http:// GOOGLE_OAUTH_REDIRECT_URI to https:// for non-localhost hosts", () => {
    const prev = process.env.GOOGLE_OAUTH_REDIRECT_URI;
    try {
      process.env.GOOGLE_OAUTH_REDIRECT_URI = "http://sikkanam.vercel.app/api/auth/callback";
      expect(auth.getValidatedOAuthRedirectUri({ headers: { host: "sikkanam.vercel.app" } })).toBe(
        "https://sikkanam.vercel.app/api/auth/callback"
      );

      process.env.GOOGLE_OAUTH_REDIRECT_URI = "http://localhost:3000/api/auth/callback";
      expect(auth.getValidatedOAuthRedirectUri({ headers: { host: "localhost:3000" } })).toBe(
        "http://localhost:3000/api/auth/callback"
      );
    } finally {
      if (prev === undefined) delete process.env.GOOGLE_OAUTH_REDIRECT_URI;
      else process.env.GOOGLE_OAUTH_REDIRECT_URI = prev;
    }
  });

  it("redirects gracefully from /api/auth/callback on cancel or invalid state", async () => {
    const cancelledRes = createMockRes();
    await callbackHandler(
      {
        method: "GET",
        headers: { host: "sikkanam.vercel.app" },
        query: { error: "access_denied" },
      },
      cancelledRes
    );
    expect(cancelledRes.redirectUrl).toBe("/profile?auth_error=cancelled");
    expect((cancelledRes.headers["Set-Cookie"] as string[]).some((c) => c.startsWith("oauth_state=;"))).toBe(true);
    expect((cancelledRes.headers["Set-Cookie"] as string[]).some((c) => c.startsWith("oauth_verifier=;"))).toBe(true);

    const invalidStateRes = createMockRes();
    await callbackHandler(
      {
        method: "GET",
        headers: { host: "sikkanam.vercel.app", cookie: "oauth_state=expected; oauth_verifier=" + "a".repeat(43) },
        query: { code: "abc", state: "wrong" },
      },
      invalidStateRes
    );
    expect(invalidStateRes.redirectUrl).toBe("/profile?auth_error=invalid_state");
    expect((invalidStateRes.headers["Set-Cookie"] as string[]).some((c) => c.startsWith("oauth_state=;"))).toBe(true);

    const missingVerifierRes = createMockRes();
    await callbackHandler(
      {
        method: "GET",
        headers: { host: "sikkanam.vercel.app", cookie: "oauth_state=expected" },
        query: { code: "abc", state: "expected" },
      },
      missingVerifierRes
    );
    expect(missingVerifierRes.redirectUrl).toBe("/profile?auth_error=invalid_state");
  });

  it("issues a session cookie and redirects to /profile?auth=success from /api/auth/callback without a users table", async () => {
    const prevId = process.env.GOOGLE_CLIENT_ID;
    const prevSecret = process.env.GOOGLE_CLIENT_SECRET;
    process.env.GOOGLE_CLIENT_ID = "test-client-id";
    process.env.GOOGLE_CLIENT_SECRET = "test-client-secret";

    try {
      vi.spyOn(globalThis, "fetch")
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({ access_token: "test-access-token" }),
        } as Response)
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({
            id: "1234567890",
            email: "traveller@example.com",
            verified_email: true,
            name: "Traveller",
            picture: "https://lh3.googleusercontent.com/a/avatar",
          }),
        } as Response);

      const res = createMockRes();
      await callbackHandler(
        {
          method: "GET",
          headers: {
            host: "sikkanam.vercel.app",
            cookie: "oauth_state=validstate; oauth_verifier=" + "v".repeat(43),
            "user-agent": "Mozilla/5.0 Chrome/132.0.0.0",
            "accept-language": "en-US",
          },
          query: { code: "valid-code", state: "validstate" },
        },
        res
      );

      expect(res.redirectUrl).toBe("/profile?auth=success");
      const setCookies = res.headers["Set-Cookie"] as string[];
      expect(Array.isArray(setCookies)).toBe(true);
      expect(setCookies.some((c) => c.startsWith("token="))).toBe(true);
      expect(setCookies.some((c) => c.startsWith("oauth_verifier=;"))).toBe(true);
      const tokenBody = String((vi.mocked(globalThis.fetch).mock.calls[0]?.[1] as RequestInit)?.body || "");
      expect(tokenBody).toContain("code_verifier=" + "v".repeat(43));
    } finally {
      vi.restoreAllMocks();
      if (prevId === undefined) delete process.env.GOOGLE_CLIENT_ID;
      else process.env.GOOGLE_CLIENT_ID = prevId;
      if (prevSecret === undefined) delete process.env.GOOGLE_CLIENT_SECRET;
      else process.env.GOOGLE_CLIENT_SECRET = prevSecret;
    }
  });

  it("initiates PKCE S256 OAuth in /api/auth/google with HttpOnly state and verifier cookies", async () => {
    const prevId = process.env.GOOGLE_CLIENT_ID;
    process.env.GOOGLE_CLIENT_ID = "test-client-id";
    try {
      const res = createMockRes();
      await googleHandler(
        {
          method: "GET",
          headers: { host: "sikkanam.vercel.app" },
        },
        res
      );
      expect(res.statusCode).toBe(302);
      expect(res.redirectUrl).toContain("accounts.google.com/o/oauth2/v2/auth");
      expect(res.redirectUrl).toContain("code_challenge_method=S256");
      expect(res.redirectUrl).toContain("code_challenge=");
      expect(res.redirectUrl).toContain("prompt=select_account");
      const setCookies = res.headers["Set-Cookie"] as string[];
      expect(Array.isArray(setCookies)).toBe(true);
      expect(setCookies.some((c) => c.startsWith("oauth_state=") && c.includes("HttpOnly"))).toBe(true);
      expect(setCookies.some((c) => c.startsWith("oauth_verifier=") && c.includes("HttpOnly"))).toBe(true);
    } finally {
      if (prevId === undefined) delete process.env.GOOGLE_CLIENT_ID;
      else process.env.GOOGLE_CLIENT_ID = prevId;
    }
  });

  it("protects /api/auth/firebase-token and fails gracefully when Firebase Admin env vars are missing", async () => {
    const postRes = createMockRes();
    await firebaseTokenHandler({ method: "POST", headers: { host: "sikkanam.vercel.app" } }, postRes);
    expect(postRes.statusCode).toBe(405);

    const unauthRes = createMockRes();
    await firebaseTokenHandler({ method: "GET", headers: { host: "sikkanam.vercel.app" } }, unauthRes);
    expect(unauthRes.statusCode).toBe(401);

    const prevEmail = process.env.FIREBASE_CLIENT_EMAIL;
    const prevKey = process.env.FIREBASE_PRIVATE_KEY;
    delete process.env.FIREBASE_CLIENT_EMAIL;
    delete process.env.FIREBASE_PRIVATE_KEY;
    try {
      const headers = {
        host: "sikkanam.vercel.app",
        "user-agent": "Mozilla/5.0 Chrome/132.0.0.0",
        "accept-language": "en-US",
      };
      const token = auth.signToken(
        { id: "u1", email: "user@example.com", name: "User" },
        "30d",
        { headers }
      );
      const res = createMockRes();
      await firebaseTokenHandler(
        { method: "GET", headers: { ...headers, cookie: `token=${token}` } },
        res
      );
      expect(res.statusCode).toBe(503);
    } finally {
      if (prevEmail !== undefined) process.env.FIREBASE_CLIENT_EMAIL = prevEmail;
      if (prevKey !== undefined) process.env.FIREBASE_PRIVATE_KEY = prevKey;
    }
  });
});
