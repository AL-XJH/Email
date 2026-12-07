import React from "react"
import ReactDOM from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { Navigate, RouterProvider, createBrowserRouter } from "react-router-dom"
import { Toaster } from "@/components/ui/toaster"
import { LanguageDomSync } from "@/lib/language"
import { InputModalitySync } from "@/components/input-modality-sync"
import { SiteTitleSync } from "@/components/site-title-sync"
import { clearQueryCacheSnapshot, persistQueryCache, restoreQueryCache } from "@/lib/query-cache"
import { setUnauthorizedHandler } from "@/lib/api"
import { ProtectedLayout } from "@/components/protected-layout"
import { RootErrorBoundary, RouteErrorPage } from "@/components/route-error-page"
import { AdminOnly } from "@/components/admin-only"
import "./index.css"

const LoginPage = React.lazy(() =>
  import("@/pages/login").then((module) => ({ default: module.LoginPage }))
)
const RegisterPage = React.lazy(() =>
  import("@/pages/register").then((module) => ({ default: module.RegisterPage }))
)
const MailPage = React.lazy(() =>
  import("@/pages/mail").then((module) => ({ default: module.MailPage }))
)
const AdminPage = React.lazy(() =>
  import("@/pages/admin").then((module) => ({ default: module.AdminPage }))
)
const ProfilePage = React.lazy(() =>
  import("@/pages/profile").then((module) => ({ default: module.ProfilePage }))
)
const NotFoundPage = React.lazy(() =>
  import("@/pages/not-found").then((module) => ({ default: module.NotFoundPage }))
)
const MiniAppPage = React.lazy(() =>
  import("@/pages/miniapp").then((module) => ({ default: module.MiniAppPage }))
)

function lazyPage(element: React.ReactNode) {
  return (
    <React.Suspense fallback={<div className="min-h-screen bg-background" />}>
      {element}
    </React.Suspense>
  )
}

const queryClient = new QueryClient({
  defaultOptions: { queries: { refetchOnWindowFocus: false, staleTime: 10_000 } },
})
// 必须在第一次渲染前 hydrate，否则还是会先闪一下骨架屏
setUnauthorizedHandler(() => {
  queryClient.clear()
  // 401 代表当前会话已失效：只清内存会让下一次启动把旧账号的持久化快照
  // 重新 hydrate 回来，邮箱切换器里出现别人的地址。
  clearQueryCacheSnapshot()
})
restoreQueryCache(queryClient)
persistQueryCache(queryClient)
const router = createBrowserRouter([
  {
    // 无路径的父路由只负责兜住子路由的渲染错误：懒加载分块失效时
    // React Router 默认会显示英文错误页，用户没有任何恢复入口。
    errorElement: <RouteErrorPage />,
    children: [
      { path: "/login", element: lazyPage(<LoginPage />) },
      // Telegram Mini App：由 initData 换会话，不经过 ProtectedLayout 的登录跳转。
      { path: "/tg", element: lazyPage(<MiniAppPage />) },
      { path: "/register", element: lazyPage(<RegisterPage />) },
      {
        path: "/",
        element: <ProtectedLayout />,
        children: [
          { index: true, element: lazyPage(<MailPage />) },
          { path: "mail", element: <Navigate to="/" replace /> },
          { path: "mail/starred", element: <Navigate to="/" replace /> },
          { path: "profile", element: lazyPage(<ProfilePage />) },
          { path: "admin", element: <AdminOnly>{lazyPage(<AdminPage />)}</AdminOnly> },
        ],
      },
      { path: "*", element: lazyPage(<NotFoundPage />) },
    ],
  },
])

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <RootErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
        <SiteTitleSync />
        <Toaster />
        <LanguageDomSync />
        <InputModalitySync />
      </QueryClientProvider>
    </RootErrorBoundary>
  </React.StrictMode>
)
