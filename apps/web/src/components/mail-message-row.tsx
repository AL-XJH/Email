import * as React from "react"
import { Check, Copy, MoreVertical, Paperclip, Star } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { useToast } from "@/hooks/use-toast"
import type { MailLabel, MailMessage } from "@/lib/api-types"
import { uiText, useLanguage as useUiLanguage } from "@/lib/language"
import { copyToClipboard } from "@/lib/clipboard"
import { labelDotColor, senderDisplayName, senderTitle } from "@/lib/mail-format"
import { cn, formatDate, formatListDate } from "@/lib/utils"
import { extractVerificationCode } from "@/lib/verification-code"

type MessageRowProps = {
  message: MailMessage
  active: boolean
  checked: boolean
  scheduled?: boolean
  onCheckedChange: (checked: boolean) => void
  onClick: () => void
  onContextMenu: (event: React.MouseEvent) => void
  onMenu?: (event: React.MouseEvent) => void
  onStar: () => void
  canOrganize: boolean
  onLongPress?: (x: number, y: number) => void
}

// 行组件只在「这封信本身」或选中态变化时重渲染：父级每次渲染都会新建
// onClick/onStar 闭包，默认的浅比较会让 memo 完全失效。
function useLongPressMenu(onLongPress?: (x: number, y: number) => void) {
  const timer = React.useRef<number | undefined>(undefined)
  const origin = React.useRef({ x: 0, y: 0 })
  const fired = React.useRef(false)
  const clear = () => {
    if (timer.current !== undefined) window.clearTimeout(timer.current)
    timer.current = undefined
  }
  React.useEffect(() => () => clear(), [])
  return {
    handlers: {
      onTouchStart: (event: React.TouchEvent) => {
        if (!onLongPress || event.touches.length !== 1) return
        const target = event.target instanceof Element ? event.target : null
        if (target?.closest("button,a,input,textarea,[role=menu]")) return
        clear()
        fired.current = false
        const touch = event.touches[0]
        origin.current = { x: touch.clientX, y: touch.clientY }
        timer.current = window.setTimeout(() => {
          fired.current = true
          onLongPress(origin.current.x, origin.current.y)
        }, 500)
      },
      onTouchMove: (event: React.TouchEvent) => {
        if (!timer.current || event.touches.length !== 1) return
        const touch = event.touches[0]
        if (Math.hypot(touch.clientX - origin.current.x, touch.clientY - origin.current.y) > 14) {
          clear()
        }
      },
      onTouchEnd: (event: React.TouchEvent) => {
        clear()
        if (fired.current) {
          event.preventDefault()
          fired.current = false
        }
      },
      onTouchCancel: clear,
    },
    consumeClick: () => {
      if (!fired.current) return false
      fired.current = false
      return true
    },
  }
}

function messageRowPropsEqual(prev: MessageRowProps, next: MessageRowProps) {
  return (
    prev.message === next.message &&
    prev.active === next.active &&
    prev.checked === next.checked &&
    Boolean(prev.scheduled) === Boolean(next.scheduled) &&
    prev.canOrganize === next.canOrganize
  )
}

