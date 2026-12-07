import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut as firebaseSignOut,
  type User as FirebaseUser,
} from 'firebase/auth';
import { auth, googleAuthProvider } from '../lib/firebase.ts';
import type { AuthUser } from '../types.ts';

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  setUser: React.Dispatch<React.SetStateAction<AuthUser | null>>;
  refreshSession: () => Promise<AuthUser | null>;
  signInWithGoogle: () => Promise<AuthUser>;
  logout: () => Promise<void>;
  apiFetch: <T = unknown>(
    url: string,
    init?: RequestInit,
  ) => Promise<T>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  // Keep Firebase ID token strictly in memory (never in localStorage)
  const firebaseTokenRef = useRef<string | null>(null);
  const firebaseUserRef = useRef<FirebaseUser | null>(null);

  const getFreshFirebaseToken = useCallback(async (): Promise<string | null> => {
    const fbUser = firebaseUserRef.current ?? auth.currentUser;
    if (!fbUser) return null;
    try {
      const token = await fbUser.getIdToken();
      firebaseTokenRef.current = token;
      return token;
    } catch {
      return null;
    }
  }, []);

  const apiFetch = useCallback(
    async <T = unknown,>(url: string, init: RequestInit = {}): Promise<T> => {
      const headers = new Headers(init.headers);
      if (!headers.has('X-Requested-With')) {
        headers.set('X-Requested-With', 'XMLHttpRequest');
      }
      if (!headers.has('Content-Type') && init.body && typeof init.body === 'string') {
        headers.set('Content-Type', 'application/json');
      }

      const token = await getFreshFirebaseToken();
      if (token && !headers.has('Authorization')) {
        headers.set('Authorization', `Bearer ${token}`);
      }

      const resp = await fetch(url, {
        ...init,
        headers,
        credentials: 'include',
      });

      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        const message =
          (data as { error?: string })?.error ||
          `خطای درخواست (کد ${resp.status})`;
        const err = new Error(message) as Error & {
          status?: number;
          payload?: unknown;
        };
        err.status = resp.status;
        err.payload = data;
        throw err;
      }
      return data as T;
    },
    [getFreshFirebaseToken],
  );

  const refreshSession = useCallback(async (): Promise<AuthUser | null> => {
    try {
      const data = await apiFetch<{ user: AuthUser }>('/api/auth/me');
      setUser(data.user);
      return data.user;
    } catch {
      setUser(null);
      return null;
    }
  }, [apiFetch]);

  useEffect(() => {
    let mounted = true;
    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      firebaseUserRef.current = fbUser;
      if (fbUser) {
        try {
          firebaseTokenRef.current = await fbUser.getIdToken();
        } catch {
          firebaseTokenRef.current = null;
        }
      } else {
        firebaseTokenRef.current = null;
      }
      if (!mounted) return;
      await refreshSession();
      if (mounted) setLoading(false);
    });
    return () => {
      mounted = false;
      unsub();
    };
  }, [refreshSession]);

  const signInWithGoogle = useCallback(async (): Promise<AuthUser> => {
    const result = await signInWithPopup(auth, googleAuthProvider);
    firebaseUserRef.current = result.user;
    firebaseTokenRef.current = await result.user.getIdToken(true);
    const data = await apiFetch<{ user: AuthUser }>('/api/auth/me');
    setUser(data.user);
    return data.user;
  }, [apiFetch]);

  const logout = useCallback(async () => {
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        headers: { 'X-Requested-With': 'XMLHttpRequest' },
        credentials: 'include',
      });
    } catch {
      // ignore network error on cookie clear
    }
    if (auth.currentUser) {
      await firebaseSignOut(auth).catch(() => undefined);
    }
    firebaseUserRef.current = null;
    firebaseTokenRef.current = null;
    setUser(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        setUser,
        refreshSession,
        signInWithGoogle,
        logout,
        apiFetch,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
