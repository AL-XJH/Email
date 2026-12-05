import type { BackupDestination } from "@/lib/api"

// 与 API 的密码归档收件人前缀保持一致，避免前后端各自硬编码后发生漂移。
const PASSWORD_RECIPIENT_PREFIX = "password:"

export function backupDestinationReady(destination: BackupDestination): boolean {
  return !destination.disabled && (destination.type !== "drive" || destination.credentialsSet)
}

export function backupRecipientUsesPassword(recipient?: string): boolean {
  return !!recipient?.startsWith(PASSWORD_RECIPIENT_PREFIX)
}

export function backupRecipientMode(recipient?: string): "password" | "key" | "unknown" {
  if (!recipient) return "unknown"
  return backupRecipientUsesPassword(recipient) ? "password" : "key"
}

// 备份相关请求的幂等随机串，避免各组件各自复制同一段生成逻辑后发生漂移。
export function newBackupRequestId(): string {
  const nonce = crypto.getRandomValues(new Uint8Array(16))
  return Array.from(nonce, (b) => b.toString(16).padStart(2, "0")).join("")
}
