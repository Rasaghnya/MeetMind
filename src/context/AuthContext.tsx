import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { StreamEvent, User } from '../types';
import { apiRequest, setSessionToken } from '../lib/api';
import {
  clearGoogleAccessToken,
  getGoogleAccessToken,
  signInWithGoogleBasic,
  signInWithGoogleCalendar,
  signOutFirebase,
  subscribeFirebaseAuth,
} from '../lib/firebaseAuth';
import { useAnalysisSocket } from '../lib/ws';

interface AuthContextValue {
  user: User | null;
  sessionToken: string | null;
  isCheckingAuth: boolean;
  needsAuth: boolean;
  calendarConnected: boolean;
  calendarEmail: string | null;
  wsConnected: boolean;
  streamEvents: StreamEvent[];
  clearStreamEvents: () => void;
  loginWithEmail: (email: string, password: string) => Promise<void>;
  registerWithEmail: (fullName: string, email: string, password: string) => Promise<void>;
  loginWithGoogle: () => Promise<void>;
  connectGoogleCalendar: () => Promise<void>;
  disconnectGoogleCalendar: () => void;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [calendarConnected, setCalendarConnected] = useState(false);
  const [calendarEmail, setCalendarEmail] = useState<string | null>(null);

  const { connected: wsConnected, events: streamEvents, clearEvents: clearStreamEvents } = useAnalysisSocket(
    Boolean(user),
    token
  );

  useEffect(() => {
    let active = true;

    const restoreSession = async () => {
      try {
        const data = await apiRequest<{ user: User }>('/api/auth/me');
        if (active && data.user) {
          setUser(data.user);
        }
      } catch {
        // No valid session cookie — remain signed out
        if (active) {
          setUser(null);
          setSessionToken(null);
          setToken(null);
        }
      } finally {
        if (active) {
          setIsCheckingAuth(false);
        }
      }
    };

    void restoreSession();

    const unsubscribe = subscribeFirebaseAuth(() => {
      setCalendarConnected(false);
      setCalendarEmail(null);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const applySession = (nextToken: string, nextUser: User) => {
    setSessionToken(nextToken);
    setToken(nextToken);
    setUser(nextUser);
  };

  const loginWithEmail = async (email: string, password: string) => {
    const data = await apiRequest<{ token: string; user: User }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    applySession(data.token, data.user);
  };

  const registerWithEmail = async (fullName: string, email: string, password: string) => {
    const data = await apiRequest<{ token: string; user: User }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ full_name: fullName, email, password }),
    });
    applySession(data.token, data.user);
  };

  const loginWithGoogle = async () => {
    const { accessToken } = await signInWithGoogleBasic();
    const res = await fetch('/api/auth/google', {
      method: 'POST',
      credentials: 'include',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'X-Requested-With': 'MeetMind',
      },
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      clearGoogleAccessToken();
      throw new Error(body.error || 'Google sign-in failed.');
    }
    const data = (await res.json()) as {
      token: string;
      user: User;
      google_profile?: { email: string };
    };
    applySession(data.token, data.user);
    setCalendarConnected(Boolean(getGoogleAccessToken()));
    setCalendarEmail(getGoogleAccessToken() ? (data.google_profile?.email || null) : null);
  };

  const connectGoogleCalendar = async () => {
    const { firebaseUser } = await signInWithGoogleCalendar();
    setCalendarConnected(Boolean(getGoogleAccessToken()));
    setCalendarEmail(firebaseUser.email || null);
  };

  const disconnectGoogleCalendar = () => {
    clearGoogleAccessToken();
    setCalendarConnected(false);
    setCalendarEmail(null);
  };

  const logout = async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore logout network errors
    }
    await signOutFirebase();
    setSessionToken(null);
    setToken(null);
    setUser(null);
    setCalendarConnected(false);
    setCalendarEmail(null);
    clearStreamEvents();
  };

  const refreshUser = async () => {
    const data = await apiRequest<{ user: User }>('/api/auth/me');
    setUser(data.user);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        sessionToken: token,
        isCheckingAuth,
        needsAuth: !user,
        calendarConnected,
        calendarEmail,
        wsConnected,
        streamEvents,
        clearStreamEvents,
        loginWithEmail,
        registerWithEmail,
        loginWithGoogle,
        connectGoogleCalendar,
        disconnectGoogleCalendar,
        logout,
        refreshUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
