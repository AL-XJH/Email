import * as React from "react"

declare global {
  interface Window {
    turnstile?: {
      render: (
        container: HTMLElement,
        options: {
          sitekey: string
          size?: "normal" | "compact" | "flexible"
          callback: (token: string) => void
          "expired-callback": () => void
          "error-callback": () => void
        }
      ) => string
      remove: (widgetId: string) => void
    }
  }
}

export function TurnstileBox({
  siteKey,
  onToken,
}: {
  siteKey: string
  onToken: (token: string) => void
}) {
  const ref = React.useRef<HTMLDivElement | null>(null)
  // 调用方几乎都传内联箭头函数，把 onToken 放进依赖数组会让每次父组件渲染都
  // 销毁并重建控件（已通过的 token 被清空、验证码反复闪烁）。用 ref 读最新回调。
  const onTokenRef = React.useRef(onToken)
  onTokenRef.current = onToken
  React.useEffect(() => {
    if (!siteKey || !ref.current) return
    let cancelled = false
    let widgetId = ""
    function render() {
      if (cancelled || !ref.current || !window.turnstile) return
      ref.current.innerHTML = ""
      widgetId = window.turnstile.render(ref.current, {
        sitekey: siteKey,
        size: "flexible",
        callback: (token: string) => onTokenRef.current(token),
        "expired-callback": () => onTokenRef.current(""),
        "error-callback": () => onTokenRef.current(""),
      })
    }
    // 脚本加载失败或被网络拦住时，以前只挂了 load —— 既不会重试也不会告诉
    // 调用方「验证码起不来」。用户看到的是一个永远空着的框。
    let timer = 0
    function fail() {
      if (cancelled || window.turnstile) return
      onTokenRef.current("")
    }
    if (window.turnstile) {
      render()
    } else {
      const existing = document.querySelector(
        'script[src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"]'
      )
      if (existing) {
        existing.addEventListener("load", render, { once: true })
        existing.addEventListener("error", fail, { once: true })
      } else {
        const script = document.createElement("script")
        script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
        script.async = true
        script.defer = true
        script.addEventListener("load", render, { once: true })
        script.addEventListener(
          "error",
          () => {
            // 失败的 <script> 留着会让下次挂载继续等一个不会来的 load。
            script.remove()
            fail()
          },
          { once: true }
        )
        document.head.appendChild(script)
      }
      timer = window.setTimeout(fail, 15000)
    }
    return () => {
      cancelled = true
      if (timer) window.clearTimeout(timer)
      onTokenRef.current("")
      if (widgetId && window.turnstile) window.turnstile.remove(widgetId)
    }
  }, [siteKey])
  return (
    <div className="w-full">
      <div ref={ref} className="w-full" />
    </div>
  )
}
