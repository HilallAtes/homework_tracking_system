import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { services, TOKEN_KEY, USER_KEY } from '../api/client';

export { ROLE_LABELS } from '../lib/format';

export const homeFor = (role) =>
  role === 'admin' ? '/admin/users' : role === 'instructor' ? '/dashboard' : '/courses';

const AuthContext = createContext(null);

export const useAuth = () => {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth, AuthProvider içinde kullanılmalıdır.');
  return ctx;
};

const readUser = () => {
  try {
    return JSON.parse(localStorage.getItem(USER_KEY));
  } catch {
    return null;
  }
};

export function AuthProvider({ children }) {
  const [user, setUser] = useState(readUser);
  const [token, setToken] = useState(() => localStorage.getItem(TOKEN_KEY));

  const persist = useCallback(({ token: t, user: u }) => {
    localStorage.setItem(TOKEN_KEY, t);
    localStorage.setItem(USER_KEY, JSON.stringify(u));
    setToken(t);
    setUser(u);
  }, []);

  const logout = useCallback(() => {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    setToken(null);
    setUser(null);
  }, []);

  const login = useCallback(
    async (email, password) => {
      const result = await services.login(email, password);
      persist(result);
      return result.user;
    },
    [persist],
  );

  const register = useCallback(
    async (payload) => {
      const result = await services.register(payload);
      persist(result);
      return result.user;
    },
    [persist],
  );

  // Sayfa açılınca kullanıcıyı sunucudan tazele (rol değişikliği / pasifleştirme hemen yansısın)
  useEffect(() => {
    if (!token) return;
    services
      .me()
      .then(({ user: u }) => {
        localStorage.setItem(USER_KEY, JSON.stringify(u));
        setUser(u);
      })
      .catch(() => {}); // 401 ise client.js zaten oturumu kapatır
  }, [token]);

  // client.js 401 aldığında bu olayı yayınlar → ProtectedRoute /login'e yönlendirir
  useEffect(() => {
    const onForcedLogout = () => logout();
    window.addEventListener('auth:logout', onForcedLogout);
    return () => window.removeEventListener('auth:logout', onForcedLogout);
  }, [logout]);

  const value = useMemo(
    () => ({
      user,
      token,
      role: user?.role ?? null,
      isAuthenticated: Boolean(token && user),
      login,
      register,
      logout,
      hasRole: (...roles) => Boolean(user && roles.includes(user.role)),
    }),
    [user, token, login, register, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
