import * as React from "react"

import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"

export type StatusTone = "success" | "warning" | "danger" | "info" | "muted"

/**
 * 状态徽章：与发送队列/协议能力共用「柔和色块 + 发丝边 + 1.5px 圆点」。
 * 品牌蓝留给身份与交互（角色、选中、链接），状态用语义色，深色下不发光。
 */
const toneClasses: Record<StatusTone, string> = {
  success:
    "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-300",
  warning:
    "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900 dark:bg-amber-950/50 dark:text-amber-300",
  danger:
    "border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300",
  info: "border-brand/25 bg-brand-soft text-brand-strong",
  muted:
    "border-zinc-200 bg-zinc-50 text-zinc-600 dark:border-zinc-700 dark:bg-zinc-900/60 dark:text-zinc-300",
}

type StatusBadgeProps = React.ComponentProps<typeof Badge> & {
  tone?: StatusTone
  dot?: boolean
}

function StatusBadge({
  tone = "muted",
  dot = true,
  className,
  children,
  ...props
}: StatusBadgeProps) {
  return (
    <Badge
      variant="outline"
      className={cn(
        "h-5 shrink-0 gap-1 px-1.5 text-[11px] font-medium",
        toneClasses[tone],
        className
      )}
      {...props}
    >
      {dot && <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />}
      {children}
    </Badge>
  )
}

export { StatusBadge }
