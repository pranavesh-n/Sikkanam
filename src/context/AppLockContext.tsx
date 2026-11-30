import React, { createContext, useContext, useState, useEffect } from "react";
import { hashPin, verifyPinHash } from "@/lib/passcode";
import { useAuth } from "@/hooks/useAuth";
import { useOnboarding } from "@/context/OnboardingContext";
import { auth, db } from "@/lib/firebase";
import { doc, onSnapshot, setDoc } from "firebase/firestore";
import { toast } from "sonner";
import { checkIsRunningStandalone } from "@/lib/pwa";

interface AppLockContextType {
  isLockEnabled: boolean;
  isLocked: boolean;
  failedAttempts: number;
  lockedUntil: number;
  setupPasscode: (pin: string) => Promise<boolean>;
  verifyPasscode: (pin: string) => Promise<boolean>;
  disableAppLock: () => void;
  lockApp: () => void;
  unlockApp: () => void;
  resetAppLock: () => void;
}

const AppLockContext = createContext<AppLockContextType | undefined>(undefined);

const LOCAL_STORAGE_ENABLED = "sikkanam_applock_enabled";
const LOCAL_STORAGE_PIN = "sikkanam_applock_pin";
const LOCAL_STORAGE_FAILED = "sikkanam_applock_failed_attempts";
const LOCAL_STORAGE_LOCKED_UNTIL = "sikkanam_applock_locked_until";
const LOCAL_STORAGE_LEAVE_TIME = "sikkanam_applock_leave_time";

const BACKGROUND_LOCK_TIMEOUT_MS = 35 * 1000;
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_COOLDOWN_MS = 30 * 1000;

