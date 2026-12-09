import React from "react"
import { Navigate, useLocation } from "react-router-dom"
import { useMe } from "@/hooks/use-me"
import { hasAdminAccess } from "@/lib/permissions"

export function AdminOnly({ children }: { children: React.ReactNode }) {
  const me = useMe()
  const location = useLocation()
  // 与 AuthGuard 一致：data 为空即仍在等本次 /api/me（未登录时由外层 AuthGuard 处理）。
  if (!me.data && !me.isUnauthorized && !me.isError) return null
  if (!me.data?.user)
    return (
      <Navigate
        to="/login"
        replace
        state={{ from: `${location.pathname}${location.search}${location.hash}` }}
      />
    )
  if (!hasAdminAccess(me.data.user)) return <Navigate to="/" replace />
  return <>{children}</>
}
