import { errorMessage } from "@/lib/ui-errors"
import React from "react"
import { Navigate, useLocation } from "react-router-dom"
import { useMe } from "@/hooks/use-me"
import { AuthLoading, AuthError } from "@/components/auth-states"

// 与 api.ts 的单次请求超时保持一致，用于查询未真正发出（例如离线暂停）时的兜底。
const AUTH_WAIT_TIMEOUT_MS = 15_000

export function AuthGuard({ children }: { children: React.ReactNode }) {
  const me = useMe()
  const location = useLocation()
  // useMe 已经把本页尚未验证过的水合缓存挡成 undefined，所以 data 为空就等于
  // 「还在等这一次 /api/me」，不必再看 isFetchedAfterMount（那是按 observer 算的）。
  const waitingForMe = !me.isUnauthorized && !me.isError && !me.data
  const [waitTimedOut, setWaitTimedOut] = React.useState(false)

  React.useEffect(() => {
    if (!waitingForMe || waitTimedOut) return
    const timer = window.setTimeout(() => setWaitTimedOut(true), AUTH_WAIT_TIMEOUT_MS)
    return () => window.clearTimeout(timer)
  }, [waitingForMe, waitTimedOut])

  const retry = () => {
    setWaitTimedOut(false)
    void me.refetch()
  }

  // 持久化缓存里的 ["me"] 会让 isLoading=false；必须等本次挂载后的
  // /api/me 返回，否则上一个账号的邮箱/邮件会在鉴权前先渲染出来。
  if (waitingForMe && !waitTimedOut) return <AuthLoading />
  if (me.isUnauthorized) {
    return (
      <Navigate
        to="/login"
        replace
        state={{ from: `${location.pathname}${location.search}${location.hash}` }}
      />
    )
  }
  // 5xx、网络中断、JSON 解析失败等临时故障不能当成登出，给用户重试入口。
  if (me.isError || (waitTimedOut && !me.data))
    return (
      <AuthError
        message={me.isError ? errorMessage(me.error) : "请求超时，请检查后端服务是否正常"}
        onRetry={retry}
      />
    )
  if (!me.data?.user) {
    return (
      <Navigate
        to="/login"
        replace
        state={{ from: `${location.pathname}${location.search}${location.hash}` }}
      />
    )
  }

  return <>{children}</>
}
