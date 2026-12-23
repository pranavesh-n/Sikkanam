import { describe, it, expect, vi, afterEach } from "vitest";
import * as auth from "../../api/_utils/auth.js";
import meHandler from "../../api/auth/me.js";
import loginHandler from "../../api/auth/login.js";

function createMockRes() {
  return {
    statusCode: 200,
    headers: {} as Record<string, unknown>,
    body: undefined as unknown,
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
});
