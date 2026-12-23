import React, { createContext, useContext, useState, useEffect } from "react";
import { auth, db } from "@/lib/firebase";
import { onAuthStateChanged } from "firebase/auth";
import { doc, onSnapshot, setDoc, serverTimestamp } from "firebase/firestore";
import { toast } from "sonner";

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
    try {
      sessionStorage.removeItem("sikkanam_applock_unlocked_session");
    } catch (e) { }
    // Use first-party server-side OAuth to avoid cross-origin Firebase popup/cookie blocks in browsers & PWAs
    window.location.assign("/api/auth/google");
    return false;
  };

  const logout = async () => {
    setLoading(true);
    try {
      try {
        sessionStorage.setItem("sikkanam_welcome_auth_dismissed", "true");
        localStorage.setItem("sikkanam_welcome_auth_dismissed", "true");
      } catch (e) {}

      // Multi-device Cloud Logout Sync to Firestore usersettings across active user's UID and email keys
      const keys: string[] = [];
      const uid = user?._id || (user as any)?.id || auth.currentUser?.uid;
      if (uid) keys.push(String(uid).replace(/[.#$/[\]]/g, "_"));
      const email = user?.email || auth.currentUser?.email;
      if (email) {
        const emailKey = String(email).toLowerCase().replace(/[.#$/[\]]/g, "_");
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
    if (!authReady || !user || !explicitLogin) return;
    const keys: string[] = [];
    const uid = user._id || (user as any).id || auth.currentUser?.uid;
    if (uid) keys.push(String(uid).replace(/[.#$/[\]]/g, "_"));
    const email = user.email || auth.currentUser?.email;
    if (email) {
      const emailKey = String(email).toLowerCase().replace(/[.#$/[\]]/g, "_");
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
        (err) => console.warn("Firestore multi-device logout sync error:", err)
      )
    );

    return () => unsubs.forEach((unsub) => unsub());
  }, [authReady, user, explicitLogin]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const justLoggedIn = params.get("auth") === "success";
    const authErrorCode = params.get("auth_error");
    if (justLoggedIn || authErrorCode) {
      params.delete("auth");
      params.delete("auth_error");
      const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ""}${window.location.hash}`;
      window.history.replaceState({}, "", nextUrl);
    }
    if (authErrorCode) {
      const errorMessages: Record<string, string> = {
        cancelled: "Google sign-in was cancelled.",
        invalid_state: "Sign-in session expired. Please try again.",
        missing_code: "Google sign-in did not return an authorization code.",
        not_configured: "Authentication service is temporarily unavailable.",
        invalid_host: "Sign-in is not allowed from this domain.",
        token_exchange: "Could not verify Google login. Please try again.",
        unverified_email: "A verified Google email address is required.",
        db_error: "Could not save your account. Please try again.",
        server_error: "Sign-in failed due to a server error. Please try again.",
      };
      const message = errorMessages[authErrorCode] || "Google sign-in failed. Please try again.";
      setError(message);
      toast.error(message, { id: "google-auth-error" });
    }

    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      if (firebaseUser) {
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

        try {
          const idToken = await firebaseUser.getIdToken();

          // Automatically sync & renew backend session cookie on app launch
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

        setLoading(false);
        setAuthReady(true);
      } else {
        // Always check first-party HttpOnly session cookie (supports server OAuth redirect in browsers & PWAs)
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
                if (!localStorage.getItem(SESSION_STARTED_KEY) || justLoggedIn) {
                  localStorage.setItem(SESSION_STARTED_KEY, Date.now().toString());
                }
              } catch (e) { }
              if (justLoggedIn) {
                window.dispatchEvent(new CustomEvent("sikkanam:user_login"));
                toast.success("Successfully signed in!");
              }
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
