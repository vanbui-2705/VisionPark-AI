import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { apiClient } from '../../api/client.ts'
import { loadPreferences } from '../../lib/preferences.ts'
import { authApi } from '../../api/authApi.ts'
import { setUnauthorizedHandler } from '../../api/client.ts'
import { getToken, removeToken, setToken } from '../../api/token.ts'
import type { CurrentUser } from '../../api/types.ts'
import { ApiError } from '../../api/errors.ts'

export interface AuthContextValue {
  user: CurrentUser | null
  token: string | null
  initialized: boolean
  loading: boolean
  error: string | null
  login(username: string, password: string): Promise<void>
  clearSession(): void
  logout(): void
  refreshCurrentUser(): Promise<void>
  isAuthenticated: boolean
  isAdmin: boolean
}

export const AuthContext = createContext<AuthContextValue | null>(null)

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<CurrentUser | null>(null)
  const [token, setTokenState] = useState<string | null>(() => getToken())
  const [initialized, setInitialized] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const clearSession = useCallback(() => {
    removeToken()
    setTokenState(null)
    setUser(null)
  }, [])

  const logout = useCallback(() => {
    if (getToken()) void apiClient.post("/api/v1/auth/logout").catch(() => undefined)
    clearSession()
  }, [clearSession])

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setUser(null)
      setTokenState(null)
      if (window.location.pathname !== '/login') {
        if (sessionStorage.getItem('vp.manualLogout') === '1') {
          sessionStorage.removeItem('vp.manualLogout')
          window.location.assign('/login')
          return
        }
        const returnUrl = window.location.pathname + window.location.search
        window.location.assign(`/login?returnUrl=${encodeURIComponent(returnUrl)}`)
      }
    })
    return () => setUnauthorizedHandler(null)
  }, [])

  const refreshCurrentUser = useCallback(async () => {
    const t = getToken()
    if (!t) {
      setInitialized(true)
      return
    }
    setLoading(true)
    try {
      const u = await authApi.me()
      setUser(u)
      void loadPreferences().catch(() => undefined)
      setTokenState(t)
    } catch (e: unknown) {
      if (e instanceof ApiError && e.status === 401) {
        removeToken()
        setTokenState(null)
        setUser(null)
      } else {
        // network/5xx: do not clear token, keep unauthenticated state with error
        setError(e instanceof Error ? e.message : 'Failed to load user')
      }
    } finally {
      setLoading(false)
      setInitialized(true)
    }
  }, [])

  useEffect(() => {
    void refreshCurrentUser()
  }, [refreshCurrentUser])

  const login = useCallback(
    async (username: string, password: string) => {
      setLoading(true)
      setError(null)
      try {
        sessionStorage.removeItem('vp.manualLogout')
        const res = await authApi.login(username, password)
        const tok = res.access_token
        if (!tok) throw new Error('Missing access_token in login response')
        setToken(tok)
        setTokenState(tok)
        const u = await authApi.me()
        setUser(u)
      void loadPreferences().catch(() => undefined)
      } catch (e: unknown) {
        removeToken()
        setTokenState(null)
        setUser(null)
        if (e instanceof ApiError) throw e
        throw e as Error
      } finally {
        setLoading(false)
      }
    },
    [],
  )

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      token,
      initialized,
      loading,
      error,
      login,
      clearSession,
      logout,
      refreshCurrentUser,
      isAuthenticated: !!user && !!token,
      isAdmin: user?.role === 'SYSTEM_ADMIN' || (user?.role as string) === 'ADMIN',
    }),
    [user, token, initialized, loading, error, login, clearSession, logout, refreshCurrentUser],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
