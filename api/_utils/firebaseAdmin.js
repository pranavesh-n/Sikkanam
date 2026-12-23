import jwt from "jsonwebtoken";
import { getEnv } from "./config.js";

const TOKEN_URI = "https://oauth2.googleapis.com/token";
const CUSTOM_TOKEN_AUD =
  "https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit";
const ADMIN_SCOPES = [
  "https://www.googleapis.com/auth/identitytoolkit",
  "https://www.googleapis.com/auth/datastore",
].join(" ");

// In-memory service account access token cache (per serverless instance)
let cachedAccessToken = null;
let cachedAccessTokenExp = 0;

function normalizePrivateKey(rawKey) {
  if (typeof rawKey !== "string") return "";
  return rawKey.trim().replace(/^['"]|['"]$/g, "").replace(/\\n/g, "\n");
}

function getFirebaseAdminConfig() {
  const projectId =
    getEnv("FIREBASE_PROJECT_ID", "") || getEnv("VITE_FIREBASE_PROJECT_ID", "");
  const clientEmail = getEnv("FIREBASE_CLIENT_EMAIL", "");
  const privateKey = normalizePrivateKey(getEnv("FIREBASE_PRIVATE_KEY", ""));

  if (!projectId || !clientEmail || !privateKey) {
    return null;
  }

  return { projectId, clientEmail, privateKey };
}

export function isFirebaseAdminConfigured() {
  return getFirebaseAdminConfig() !== null;
}

/**
 * Exchanges a service-account RS256 JWT for a Google OAuth2 access token.
 * Zero dependency on `firebase-admin` / `@grpc/grpc-js` (prevents Vercel FUNCTION_INVOCATION_FAILED).
 */
async function getServiceAccessToken(config) {
  const nowSec = Math.floor(Date.now() / 1000);
  if (cachedAccessToken && cachedAccessTokenExp > nowSec + 60) {
    return cachedAccessToken;
  }

  const assertion = jwt.sign(
    {
      iss: config.clientEmail,
      sub: config.clientEmail,
      scope: ADMIN_SCOPES,
      aud: TOKEN_URI,
      iat: nowSec,
      exp: nowSec + 3600,
    },
    config.privateKey,
    { algorithm: "RS256" }
  );

  const res = await fetch(TOKEN_URI, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }).toString(),
    signal: AbortSignal.timeout(6000),
  });

  const data = await res.json();
  if (!res.ok || !data.access_token) {
    throw new Error(data.error_description || data.error || `OAuth2 token error (${res.status})`);
  }

  cachedAccessToken = data.access_token;
  cachedAccessTokenExp = nowSec + (Number(data.expires_in) || 3600);
  return cachedAccessToken;
}

/**
 * Creates a Firebase Custom Token (standard RS256 JWT signed by the service account).
 */
export function createFirebaseCustomToken(uid) {
  const config = getFirebaseAdminConfig();
  if (!config) return null;

  const nowSec = Math.floor(Date.now() / 1000);
  return jwt.sign(
    {
      iss: config.clientEmail,
      sub: config.clientEmail,
      aud: CUSTOM_TOKEN_AUD,
      uid: String(uid),
      iat: nowSec,
      exp: nowSec + 3600,
    },
    config.privateKey,
    { algorithm: "RS256" }
  );
}

/**
 * Ensures the verified Google user exists in Firebase Auth and Firestore `users/{uid}`.
 * Uses Firebase REST APIs directly so it runs cleanly on Vercel serverless without native/gRPC deps.
 * Resolves by email first so users who previously signed in via localhost popup never get duplicated.
 * Returns the Firebase UID, or null if Firebase Admin env vars are missing.
 */
