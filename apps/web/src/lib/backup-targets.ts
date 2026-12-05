import type { BackupDestination } from "@/lib/api"

export function backupDestinationReady(destination: BackupDestination): boolean {
  return !destination.disabled && (destination.type !== "drive" || destination.credentialsSet)
}

export function backupRecipientUsesPassword(recipient?: string): boolean {
  return !!recipient?.startsWith("password:")
}

export function backupRecipientMode(recipient?: string): "password" | "key" {
  return recipient && !backupRecipientUsesPassword(recipient) ? "key" : "password"
}
