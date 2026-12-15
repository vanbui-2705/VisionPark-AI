import { useEffect } from 'react'
import { t as translate } from "../../lib/i18n"
import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from './AuthContext.tsx'

export function ProtectedRoute({ children }: { children?: React.ReactNode }) {
  const { initialized, isAuthenticated, user } = useAuth()
  const loc = useLocation()
  const manualLogout = initialized && !isAuthenticated && sessionStorage.getItem('vp.manualLogout') === '1'

  useEffect(() => {
    if (manualLogout) {
      sessionStorage.removeItem('vp.manualLogout')
    }
  }, [manualLogout])

  if (!initialized) return <div style={{ padding: 24 }}>{translate("Đang tải...")}</div>
  if (!isAuthenticated) {
    if (manualLogout) {
      return <Navigate to="/login" replace />
    }
    const returnUrl = loc.pathname + loc.search
    return <Navigate to={`/login?returnUrl=${encodeURIComponent(returnUrl)}`} replace />
  }
  if (user?.must_change_password && loc.pathname !== '/change-password') {
    return <Navigate to="/change-password" replace />
  }
  return children ? <>{children}</> : <Outlet />
}

export function RoleGuard({
  allow,
  children,
  fallback,
}: {
  allow: boolean
  children?: React.ReactNode
  fallback?: React.ReactNode
}) {
  if (!allow) {
    if (fallback) return <>{fallback}</>
    return <Navigate to="/station" replace />
  }
  return children ? <>{children}</> : <Outlet />
}
