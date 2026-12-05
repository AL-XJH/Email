import { useCallback } from "react"
import { useNavigate } from "react-router-dom"
import { useQueryClient } from "@tanstack/react-query"
import { api } from "@/lib/api"
import { clearQueryCacheSnapshot } from "@/lib/query-cache"
import { authSessionGeneration, expireAuthSession } from "@/lib/auth-session"

export function useLogout() {
  const qc = useQueryClient()
  const navigate = useNavigate()
  return useCallback(async () => {
    // 代际必须在 await 之前取：退出请求在途时另一个标签页可能已经建了新会话，
    // 事后读到的会是新代际，守卫放行，把刚登录账号的缓存清掉。
    const generation = authSessionGeneration()
    await api.logout().catch(() => undefined)
    expireAuthSession(generation, () => qc.clear())
    clearQueryCacheSnapshot()
    navigate("/login", { replace: true })
  }, [qc, navigate])
}