const getUserKeys = (u: any): string[] => {
  const keys: string[] = [];
  const uid = auth.currentUser?.uid || u?._id || u?.uid || u?.id;
  if (uid) keys.push(String(uid).replace(/[.#$/[\]]/g, "_"));
  const email = auth.currentUser?.email || u?.email;
  if (email) {
    const emailKey = String(email).replace(/[.#$/[\]]/g, "_");
    if (!keys.includes(emailKey)) keys.push(emailKey);
  }
  return keys;
};

export const AppLockProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, authReady, explicitLogin } = useAuth();
  const { step } = useOnboarding();

  const [isLockEnabled, setIsLockEnabled] = useState<boolean>(() => {
    try {
      const isStandalone = checkIsRunningStandalone();
      const isExplicitInSession = typeof window !== "undefined" && sessionStorage.getItem("sikkanam_explicit_login") === "true";
      if (!isStandalone && !isExplicitInSession) return false;
      return localStorage.getItem(LOCAL_STORAGE_ENABLED) === "true";
    } catch (e) {
      return false;
    }
  });
  const [isLocked, setIsLocked] = useState<boolean>(() => {
    try {
      const isStandalone = checkIsRunningStandalone();
      const isExplicitInSession = typeof window !== "undefined" && sessionStorage.getItem("sikkanam_explicit_login") === "true";
      if (!isStandalone && !isExplicitInSession) return false;
      return localStorage.getItem(LOCAL_STORAGE_ENABLED) === "true";
    } catch (e) {
      return false;
    }
  });

  const [failedAttempts, setFailedAttempts] = useState<number>(() => {
    const saved = localStorage.getItem(LOCAL_STORAGE_FAILED);
    return saved ? parseInt(saved, 10) : 0;
  });
  const [lockedUntil, setLockedUntil] = useState<number>(() => {
    try {
      const saved = localStorage.getItem(LOCAL_STORAGE_LOCKED_UNTIL);
      return saved ? parseInt(saved, 10) : 0;
    } catch {
      return 0;
    }
  });

  const activeUser = user || (auth.currentUser ? {
    _id: auth.currentUser.uid,
    id: auth.currentUser.uid,
    email: auth.currentUser.email || "",
    name: auth.currentUser.displayName || ""
  } : null);

  const isAppInstalled = Boolean(checkIsRunningStandalone() || (typeof window !== "undefined" && localStorage.getItem("sikkanam_pwa_installed") === "true"));

  // Lock works across Mobile PWA, PC PWA, and Web Browsers whenever a logged-in Google user enables PIN passcode lock
  const effectiveLockEnabled = Boolean(authReady && user && explicitLogin && isLockEnabled);
  const effectiveIsLocked = Boolean(authReady && user && explicitLogin && isLocked && step === "NONE");

  // Preserve and restore lock state once auth is ready
  useEffect(() => {
    if (!authReady) return;
    if (!user || !explicitLogin) {
      setIsLocked(false);
      setIsLockEnabled(false);
      sessionStorage.removeItem("sikkanam_applock_unlocked_session");
    } else {
      const savedEnabled = localStorage.getItem(LOCAL_STORAGE_ENABLED) === "true";
      if (savedEnabled) {
        setIsLockEnabled(true);
        const isUnlockedSession = sessionStorage.getItem("sikkanam_applock_unlocked_session") === "true";
        if (!isUnlockedSession) {
          setIsLocked(true);
        }
      }
    }
  }, [authReady, user, explicitLogin]);

  // Real-time synchronization with Cloud Firestore across all device keys (UID & Gmail)
  useEffect(() => {
    if (!authReady || !user || !explicitLogin) return;
    const uid = auth.currentUser?.uid || user._id;
    if (!uid) return;

    const primaryRef = doc(db, "usersettings", String(uid).replace(/[.#$/[\]]/g, "_"));
    const unsub = onSnapshot(
      primaryRef,
      (docSnap) => {
        if (docSnap.exists()) {
          const data = docSnap.data();
          if (typeof data.appLockEnabled === "boolean") {
            setIsLockEnabled(data.appLockEnabled);
            localStorage.setItem(LOCAL_STORAGE_ENABLED, data.appLockEnabled ? "true" : "false");
            if (data.appLockPinHash) {
              localStorage.setItem(LOCAL_STORAGE_PIN, data.appLockPinHash);
            }
            if (data.appLockEnabled) {
              const isUnlockedSession = sessionStorage.getItem("sikkanam_applock_unlocked_session") === "true";
              if (!isUnlockedSession) {
                setIsLocked(true);
              }
            } else {
              setIsLocked(false);
              sessionStorage.removeItem("sikkanam_applock_unlocked_session");
            }
          }
        } else {
          // Check local fallback to seed cloud if missing
          const localEnabled = localStorage.getItem(LOCAL_STORAGE_ENABLED) === "true";
          const localPin = localStorage.getItem(LOCAL_STORAGE_PIN);
          if (localEnabled && localPin) {
            setDoc(
              primaryRef,
              {
                userId: uid,
                email: user.email || "",
                appLockEnabled: true,
                appLockPinHash: localPin,
                updatedAt: new Date().toISOString(),
              },
              { merge: true }
            ).catch((err) => console.warn("Cloud Firestore initial sync error:", err));
            setIsLockEnabled(true);
          }
        }
      },
      (error) => {
        console.warn("Cloud Firestore sync error:", error);
      }
    );

    return () => unsub();
  }, [authReady, user, explicitLogin]);

  useEffect(() => {
    localStorage.setItem(LOCAL_STORAGE_FAILED, failedAttempts.toString());
  }, [failedAttempts]);

  // Standard Security Architecture: Lock ONLY when user is logged in, explicit, and leaves app for >= 35s
  useEffect(() => {
    if (!effectiveLockEnabled) return;

    const recordLeaveTime = () => {
      localStorage.setItem(LOCAL_STORAGE_LEAVE_TIME, Date.now().toString());
    };

    const checkReturnTime = () => {
      const leaveTimeStr = localStorage.getItem(LOCAL_STORAGE_LEAVE_TIME);
      if (leaveTimeStr) {
        const leaveTime = parseInt(leaveTimeStr, 10);
        const elapsed = Date.now() - leaveTime;
        if (elapsed >= BACKGROUND_LOCK_TIMEOUT_MS) {
          setIsLocked(true);
          sessionStorage.removeItem("sikkanam_applock_unlocked_session");
        }
        localStorage.removeItem(LOCAL_STORAGE_LEAVE_TIME);
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        recordLeaveTime();
      } else if (document.visibilityState === "visible") {
        checkReturnTime();
      }
    };

    const handlePageHide = () => {
      recordLeaveTime();
    };

    const handleFocus = () => {
      checkReturnTime();
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("pagehide", handlePageHide);
    window.addEventListener("focus", handleFocus);

    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("pagehide", handlePageHide);
      window.removeEventListener("focus", handleFocus);
    };
  }, [effectiveLockEnabled]);

  const setupPasscode = async (pin: string): Promise<boolean> => {
    const currentUserObj = activeUser || auth.currentUser;
    if (!currentUserObj || !explicitLogin) {
      toast.error("Please sign in with Google first to enable App Lock");
      return false;
    }
    if (pin.length !== 4) return false;
    try {
      const hashed = await hashPin(pin);
      localStorage.setItem(LOCAL_STORAGE_PIN, hashed);
      setIsLockEnabled(true);
      setIsLocked(false);
      setFailedAttempts(0);
      setLockedUntil(0);
      localStorage.removeItem(LOCAL_STORAGE_LOCKED_UNTIL);

      // Real-time Cloud Sync to Cloud Firestore
      const anyUser = currentUserObj as any;
      const uid = auth.currentUser?.uid || anyUser?.uid || anyUser?._id || anyUser?.id;
      if (uid) {
        await setDoc(
          doc(db, "usersettings", String(uid).replace(/[.#$/[\]]/g, "_")),
          {
            userId: uid,
            email: currentUserObj.email || "",
            appLockEnabled: true,
            appLockPinHash: hashed,
            updatedAt: new Date().toISOString(),
          },
          { merge: true }
        ).catch((err) => console.warn("Cloud Firestore write error:", err));
      }

      // Secondary write to email key if permitted
      const email = currentUserObj.email;
      if (email) {
        setDoc(
          doc(db, "usersettings", String(email).replace(/[.#$/[\]]/g, "_")),
          {
            userId: uid,
            email,
            appLockEnabled: true,
            appLockPinHash: hashed,
            updatedAt: new Date().toISOString(),
          },
          { merge: true }
        ).catch(() => {});
      }

      toast.success("App Lock enabled successfully!");
      return true;
    } catch (err) {
      toast.error("Failed to set PIN code");
      return false;
    }
  };

  const verifyPasscode = async (pin: string): Promise<boolean> => {
    const now = Date.now();
    if (lockedUntil > now) {
      const remainingSec = Math.ceil((lockedUntil - now) / 1000);
      toast.error(`Too many failed attempts. Try again in ${remainingSec}s`);
      return false;
    }

    const savedHash = localStorage.getItem(LOCAL_STORAGE_PIN);
    if (!savedHash) return false;

    const isMatch = await verifyPinHash(pin, savedHash);
    if (isMatch) {
      setIsLocked(false);
      setFailedAttempts(0);
      setLockedUntil(0);
      localStorage.removeItem(LOCAL_STORAGE_LOCKED_UNTIL);
      localStorage.removeItem(LOCAL_STORAGE_LEAVE_TIME);
      sessionStorage.setItem("sikkanam_applock_unlocked_session", "true");
      return true;
    } else {
      const newAttempts = failedAttempts + 1;
      setFailedAttempts(newAttempts);
      if (newAttempts >= MAX_FAILED_ATTEMPTS) {
        const until = Date.now() + LOCKOUT_COOLDOWN_MS;
        setLockedUntil(until);
        localStorage.setItem(LOCAL_STORAGE_LOCKED_UNTIL, until.toString());
        toast.error("Too many failed attempts. Locked for 30 seconds.");
      }
      return false;
    }
  };

  const disableAppLock = () => {
    localStorage.removeItem(LOCAL_STORAGE_LEAVE_TIME);
    localStorage.removeItem(LOCAL_STORAGE_PIN);
    localStorage.setItem(LOCAL_STORAGE_ENABLED, "false");
    sessionStorage.removeItem("sikkanam_applock_unlocked_session");
    setIsLockEnabled(false);
    setIsLocked(false);
    setFailedAttempts(0);
    setLockedUntil(0);
    localStorage.removeItem(LOCAL_STORAGE_LOCKED_UNTIL);

    const currentUserObj = activeUser || auth.currentUser;
    if (currentUserObj) {
      const anyUser = currentUserObj as any;
      const uid = auth.currentUser?.uid || anyUser?.uid || anyUser?._id || anyUser?.id;
      if (uid) {
        setDoc(
          doc(db, "usersettings", String(uid).replace(/[.#$/[\]]/g, "_")),
          {
            appLockEnabled: false,
            appLockPinHash: "",
            updatedAt: new Date().toISOString(),
          },
          { merge: true }
        ).catch((err) => console.warn("Cloud Firestore delete error:", err));
      }

      const email = currentUserObj.email;
      if (email) {
        setDoc(
          doc(db, "usersettings", String(email).replace(/[.#$/[\]]/g, "_")),
          {
            appLockEnabled: false,
            appLockPinHash: "",
            updatedAt: new Date().toISOString(),
          },
          { merge: true }
        ).catch(() => {});
      }
    }

    toast.info("App Lock has been disabled");
  };

  const lockApp = () => {
    if (effectiveLockEnabled) {
      sessionStorage.removeItem("sikkanam_applock_unlocked_session");
      setIsLocked(true);
    }
  };

  const unlockApp = () => {
    setIsLocked(false);
    setFailedAttempts(0);
    setLockedUntil(0);
    localStorage.removeItem(LOCAL_STORAGE_LOCKED_UNTIL);
    localStorage.removeItem(LOCAL_STORAGE_LEAVE_TIME);
    sessionStorage.setItem("sikkanam_applock_unlocked_session", "true");
  };

  const resetAppLock = () => {
    localStorage.removeItem(LOCAL_STORAGE_LEAVE_TIME);
    localStorage.removeItem(LOCAL_STORAGE_PIN);
    localStorage.setItem(LOCAL_STORAGE_ENABLED, "false");
    setIsLockEnabled(false);
    setIsLocked(false);
    setFailedAttempts(0);
    setLockedUntil(0);
    localStorage.removeItem(LOCAL_STORAGE_LOCKED_UNTIL);

    const currentUserObj = activeUser || auth.currentUser;
    if (currentUserObj) {
      const keys = getUserKeys(currentUserObj);
      for (const key of keys) {
        setDoc(
          doc(db, "usersettings", key),
          {
            appLockEnabled: false,
            appLockPinHash: "",
            updatedAt: new Date().toISOString(),
          },
          { merge: true }
        ).catch((err) => console.warn("Cloud Firestore reset error:", err));
      }
    }

    toast.success("App Lock has been reset");
  };

  return (
    <AppLockContext.Provider
      value={{
        isLockEnabled: effectiveLockEnabled,
        isLocked: effectiveIsLocked,
        failedAttempts,
        lockedUntil,
        setupPasscode,
        verifyPasscode,
        disableAppLock,
        lockApp,
        unlockApp,
        resetAppLock,
      }}
    >
      {children}
    </AppLockContext.Provider>
  );
};

export const useAppLock = () => {
  const context = useContext(AppLockContext);
  if (!context) {
    throw new Error("useAppLock must be used within an AppLockProvider");
  }
  return context;
};
