import * as React from "react"

import { accountInitial, cleanAccountName, extractAddress } from "@/lib/mail-format"
import { useShowSenderAvatars } from "@/lib/sender-avatars"
import { cn } from "@/lib/utils"

type SenderAvatarProps = {
  name?: string
  address?: string
  size?: 28 | 40
  className?: string
}

/**
 * Same-origin brand mark for the sender. The API resolves the domain/name from
 * a local mapping table and returns a local file; no third-party image request
 * is made by the browser. Unknown senders keep the existing initial avatar.
 */
export function SenderAvatar({ name, address, size = 28, className }: SenderAvatarProps) {
  const [showSenderAvatars] = useShowSenderAvatars()
  const [failed, setFailed] = React.useState(false)
  const domain = extractAddress(address).split("@")[1]?.trim().toLowerCase() || ""
  const displayName = cleanAccountName(name || "", address)

  React.useEffect(() => {
    setFailed(false)
  }, [domain, name])

  if (!showSenderAvatars) return null

  if (domain && !failed) {
    const params = new URLSearchParams({ domain })
    if (name?.trim()) params.set("name", name.trim())
    return (
      <img
        src={`/api/mail/sender-avatar?${params.toString()}`}
        alt=""
        width={size}
        height={size}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={cn("shrink-0 rounded-[4px] bg-background object-contain", className)}
        style={{ width: size, height: size }}
      />
    )
  }

  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex shrink-0 items-center justify-center rounded-full bg-brand-soft font-semibold text-brand-strong ring-1 ring-inset ring-brand/20",
        size >= 40 ? "text-sm" : "text-xs",
        className
      )}
      style={{ width: size, height: size }}
    >
      {accountInitial(name || displayName, address)}
    </span>
  )
}
