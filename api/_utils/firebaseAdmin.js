import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { getEnv } from "./config.js";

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

export function getFirebaseAdmin() {
  const config = getFirebaseAdminConfig();
  if (!config) return null;

  try {
    const app =
      getApps().length > 0
        ? getApps()[0]
        : initializeApp({
            credential: cert({
              projectId: config.projectId,
              clientEmail: config.clientEmail,
              privateKey: config.privateKey,
            }),
            projectId: config.projectId,
          });

    return {
      auth: getAuth(app),
      db: getFirestore(app),
    };
  } catch (err) {
    console.warn("Firebase Admin initialization error:", err?.message || err);
    return null;
  }
}

/**
 * Ensures the verified Google user exists in Firebase Auth and Firestore `users/{uid}`.
 * Resolves by email first so users who previously signed in via localhost popup never get duplicated.
 * Returns the Firebase UID, or null if Firebase Admin is not configured.
 */
export async function resolveOrSyncFirebaseUser({ id, email, name, avatar }) {
  const admin = getFirebaseAdmin();
  if (!admin) return null;

  const normalizedEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
  if (!normalizedEmail) return null;

  const safeName =
    typeof name === "string" && name.trim()
      ? name.trim().slice(0, 100)
      : normalizedEmail.split("@")[0];
  const safeAvatar =
    typeof avatar === "string" && avatar.startsWith("https://") ? avatar.slice(0, 500) : undefined;
  const preferredUid =
    typeof id === "string" && id.trim() && id.trim().length <= 128 ? id.trim() : undefined;

  let userRecord = null;
  let isNewUser = false;

  try {
    userRecord = await admin.auth.getUserByEmail(normalizedEmail);
  } catch (err) {
    if (err?.code !== "auth/user-not-found") throw err;
  }

  if (!userRecord) {
    isNewUser = true;
    try {
      userRecord = await admin.auth.createUser({
        ...(preferredUid ? { uid: preferredUid } : {}),
        email: normalizedEmail,
        emailVerified: true,
        displayName: safeName,
        ...(safeAvatar ? { photoURL: safeAvatar } : {}),
      });
    } catch (err) {
      if (err?.code === "auth/uid-already-exists") {
        userRecord = await admin.auth.createUser({
          email: normalizedEmail,
          emailVerified: true,
          displayName: safeName,
          ...(safeAvatar ? { photoURL: safeAvatar } : {}),
        });
      } else {
        throw err;
      }
    }
  } else {
    const updates = {};
    if (!userRecord.emailVerified) updates.emailVerified = true;
    if (safeName && userRecord.displayName !== safeName) updates.displayName = safeName;
    if (safeAvatar && userRecord.photoURL !== safeAvatar) updates.photoURL = safeAvatar;
    if (Object.keys(updates).length > 0) {
      userRecord = await admin.auth.updateUser(userRecord.uid, updates);
    }
  }

  const userDocRef = admin.db.collection("users").doc(userRecord.uid);
  const profileData = {
    uid: userRecord.uid,
    email: normalizedEmail,
    name: safeName,
    avatar: safeAvatar || "",
    provider: "google_oauth",
    lastLoginAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  };

  if (isNewUser) {
    profileData.createdAt = FieldValue.serverTimestamp();
  }

  await userDocRef.set(profileData, { merge: true });
  return userRecord.uid;
}