export const CompactMessageRow = React.memo(function CompactMessageRow({
  message,
  active,
  checked,
  scheduled,
  onCheckedChange,
  onClick,
  onContextMenu,
  onMenu,
  onStar,
  canOrganize,
  onLongPress,
}: {
  message: MailMessage
  active: boolean
  checked: boolean
  scheduled?: boolean
  onCheckedChange: (checked: boolean) => void
  onClick: () => void
  onContextMenu: (event: React.MouseEvent) => void
  onMenu?: (event: React.MouseEvent) => void
  onStar: () => void
  canOrganize: boolean
  onLongPress?: (x: number, y: number) => void
}) {
  useUiLanguage()
  const longPress = useLongPressMenu(onLongPress)

  const visibleLabels = (message.labels || []).slice(0, 2)
  const hiddenLabelCount = Math.max((message.labels?.length || 0) - visibleLabels.length, 0)
  const senderName = senderDisplayName(message)
  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={`${senderName} ${message.subject}`.trim()}
      {...longPress.handlers}
      onClick={() => {
        if (longPress.consumeClick()) return
        onClick()
      }}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault()
          onClick()
        }
      }}
      onContextMenu={onContextMenu}
      className={cn(
        "cursor-pointer select-none border-b border-border/60 px-3 py-3 text-sm transition-colors mail-focus-row [-webkit-touch-callout:none] focus-visible:outline-none sm:grid sm:items-center sm:gap-2 sm:px-4 sm:py-2",
        canOrganize
          ? "sm:grid-cols-[32px_28px_minmax(140px,220px)_minmax(0,1fr)_104px_36px]"
          : "sm:grid-cols-[28px_minmax(140px,220px)_minmax(0,1fr)_104px]",
        active
          ? "bg-accent"
          : checked
            ? "bg-brand-soft/70 hover:bg-brand-soft"
            : "hover:bg-accent/40"
      )}
    >
      <div className="flex gap-3 sm:contents">
        {canOrganize && (
          <Checkbox
            aria-label={uiText("选择邮件")}
            checked={checked}
            onCheckedChange={(value) => onCheckedChange(value === true)}
            onClick={(event) => event.stopPropagation()}
            className="mt-0.5 shrink-0 sm:mt-0"
          />
        )}
        <span
          className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center sm:mt-0"
          aria-label={message.isRead ? uiText("已读") : uiText("未读")}
        >
          <span
            className={cn(
              "h-1.5 w-1.5 rounded-full transition-colors",
              message.isRead ? "bg-transparent" : "bg-brand"
            )}
          />
        </span>
        <div className="min-w-0 flex-1 sm:contents">
          <div className="flex min-w-0 items-center justify-between gap-2 sm:block">
            <div
              className={cn(
                "min-w-0 truncate",
                message.isRead ? "font-normal text-foreground/75" : "font-semibold text-foreground"
              )}
              title={senderTitle(message)}
            >
              {senderName}
            </div>
            <div className="flex shrink-0 items-center gap-1 sm:hidden">
              <span
                className={cn(
                  "text-xs tabular-nums",
                  message.isRead ? "text-muted-foreground" : "text-foreground/75"
                )}
              >
                {formatDate(message.receivedAt)}
              </span>
              {canOrganize && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={message.isStarred ? uiText("取消星标") : uiText("添加星标")}
                  className="h-7 w-7 text-muted-foreground hover:text-yellow-500"
                  onClick={(event) => {
                    event.stopPropagation()
                    onStar()
                  }}
                >
                  <Star
                    className={cn(
                      "h-4 w-4",
                      message.isStarred && "fill-yellow-400 text-yellow-500"
                    )}
                  />
                </Button>
              )}
              {onMenu && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={uiText("更多操作")}
                  aria-haspopup="menu"
                  className="h-7 w-7 text-muted-foreground hover:text-foreground"
                  onClick={(event) => {
                    event.stopPropagation()
                    onMenu(event)
                  }}
                >
                  <MoreVertical className="h-4 w-4" />
                </Button>
              )}
            </div>
          </div>
          <div className="mt-1 flex min-w-0 items-center gap-2 sm:mt-0">
            <span className={cn("truncate", message.isRead ? "font-normal" : "font-semibold")}>
              {message.subject}
            </span>
            {(message.threadCount || 0) > 1 && (
              <Badge
                variant="outline"
                className="h-5 shrink-0 rounded-lg px-1.5 text-[11px] font-normal text-muted-foreground"
                title={uiText("会话邮件数")}
              >
                {uiText("会话 {0} 封", [message.threadCount || 0])}
              </Badge>
            )}
            <span className="hidden min-w-0 truncate text-muted-foreground sm:block">
              {message.snippet}
            </span>
            {scheduled && (
              <Badge
                variant="secondary"
                className="h-5 shrink-0 rounded-lg px-1.5 text-[11px] font-normal"
              >
                {uiText("已定时")}
              </Badge>
            )}
            {visibleLabels.map((label) => (
              <MailLabelBadge key={label.id} label={label} />
            ))}
            {hiddenLabelCount > 0 && (
              <Badge
                variant="outline"
                className="h-5 shrink-0 rounded-lg px-1.5 text-[11px] font-normal text-muted-foreground"
              >
                +{uiText("{0}", [hiddenLabelCount])}
              </Badge>
            )}
            {message.hasAttachments && (
              <Paperclip className="h-3 w-3 shrink-0 text-muted-foreground" />
            )}
          </div>
          <div className="mt-1 line-clamp-2 text-xs text-muted-foreground sm:hidden">
            {message.snippet}
          </div>
        </div>
      </div>
      <div
        className={cn(
          "hidden shrink-0 text-right text-xs tabular-nums sm:block",
          message.isRead ? "text-muted-foreground" : "text-foreground/75"
        )}
      >
        {formatDate(message.receivedAt)}
      </div>
      {canOrganize && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={message.isStarred ? uiText("取消星标") : uiText("添加星标")}
          className="hidden h-7 w-7 text-muted-foreground hover:text-yellow-500 sm:inline-flex"
          onClick={(event) => {
            event.stopPropagation()
            onStar()
          }}
        >
          <Star className={cn("h-4 w-4", message.isStarred && "fill-yellow-400 text-yellow-500")} />
        </Button>
      )}
    </div>
  )
}, messageRowPropsEqual)

