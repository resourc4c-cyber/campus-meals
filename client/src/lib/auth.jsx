import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api, setUnauthorizedHandler } from './api';

const AuthCtx = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const { user: u } = await api.get('/auth/session');
      setUser(u);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => setUser(null));
    refresh();
  }, [refresh]);

  const login = async (email, password, organization_slug) => {
    const result = await api.post('/auth/login', { email, password, organization_slug });
    if (result.twoFactorRequired) return result;
    setUser(result.user);
    return result.user;
  };
  const verifyTwoFactor = async (challenge, code) => {
    const { user: u } = await api.post('/auth/2fa/verify', { challenge, code });
    setUser(u);
    return u;
  };
  const logout = async () => {
    try { await api.post('/auth/logout'); } finally { setUser(null); }
  };

  return <AuthCtx.Provider value={{ user, loading, login, verifyTwoFactor, logout, refresh }}>{children}</AuthCtx.Provider>;
}

export const useAuth = () => useContext(AuthCtx);

export function homeFor(user) {
  if (!user) return '/login';
  if (user.role === 'SUPER_ADMIN') return '/platform';
  if (user.role === 'ADMIN') return '/admin';
  if (user.role === 'STAFF') return '/scanner';
  return '/me';
}
