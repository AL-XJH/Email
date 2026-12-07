import { useCallback, useEffect, useMemo, useState } from "react"
import {
  ArrowLeft,
  ChevronDown,
  Inbox,
  Paperclip,
  PenLine,
  RefreshCw,
  Send,
  Star,
} from "lucide-react"
import { api, type MailMessage, type Mailbox } from "@/lib/api"

declare global {
  interface Window {
    Telegram?: {
      WebApp?: {
        initData: string
        ready: () => void
        expand: () => void
        setHeaderColor?: (color: string) => void
        setBackgroundColor?: (color: string) => void
        HapticFeedback?: { impactOccurred: (style: string) => void }
      }
    }
  }
}

type Filter = "all" | "unread"
type View =
  | { kind: "list" }
  | { kind: "read"; id: string }
  | { kind: "compose"; to?: string; subject?: string }

function formatStamp(value?: string) {
  if (!value) return ""
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ""
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function senderLabel(message: MailMessage) {
  return message.fromName?.trim() || message.from
}

export function MiniAppPage() {
  const [view, setView] = useState<View>({ kind: "list" })
  const [mailboxes, setMailboxes] = useState<Mailbox[]>([])
  const [mailboxId, setMailboxId] = useState("")
  const [messages, setMessages] = useState<MailMessage[]>([])
  const [filter, setFilter] = useState<Filter>("all")
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState("")
  const [booting, setBooting] = useState(true)
  const [open, setOpen] = useState<MailMessage | null>(null)
  const [draft, setDraft] = useState({ to: "", subject: "", text: "" })
  const [sending, setSending] = useState(false)

  useEffect(() => {
    const webApp = window.Telegram?.WebApp
    webApp?.ready()
    webApp?.expand()
    webApp?.setHeaderColor?.("#efeff4")
    webApp?.setBackgroundColor?.("#efeff4")
    let cancelled = false
    const boot = async () => {
      try {
        const initData = webApp?.initData?.trim() || ""
        if (initData) {
          await api.miniAppSession(initData)
        }
        const list = await api.myMailboxes()
        if (cancelled) return
        setMailboxes(list.items)
        const stored = window.localStorage.getItem("lanqin.mini.mailbox")
        const preferred = list.items.find((item) => item.id === stored) || list.items[0]
        setMailboxId(preferred?.id || "")
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "无法打开 Mini App")
      } finally {
        if (!cancelled) setBooting(false)
      }
    }
    void boot()
    return () => {
      cancelled = true
    }
  }, [])

  const loadMessages = useCallback(async (id: string, mode: Filter, quiet = false) => {
    if (!id) return
    if (quiet) setRefreshing(true)
    else setLoading(true)
    try {
      const result = await api.messages("Inbox", "", "", id, 40, mode)
      setMessages(result.items)
      setError("")
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载失败")
    } finally {
      if (quiet) setRefreshing(false)
      else setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!mailboxId) return
    window.localStorage.setItem("lanqin.mini.mailbox", mailboxId)
    void loadMessages(mailboxId, filter)
  }, [mailboxId, filter, loadMessages])

  const unreadCount = useMemo(() => messages.filter((item) => !item.isRead).length, [messages])
  const activeMailbox = mailboxes.find((item) => item.id === mailboxId)

  const openMessage = async (id: string) => {
    setView({ kind: "read", id })
    try {
      const message = await api.message(id)
      setOpen(message)
      setMessages((current) =>
        current.map((item) => (item.id === id ? { ...item, isRead: true } : item))
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : "打开邮件失败")
      setView({ kind: "list" })
    }
  }

  const toggleStar = async (message: MailMessage) => {
    const next = !message.isStarred
    setOpen((current) =>
      current && current.id === message.id ? { ...current, isStarred: next } : current
    )
    try {
      await api.star(message.id, next)
      window.Telegram?.WebApp?.HapticFeedback?.impactOccurred("light")
    } catch {
      setOpen((current) =>
        current && current.id === message.id ? { ...current, isStarred: !next } : current
      )
    }
  }

  const startCompose = (message?: MailMessage) => {
    setDraft({
      to: message?.from || "",
      subject: message
        ? message.subject.toLowerCase().startsWith("re:")
          ? message.subject
          : `Re: ${message.subject}`
        : "",
      text: "",
    })
    setView({ kind: "compose" })
  }

  const sendDraft = async () => {
    if (!mailboxId || !draft.to.trim() || sending) return
    setSending(true)
    try {
      await api.send({
        mailboxId,
        to: [draft.to.trim()],
        cc: [],
        bcc: [],
        subject: draft.subject,
        text: draft.text,
        html: "",
        attachments: [],
      })
      window.Telegram?.WebApp?.HapticFeedback?.impactOccurred("medium")
      setView({ kind: "list" })
      await loadMessages(mailboxId, filter, true)
    } catch (err) {
      setError(err instanceof Error ? err.message : "发送失败")
    } finally {
      setSending(false)
    }
  }

  if (booting) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-[#efeff4] text-sm text-muted-foreground">
        正在打开邮箱…
      </div>
    )
  }

  return (
    <div className="min-h-dvh bg-[#efeff4] pb-24 text-foreground">
      <header className="sticky top-0 z-10 bg-[#efeff4]/95 px-4 pb-2 pt-3 backdrop-blur">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            {view.kind !== "list" ? (
              <button
                type="button"
                className="flex size-9 items-center justify-center rounded-full bg-white shadow-sm"
                onClick={() => {
                  setView({ kind: "list" })
                  setOpen(null)
                }}
                aria-label="返回"
              >
                <ArrowLeft className="size-5" />
              </button>
            ) : (
              <span className="flex size-9 items-center justify-center rounded-xl bg-[#0d5661] text-white">
                <Inbox className="size-5" />
              </span>
            )}
            <div className="min-w-0">
              <h1 className="truncate text-[17px] font-semibold leading-tight">
                {view.kind === "compose" ? "写邮件" : view.kind === "read" ? "邮件详情" : "收件箱"}
              </h1>
              {view.kind === "list" && activeMailbox ? (
                <p className="truncate text-xs text-muted-foreground">{activeMailbox.address}</p>
              ) : null}
            </div>
          </div>
          {view.kind === "list" ? (
            <div className="flex items-center gap-2">
              {mailboxes.length > 1 ? (
                <label className="relative flex items-center">
                  <select
                    className="h-9 max-w-[9rem] appearance-none truncate rounded-full bg-white pl-3 pr-8 text-xs font-medium shadow-sm outline-none"
                    value={mailboxId}
                    onChange={(event) => setMailboxId(event.target.value)}
                    aria-label="选择邮箱"
                  >
                    {mailboxes.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.address}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-2 size-4 text-muted-foreground" />
                </label>
              ) : null}
              <button
                type="button"
                className="flex size-9 items-center justify-center rounded-full bg-white shadow-sm"
                onClick={() => void loadMessages(mailboxId, filter, true)}
                aria-label="刷新"
              >
                <RefreshCw className={refreshing ? "size-4 animate-spin" : "size-4"} />
              </button>
            </div>
          ) : null}
        </div>
        {view.kind === "list" ? (
          <div className="mt-3 flex rounded-full bg-white/70 p-1 text-xs font-medium shadow-sm">
            {(["all", "unread"] as Filter[]).map((item) => (
              <button
                key={item}
                type="button"
                className={
                  filter === item
                    ? "flex-1 rounded-full bg-white px-3 py-1.5 text-[#0d5661] shadow-sm"
                    : "flex-1 rounded-full px-3 py-1.5 text-muted-foreground"
                }
                onClick={() => setFilter(item)}
              >
                {item === "all" ? "全部" : `未读${unreadCount ? ` ${unreadCount}` : ""}`}
              </button>
            ))}
          </div>
        ) : null}
      </header>

      {error ? (
        <p className="mx-4 mt-3 rounded-xl bg-red-50 px-3 py-2 text-xs text-red-600">{error}</p>
      ) : null}

      {view.kind === "list" ? (
        <main className="mt-2 space-y-2 px-3">
          {loading ? (
            <p className="py-16 text-center text-sm text-muted-foreground">加载中…</p>
          ) : messages.length === 0 ? (
            <p className="py-16 text-center text-sm text-muted-foreground">
              {filter === "unread" ? "没有未读邮件" : "收件箱是空的"}
            </p>
          ) : (
            messages.map((message) => (
              <button
                key={message.id}
                type="button"
                className="flex w-full flex-col gap-1 rounded-2xl bg-white px-4 py-3 text-left shadow-[0_1px_3px_rgba(0,0,0,0.04),0_4px_12px_rgba(0,0,0,0.02)] active:scale-[0.99]"
                onClick={() => void openMessage(message.id)}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-1.5 text-sm font-semibold">
                    {!message.isRead ? (
                      <span className="size-1.5 shrink-0 rounded-full bg-[#33a6b8]" />
                    ) : null}
                    <span className="truncate">{senderLabel(message)}</span>
                  </span>
                  <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                    {formatStamp(message.receivedAt || message.sentAt)}
                  </span>
                </div>
                <p className="truncate text-[13px] font-medium">{message.subject || "(无主题)"}</p>
                <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                  {message.snippet}
                </p>
                {message.hasAttachments ? (
                  <span className="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground">
                    <Paperclip className="size-3" /> 附件
                  </span>
                ) : null}
              </button>
            ))
          )}
        </main>
      ) : null}

      {view.kind === "read" ? (
        <main className="mt-2 px-3">
          {!open ? (
            <p className="py-16 text-center text-sm text-muted-foreground">加载中…</p>
          ) : (
            <article className="rounded-2xl bg-white px-4 py-4 shadow-sm">
              <div className="flex items-start justify-between gap-3">
                <h2 className="text-[17px] font-semibold leading-snug">
                  {open.subject || "(无主题)"}
                </h2>
                <button
                  type="button"
                  className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-[#efeff4]"
                  onClick={() => void toggleStar(open)}
                  aria-label="星标"
                >
                  <Star
                    className={open.isStarred ? "size-4 fill-amber-400 text-amber-400" : "size-4"}
                  />
                </button>
              </div>
              <div className="mt-3 space-y-0.5 text-xs text-muted-foreground">
                <p className="truncate text-[13px] text-foreground">{senderLabel(open)}</p>
                <p className="truncate">{open.from}</p>
                <p>{formatStamp(open.receivedAt || open.sentAt)}</p>
              </div>
              <div className="mt-4 whitespace-pre-wrap break-words text-sm leading-6">
                {open.bodyText?.trim() || "（此邮件没有可显示的纯文本正文）"}
              </div>
              {open.attachments?.length ? (
                <div className="mt-4 space-y-1 border-t pt-3">
                  {open.attachments.map((item) => (
                    <p
                      key={item.id}
                      className="flex items-center gap-2 text-xs text-muted-foreground"
                    >
                      <Paperclip className="size-3" /> {item.filename}
                    </p>
                  ))}
                </div>
              ) : null}
              <button
                type="button"
                className="mt-5 flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#0d5661] text-sm font-medium text-white active:scale-[0.99]"
                onClick={() => startCompose(open)}
              >
                <PenLine className="size-4" /> 回复
              </button>
            </article>
          )}
        </main>
      ) : null}

      {view.kind === "compose" ? (
        <main className="mt-2 px-3">
          <div className="space-y-3 rounded-2xl bg-white px-4 py-4 shadow-sm">
            <label className="block text-xs text-muted-foreground">
              收件人
              <input
                className="mt-1 h-11 w-full rounded-xl bg-[#efeff4] px-3 text-sm text-foreground outline-none"
                value={draft.to}
                onChange={(event) => setDraft({ ...draft, to: event.target.value })}
                inputMode="email"
                autoComplete="email"
              />
            </label>
            <label className="block text-xs text-muted-foreground">
              主题
              <input
                className="mt-1 h-11 w-full rounded-xl bg-[#efeff4] px-3 text-sm text-foreground outline-none"
                value={draft.subject}
                onChange={(event) => setDraft({ ...draft, subject: event.target.value })}
              />
            </label>
            <label className="block text-xs text-muted-foreground">
              正文
              <textarea
                className="mt-1 min-h-40 w-full resize-y rounded-xl bg-[#efeff4] px-3 py-2 text-sm leading-6 text-foreground outline-none"
                value={draft.text}
                onChange={(event) => setDraft({ ...draft, text: event.target.value })}
              />
            </label>
            <button
              type="button"
              className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#0d5661] text-sm font-medium text-white disabled:opacity-50"
              disabled={sending || !draft.to.trim()}
              onClick={() => void sendDraft()}
            >
              <Send className="size-4" /> {sending ? "发送中…" : "发送"}
            </button>
          </div>
        </main>
      ) : null}

      {view.kind === "list" ? (
        <button
          type="button"
          className="fixed bottom-6 right-5 flex size-14 items-center justify-center rounded-full bg-[#0d5661] text-white shadow-sm active:scale-95"
          onClick={() => startCompose()}
          aria-label="写邮件"
        >
          <PenLine className="size-6" />
        </button>
      ) : null}
    </div>
  )
}
