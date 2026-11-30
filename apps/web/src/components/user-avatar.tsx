import * as React from "react"

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { cn } from "@/lib/utils"

type UserAvatarProps = {
  src?: string | null
  name: string
  className?: string
  fallbackClassName?: string
  imageClassName?: string
}

/**
 * Avatar with no letter flash while the remote image is still loading.
 * The fallback initial is only rendered when there is no image or it failed.
 */
export function UserAvatar({
  src,
  name,
  className,
  fallbackClassName,
  imageClassName,
}: UserAvatarProps) {
  const [failed, setFailed] = React.useState(false)

  React.useEffect(() => {
    setFailed(false)
  }, [src])

  const showFallback = !src || failed
  const initial = Array.from(name.trim())[0]?.toUpperCase() || "蓝"

  return (
    <Avatar
      className={cn(
        "transition-colors duration-200",
        showFallback ? "bg-primary text-primary-foreground" : "bg-muted",
        className
      )}
    >
      {src && !failed ? (
        <AvatarImage
          src={src}
          alt={name}
          className={cn("transition-opacity duration-200", imageClassName)}
          onLoadingStatusChange={(status) => {
            if (status === "error") setFailed(true)
          }}
        />
      ) : null}
      {showFallback ? (
        <AvatarFallback className={cn("bg-transparent", fallbackClassName)}>
          {initial}
        </AvatarFallback>
      ) : null}
    </Avatar>
  )
}