export const MessageRow = React.memo(function MessageRow({
  message,
  active,
  checked,
  scheduled,
  onCheckedChange,
  onClick,
  onContextMenu,
  onMenu,
  onStar,
  canOrganize,
  onLongPress,
}: {
  message: MailMessage
  active: boolean
  checked: boolean
  scheduled?: boolean
  onCheckedChange: (checked: boolean) => void
  onClick: () => void
  onContextMenu: (event: React.MouseEvent) => void
  onMenu?: (event: React.MouseEvent) => void
  onStar: () => void
  canOrganize: boolean
  onLongPress?: (x: number, y: number) => void
}) {
  useUiLanguage()
  const longPress = useLongPressMenu(onLongPress)
  const { toast } = useToast()

  const visibleLabels = (message.labels || []).slice(0, 2)
  const hiddenLabelCount = Math.max((message.labels?.length || 0) - visibleLabels.length, 0)
  const senderName = senderDisplayName(message)
  const verificationCode =
    message.verificationCode || extractVerificationCode(message.subject, message.snippet)
  const [codeCopied, setCodeCopied] = React.useState(false)
  const codeCopiedTimer = React.useRef<number | undefined>(undefined)
  React.useEffect(() => () => window.clearTimeout(codeCopiedTimer.current), [])
  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={`${senderName} ${message.subject}`.trim()}
      {...longPress.handlers}
      onClick={() => {
        if (longPress.consumeClick()) return
        onClick()
      }}
      onKeyDown={(event) => {
        // 事件从星标/验证码按钮冒泡上来时不能抢 Enter/Space，否则按钮点了没反应。
        if (event.target !== event.currentTarget) return
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault()
          onClick()
        }
      }}
      onContextMenu={onContextMenu}
      data-active={active ? "true" : undefined}
      className={cn(
        "mail-list-row group relative w-full cursor-pointer select-none border-b border-border/60 px-3 py-1.5 transition-colors mail-focus-row [-webkit-touch-callout:none] focus-visible:outline-none sm:px-4",
        active
          ? "bg-accent"
          : checked
            ? "bg-brand-soft/70 hover:bg-brand-soft"
            : "hover:bg-accent/40"
      )}
    >
      <div className="relative z-10 flex items-start gap-3">
        {canOrganize && (
          <div className="hidden w-5 flex-shrink-0 items-center pt-1 md:flex">
            <Checkbox
              aria-label={uiText("选择邮件")}
              checked={checked}
              onCheckedChange={(value) => onCheckedChange(value === true)}
              onClick={(event) => event.stopPropagation()}
              className={cn(
                "h-4 w-4 transition-opacity duration-150 focus-visible:opacity-100",
                checked ? "opacity-100" : "opacity-0 group-hover:opacity-100"
              )}
            />
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="mb-0.5 flex items-center justify-between gap-2">
            <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
              <span
                className={cn(
                  "h-1.5 w-1.5 shrink-0 rounded-full transition-colors",
                  message.isRead ? "bg-transparent" : "bg-brand"
                )}
                aria-label={message.isRead ? uiText("已读") : uiText("未读")}
              />
              <span
                className={cn(
                  "max-w-[140px] truncate text-sm md:max-w-[180px]",
                  message.isRead
                    ? "font-normal text-foreground/75"
                    : "font-semibold text-foreground"
                )}
                title={senderTitle(message)}
              >
                {senderName}
              </span>
              {message.hasAttachments && (
                <Paperclip className="h-3 w-3 shrink-0 text-muted-foreground" />
              )}
            </div>
            <div className="flex h-5 flex-shrink-0 items-center justify-end gap-0.5">
              <span
                className={cn(
                  "w-[68px] shrink-0 text-right text-xs tabular-nums",
                  message.isRead ? "text-muted-foreground" : "text-foreground/75"
                )}
              >
                {formatListDate(message.receivedAt)}
              </span>
              {canOrganize && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={message.isStarred ? uiText("取消星标") : uiText("添加星标")}
                  className={cn(
                    "h-5 w-5 shrink-0 text-muted-foreground hover:text-yellow-500",
                    message.isStarred
                      ? "opacity-100"
                      : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                  )}
                  onClick={(e) => {
                    e.stopPropagation()
                    onStar()
                  }}
                >
                  <Star
                    className={cn(
                      "h-3.5 w-3.5",
                      message.isStarred && "fill-yellow-400 text-yellow-500"
                    )}
                  />
                </Button>
              )}
              {onMenu && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={uiText("更多操作")}
                  aria-haspopup="menu"
                  className="h-5 w-5 shrink-0 text-muted-foreground/60 hover:text-foreground"
                  onClick={(event) => {
                    event.stopPropagation()
                    onMenu(event)
                  }}
                >
                  <MoreVertical className="h-3.5 w-3.5" />
                </Button>
              )}
            </div>
          </div>
          <div className="mb-0.5 flex items-center gap-1.5 truncate text-sm leading-[18px]">
            <span className={cn("truncate", message.isRead ? "font-normal" : "font-semibold")}>
              {message.subject}
            </span>
            {scheduled && (
              <Badge
                variant="secondary"
                className="h-4 shrink-0 rounded px-1 text-[10px] font-normal"
              >
                {uiText("已定时")}
              </Badge>
            )}
          </div>
          <div className="flex items-center justify-between">
            <div className="mail-list-row-preview flex min-w-0 flex-1 items-center gap-2 text-[13px] leading-[18px] text-muted-foreground">
              {verificationCode && (
                <button
                  type="button"
                  data-copied={codeCopied ? "true" : undefined}
                  className={cn(
                    "verification-code-chip inline-flex h-[18px] shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border px-1.5 py-0 text-xs leading-4",
                    "transition-[background-color,border-color,color,box-shadow,transform] duration-150 ease-out-quart",
                    "active:scale-[0.94]",
                    codeCopied
                      ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-600 ring-1 ring-emerald-500/20 dark:text-emerald-400"
                      : "border-brand/25 bg-brand-soft/60 text-brand-strong hover:border-brand/40 hover:bg-brand-soft"
                  )}
                  title={uiText("复制验证码")}
                  onClick={(event) => {
                    event.stopPropagation()
                    const finish = (ok: boolean) => {
                      if (!ok) {
                        toast({ title: uiText("复制失败"), variant: "destructive" })
                        return
                      }
                      setCodeCopied(true)
                      window.clearTimeout(codeCopiedTimer.current)
                      codeCopiedTimer.current = window.setTimeout(() => setCodeCopied(false), 1400)
                    }
                    void copyToClipboard(verificationCode).then(finish)
                  }}
                >
                  <span
                    className={cn(
                      "hidden font-medium sm:inline",
                      codeCopied ? "" : "text-brand-strong/80"
                    )}
                  >
                    {codeCopied ? uiText("已复制") : uiText("验证码")}
                  </span>
                  <code className="font-mono font-semibold">{verificationCode}</code>
                  {codeCopied ? (
                    <Check className="h-3 w-3" />
                  ) : (
                    <Copy className="h-3 w-3 opacity-60" />
                  )}
                </button>
              )}
              {message.snippet && <span className="min-w-0 truncate">{message.snippet}</span>}
            </div>
            {(visibleLabels.length > 0 || hiddenLabelCount > 0) && (
              <div className="ml-2 flex flex-shrink-0 items-center gap-1">
                {visibleLabels.map((label) => (
                  <MailLabelBadge key={label.id} label={label} />
                ))}
                {hiddenLabelCount > 0 && (
                  <span className="text-[11px] text-muted-foreground">
                    +{uiText("{0}", [hiddenLabelCount])}
                  </span>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}, messageRowPropsEqual)

function MailLabelBadge({ label }: { label: MailLabel }) {
  useUiLanguage()

  return (
    <Badge variant="outline" className="shrink-0 gap-1.5 rounded-lg font-normal">
      <span
        className="h-2.5 w-2.5 shrink-0 rounded-[2px]"
        style={{ backgroundColor: labelDotColor(label) }}
      />
      {label.name}
    </Badge>
  )
}
