import React, { createContext, useContext, useState, useEffect, useRef } from "react";
import { hashPin, verifyPinHash } from "@/lib/passcode";
import { useAuth } from "@/hooks/useAuth";
import { useOnboarding } from "@/context/OnboardingContext";
import { auth, db } from "@/lib/firebase";
import { doc, getDoc, onSnapshot, setDoc } from "firebase/firestore";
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

const BACKGROUND_LOCK_TIMEOUT_MS = 35 * 1000;
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_COOLDOWN_MS = 30 * 1000;

const getUserScope = (u: any): string => {
  const raw = u?._id || u?.id || u?.uid || u?.email || auth.currentUser?.uid || auth.currentUser?.email;
  if (!raw) return "";
  return String(raw).toLowerCase().replace(/[.#$/[\]]/g, "_");
};

const getScopedKeys = (scope: string) => ({
  enabled: `sikkanam_applock_enabled:${scope}`,
  pin: `sikkanam_applock_pin:${scope}`,
  failed: `sikkanam_applock_failed_attempts:${scope}`,
  lockedUntil: `sikkanam_applock_locked_until:${scope}`,
  leaveTime: `sikkanam_applock_leave_time:${scope}`,
  unlockedSession: `sikkanam_applock_unlocked_session:${scope}`,
});

const getUserKeys = (u: any): string[] => {
  const keys: string[] = [];
  const uid = u?._id || u?.id || u?.uid || auth.currentUser?.uid;
  if (uid) keys.push(String(uid).replace(/[.#$/[\]]/g, "_"));
  const email = u?.email || auth.currentUser?.email;
  if (email) {
    const emailKey = String(email).toLowerCase().replace(/[.#$/[\]]/g, "_");
    if (!keys.includes(emailKey)) keys.push(emailKey);
  }
  return keys;
};

export const AppLockProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, authReady, explicitLogin } = useAuth();
  const { step } = useOnboarding();

  const [isLockEnabled, setIsLockEnabled] = useState<boolean>(false);
  const [isLocked, setIsLocked] = useState<boolean>(false);
  const [failedAttempts, setFailedAttempts] = useState<number>(0);
  const [lockedUntil, setLockedUntil] = useState<number>(0);
  // In-memory only so every page refresh or cold start requires the PIN again
  const unlockedScopeRef = useRef<string>("");

  const activeUser = user || (auth.currentUser ? {
    _id: auth.currentUser.uid,
    id: auth.currentUser.uid,
    email: auth.currentUser.email || "",
    name: auth.currentUser.displayName || ""
  } : null);
  const userScope = getUserScope(activeUser);

  // Lock works across Mobile PWA, PC PWA, and Web Browsers whenever a logged-in Google user enables PIN passcode lock
  const effectiveLockEnabled = Boolean(authReady && user && explicitLogin && isLockEnabled);
  const effectiveIsLocked = Boolean(authReady && user && explicitLogin && isLocked && step === "NONE");

  // Restore lock state strictly from the current user's isolated storage scope
  useEffect(() => {
    if (!authReady) return;
    if (!user || !explicitLogin || !userScope) {
      unlockedScopeRef.current = "";
      setIsLocked(false);
      setIsLockEnabled(false);
      setFailedAttempts(0);
      setLockedUntil(0);
      return;
    }

    const keys = getScopedKeys(userScope);
    const savedEnabled = localStorage.getItem(keys.enabled) === "true";
    const savedPin = localStorage.getItem(keys.pin);
    const savedFailed = parseInt(localStorage.getItem(keys.failed) || "0", 10);
    const savedLockedUntil = parseInt(localStorage.getItem(keys.lockedUntil) || "0", 10);

    setFailedAttempts(Number.isFinite(savedFailed) ? savedFailed : 0);
    setLockedUntil(Number.isFinite(savedLockedUntil) ? savedLockedUntil : 0);

    if (savedEnabled && savedPin) {
      setIsLockEnabled(true);
      setIsLocked(unlockedScopeRef.current !== userScope);
    } else {
      setIsLockEnabled(false);
      setIsLocked(false);
    }
  }, [authReady, user, explicitLogin, userScope]);

  // Real-time synchronization with Cloud Firestore strictly for this user's own document
  useEffect(() => {
    if (!authReady || !user || !explicitLogin || !userScope) return;
    const uid = user._id || (user as any).id || auth.currentUser?.uid;
    if (!uid) return;

    const keys = getScopedKeys(userScope);
    const primaryRef = doc(db, "usersettings", String(uid).replace(/[.#$/[\]]/g, "_"));
    const unsub = onSnapshot(
      primaryRef,
      (docSnap) => {
        if (docSnap.exists()) {
          const data = docSnap.data();
          if (typeof data.appLockEnabled === "boolean") {
            setIsLockEnabled(data.appLockEnabled);
            localStorage.setItem(keys.enabled, data.appLockEnabled ? "true" : "false");
            if (data.appLockPinHash) {
              localStorage.setItem(keys.pin, data.appLockPinHash);
            }
            if (data.appLockEnabled) {
              if (unlockedScopeRef.current !== userScope) {
                setIsLocked(true);
              }
            } else {
              unlockedScopeRef.current = "";
              setIsLocked(false);
              localStorage.removeItem(keys.pin);
              sessionStorage.removeItem(keys.unlockedSession);
            }
          }
        } else {
          // Restore from THIS user's own email-keyed Firestore doc (migrating from prior Firebase UID)
          const emailKey = user.email ? String(user.email).toLowerCase().replace(/[.#$/[\]]/g, "_") : "";
          const localEnabled = localStorage.getItem(keys.enabled) === "true";
          const localPin = localStorage.getItem(keys.pin);
          if (emailKey && !localEnabled) {
            getDoc(doc(db, "usersettings", emailKey))
              .then((emailSnap) => {
                if (!emailSnap.exists()) return;
                const emailData = emailSnap.data();
                if (typeof emailData.appLockEnabled === "boolean" && emailData.appLockEnabled && emailData.appLockPinHash) {
                  localStorage.setItem(keys.enabled, "true");
                  localStorage.setItem(keys.pin, emailData.appLockPinHash);
                  setIsLockEnabled(true);
                  if (unlockedScopeRef.current !== userScope) setIsLocked(true);
                  setDoc(
                    primaryRef,
                    {
                      userId: uid,
                      email: user.email || "",
                      appLockEnabled: true,
                      appLockPinHash: emailData.appLockPinHash,
                      updatedAt: new Date().toISOString(),
                    },
                    { merge: true }
                  ).catch(() => {});
                }
              })
              .catch(() => {});
          } else if (localEnabled && localPin) {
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
  }, [authReady, user, explicitLogin, userScope]);

  useEffect(() => {
    if (!userScope) return;
    localStorage.setItem(getScopedKeys(userScope).failed, failedAttempts.toString());
  }, [failedAttempts, userScope]);

  // Standard Security Architecture: Lock ONLY when user is logged in, explicit, and leaves app for >= 35s
  useEffect(() => {
    if (!effectiveLockEnabled || !userScope) return;
    const keys = getScopedKeys(userScope);

    const recordLeaveTime = () => {
      localStorage.setItem(keys.leaveTime, Date.now().toString());
    };

    const checkReturnTime = () => {
      const leaveTimeStr = localStorage.getItem(keys.leaveTime);
      if (leaveTimeStr) {
        const leaveTime = parseInt(leaveTimeStr, 10);
        const elapsed = Date.now() - leaveTime;
        if (elapsed >= BACKGROUND_LOCK_TIMEOUT_MS) {
          unlockedScopeRef.current = "";
          setIsLocked(true);
          sessionStorage.removeItem(keys.unlockedSession);
        }
        localStorage.removeItem(keys.leaveTime);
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
  }, [effectiveLockEnabled, userScope]);

  const setupPasscode = async (pin: string): Promise<boolean> => {
    const currentUserObj = activeUser || auth.currentUser;
    const scope = getUserScope(currentUserObj);
    if (!currentUserObj || !explicitLogin || !scope) {
      toast.error("Please sign in with Google first to enable App Lock");
      return false;
    }
    if (pin.length !== 4) return false;
    try {
      const keys = getScopedKeys(scope);
      const hashed = await hashPin(pin);
      localStorage.setItem(keys.pin, hashed);
      localStorage.setItem(keys.enabled, "true");
      unlockedScopeRef.current = scope;
      sessionStorage.setItem(keys.unlockedSession, "true");
      setIsLockEnabled(true);
      setIsLocked(false);
      setFailedAttempts(0);
      setLockedUntil(0);
      localStorage.removeItem(keys.lockedUntil);

      // Real-time Cloud Sync to Cloud Firestore strictly for this user
      const anyUser = currentUserObj as any;
      const uid = anyUser?._id || anyUser?.id || anyUser?.uid || auth.currentUser?.uid;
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

      const email = currentUserObj.email;
      if (email) {
        setDoc(
          doc(db, "usersettings", String(email).toLowerCase().replace(/[.#$/[\]]/g, "_")),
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
    if (!userScope) return false;
    const keys = getScopedKeys(userScope);
    const now = Date.now();
    if (lockedUntil > now) {
      const remainingSec = Math.ceil((lockedUntil - now) / 1000);
      toast.error(`Too many failed attempts. Try again in ${remainingSec}s`);
      return false;
    }

    const savedHash = localStorage.getItem(keys.pin);
    if (!savedHash) return false;

    const isMatch = await verifyPinHash(pin, savedHash);
    if (isMatch) {
      unlockedScopeRef.current = userScope;
      setIsLocked(false);
      setFailedAttempts(0);
      setLockedUntil(0);
      localStorage.removeItem(keys.lockedUntil);
      localStorage.removeItem(keys.leaveTime);
      sessionStorage.setItem(keys.unlockedSession, "true");
      return true;
    } else {
      const newAttempts = failedAttempts + 1;
      setFailedAttempts(newAttempts);
      if (newAttempts >= MAX_FAILED_ATTEMPTS) {
        const until = Date.now() + LOCKOUT_COOLDOWN_MS;
        setLockedUntil(until);
        localStorage.setItem(keys.lockedUntil, until.toString());
        toast.error("Too many failed attempts. Locked for 30 seconds.");
      }
      return false;
    }
  };

  const disableAppLock = () => {
    const currentUserObj = activeUser || auth.currentUser;
    const scope = getUserScope(currentUserObj);
    if (scope) {
      const keys = getScopedKeys(scope);
      localStorage.removeItem(keys.leaveTime);
      localStorage.removeItem(keys.pin);
      localStorage.setItem(keys.enabled, "false");
      sessionStorage.removeItem(keys.unlockedSession);
      localStorage.removeItem(keys.lockedUntil);
    }
    unlockedScopeRef.current = "";
    setIsLockEnabled(false);
    setIsLocked(false);
    setFailedAttempts(0);
    setLockedUntil(0);

    if (currentUserObj) {
      const anyUser = currentUserObj as any;
      const uid = anyUser?._id || anyUser?.id || anyUser?.uid || auth.currentUser?.uid;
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
          doc(db, "usersettings", String(email).toLowerCase().replace(/[.#$/[\]]/g, "_")),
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
    if (effectiveLockEnabled && userScope) {
      unlockedScopeRef.current = "";
      sessionStorage.removeItem(getScopedKeys(userScope).unlockedSession);
      setIsLocked(true);
    }
  };

  const unlockApp = () => {
    if (userScope) unlockedScopeRef.current = userScope;
    setIsLocked(false);
    setFailedAttempts(0);
    setLockedUntil(0);
    if (userScope) {
      const keys = getScopedKeys(userScope);
      localStorage.removeItem(keys.lockedUntil);
      localStorage.removeItem(keys.leaveTime);
      sessionStorage.setItem(keys.unlockedSession, "true");
    }
  };

  const resetAppLock = () => {
    unlockedScopeRef.current = "";
    const currentUserObj = activeUser || auth.currentUser;
    const scope = getUserScope(currentUserObj);
    if (scope) {
      const keys = getScopedKeys(scope);
      localStorage.removeItem(keys.leaveTime);
      localStorage.removeItem(keys.pin);
      localStorage.setItem(keys.enabled, "false");
      sessionStorage.removeItem(keys.unlockedSession);
      localStorage.removeItem(keys.lockedUntil);
    }
    setIsLockEnabled(false);
    setIsLocked(false);
    setFailedAttempts(0);
    setLockedUntil(0);

    if (currentUserObj) {
      const docKeys = getUserKeys(currentUserObj);
      for (const key of docKeys) {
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
