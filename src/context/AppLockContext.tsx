import React, { createContext, useContext, useState, useEffect, useRef } from "react";
import { hashPin, verifyPinHash } from "@/lib/passcode";
import { useAuth } from "@/hooks/useAuth";
import { useOnboarding } from "@/context/OnboardingContext";
import { auth, db } from "@/lib/firebase";
import { doc, getDoc, onSnapshot, setDoc } from "firebase/firestore";
import { toast } from "sonner";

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
  const raw = u?.email || u?._id || u?.id || u?.uid;
  if (!raw) return "";
  return String(raw).toLowerCase().replace(/[.#$/[\]]/g, "_");
};

const getScopedKeys = (scope: string) => ({
  enabled: `sikkanam_applock_enabled:${scope}`,
  pin: `sikkanam_applock_pin:${scope}`,
  failed: `sikkanam_applock_failed_attempts:${scope}`,
  lockedUntil: `sikkanam_applock_locked_until:${scope}`,
  leaveTime: `sikkanam_applock_leave_time:${scope}`,
});

const getUserKeys = (u: any): string[] => {
  const keys: string[] = [];
  const uid = auth.currentUser?.uid || u?._id || u?.id || u?.uid;
  if (uid) keys.push(String(uid).replace(/[.#$/[\]]/g, "_"));
  const email = auth.currentUser?.email || u?.email;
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

  const userScope = getUserScope(user);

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

  // Real-time synchronization with Cloud Firestore usersettings (when Firebase Auth session is active)
  useEffect(() => {
    if (!authReady || !user || !explicitLogin || !userScope || !auth.currentUser) return;
    const uid = auth.currentUser.uid;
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
            }
          }
        } else {
          const emailKey = user.email ? String(user.email).toLowerCase().replace(/[.#$/[\]]/g, "_") : "";
          const localEnabled = localStorage.getItem(keys.enabled) === "true";
          const localPin = localStorage.getItem(keys.pin);
          if (emailKey && !localEnabled) {
            getDoc(doc(db, "usersettings", emailKey))
              .then((emailSnap) => {
                if (!emailSnap.exists()) return;
                const emailData = emailSnap.data();
                if (emailData.appLockEnabled && emailData.appLockPinHash) {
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

  // Lock when logged-in user leaves the app for >= 35s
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
        }
        localStorage.removeItem(keys.leaveTime);
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") recordLeaveTime();
      else if (document.visibilityState === "visible") checkReturnTime();
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("pagehide", recordLeaveTime);
    window.addEventListener("focus", checkReturnTime);

    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("pagehide", recordLeaveTime);
      window.removeEventListener("focus", checkReturnTime);
    };
  }, [effectiveLockEnabled, userScope]);

  const setupPasscode = async (pin: string): Promise<boolean> => {
    if (!user || !explicitLogin || !userScope) {
      toast.error("Please sign in with Google first to enable App Lock");
      return false;
    }
    if (pin.length !== 4) return false;
    try {
      const keys = getScopedKeys(userScope);
      const hashed = await hashPin(pin);
      localStorage.setItem(keys.pin, hashed);
      localStorage.setItem(keys.enabled, "true");
      unlockedScopeRef.current = userScope;
      setIsLockEnabled(true);
      setIsLocked(false);
      setFailedAttempts(0);
      setLockedUntil(0);
      localStorage.removeItem(keys.lockedUntil);

      if (auth.currentUser) {
        const docKeys = getUserKeys(user);
        for (const docKey of docKeys) {
          setDoc(
            doc(db, "usersettings", docKey),
            {
              userId: auth.currentUser.uid,
              email: auth.currentUser.email || user.email || "",
              appLockEnabled: true,
              appLockPinHash: hashed,
              updatedAt: new Date().toISOString(),
            },
            { merge: true }
          ).catch((err) => console.warn("Cloud Firestore write error:", err));
        }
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
    unlockedScopeRef.current = "";
    if (userScope) {
      const keys = getScopedKeys(userScope);
      localStorage.removeItem(keys.leaveTime);
      localStorage.removeItem(keys.pin);
      localStorage.setItem(keys.enabled, "false");
      localStorage.removeItem(keys.lockedUntil);
    }
    setIsLockEnabled(false);
    setIsLocked(false);
    setFailedAttempts(0);
    setLockedUntil(0);

    if (auth.currentUser) {
      const docKeys = getUserKeys(user);
      for (const docKey of docKeys) {
        setDoc(
          doc(db, "usersettings", docKey),
          {
            appLockEnabled: false,
            appLockPinHash: "",
            updatedAt: new Date().toISOString(),
          },
          { merge: true }
        ).catch((err) => console.warn("Cloud Firestore delete error:", err));
      }
    }

    toast.info("App Lock has been disabled");
  };

  const lockApp = () => {
    if (effectiveLockEnabled) {
      unlockedScopeRef.current = "";
      setIsLocked(true);
    }
  };

  const unlockApp = () => {
    if (userScope) {
      unlockedScopeRef.current = userScope;
      const keys = getScopedKeys(userScope);
      localStorage.removeItem(keys.lockedUntil);
      localStorage.removeItem(keys.leaveTime);
    }
    setIsLocked(false);
    setFailedAttempts(0);
    setLockedUntil(0);
  };

  const resetAppLock = () => {
    unlockedScopeRef.current = "";
    if (userScope) {
      const keys = getScopedKeys(userScope);
      localStorage.removeItem(keys.leaveTime);
      localStorage.removeItem(keys.pin);
      localStorage.setItem(keys.enabled, "false");
      localStorage.removeItem(keys.lockedUntil);
    }
    setIsLockEnabled(false);
    setIsLocked(false);
    setFailedAttempts(0);
    setLockedUntil(0);

    if (auth.currentUser) {
      const docKeys = getUserKeys(user);
      for (const docKey of docKeys) {
        setDoc(
          doc(db, "usersettings", docKey),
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