export async function resolveOrSyncFirebaseUser({ id, email, name, avatar }) {
  const config = getFirebaseAdminConfig();
  if (!config) return null;

  const normalizedEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
  if (!normalizedEmail) return null;

  const safeName =
    typeof name === "string" && name.trim()
      ? name.trim().slice(0, 100)
      : normalizedEmail.split("@")[0];
  const safeAvatar =
    typeof avatar === "string" && avatar.startsWith("https://") ? avatar.slice(0, 500) : "";
  const preferredUid =
    typeof id === "string" && id.trim() && id.trim().length <= 128 ? id.trim() : undefined;

  const accessToken = await getServiceAccessToken(config);
  const authHeaders = {
    Authorization: `Bearer ${accessToken}`,
    "Content-Type": "application/json",
  };
  const baseAuthUrl = `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(config.projectId)}`;

  // 1. Lookup existing Firebase Auth user by email
  let existingUser = null;
  const lookupRes = await fetch(`${baseAuthUrl}/accounts:lookup`, {
    method: "POST",
    headers: authHeaders,
    body: JSON.stringify({ email: [normalizedEmail] }),
    signal: AbortSignal.timeout(6000),
  });
  const lookupData = await lookupRes.json();
  if (!lookupRes.ok) {
    throw new Error(lookupData?.error?.message || `Firebase lookup failed (${lookupRes.status})`);
  }
  if (Array.isArray(lookupData.users) && lookupData.users.length > 0) {
    existingUser = lookupData.users[0];
  }

  let firebaseUid = existingUser?.localId || "";
  let isNewUser = false;

  // 2. Create or update user in Firebase Auth
  if (!existingUser) {
    isNewUser = true;
    const createPayload = {
      ...(preferredUid ? { localId: preferredUid } : {}),
      email: normalizedEmail,
      emailVerified: true,
      displayName: safeName,
      ...(safeAvatar ? { photoUrl: safeAvatar } : {}),
    };

    let createRes = await fetch(`${baseAuthUrl}/accounts`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify(createPayload),
      signal: AbortSignal.timeout(6000),
    });
    let createData = await createRes.json();

    if (!createRes.ok && String(createData?.error?.message || "").includes("DUPLICATE_LOCAL_ID")) {
      delete createPayload.localId;
      createRes = await fetch(`${baseAuthUrl}/accounts`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify(createPayload),
        signal: AbortSignal.timeout(6000),
      });
      createData = await createRes.json();
    }

    if (!createRes.ok || !createData.localId) {
      throw new Error(createData?.error?.message || `Firebase createUser failed (${createRes.status})`);
    }
    firebaseUid = createData.localId;
  } else {
    const needsUpdate =
      !existingUser.emailVerified ||
      (safeName && existingUser.displayName !== safeName) ||
      (safeAvatar && existingUser.photoUrl !== safeAvatar);

    if (needsUpdate) {
      const updateRes = await fetch(`${baseAuthUrl}/accounts:update`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          localId: firebaseUid,
          emailVerified: true,
          ...(safeName ? { displayName: safeName } : {}),
          ...(safeAvatar ? { photoUrl: safeAvatar } : {}),
        }),
        signal: AbortSignal.timeout(6000),
      });
      if (!updateRes.ok) {
        const updateData = await updateRes.json().catch(() => ({}));
        console.warn("Firebase updateUser skipped:", updateData?.error?.message || updateRes.status);
      }
    }
  }

  // 3. Upsert user profile in Firestore `users/{uid}` (best-effort merge via updateMask)
  const isoNow = new Date().toISOString();
  const fields = {
    uid: { stringValue: firebaseUid },
    email: { stringValue: normalizedEmail },
    name: { stringValue: safeName },
    avatar: { stringValue: safeAvatar },
    provider: { stringValue: "google_oauth" },
    lastLoginAt: { timestampValue: isoNow },
    updatedAt: { timestampValue: isoNow },
    ...(isNewUser ? { createdAt: { timestampValue: isoNow } } : {}),
  };
  const maskParams = Object.keys(fields)
    .map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`)
    .join("&");

  const firestoreUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(config.projectId)}/databases/(default)/documents/users/${encodeURIComponent(firebaseUid)}?${maskParams}`;
  const fsRes = await fetch(firestoreUrl, {
    method: "PATCH",
    headers: authHeaders,
    body: JSON.stringify({ fields }),
    signal: AbortSignal.timeout(6000),
  });
  if (!fsRes.ok) {
    const fsErr = await fsRes.json().catch(() => ({}));
    console.warn("Firestore users upsert skipped:", fsErr?.error?.message || fsRes.status);
  }

  return firebaseUid;
}
