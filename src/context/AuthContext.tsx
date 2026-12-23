import React, { createContext, useContext, useState, useEffect, useRef } from "react";
import { auth, db, googleProvider } from "@/lib/firebase";
import { signInWithPopup, signInWithCustomToken, onAuthStateChanged } from "firebase/auth";
import { doc, onSnapshot, setDoc, serverTimestamp } from "firebase/firestore";
import { toast } from "sonner";
import { checkIsRunningStandalone } from "@/lib/pwa";

export interface UserType {
  _id: string;
  email: string;
  name: string;
  avatar?: string;
  createdAt?: string;
}

interface AuthContextType {
  user: UserType | null;
  loading: boolean;
  authReady: boolean;
  explicitLogin: boolean;
  error: string | null;
  refetch: () => Promise<void>;
  loginWithGoogle: () => Promise<boolean>;
  logout: () => Promise<boolean>;
}

const EXPLICIT_LOGIN_KEY = "sikkanam_explicit_login";
const SESSION_STARTED_KEY = "sikkanam_session_started_at";
const CACHED_USER_KEY = "sikkanam_cached_user";

const readCachedUser = (): UserType | null => {
  try {
    const raw = localStorage.getItem(CACHED_USER_KEY);
    return raw ? (JSON.parse(raw) as UserType) : null;
  } catch {
    return null;
  }
};

