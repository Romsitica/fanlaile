import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, getToken, setToken } from './api';
import { SUBAREA_BY_ROLE } from './ends';

const AuthContext = createContext(null);

/* 各端为独立子区，返回该用户所属端的子区地址 */
export function homeFor(user) {
  if (!user) return SUBAREA_BY_ROLE.customer;
  return SUBAREA_BY_ROLE[user.role] || SUBAREA_BY_ROLE.customer;
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [restaurant, setRestaurant] = useState(null);
  const [rider, setRider] = useState(null);
  const [ready, setReady] = useState(false);

  const refresh = useCallback(async () => {
    if (!getToken()) {
      setUser(null);
      setRestaurant(null);
      setRider(null);
      setReady(true);
      return null;
    }
    try {
      const data = await api.get('/auth/me');
      setUser(data.user);
      setRestaurant(data.restaurant || null);
      setRider(data.rider || null);
      return data;
    } catch (e) {
      setToken('');
      setUser(null);
    } finally {
      setReady(true);
    }
    return null;
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const login = useCallback(
    async (phone, password) => {
      const res = await api.post('/auth/login', { phone, password });
      setToken(res.token);
      await refresh();
      return res.user;
    },
    [refresh],
  );

  const logout = useCallback(async () => {
    try {
      await api.post('/auth/logout');
    } catch (e) {
      /* 忽略退出异常 */
    }
    setToken('');
    setUser(null);
    setRestaurant(null);
    setRider(null);
  }, []);

  const value = useMemo(
    () => ({ user, restaurant, rider, ready, refresh, login, logout, setRestaurant, setRider }),
    [user, restaurant, rider, ready, refresh, login, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  return useContext(AuthContext);
}