const writeCachedUser = (u: UserType | null) => {
  try {
    if (u) {
      localStorage.setItem(CACHED_USER_KEY, JSON.stringify(u));
    } else {
      localStorage.removeItem(CACHED_USER_KEY);
    }
  } catch { }
};

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [explicitLogin, setExplicitLogin] = useState<boolean>(() => {
    try {
      return (
        localStorage.getItem(EXPLICIT_LOGIN_KEY) === "true" ||
        sessionStorage.getItem(EXPLICIT_LOGIN_KEY) === "true"
      );
    } catch (e) {
      return false;
    }
  });
  const [user, setUser] = useState<UserType | null>(() => {
    try {
      const hasExplicit =
        localStorage.getItem(EXPLICIT_LOGIN_KEY) === "true" ||
        sessionStorage.getItem(EXPLICIT_LOGIN_KEY) === "true";
      return hasExplicit ? readCachedUser() : null;
    } catch {
      return null;
    }
  });
  const [loading, setLoading] = useState(true);
  const [authReady, setAuthReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const firebaseSyncInFlightRef = useRef(false);

  const syncFirebaseAuth = async (expectedEmail?: string) => {
    if (firebaseSyncInFlightRef.current) return;
    const normalizedExpected = expectedEmail?.trim().toLowerCase() || "";
    const currentEmail = auth.currentUser?.email?.trim().toLowerCase() || "";
    if (auth.currentUser && (!normalizedExpected || currentEmail === normalizedExpected)) {
      return;
    }

    firebaseSyncInFlightRef.current = true;
    try {
      const tokenRes = await fetch("/api/auth/firebase-token");
      if (!tokenRes.ok) return;
      const data = await tokenRes.json();
      if (typeof data?.customToken === "string" && data.customToken) {
        await signInWithCustomToken(auth, data.customToken);
      }
    } catch (err) {
      if (import.meta.env.DEV) {
        console.warn("Firebase custom token bridge skipped:", err);
      }
    } finally {
      firebaseSyncInFlightRef.current = false;
    }
  };

  const purgeStaleSession = async () => {
    try {
      localStorage.removeItem(EXPLICIT_LOGIN_KEY);
      sessionStorage.removeItem(EXPLICIT_LOGIN_KEY);
      localStorage.removeItem(SESSION_STARTED_KEY);
    } catch (e) { }
    writeCachedUser(null);
    setUser(null);
    setExplicitLogin(false);
    try {
      await fetch("/api/auth/logout", { method: "POST" }).catch(() => { });
    } catch (e) { }
    try {
      await auth.signOut();
    } catch (e) { }
  };

  const checkAuth = async () => {
    const isStandalone = checkIsRunningStandalone();
    const hasExplicitLogin =
      typeof window !== "undefined" &&
      (localStorage.getItem(EXPLICIT_LOGIN_KEY) === "true" ||
        sessionStorage.getItem(EXPLICIT_LOGIN_KEY) === "true");

    if (!isStandalone && !hasExplicitLogin) {
      writeCachedUser(null);
      setUser(null);
      setExplicitLogin(false);
      setLoading(false);
      setAuthReady(true);
      return;
    }

    try {
      const res = await fetch("/api/auth/me");
      if (res.ok) {
        const data = await res.json();
        if (data.loggedIn && data.user) {
          setUser(data.user);
          writeCachedUser(data.user);
          setExplicitLogin(true);
          try {
            sessionStorage.setItem(EXPLICIT_LOGIN_KEY, "true");
            localStorage.setItem(EXPLICIT_LOGIN_KEY, "true");
            if (!localStorage.getItem(SESSION_STARTED_KEY)) {
              localStorage.setItem(SESSION_STARTED_KEY, Date.now().toString());
            }
          } catch (e) { }
          void syncFirebaseAuth(data.user.email);
        } else {
          // Authoritative server response: session is no longer valid
          writeCachedUser(null);
          setUser(null);
          setExplicitLogin(false);
          try {
            localStorage.removeItem(EXPLICIT_LOGIN_KEY);
            sessionStorage.removeItem(EXPLICIT_LOGIN_KEY);
            localStorage.removeItem(SESSION_STARTED_KEY);
          } catch (e) { }
        }
      }
    } catch (err) {
      // Do not clear session on transient network/offline errors
      setError("Failed to check auth");
    } finally {
      setLoading(false);
      setAuthReady(true);
    }
  };

  const loginWithGoogle = async () => {
    setLoading(true);
    setError(null);
    const isLocalhost =
      typeof window !== "undefined" &&
      (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1");

    const startFirstPartyOAuth = () => {
      if (typeof window === "undefined") return false;
      toast.info("Redirecting to Google sign-in...", { id: "google-auth-redirect" });
      window.location.assign("/api/auth/google");
      return false;
    };

    try {
      // Production: always use first-party OAuth 2.0 + PKCE (immune to extensions, popups, mobile/PWA ITP)
      if (!isLocalhost) {
        return startFirstPartyOAuth();
      }

      const result = await signInWithPopup(auth, googleProvider);
      const firebaseUser = result.user;

      const lastSignInMs = firebaseUser.metadata?.lastSignInTime
        ? new Date(firebaseUser.metadata.lastSignInTime).getTime()
        : 0;
      const sessionTimestamp = Math.max(Date.now(), Number.isFinite(lastSignInMs) ? lastSignInMs : 0);

      try {
        sessionStorage.setItem(EXPLICIT_LOGIN_KEY, "true");
        localStorage.setItem(EXPLICIT_LOGIN_KEY, "true");
        localStorage.setItem(SESSION_STARTED_KEY, sessionTimestamp.toString());
        sessionStorage.removeItem("sikkanam_applock_unlocked_session");
      } catch (e) { }
      setExplicitLogin(true);

      const idToken = await firebaseUser.getIdToken();

      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          idToken,
          uid: firebaseUser.uid,
          email: firebaseUser.email,
          name: firebaseUser.displayName,
          avatar: firebaseUser.photoURL,
        }),
      }).catch((err) => {
        if (import.meta.env.DEV) {
          console.warn("Backend auth sync failed:", err);
        }
        return null;
      });

      if (res && !res.ok && import.meta.env.DEV) {
        console.warn("Backend auth sync returned status:", res.status);
      }

      const newUser: UserType = {
        _id: firebaseUser.uid,
        email: firebaseUser.email || "",
        name: firebaseUser.displayName || firebaseUser.email?.split("@")[0] || "",
        avatar: firebaseUser.photoURL || undefined,
      };

      setUser(newUser);
      writeCachedUser(newUser);

      window.dispatchEvent(new CustomEvent("sikkanam:user_login"));
      return true;
    } catch (err: any) {
      const code = err?.code || "";
      console.error("Google sign-in error:", err);
      const message =
        code === "auth/popup-closed-by-user"
          ? "Sign-in popup was closed before completing."
          : err?.message || "Sign in failed";
      setError(message);
      toast.error(message, { id: "google-auth-error" });
      return false;
    } finally {
      setLoading(false);
      setAuthReady(true);
    }
  };

  const logout = async () => {
    setLoading(true);
    try {
      try {
        sessionStorage.setItem("sikkanam_welcome_auth_dismissed", "true");
        localStorage.setItem("sikkanam_welcome_auth_dismissed", "true");
      } catch (e) {}

      // Multi-device Cloud Logout Sync to Firestore usersettings across UID and Gmail keys
      const keys: string[] = [];
      const uid = auth.currentUser?.uid || user?._id;
      if (uid) keys.push(String(uid).replace(/[.#$/[\]]/g, "_"));
      const email = auth.currentUser?.email || user?.email;
      if (email) {
        const emailKey = String(email).replace(/[.#$/[\]]/g, "_");
        if (!keys.includes(emailKey)) keys.push(emailKey);
      }

      for (const key of keys) {
        setDoc(
          doc(db, "usersettings", key),
          {
            lastLogoutAt: new Date().toISOString(),
            lastLogoutServerAt: serverTimestamp(),
            sessionVersion: Date.now(),
            updatedAt: new Date().toISOString(),
          },
          { merge: true }
        ).catch((e) => console.warn("Firestore logout sync write error:", e));
      }

      // Broadcast local logout event
      window.dispatchEvent(new CustomEvent("sikkanam:user_logout"));

      await purgeStaleSession();
      return true;
    } catch (err) {
      console.error("Logout failed", err);
    } finally {
      setLoading(false);
      setAuthReady(true);
    }
    return false;
  };

  // Real-time Multi-Device Cloud Logout Sync via Firestore usersettings
  useEffect(() => {
    if (!authReady || !user || !explicitLogin || !auth.currentUser) return;
    const keys: string[] = [];
    const uid = auth.currentUser?.uid || user._id;
    if (uid) keys.push(String(uid).replace(/[.#$/[\]]/g, "_"));
    const email = auth.currentUser?.email || user.email;
    if (email) {
      const emailKey = String(email).replace(/[.#$/[\]]/g, "_");
      if (!keys.includes(emailKey)) keys.push(emailKey);
    }
    if (keys.length === 0) return;

    const unsubs = keys.map((key) =>
      onSnapshot(
        doc(db, "usersettings", key),
        (docSnap) => {
          if (docSnap.exists() && !docSnap.metadata.hasPendingWrites) {
            const data = docSnap.data();
            const serverLogoutMs = data.lastLogoutServerAt?.toMillis?.();
            const isoLogoutMs = data.lastLogoutAt ? new Date(data.lastLogoutAt).getTime() : 0;
            const logoutTime = Number.isFinite(serverLogoutMs) ? serverLogoutMs : isoLogoutMs;
            if (logoutTime) {
              const sessionStartedStr = localStorage.getItem(SESSION_STARTED_KEY);
              const sessionStarted = sessionStartedStr ? parseInt(sessionStartedStr, 10) : 0;
              // Purge only if remote logout genuinely occurred after this device's session started
              if (sessionStarted && logoutTime > sessionStarted + 5000) {
                purgeStaleSession();
              }
            }
          }
        },
        (err) => {
          if (err?.code !== "permission-denied") {
            console.warn("Firestore multi-device logout sync error:", err);
          }
        }
      )
    );

    return () => unsubs.forEach((unsub) => unsub());
  }, [authReady, user, explicitLogin]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      const isStandalone = checkIsRunningStandalone();
      const hasExplicitLogin =
        localStorage.getItem(EXPLICIT_LOGIN_KEY) === "true" ||
        sessionStorage.getItem(EXPLICIT_LOGIN_KEY) === "true";

      if (firebaseUser) {
        const cachedUser = readCachedUser();
        const alreadySyncedSameUser =
          hasExplicitLogin &&
          Boolean(cachedUser?.email) &&
          cachedUser?.email?.toLowerCase() === firebaseUser.email?.toLowerCase();

        if (!alreadySyncedSameUser) {
          try {
            const idToken = await firebaseUser.getIdToken();

            // Automatically sync & renew backend session cookie before exposing user to pages
            await fetch("/api/auth/login", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                idToken,
                uid: firebaseUser.uid,
                email: firebaseUser.email,
                name: firebaseUser.displayName,
                avatar: firebaseUser.photoURL,
              }),
            }).catch(() => { });
          } catch (e) { }
        }

        const userData: UserType = {
          _id: firebaseUser.uid,
          email: firebaseUser.email || "",
          name: firebaseUser.displayName || firebaseUser.email?.split("@")[0] || "",
          avatar: firebaseUser.photoURL || undefined,
        };

        setUser(userData);
        writeCachedUser(userData);
        setExplicitLogin(true);
        try {
          sessionStorage.setItem(EXPLICIT_LOGIN_KEY, "true");
          localStorage.setItem(EXPLICIT_LOGIN_KEY, "true");
          const lastSignInMs = firebaseUser.metadata?.lastSignInTime
            ? new Date(firebaseUser.metadata.lastSignInTime).getTime()
            : 0;
          const existingStarted = parseInt(localStorage.getItem(SESSION_STARTED_KEY) || "0", 10);
          if (!existingStarted || (Number.isFinite(lastSignInMs) && lastSignInMs > existingStarted)) {
            localStorage.setItem(
              SESSION_STARTED_KEY,
              String(Number.isFinite(lastSignInMs) && lastSignInMs > 0 ? lastSignInMs : Date.now())
            );
          }
        } catch (e) { }

        setLoading(false);
        setAuthReady(true);
      } else {
        const params =
          typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
        const hasOAuthSuccess = params?.get("auth") === "success";
        const oauthError = params?.get("auth_error");

        if (oauthError && typeof window !== "undefined") {
          const cleanUrl = `${window.location.pathname}${window.location.hash}`;
          window.history.replaceState({}, "", cleanUrl);
          if (oauthError !== "cancelled") {
            const msg = `Google sign-in failed (${oauthError}). Please try again.`;
            setError(msg);
            toast.error(msg, { id: "google-auth-error" });
          }
        }

        // If Firebase auth is null, check backend cookie session if standalone, explicitly logged in, or returning from /api/auth/callback
        if (isStandalone || hasExplicitLogin || hasOAuthSuccess) {
          try {
            const res = await fetch("/api/auth/me");
            if (res.ok) {
              const data = await res.json();
              if (data.loggedIn && data.user) {
                setUser(data.user);
                writeCachedUser(data.user);
                setExplicitLogin(true);
                try {
                  sessionStorage.setItem(EXPLICIT_LOGIN_KEY, "true");
                  localStorage.setItem(EXPLICIT_LOGIN_KEY, "true");
                  if (!localStorage.getItem(SESSION_STARTED_KEY)) {
                    localStorage.setItem(SESSION_STARTED_KEY, Date.now().toString());
                  }
                } catch (e) { }
                if (hasOAuthSuccess && typeof window !== "undefined") {
                  const cleanUrl = `${window.location.pathname}${window.location.hash}`;
                  window.history.replaceState({}, "", cleanUrl);
                  window.dispatchEvent(new CustomEvent("sikkanam:user_login"));
                  toast.success("Successfully signed in!");
                }
                void syncFirebaseAuth(data.user.email);
              } else {
                writeCachedUser(null);
                setUser(null);
                setExplicitLogin(false);
                try {
                  localStorage.removeItem(EXPLICIT_LOGIN_KEY);
                  sessionStorage.removeItem(EXPLICIT_LOGIN_KEY);
                  localStorage.removeItem(SESSION_STARTED_KEY);
                } catch (e) { }
              }
            }
            // If res.ok is false (e.g. 500/502/503), preserve existing/cached session instead of logging out
          } catch (e) {
            // Network/offline error: preserve existing/cached session instead of logging out
          } finally {
            setLoading(false);
            setAuthReady(true);
          }
        } else {
          writeCachedUser(null);
          setUser(null);
          setExplicitLogin(false);
          setLoading(false);
          setAuthReady(true);
        }
      }
    });

    return () => unsubscribe();
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        authReady,
        explicitLogin,
        error,
        refetch: checkAuth,
        loginWithGoogle,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
};
